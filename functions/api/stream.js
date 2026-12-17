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
// Priority: ANDROID_VR (no PO-token needed) -> TVHTML5_EMBED -> IOS -> Piped -> Invidious.
// Every candidate stream URL is probed with Range: bytes=0-1 before caching/returning,
// so HTTP 403 datacenter-blocked URLs are immediately rejected instead of causing skip loops.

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

function scoreFormat(fmt, preferMp4, pinItag) {
  const mime = (fmt.mimeType || "").toLowerCase();
  if (!mime.startsWith("audio/")) return -1;
  const isMp4 = mime.includes("mp4") || mime.includes("m4a") || mime.includes("mp4a");
  const isOpus = mime.includes("opus") || mime.includes("webm");
  // Safari/iOS <audio> cannot reliably decode WebM/Opus: it "plays" with no sound or errors out.
  // When MP4 is requested, never fall back to WebM; let the next client/provider try instead.
  if (preferMp4 && !isMp4) return -1;
  const kbps = (fmt.averageBitrate || fmt.bitrate || 0) / 1000;
  let score = kbps;
  if (preferMp4) score += 1000;
  else if (isOpus) score += 200;
  else if (isMp4) score += 150;
  const track = fmt.audioTrack;
  if (track?.audioIsDefault) score += 300;
  if (track?.displayName && /original/i.test(track.displayName)) score += 250;
  // Keep the same encoding when a URL is refreshed mid-playback so byte ranges stay consistent.
  if (pinItag && fmt.itag === pinItag) score += 5000;
  return score;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves with the first non-null result; null once every task has finished empty-handed.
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
    try {
      await resp.body?.cancel();
    } catch {}
    return { ok, status };
  } catch (e) {
    return { ok: false, status: e?.name === "AbortError" ? "timeout" : "err" };
  }
}

async function resolveWithClient(spec, videoId, preferMp4, authHeaders, attempts, pinItag) {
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
    for (const f of data?.streamingData?.adaptiveFormats || []) {
      if (!f.url) continue;
      const sc = scoreFormat(f, preferMp4, pinItag);
      if (sc > bestScore) { bestScore = sc; best = f; }
    }
    if (!best?.url) {
      attempts.push(`${spec.tag}: no_${preferMp4 ? "mp4_" : ""}audio_url`);
      return null;
    }

    const probe = await probeStreamUrl(best.url, spec.ua);
    if (!probe.ok) {
      attempts.push(`${spec.tag}: probe_${probe.status}`);
      return null;
    }

    const cleanMime = (best.mimeType || "audio/mp4").split(";")[0].trim();
    const kbps = Math.round((best.averageBitrate || best.bitrate || 128000) / 1000);
    const codec = cleanMime.includes("mp4") ? "AAC" : cleanMime.includes("webm") ? "Opus" : "Audio";
    attempts.push(`${spec.tag}: ok_${probe.status}`);
    return {
      url: best.url,
      mimeType: cleanMime,
      itag: best.itag || 0,
      ua: spec.ua,
      source: spec.tag,
      qualityLabel: `${codec} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
    };
  } catch (e) {
    attempts.push(`${spec.tag}: ${e?.name === "AbortError" ? "timeout" : "exc"}`);
    return null;
  }
}

// All InnerTube clients race in parallel (lightly staggered) instead of running one after another.
async function resolveWithInnerTube(videoId, preferMp4, cookie, attempts, pinItag) {
  let authHeaders = {};
  if (cookie) {
    try { authHeaders = await buildYtmAuthHeaders(cookie); } catch {}
  }
  return raceFirst(
    CLIENTS.map(async (spec, i) => {
      if (i > 0) await sleep(i * 300);
      return resolveWithClient(spec, videoId, preferMp4, authHeaders, attempts, pinItag);
    })
  );
}

async function tryPiped(base, videoId, preferMp4, attempts) {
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
    let streams = (data.audioStreams || []).filter((s) => s.url);
    if (preferMp4) streams = streams.filter((s) => (s.mimeType || "").includes("mp4"));
    if (!streams.length) { attempts.push(`piped(${host}): empty`); return null; }
    streams.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
    const pick = streams[0];
    const probe = await probeStreamUrl(pick.url, WEB_REMIX_UA);
    if (!probe.ok) { attempts.push(`piped(${host}): probe_${probe.status}`); return null; }
    const cleanMime = (pick.mimeType || "audio/mp4").split(";")[0].trim();
    const kbps = Math.round((pick.bitrate || 128000) / 1000);
    attempts.push(`piped(${host}): ok_${probe.status}`);
    return {
      url: pick.url,
      mimeType: cleanMime,
      itag: pick.itag || 0,
      ua: WEB_REMIX_UA,
      source: "PIPED",
      qualityLabel: `${cleanMime.includes("mp4") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.duration) || 0,
    };
  } catch {
    attempts.push(`piped(${host}): err`);
    return null;
  }
}

