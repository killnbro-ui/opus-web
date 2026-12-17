import {
  CORS_HEADERS,
  IOS_UA,
  VR_UA,
  TV_UA,
  WEB_REMIX_UA,
  buildYtmAuthHeaders,
  jsonResponse,
} from "./_innertube.js";

// Multi-client zero-cost audio extractor + verified HTTP Range (206 Partial Content) proxy.
// Priority: ANDROID_VR (no PO-token needed) -> TVHTML5_EMBED -> IOS -> WEB_EMBEDDED -> Piped -> Invidious.
// Strictly validates stereo AAC-LC / HE-AAC (mp4a.40.2 / mp4a.40.5, itags 140/141/139) for iOS Safari
// so MP4 containers carrying Dolby ec-3 / Opus / 5.1 surround never trigger MEDIA_ERR_SRC_NOT_SUPPORTED (code4).

const CLIENTS = [
  {
    tag: "ANDROID_VR",
    ua: VR_UA,
    clientId: "28",
    clientVer: "1.65.10",
    buildClient: () => ({
      clientName: "ANDROID_VR",
      clientVersion: "1.65.10",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12L",
      androidSdkVersion: 32,
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "TVHTML5_EMBED",
    ua: TV_UA,
    clientId: "85",
    clientVer: "2.0",
    thirdPartyEmbed: true,
    buildClient: () => ({
      clientName: "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
      clientVersion: "2.0",
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "IOS",
    ua: IOS_UA,
    clientId: "5",
    clientVer: "20.10.4",
    buildClient: () => ({
      clientName: "IOS",
      clientVersion: "20.10.4",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "WEB_EMBEDDED",
    ua: WEB_REMIX_UA,
    clientId: "56",
    clientVer: "1.20250303.01.00",
    thirdPartyEmbed: true,
    buildClient: () => ({
      clientName: "WEB_EMBEDDED_PLAYER",
      clientVersion: "1.20250303.01.00",
      hl: "en",
      gl: "US",
    }),
  },
];

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.r4fo.com",
  "https://api.piped.private.coffee",
  "https://pipedapi.darkness.services",
  "https://pipedapi.syncpundit.io",
];

const INVIDIOUS_INSTANCES = [
  "https://invidious.f5.si",
  "https://inv.nadeko.net",
  "https://yewtu.be",
];

// Stereo AAC-LC / HE-AAC itags natively decoded by iOS Safari AVFoundation
const SAFARI_AAC_ITAGS = new Set([140, 141, 139]);
const UNSUPPORTED_CODEC_RE = /\b(ec-3|ac-3|opus|flac|vorbis|alac|dtsc|dtse|dtsh|dtsl)\b/i;

function extractCodec(mimeType, fallbackCodec = "") {
  const m = String(mimeType || "").match(/codecs=["']?([^"';]+)/i);
  return (m?.[1] || fallbackCodec || "").trim().toLowerCase();
}

function isSafariCompatibleAac(mimeType, itag, audioChannels = 2, explicitCodec = "") {
  const mime = String(mimeType || "").toLowerCase();
  const codec = extractCodec(mime, explicitCodec);
  const numItag = Number(itag) || 0;
  const channels = Number(audioChannels) || 2;

  if (!mime.startsWith("audio/")) return false;
  if (!(mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac"))) return false;
  if (channels > 2) return false; // Reject 5.1 / multichannel surround
  if (UNSUPPORTED_CODEC_RE.test(mime) || UNSUPPORTED_CODEC_RE.test(codec)) return false;

  // Strictly require mp4a.40.* (AAC-LC / HE-AAC) or known stereo AAC itag
  if (codec) {
    return /^mp4a\.40(?:\.(?:2|5|29))?$/i.test(codec);
  }
  return SAFARI_AAC_ITAGS.has(numItag);
}

function scoreFormat(fmt, preferMp4, pinItag) {
  const mime = (fmt.mimeType || "").toLowerCase();
  if (!mime.startsWith("audio/")) return -1;
  const itag = Number(fmt.itag) || 0;
  const codec = extractCodec(mime);
  const channels = Number(fmt.audioChannels) || 2;

  if (preferMp4) {
    // Strictly reject non-AAC MP4 (e.g. Dolby ec-3, MP4-wrapped Opus, 5.1 surround) and WebM
    if (!isSafariCompatibleAac(mime, itag, channels)) return -1;
  }

  const kbps = (fmt.averageBitrate || fmt.bitrate || 0) / 1000;
  let score = kbps;

  if (preferMp4) {
    // Strongly prefer stereo AAC-LC (mp4a.40.2, itag 140 / 141) over HE-AAC (139)
    if (itag === 140 || itag === 141) score += 2000;
    else if (codec === "mp4a.40.2") score += 1800;
    else score += 1000;
  } else {
    if (mime.includes("opus") || mime.includes("webm")) score += 200;
    else if (isSafariCompatibleAac(mime, itag, channels)) score += 150;
  }

  const track = fmt.audioTrack;
  if (track?.audioIsDefault) score += 300;
  if (track?.displayName && /original/i.test(track.displayName)) score += 250;
  if (pinItag && itag === pinItag) score += 5000;
  return score;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function raceFirst(tasks) {
  return new Promise((resolve) => {
    let pending = tasks.length;
    if (!pending) return resolve(null);
    for (const t of tasks) {
      Promise.resolve(t)
        .then((v) => { if (v) resolve(v); })
        .catch(() => {})
        .finally(() => { if (--pending === 0) resolve(null); });
    }
  });
}

async function probeStreamUrl(streamUrl, ua) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const resp = await fetch(streamUrl, {
      headers: {
        "User-Agent": ua || IOS_UA,
        Range: "bytes=0-1",
        Accept: "*/*",
      },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const ok = resp.status === 200 || resp.status === 206;
    const status = resp.status;
    try { await resp.body?.cancel(); } catch {}
    return { ok, status };
  } catch (e) {
    return { ok: false, status: e?.name === "AbortError" ? "timeout" : "err" };
  }
}

async function resolveWithClient(spec, videoId, preferMode, authHeaders, attempts, pinItag) {
  try {
    const ctx = { client: spec.buildClient() };
    if (spec.thirdPartyEmbed) ctx.thirdParty = { embedUrl: "https://www.youtube.com/" };
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": spec.ua,
      "X-YouTube-Client-Name": spec.clientId,
      "X-YouTube-Client-Version": spec.clientVer,
      ...(spec.thirdPartyEmbed ? authHeaders : {}),
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    let resp;
    try {
      resp = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify({ videoId, context: ctx, contentCheckOk: true, racyCheckOk: true }),
      });
    } finally { clearTimeout(timeout); }
    if (!resp.ok) {
      attempts.push(`${spec.tag}: http_${resp.status}`);
      return null;
    }
    const data = await resp.json();
    const pStatus = data?.playabilityStatus?.status;
    if (pStatus !== "OK") {
      attempts.push(`${spec.tag}: ${pStatus || "NOT_OK"}`);
      return null;
    }

    let best = null;
    let bestScore = -1;
    if (preferMode === "prog") {
      // Non-fragmented progressive MP4 (itag 18: mp42 + stereo AAC-LC mp4a.40.2).
      // Works 100% natively in iOS Safari <audio> even when DASH-fragmented itag 140 throws code4.
      const progFormats = (data?.streamingData?.formats || []).filter(
        (f) => f.url && String(f.mimeType || "").toLowerCase().includes("mp4")
      );
      best = progFormats.find((f) => Number(f.itag) === 18) || progFormats[0] || null;
    } else {
      const preferMp4 = preferMode !== "webm";
      for (const f of data?.streamingData?.adaptiveFormats || []) {
        if (!f.url) continue;
        const sc = scoreFormat(f, preferMp4, pinItag);
        if (sc > bestScore) { bestScore = sc; best = f; }
      }
    }
    if (!best?.url) {
      attempts.push(`${spec.tag}: no_${preferMode}_audio`);
      return null;
    }

    const probe = await probeStreamUrl(best.url, spec.ua);
    if (!probe.ok) {
      attempts.push(`${spec.tag}: probe_${probe.status}`);
      return null;
    }

    const cleanMime = (best.mimeType || (preferMode === "prog" ? "video/mp4" : "audio/mp4")).split(";")[0].trim();
    const codec = extractCodec(best.mimeType) || "mp4a.40.2";
    const kbps = Math.round((best.averageBitrate || best.bitrate || 128000) / 1000);
    const labelCodec = preferMode === "prog" ? "AAC · Progressive" : codec.startsWith("mp4a") ? `AAC · ${Math.min(kbps, 320)} kbps` : `Opus · ${Math.min(kbps, 320)} kbps`;
    attempts.push(`${spec.tag}: ok_${probe.status}(itag${best.itag || 0}/${codec})`);
    return {
      url: best.url,
      mimeType: cleanMime,
      codec,
      itag: Number(best.itag) || 0,
      ua: spec.ua,
      source: spec.tag,
      qualityLabel: labelCodec,
      durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
    };
  } catch (e) {
    attempts.push(`${spec.tag}: ${e?.name === "AbortError" ? "timeout" : "exc"}`);
    return null;
  }
}

async function resolveWithInnerTube(videoId, preferMode, cookie, attempts, pinItag) {
  let authHeaders = {};
  if (cookie) {
    try { authHeaders = await buildYtmAuthHeaders(cookie); } catch {}
  }
  return raceFirst(
    CLIENTS.map(async (spec, i) => {
      if (i > 0) await sleep(i * 300);
      return resolveWithClient(spec, videoId, preferMode, authHeaders, attempts, pinItag);
    })
  );
}

async function tryPiped(base, videoId, preferMode, attempts) {
  const host = new URL(base).host;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    let resp;
    try {
      resp = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
    } finally { clearTimeout(timer); }
    if (!resp.ok) { attempts.push(`piped(${host}): http_${resp.status}`); return null; }
    const data = await resp.json();
    let streams = [];
    if (preferMode === "prog") {
      streams = (data.videoStreams || []).filter(
        (s) => s.url && !s.videoOnly && String(s.mimeType || "").toLowerCase().includes("mp4")
      );
    } else {
      streams = (data.audioStreams || []).filter((s) => s.url);
      if (preferMode !== "webm") {
        streams = streams.filter((s) =>
          isSafariCompatibleAac(s.mimeType, s.itag, 2, s.codec)
        );
      }
    }
    if (!streams.length) { attempts.push(`piped(${host}): no_aac`); return null; }
    streams.sort((a, b) => {
      const a140 = a.itag === 140 || a.itag === 141 ? 1 : 0;
      const b140 = b.itag === 140 || b.itag === 141 ? 1 : 0;
      if (a140 !== b140) return b140 - a140;
      return (b.bitrate || 0) - (a.bitrate || 0);
    });
    const pick = streams[0];
    const probe = await probeStreamUrl(pick.url, WEB_REMIX_UA);
    if (!probe.ok) { attempts.push(`piped(${host}): probe_${probe.status}`); return null; }
    const cleanMime = (pick.mimeType || "audio/mp4").split(";")[0].trim();
    const codec = extractCodec(pick.mimeType, pick.codec) || "mp4a.40.2";
    const kbps = Math.round((pick.bitrate || 128000) / 1000);
    attempts.push(`piped(${host}): ok_${probe.status}(itag${pick.itag || 0}/${codec})`);
    return {
      url: pick.url,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "PIPED",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.duration) || 0,
    };
  } catch {
    attempts.push(`piped(${host}): err`);
    return null;
  }
}

async function tryInvidious(base, videoId, preferMode, attempts) {
  const host = new URL(base).host;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    let resp;
    try {
      resp = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
    } finally { clearTimeout(timer); }
    if (!resp.ok) { attempts.push(`inv(${host}): http_${resp.status}`); return null; }
    const data = await resp.json();
    let fmts = [];
    if (preferMode === "prog") {
      fmts = (data.formatStreams || []).filter(
        (f) => f.url && String(f.type || "").toLowerCase().includes("mp4")
      );
    } else {
      fmts = (data.adaptiveFormats || []).filter(
        (f) => f.url && String(f.type || "").startsWith("audio/")
      );
      if (preferMode !== "webm") {
        fmts = fmts.filter((f) =>
          isSafariCompatibleAac(f.type, f.itag, f.audioChannels || 2)
        );
      }
    }
    if (!fmts.length) { attempts.push(`inv(${host}): no_aac`); return null; }
    fmts.sort((a, b) => {
      const a140 = Number(a.itag) === 140 || Number(a.itag) === 141 ? 1 : 0;
      const b140 = Number(b.itag) === 140 || Number(b.itag) === 141 ? 1 : 0;
      if (a140 !== b140) return b140 - a140;
      return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
    });
    const pick = fmts[0];
    const proxiedUrl = pick.url.startsWith("/")
      ? `${base}${pick.url}`
      : `${base}/latest_version?id=${encodeURIComponent(videoId)}&itag=${encodeURIComponent(pick.itag || "140")}&local=true`;
    let finalUrl = pick.url.startsWith("/") ? proxiedUrl : pick.url;
    let probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
    if (!probe.ok && finalUrl !== proxiedUrl) {
      finalUrl = proxiedUrl;
      probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
    }
    if (!probe.ok) { attempts.push(`inv(${host}): probe_${probe.status}`); return null; }
    const cleanMime = String(pick.type || "audio/mp4").split(";")[0].trim();
    const codec = extractCodec(pick.type) || "mp4a.40.2";
    const kbps = Math.round((Number(pick.bitrate) || 128000) / 1000);
    attempts.push(`inv(${host}): ok_${probe.status}(itag${pick.itag || 0}/${codec})`);
    return {
      url: finalUrl,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "INVIDIOUS",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.lengthSeconds) || 0,
    };
  } catch {
    attempts.push(`inv(${host}): err`);
    return null;
  }
}

function resolveWithFallbacks(videoId, preferMode, attempts) {
  return raceFirst([
    ...PIPED_INSTANCES.map((b) => tryPiped(b, videoId, preferMode, attempts)),
    ...INVIDIOUS_INSTANCES.map((b) => tryInvidious(b, videoId, preferMode, attempts)),
  ]);
}

const INFLIGHT = new Map();
const STREAM_CACHE_SECONDS = 1500;

async function resolveAudioStream(videoId, preferMode, requestUrl, cookie = "", bypassCache = false) {
  const key = `${videoId}|${preferMode}|${bypassCache ? 1 : 0}`;
  const existing = INFLIGHT.get(key);
  if (existing) return existing;
  const job = doResolve(videoId, preferMode, requestUrl, cookie, bypassCache).finally(() => {
    INFLIGHT.delete(key);
  });
  INFLIGHT.set(key, job);
  return job;
}

async function doResolve(videoId, preferMode, requestUrl, cookie, bypassCache) {
  const cache = caches.default;
  const cacheKey = new Request(
    `${new URL(requestUrl).origin}/__opus_stream_v5/${videoId}?prefer=${preferMode}`
  );
  let pinItag = 0;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const parsed = await cached.json();
      if (!bypassCache) return { resolved: parsed, attempts: [`cache:${parsed.source || "hit"}(itag${parsed.itag || 0})`] };
      pinItag = parsed.itag || 0;
    }
  } catch {}

  const attempts = [];
  let resolved = await resolveWithInnerTube(videoId, preferMode, cookie, attempts, pinItag);
  if (!resolved) resolved = await resolveWithFallbacks(videoId, preferMode, attempts);
  if (resolved) {
    try {
      await cache.put(
        cacheKey,
        new Response(JSON.stringify(resolved), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${STREAM_CACHE_SECONDS}`,
          },
        })
      );
    } catch {}
  }
  return { resolved, attempts };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request }) {
  const body = await request.json().catch(() => ({}));
  const videoId = (body.id || "").trim();
  const preferMode = body.prefer === "prog" ? "prog" : body.prefer === "webm" ? "webm" : "mp4";
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }
  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMode,
    request.url,
    cookie,
    Boolean(body.refresh)
  );
  if (!resolved) {
    return jsonResponse({ ok: false, error: "Unable to resolve AAC audio stream", attempts }, 502, {
      "Cache-Control": "no-store",
    });
  }
  return jsonResponse(
    {
      ok: true,
      id: videoId,
      source: resolved.source,
      mimeType: resolved.mimeType,
      codec: resolved.codec || "mp4a.40.2",
      itag: resolved.itag || 0,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec,
    },
    200,
    { "Cache-Control": "no-store" }
  );
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get("id") || "").trim();
  const mode = url.searchParams.get("mode") || "audio";
  const pRaw = url.searchParams.get("prefer");
  const preferMode = pRaw === "prog" ? "prog" : pRaw === "webm" ? "webm" : "mp4";
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }

  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMode,
    request.url,
    cookie,
    mode === "debug"
  );

  if (mode === "debug") {
    return jsonResponse(
      {
        id: videoId,
        ok: Boolean(resolved),
        source: resolved?.source || null,
        mimeType: resolved?.mimeType || null,
        codec: resolved?.codec || null,
        itag: resolved?.itag || null,
        qualityLabel: resolved?.qualityLabel || null,
        attempts,
      },
      resolved ? 200 : 502,
      { "Cache-Control": "no-store" }
    );
  }

  if (!resolved) {
    return jsonResponse({ error: "Unable to resolve AAC audio stream", attempts }, 502, {
      "Cache-Control": "no-store",
    });
  }

  if (mode === "meta") {
    return jsonResponse({
      id: videoId,
      source: resolved.source,
      mimeType: resolved.mimeType,
      codec: resolved.codec || "mp4a.40.2",
      itag: resolved.itag || 0,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec,
    });
  }

  const rangeHeader = request.headers.get("Range");
  const CHUNK = 8 * 1024 * 1024;

  let upstreamRange = rangeHeader;
  const m = rangeHeader && rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
  if (m) {
    const start = Number(m[1]);
    const end = m[2] === "" ? Infinity : Number(m[2]);
    if (end - start + 1 > CHUNK) upstreamRange = `bytes=${start}-${start + CHUNK - 1}`;
  }

  const fetchStream = async (r, range) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      return await fetch(r.url, {
        headers: {
          "User-Agent": r.ua,
          Accept: "*/*",
          ...(range ? { Range: range } : {}),
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };
  const isBad = (u) => !u || [403, 404, 410, 429].includes(u.status) || u.status >= 500;

  let activeResolved = resolved;
  let upstream = null;
  let lastError = "Upstream stream unavailable";
  const note = (u, err) => {
    lastError = u
      ? `Upstream HTTP ${u.status}`
      : err?.name === "AbortError"
      ? "Upstream stream timed out"
      : "Upstream stream unavailable";
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    const ranges = upstreamRange !== rangeHeader ? [upstreamRange, rangeHeader] : [upstreamRange];
    for (const range of ranges) {
      let u = null;
      try { u = await fetchStream(activeResolved, range); } catch (e) { note(null, e); }
      if (u && !isBad(u)) { upstream = u; break; }
      if (u) { note(u); try { await u.body?.cancel(); } catch {} }
    }
    if (upstream || attempt === 1) break;
    const freshRes = await resolveAudioStream(videoId, preferMode, request.url, cookie, true);
    if (!freshRes.resolved) {
      return jsonResponse(
        {
          error: `Stream refresh failed (${lastError}) ${freshRes.attempts.slice(0, 4).join(" | ")}`,
          attempts: freshRes.attempts,
        },
        502,
        { "Cache-Control": "no-store" }
      );
    }
    activeResolved = freshRes.resolved;
  }

  if (!upstream) {
    return jsonResponse({ error: lastError }, 504, { "Cache-Control": "no-store" });
  }
  if (upstream.status >= 400 && upstream.status !== 416) {
    try { await upstream.body?.cancel(); } catch {}
    return jsonResponse({ error: `Upstream HTTP ${upstream.status}` }, 502, { "Cache-Control": "no-store" });
  }

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set("Content-Type", activeResolved.mimeType || upstream.headers.get("Content-Type") || "audio/mp4");
  outHeaders.set("Accept-Ranges", "bytes");
  outHeaders.set("Cache-Control", "private, max-age=1800");
  outHeaders.set("Vary", "Range");
  outHeaders.set(
    "Access-Control-Expose-Headers",
    "X-Opus-Quality, X-Opus-Source, X-Opus-Itag, X-Opus-Codec, Content-Range, Content-Length"
  );
  outHeaders.set("X-Opus-Quality", activeResolved.qualityLabel);
  if (activeResolved.source) outHeaders.set("X-Opus-Source", activeResolved.source);
  if (activeResolved.itag) outHeaders.set("X-Opus-Itag", String(activeResolved.itag));
  if (activeResolved.codec) outHeaders.set("X-Opus-Codec", activeResolved.codec);

  const contentLength = upstream.headers.get("Content-Length");
  const contentRange = upstream.headers.get("Content-Range");
  if (contentLength) outHeaders.set("Content-Length", contentLength);
  if (contentRange) outHeaders.set("Content-Range", contentRange);

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export async function onRequestHead(context) {
  const resp = await onRequestGet(context);
  return new Response(null, {
    status: resp.status,
    headers: resp.headers,
  });
}
