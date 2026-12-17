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

function scoreFormat(fmt, preferMp4) {
  const mime = (fmt.mimeType || "").toLowerCase();
  if (!mime.startsWith("audio/")) return -1;
  const isMp4 = mime.includes("mp4") || mime.includes("m4a") || mime.includes("mp4a");
  const isOpus = mime.includes("opus") || mime.includes("webm");
  const kbps = (fmt.averageBitrate || fmt.bitrate || 0) / 1000;
  let score = kbps;
  if (preferMp4) {
    if (isMp4) score += 1000;
    else if (isOpus) score -= 500;
  } else {
    if (isOpus) score += 200;
    else if (isMp4) score += 150;
  }
  const track = fmt.audioTrack;
  if (track?.audioIsDefault) score += 300;
  if (track?.displayName && /original/i.test(track.displayName)) score += 250;
  return score;
}

async function probeStreamUrl(streamUrl, ua) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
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

async function resolveWithInnerTube(videoId, preferMp4, cookie, attempts) {
  let authHeaders = {};
  if (cookie) {
    try {
      authHeaders = await buildYtmAuthHeaders(cookie);
    } catch {}
  }

  for (const spec of CLIENTS) {
    try {
      const ctx = { client: spec.buildClient() };
      if (spec.thirdPartyEmbed) {
        ctx.thirdParty = { embedUrl: "https://www.youtube.com/" };
      }
      const headers = {
        "Content-Type": "application/json",
        "User-Agent": spec.ua,
        "X-YouTube-Client-Name": spec.clientId,
        "X-YouTube-Client-Version": spec.clientVer,
        ...(spec.tag === "TVHTML5_EMBED" || spec.tag === "WEB_EMBEDDED" ? authHeaders : {}),
      };
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5200);
      let resp;
      try {
        resp = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
          method: "POST",
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            videoId,
            context: ctx,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
        });
      } finally { clearTimeout(timeout); }
      if (!resp.ok) {
        attempts.push(`${spec.tag}: http_${resp.status}`);
        continue;
      }
      const data = await resp.json();
      const pStatus = data?.playabilityStatus?.status;
      if (pStatus !== "OK") {
        attempts.push(`${spec.tag}: ${pStatus || "NOT_OK"}`);
        continue;
      }

      const adaptive = data?.streamingData?.adaptiveFormats || [];
      let best = null;
      let bestScore = -1;
      for (const f of adaptive) {
        if (!f.url) continue;
        const sc = scoreFormat(f, preferMp4);
        if (sc > bestScore) {
          bestScore = sc;
          best = f;
        }
      }
      if (!best) {
        const prog = data?.streamingData?.formats || [];
        for (const f of prog) {
          if (f.url) {
            best = f;
            break;
          }
        }
      }
      if (!best?.url) {
        attempts.push(`${spec.tag}: no_url`);
        continue;
      }

      const probe = await probeStreamUrl(best.url, spec.ua);
      if (!probe.ok) {
        attempts.push(`${spec.tag}: probe_${probe.status}`);
        continue;
      }

      const cleanMime = (best.mimeType || "audio/mp4").split(";")[0].trim();
      const kbps = Math.round((best.averageBitrate || best.bitrate || 128000) / 1000);
      const codec = cleanMime.includes("mp4") ? "AAC" : cleanMime.includes("webm") ? "Opus" : "Audio";
      attempts.push(`${spec.tag}: ok_${probe.status}`);
      return {
        url: best.url,
        mimeType: cleanMime,
        ua: spec.ua,
        source: spec.tag,
        qualityLabel: `${codec} · ${Math.min(kbps, 320)} kbps`,
        durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
      };
    } catch (e) {
      attempts.push(`${spec.tag}: exc_${e?.message?.slice(0, 24) || "err"}`);
    }
  }
  return null;
}