async function tryInvidious(base, videoId, preferMp4, attempts) {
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
    let fmts = (data.adaptiveFormats || []).filter(
      (f) => f.url && String(f.type || "").startsWith("audio/")
    );
    if (preferMp4) fmts = fmts.filter((f) => String(f.type || "").includes("mp4"));
    if (!fmts.length) { attempts.push(`inv(${host}): empty`); return null; }
    fmts.sort((a, b) => (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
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
    const kbps = Math.round((Number(pick.bitrate) || 128000) / 1000);
    attempts.push(`inv(${host}): ok_${probe.status}`);
    return {
      url: finalUrl,
      mimeType: cleanMime,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "INVIDIOUS",
      qualityLabel: `${cleanMime.includes("mp4") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.lengthSeconds) || 0,
    };
  } catch {
    attempts.push(`inv(${host}): err`);
    return null;
  }
}

// Third-party fallbacks are all raced together; first verified stream wins.
function resolveWithFallbacks(videoId, preferMp4, attempts) {
  return raceFirst([
    ...PIPED_INSTANCES.map((b) => tryPiped(b, videoId, preferMp4, attempts)),
    ...INVIDIOUS_INSTANCES.map((b) => tryInvidious(b, videoId, preferMp4, attempts)),
  ]);
}

// Safari fires several Range requests at once for one track. Share a single resolve between them
// instead of letting each one hit YouTube separately (this was a major source of long buffering).
const INFLIGHT = new Map();
const STREAM_CACHE_SECONDS = 1500;

async function resolveAudioStream(videoId, preferMp4, requestUrl, cookie = "", bypassCache = false) {
  const key = `${videoId}|${preferMp4 ? 1 : 0}|${bypassCache ? 1 : 0}`;
  const existing = INFLIGHT.get(key);
  if (existing) return existing;
  const job = doResolve(videoId, preferMp4, requestUrl, cookie, bypassCache).finally(() => {
    INFLIGHT.delete(key);
  });
  INFLIGHT.set(key, job);
  return job;
}

async function doResolve(videoId, preferMp4, requestUrl, cookie, bypassCache) {
  const cache = caches.default;
  const cacheKey = new Request(
    `${new URL(requestUrl).origin}/__opus_stream_v3/${videoId}?mp4=${preferMp4 ? "1" : "0"}`
  );
  let pinItag = 0;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const parsed = await cached.json();
      if (!bypassCache) return { resolved: parsed, attempts: [`cache:${parsed.source || "hit"}`] };
      pinItag = parsed.itag || 0;
    }
  } catch {}

  const attempts = [];
  let resolved = await resolveWithInnerTube(videoId, preferMp4, cookie, attempts, pinItag);
  if (!resolved) resolved = await resolveWithFallbacks(videoId, preferMp4, attempts);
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

// POST /api/stream lets the client pre-warm a verified stream URL using its X-YTM-Cookie header
export async function onRequestPost({ request }) {
  const body = await request.json().catch(() => ({}));
  const videoId = (body.id || "").trim();
  const preferMp4 = body.prefer !== "webm";
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }
  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMp4,
    request.url,
    cookie,
    Boolean(body.refresh)
  );
  if (!resolved) {
    return jsonResponse({ ok: false, error: "Unable to resolve audio stream", attempts }, 502, {
      "Cache-Control": "no-store",
    });
  }
  return jsonResponse(
    {
      ok: true,
      id: videoId,
      source: resolved.source,
      mimeType: resolved.mimeType,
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
  const preferMp4 = url.searchParams.get("prefer") !== "webm";
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }

  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMp4,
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
        qualityLabel: resolved?.qualityLabel || null,
        attempts,
      },
      resolved ? 200 : 502,
      { "Cache-Control": "no-store" }
    );
  }

  if (!resolved) {
    return jsonResponse({ error: "Unable to resolve audio stream", attempts }, 502, {
      "Cache-Control": "no-store",
    });
  }

  if (mode === "meta") {
    return jsonResponse({
      id: videoId,
      source: resolved.source,
      mimeType: resolved.mimeType,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec,
    });
  }

  const rangeHeader = request.headers.get("Range");
  const CHUNK = 8 * 1024 * 1024;

  // googlevideo throttles or rejects very large/open-ended ranges ("bytes=0-"). Ask for bounded
  // chunks and answer with a correct 206 so Safari simply requests the next chunk as it needs it.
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
    lastError = u ? `Upstream HTTP ${u.status}` : err?.name === "AbortError" ? "Upstream stream timed out" : "Upstream stream unavailable";
  };
  // Order: bounded chunk -> client's original range on the same URL -> re-resolve and retry both.
  for (let attempt = 0; attempt < 2; attempt++) {
    const ranges = upstreamRange !== rangeHeader ? [upstreamRange, rangeHeader] : [upstreamRange];
    for (const range of ranges) {
      let u = null;
      try { u = await fetchStream(activeResolved, range); } catch (e) { note(null, e); }
      if (u && !isBad(u)) { upstream = u; break; }
      if (u) { note(u); try { await u.body?.cancel(); } catch {} }
    }
    if (upstream || attempt === 1) break;
    const freshRes = await resolveAudioStream(videoId, preferMp4, request.url, cookie, true);
    if (!freshRes.resolved) {
      return jsonResponse({ error: `Stream refresh failed (${lastError}) ${freshRes.attempts.slice(0, 4).join(" | ")}`, attempts: freshRes.attempts }, 502, {
        "Cache-Control": "no-store",
      });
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
  // Keep this as-is: iOS Safari/AVFoundation rejects media (MEDIA_ERR_SRC_NOT_SUPPORTED) when this is no-cache/no-store.
  outHeaders.set("Cache-Control", "private, max-age=1800");
  outHeaders.set("Vary", "Range");
  outHeaders.set("Access-Control-Expose-Headers", "X-Opus-Quality, X-Opus-Source, Content-Range, Content-Length");
  outHeaders.set("X-Opus-Quality", activeResolved.qualityLabel);
  if (activeResolved.source) outHeaders.set("X-Opus-Source", activeResolved.source);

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
