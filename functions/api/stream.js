import { CORS_HEADERS, IOS_UA, VR_UA, TV_UA, jsonResponse } from "./_innertube.js";

// Multi-client zero-cost audio extractor + full HTTP Range (206 Partial Content) proxy.
// Designed specifically for iOS Safari background & lock-screen <audio> playback:
// prefers audio/mp4 (AAC) which iOS hardware-decodes natively while locked.

const CLIENTS = [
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
];

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://api.piped.private.coffee",
  "https://pipedapi.darkness.services",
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

async function resolveWithInnerTube(videoId, preferMp4) {
  for (const spec of CLIENTS) {
    try {
      const ctx = { client: spec.buildClient() };
      if (spec.thirdPartyEmbed) {
        ctx.thirdParty = { embedUrl: "https://www.youtube.com/" };
      }
      const resp = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": spec.ua,
          "X-YouTube-Client-Name": spec.clientId,
          "X-YouTube-Client-Version": spec.clientVer,
        },
        body: JSON.stringify({
          videoId,
          context: ctx,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data?.playabilityStatus?.status !== "OK") continue;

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
      if (!best?.url) continue;

      const cleanMime = (best.mimeType || "audio/mp4").split(";")[0].trim();
      const kbps = Math.round((best.averageBitrate || best.bitrate || 128000) / 1000);
      const codec = cleanMime.includes("mp4") ? "AAC" : cleanMime.includes("webm") ? "Opus" : "Audio";
      return {
        url: best.url,
        mimeType: cleanMime,
        ua: spec.ua,
        qualityLabel: `${codec} · ${Math.min(kbps, 320)} kbps`,
        durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
      };
    } catch {
      // Try next client
    }
  }
  return null;
}

async function resolveWithPiped(videoId, preferMp4) {
  for (const base of PIPED_INSTANCES) {
    try {
      const resp = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const streams = (data.audioStreams || []).filter((s) => s.url);
      if (!streams.length) continue;
      streams.sort((a, b) => {
        const aMp4 = (a.mimeType || "").includes("mp4") ? 1 : 0;
        const bMp4 = (b.mimeType || "").includes("mp4") ? 1 : 0;
        if (preferMp4 && aMp4 !== bMp4) return bMp4 - aMp4;
        return (b.bitrate || 0) - (a.bitrate || 0);
      });
      const pick = streams[0];
      const cleanMime = (pick.mimeType || "audio/mp4").split(";")[0].trim();
      const kbps = Math.round((pick.bitrate || 128000) / 1000);
      return {
        url: pick.url,
        mimeType: cleanMime,
        ua: IOS_UA,
        qualityLabel: `${cleanMime.includes("mp4") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
        durationSec: Number(data.duration) || 0,
      };
    } catch {
      // Try next Piped instance
    }
  }
  return null;
}

async function resolveAudioStream(videoId, preferMp4, requestUrl) {
  const cache = caches.default;
  const cacheKey = new Request(
    `${new URL(requestUrl).origin}/__opus_stream_meta/${videoId}?mp4=${preferMp4 ? "1" : "0"}`
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      return await cached.json();
    } catch {
      // Cache corrupt, re-resolve
    }
  }

  let resolved = await resolveWithInnerTube(videoId, preferMp4);
  if (!resolved) {
    resolved = await resolveWithPiped(videoId, preferMp4);
  }
  if (resolved) {
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(resolved), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=1800",
        },
      })
    );
  }
  return resolved;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get("id") || "").trim();
  const mode = url.searchParams.get("mode") || "audio";
  const preferMp4 = url.searchParams.get("prefer") !== "webm";

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }

  const resolved = await resolveAudioStream(videoId, preferMp4, request.url);
  if (!resolved) {
    return jsonResponse({ error: "Unable to resolve audio stream" }, 502);
  }

  if (mode === "meta") {
    return jsonResponse({
      id: videoId,
      mimeType: resolved.mimeType,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec,
    });
  }

  // Forward HTTP Range header (iOS Safari ALWAYS probes with Range: bytes=0-1 first!)
  const rangeHeader = request.headers.get("Range");
  const upstreamHeaders = {
    "User-Agent": resolved.ua,
    Accept: "*/*",
  };
  if (rangeHeader) {
    upstreamHeaders.Range = rangeHeader;
  }

  let upstream = await fetch(resolved.url, { headers: upstreamHeaders });
  // If cached googlevideo URL expired (403/410), purge cache and re-resolve once
  if (upstream.status === 403 || upstream.status === 410) {
    const cacheKey = new Request(
      `${url.origin}/__opus_stream_meta/${videoId}?mp4=${preferMp4 ? "1" : "0"}`
    );
    await caches.default.delete(cacheKey);
    const fresh = await resolveAudioStream(videoId, preferMp4, request.url);
    if (!fresh) return jsonResponse({ error: "Stream refresh failed" }, 502);
    upstream = await fetch(fresh.url, {
      headers: {
        "User-Agent": fresh.ua,
        Accept: "*/*",
        ...(rangeHeader ? { Range: rangeHeader } : {}),
      },
    });
  }

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set("Content-Type", resolved.mimeType || upstream.headers.get("Content-Type") || "audio/mp4");
  outHeaders.set("Accept-Ranges", "bytes");
  outHeaders.set("Cache-Control", "no-store");
  outHeaders.set("X-Opus-Quality", resolved.qualityLabel);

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