async function resolveWithPiped(videoId, preferMp4, attempts) {
  for (const base of PIPED_INSTANCES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const resp = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        attempts.push(`piped(${new URL(base).host}): http_${resp.status}`);
        continue;
      }
      const data = await resp.json();
      const streams = (data.audioStreams || []).filter((s) => s.url);
      if (!streams.length) {
        attempts.push(`piped(${new URL(base).host}): empty`);
        continue;
      }
      streams.sort((a, b) => {
        const aMp4 = (a.mimeType || "").includes("mp4") ? 1 : 0;
        const bMp4 = (b.mimeType || "").includes("mp4") ? 1 : 0;
        if (preferMp4 && aMp4 !== bMp4) return bMp4 - aMp4;
        return (b.bitrate || 0) - (a.bitrate || 0);
      });
      const pick = streams[0];
      const probe = await probeStreamUrl(pick.url, WEB_REMIX_UA);
      if (!probe.ok) {
        attempts.push(`piped(${new URL(base).host}): probe_${probe.status}`);
        continue;
      }
      const cleanMime = (pick.mimeType || "audio/mp4").split(";")[0].trim();
      const kbps = Math.round((pick.bitrate || 128000) / 1000);
      attempts.push(`piped(${new URL(base).host}): ok_${probe.status}`);
      return {
        url: pick.url,
        mimeType: cleanMime,
        ua: WEB_REMIX_UA,
        source: "PIPED",
        qualityLabel: `${cleanMime.includes("mp4") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
        durationSec: Number(data.duration) || 0,
      };
    } catch {
      attempts.push(`piped(${new URL(base).host}): err`);
    }
  }
  return null;
}

async function resolveWithInvidious(videoId, preferMp4, attempts) {
  for (const base of INVIDIOUS_INSTANCES) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4500);
      const resp = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!resp.ok) {
        attempts.push(`inv(${new URL(base).host}): http_${resp.status}`);
        continue;
      }
      const data = await resp.json();
      const fmts = (data.adaptiveFormats || []).filter(
        (f) => f.url && String(f.type || "").startsWith("audio/")
      );
      if (!fmts.length) {
        attempts.push(`inv(${new URL(base).host}): empty`);
        continue;
      }
      fmts.sort((a, b) => {
        const aMp4 = String(a.type || "").includes("mp4") ? 1 : 0;
        const bMp4 = String(b.type || "").includes("mp4") ? 1 : 0;
        if (preferMp4 && aMp4 !== bMp4) return bMp4 - aMp4;
        return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
      });
      const pick = fmts[0];
      // Prefer Invidious local proxy URL if direct googlevideo is blocked
      const proxiedUrl = pick.url.startsWith("/") ? `${base}${pick.url}` : `${base}/latest_version?id=${encodeURIComponent(videoId)}&itag=${encodeURIComponent(pick.itag || "140")}&local=true`;
      let finalUrl = pick.url;
      let probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
      if (!probe.ok) {
        finalUrl = proxiedUrl;
        probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
      }
      if (!probe.ok) {
        attempts.push(`inv(${new URL(base).host}): probe_${probe.status}`);
        continue;
      }
      const cleanMime = String(pick.type || "audio/mp4").split(";")[0].trim();
      const kbps = Math.round((Number(pick.bitrate) || 128000) / 1000);
      attempts.push(`inv(${new URL(base).host}): ok_${probe.status}`);
      return {
        url: finalUrl,
        mimeType: cleanMime,
        ua: WEB_REMIX_UA,
        source: "INVIDIOUS",
        qualityLabel: `${cleanMime.includes("mp4") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
        durationSec: Number(data.lengthSeconds) || 0,
      };
    } catch {
      attempts.push(`inv(${new URL(base).host}): err`);
    }
  }
  return null;
}

async function resolveAudioStream(videoId, preferMp4, requestUrl, cookie = "", bypassCache = false) {
  const cache = caches.default;
  const cacheKey = new Request(
    `${new URL(requestUrl).origin}/__opus_stream_v2/${videoId}?mp4=${preferMp4 ? "1" : "0"}`
  );
  if (!bypassCache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      try {
        const parsed = await cached.json();
        return { resolved: parsed, attempts: [`cache:${parsed.source || "hit"}`] };
      } catch {}
    }
  }

  const attempts = [];
  let resolved = await resolveWithInnerTube(videoId, preferMp4, cookie, attempts);
  if (!resolved) {
    resolved = await resolveWithPiped(videoId, preferMp4, attempts);
  }
  if (!resolved) {
    resolved = await resolveWithInvidious(videoId, preferMp4, attempts);
  }
  if (resolved) {
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(resolved), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=300",
        },
      })
    );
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
  const upstreamHeaders = {
    "User-Agent": resolved.ua,
    Accept: "*/*",
  };
  if (rangeHeader) {
    upstreamHeaders.Range = rangeHeader;
  }

  let activeResolved = resolved;
  const fetchStream = async (target, headers) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      return await fetch(target, { headers, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  };
  let upstream;
  try {
    upstream = await fetchStream(activeResolved.url, upstreamHeaders);
  } catch (error) {
    return jsonResponse({ error: error?.name === "AbortError" ? "Upstream stream timed out" : "Upstream stream unavailable" }, 504, {
      "Cache-Control": "no-store",
    });
  }
  if (upstream.status === 403 || upstream.status === 410) {
    try {
      await upstream.body?.cancel();
    } catch {}
    const freshRes = await resolveAudioStream(videoId, preferMp4, request.url, cookie, true);
    if (!freshRes.resolved) {
      return jsonResponse({ error: "Stream refresh failed", attempts: freshRes.attempts }, 502, {
        "Cache-Control": "no-store",
      });
    }
    activeResolved = freshRes.resolved;
    try {
      upstream = await fetchStream(activeResolved.url, {
        "User-Agent": activeResolved.ua,
        Accept: "*/*",
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      });
    } catch {
      return jsonResponse({ error: "Refreshed stream timed out" }, 504, { "Cache-Control": "no-store" });
    }
  }

  if (upstream.status >= 400) {
    try {
      await upstream.body?.cancel();
    } catch {}
    return jsonResponse({ error: `Upstream HTTP ${upstream.status}` }, 502, {
      "Cache-Control": "no-store",
    });
  }

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set("Content-Type", activeResolved.mimeType || upstream.headers.get("Content-Type") || "audio/mp4");
  outHeaders.set("Accept-Ranges", "bytes");
  outHeaders.set("Cache-Control", "private, max-age=1800");
  outHeaders.set("Vary", "Range");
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
