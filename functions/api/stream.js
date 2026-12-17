import {
  CORS_HEADERS,
  IOS_UA,
  VR_UA,
  WEB_REMIX_UA,
  buildYtmAuthHeaders,
  jsonResponse,
} from "./_innertube.js";

// Multi-client zero-cost audio extractor + verified HTTP Range proxy
// + Native Apple HLS v7 fMP4 (.m3u8 via ISO-BMFF sidx parsing + unique 200 OK segment URLs).
// Late-2026 InnerTube client order (matching yt-dlp 2026.10+):
//   VISIONOS (token-free, full-length) -> TV_SAMSUNG -> WEB_EMBEDDED (Safari UA) -> ANDROID_VR -> IOS -> Piped -> Invidious.

const VISIONOS_UA =
  "com.google.ios.youtube/1.02 (RealityDevice14,1; U; CPU OS 26_5 like Mac OS X)";
const TV_SAMSUNG_UA =
  "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36";
const SAFARI_MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

const CLIENTS = [
  {
    tag: "VISIONOS",
    ua: VISIONOS_UA,
    clientId: "101",
    clientVer: "1.02",
    buildClient: () => ({
      clientName: "VISIONOS",
      clientVersion: "1.02",
      deviceMake: "Apple",
      deviceModel: "RealityDevice14,1",
      osName: "visionOS",
      osVersion: "26.5.23O471",
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "TV_SAMSUNG",
    ua: TV_SAMSUNG_UA,
    clientId: "7",
    clientVer: "5.20260707",
    sendAuth: true,
    buildClient: () => ({
      clientName: "TVHTML5",
      clientVersion: "5.20260707",
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "WEB_EMBEDDED",
    ua: SAFARI_MAC_UA,
    clientId: "56",
    clientVer: "1.20260708.01.00",
    thirdPartyEmbed: true,
    sendAuth: true,
    buildClient: () => ({
      clientName: "WEB_EMBEDDED_PLAYER",
      clientVersion: "1.20260708.01.00",
      hl: "en",
      gl: "US",
    }),
  },
  {
    tag: "ANDROID_VR",
    ua: VR_UA,
    clientId: "28",
    clientVer: "1.71.26",
    buildClient: () => ({
      clientName: "ANDROID_VR",
      clientVersion: "1.71.26",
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
  if (channels > 2) return false;
  if (UNSUPPORTED_CODEC_RE.test(mime) || UNSUPPORTED_CODEC_RE.test(codec)) return false;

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
    if (!isSafariCompatibleAac(mime, itag, channels)) return -1;
  }

  const kbps = (fmt.averageBitrate || fmt.bitrate || 0) / 1000;
  let score = kbps;

  if (preferMp4) {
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

function parseRangeObj(r) {
  if (!r) return null;
  if (typeof r === "string") {
    const m = r.match(/^(\d+)-(\d+)$/);
    return m ? { start: Number(m[1]), end: Number(m[2]) } : null;
  }
  const start = Number(r.start);
  const end = Number(r.end);
  if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
    return { start, end };
  }
  return null;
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
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const resp = await fetch(streamUrl, {
      headers: {
        "User-Agent": ua || VISIONOS_UA,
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
      ...(spec.sendAuth ? authHeaders : {}),
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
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

    const hlsManifestUrl = data?.streamingData?.hlsManifestUrl || null;
    let best = null;
    let bestScore = -1;
    if (preferMode === "prog") {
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
      // If no adaptive audio URL (e.g. formats-only client), fall back to progressive MP4 with AAC
      if (!best) {
        const progFormats = (data?.streamingData?.formats || []).filter(
          (f) => f.url && String(f.mimeType || "").toLowerCase().includes("mp4")
        );
        best = progFormats.find((f) => Number(f.itag) === 18) || progFormats[0] || null;
      }
    }

    if (!best?.url && !hlsManifestUrl) {
      attempts.push(`${spec.tag}: no_${preferMode}_audio`);
      return null;
    }

    if (best?.url) {
      const probe = await probeStreamUrl(best.url, spec.ua);
      if (probe.ok) {
        const cleanMime = (best.mimeType || "audio/mp4").split(";")[0].trim();
        const codec = extractCodec(best.mimeType) || "mp4a.40.2";
        const kbps = Math.round((best.averageBitrate || best.bitrate || 128000) / 1000);
        const labelCodec = codec.startsWith("mp4a")
          ? `AAC · ${Math.min(kbps, 320)} kbps`
          : `Opus · ${Math.min(kbps, 320)} kbps`;
        attempts.push(`${spec.tag}: ok_${probe.status}(itag${best.itag || 0}/${codec})`);
        return {
          url: best.url,
          hlsManifestUrl,
          mimeType: cleanMime,
          codec,
          itag: Number(best.itag) || 0,
          ua: spec.ua,
          source: spec.tag,
          qualityLabel: labelCodec,
          durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
          initRange: parseRangeObj(best.initRange),
          indexRange: parseRangeObj(best.indexRange),
        };
      }
      attempts.push(`${spec.tag}: probe_${probe.status}`);
      if (!hlsManifestUrl) return null;
    }

    // Native Apple HLS manifest fallback (e.g. VISIONOS hlsManifestUrl)
    if (hlsManifestUrl) {
      attempts.push(`${spec.tag}: hls_manifest`);
      return {
        url: null,
        hlsManifestUrl,
        mimeType: "application/vnd.apple.mpegurl",
        codec: "mp4a.40.2",
        itag: 140,
        ua: spec.ua,
        source: `${spec.tag}_HLS`,
        qualityLabel: "AAC · HLS",
        durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
        initRange: null,
        indexRange: null,
      };
    }
    return null;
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
      if (i > 0) await sleep(i * 250);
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
      hlsManifestUrl: data.hls || null,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "PIPED",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.duration) || 0,
      initRange: Number.isFinite(pick.initStart) && Number.isFinite(pick.initEnd)
        ? { start: pick.initStart, end: pick.initEnd } : null,
      indexRange: Number.isFinite(pick.indexStart) && Number.isFinite(pick.indexEnd)
        ? { start: pick.indexStart, end: pick.indexEnd } : null,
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
      hlsManifestUrl: data.hlsUrl || null,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "INVIDIOUS",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} · ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.lengthSeconds) || 0,
      initRange: parseRangeObj(pick.init),
      indexRange: parseRangeObj(pick.index),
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

// ISO/IEC 14496-12 §8.16.3 Segment Index Box (sidx) parser for wrapping YouTube DASH fMP4
// (itag 140) into an RFC 8216 Apple HLS v7 VOD playlist with unique 200 OK segment URLs.
export function parseSidxBox(buf, sidxFileOffset) {
  if (!buf || buf.byteLength < 32) return null;
  const dv = new DataView(buf);
  const boxSize = dv.getUint32(0);
  const boxType = String.fromCharCode(dv.getUint8(4), dv.getUint8(5), dv.getUint8(6), dv.getUint8(7));
  if (boxType !== "sidx") return null;
  const version = dv.getUint8(8);
  const timescale = dv.getUint32(16);
  if (!timescale) return null;

  let pos = 20;
  let firstOffset = 0;
  if (version === 0) {
    firstOffset = dv.getUint32(pos + 4);
    pos += 8;
  } else {
    const hi = dv.getUint32(pos + 8);
    const lo = dv.getUint32(pos + 12);
    firstOffset = hi * 4294967296 + lo;
    pos += 16;
  }
  if (pos + 4 > buf.byteLength) return null;
  const refCount = dv.getUint16(pos + 2);
  pos += 4;
  if (!refCount || pos + refCount * 12 > buf.byteLength) return null;

  const segments = [];
  let offset = sidxFileOffset + boxSize + firstOffset;
  for (let i = 0; i < refCount; i++) {
    const w0 = dv.getUint32(pos);
    const w1 = dv.getUint32(pos + 4);
    pos += 12;
    const refType = (w0 >>> 31) & 1;
    const refSize = w0 & 0x7fffffff;
    if (refType !== 0 || refSize <= 0) {
      offset += refSize;
      continue;
    }
    const duration = w1 / timescale;
    if (duration > 0) {
      segments.push({ offset, length: refSize, duration });
    }
    offset += refSize;
  }
  return segments.length ? segments : null;
}

function findSidxInHeader(buf) {
  const dv = new DataView(buf);
  let pos = 0;
  while (pos + 8 <= buf.byteLength) {
    const size = dv.getUint32(pos);
    if (size < 8) break;
    const type = String.fromCharCode(dv.getUint8(pos + 4), dv.getUint8(pos + 5), dv.getUint8(pos + 6), dv.getUint8(pos + 7));
    if (type === "sidx") {
      return {
        initRange: { start: 0, end: pos - 1 },
        indexRange: { start: pos, end: pos + size - 1 },
      };
    }
    pos += size;
  }
  return null;
}

async function fetchRangeBuffer(streamUrl, ua, start, end) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(streamUrl, {
      headers: {
        "User-Agent": ua || VISIONOS_UA,
        Range: `bytes=${start}-${end}`,
        Accept: "*/*",
      },
      signal: ctrl.signal,
    });
    if (r.status !== 206 && r.status !== 200) return null;
    return await r.arrayBuffer();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchUpstreamHlsAudioPlaylist(hlsManifestUrl, ua) {
  if (!hlsManifestUrl) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    let masterResp;
    try {
      masterResp = await fetch(hlsManifestUrl, { headers: { "User-Agent": ua || VISIONOS_UA }, signal: ctrl.signal });
    } finally { clearTimeout(timer); }
    if (!masterResp.ok) return null;
    const masterText = await masterResp.text();
    if (masterText.includes("#EXTINF:")) {
      const segs = (masterText.match(/#EXTINF:/g) || []).length;
      return { m3u8: masterText, segmentCount: segs };
    }
    // Pick highest-bitrate audio-only AAC playlist from master manifest
    const audioMatches = [...masterText.matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*URI="([^"]+)"/g)];
    let targetUri = audioMatches.find((m) => /mp4a|aac|234|233/i.test(m[0]))?.[1] || audioMatches[0]?.[1];
    if (!targetUri) {
      const lines = masterText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      targetUri = lines.find((l) => /^https?:\/\//i.test(l));
    }
    if (!targetUri) return null;
    const plResp = await fetch(targetUri, { headers: { "User-Agent": ua || VISIONOS_UA } });
    if (!plResp.ok) return null;
    const plText = await plResp.text();
    if (!plText.includes("#EXTINF:")) return null;
    const segs = (plText.match(/#EXTINF:/g) || []).length;
    return { m3u8: plText, segmentCount: segs };
  } catch {
    return null;
  }
}

async function buildHlsPlaylist(resolved, videoId, origin) {
  if (resolved.url) {
    let initRange = resolved.initRange;
    let indexRange = resolved.indexRange;
    let sidxBuf = null;

    if (initRange && indexRange && indexRange.end > indexRange.start) {
      sidxBuf = await fetchRangeBuffer(resolved.url, resolved.ua, indexRange.start, indexRange.end);
    } else {
      const headBuf = await fetchRangeBuffer(resolved.url, resolved.ua, 0, 8191);
      if (headBuf) {
        const found = findSidxInHeader(headBuf);
        if (found) {
          initRange = found.initRange;
          indexRange = found.indexRange;
          if (indexRange.end < headBuf.byteLength) {
            sidxBuf = headBuf.slice(indexRange.start, indexRange.end + 1);
          } else {
            sidxBuf = await fetchRangeBuffer(resolved.url, resolved.ua, indexRange.start, indexRange.end);
          }
        }
      }
    }

    if (sidxBuf) {
      const segments = parseSidxBox(sidxBuf, indexRange.start);
      if (segments && segments.length) {
        const maxDur = Math.max(1, Math.ceil(Math.max(...segments.map((s) => s.duration))));
        const baseSegUrl = `${origin}/api/stream?id=${encodeURIComponent(videoId)}&prefer=mp4`;
        const lines = [
          "#EXTM3U",
          "#EXT-X-VERSION:7",
          `#EXT-X-TARGETDURATION:${maxDur}`,
          "#EXT-X-MEDIA-SEQUENCE:0",
          "#EXT-X-PLAYLIST-TYPE:VOD",
          "#EXT-X-INDEPENDENT-SEGMENTS",
          `#EXT-X-MAP:URI="${baseSegUrl}&r=${initRange.start}-${initRange.end}"`,
        ];
        for (const seg of segments) {
          const segEnd = seg.offset + seg.length - 1;
          lines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
          lines.push(`${baseSegUrl}&r=${seg.offset}-${segEnd}`);
        }
        lines.push("#EXT-X-ENDLIST");
        return { m3u8: `${lines.join("\n")}\n`, segmentCount: segments.length };
      }
    }
  }

  // Fallback to native YouTube HLS manifest if provided by VISIONOS / IOS
  if (resolved.hlsManifestUrl) {
    return fetchUpstreamHlsAudioPlaylist(resolved.hlsManifestUrl, resolved.ua);
  }
  return null;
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
    `${new URL(requestUrl).origin}/__opus_stream_v7/${videoId}?prefer=${preferMode}`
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
    return jsonResponse({ ok: false, error: `No AAC stream (${attempts.slice(0, 4).join(", ")})`, attempts }, 502, {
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
  const preferMode = mode === "hls" ? "mp4" : (pRaw === "prog" ? "prog" : pRaw === "webm" ? "webm" : "mp4");
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }

  const bypassCache = mode === "debug" || Boolean(url.searchParams.get("refresh"));
  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMode,
    request.url,
    cookie,
    bypassCache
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
        hasSidx: Boolean(resolved?.initRange && resolved?.indexRange),
        hasHlsManifest: Boolean(resolved?.hlsManifestUrl),
        attempts,
      },
      resolved ? 200 : 502,
      { "Cache-Control": "no-store" }
    );
  }

  if (!resolved) {
    return jsonResponse({ error: `No AAC stream (${attempts.slice(0, 4).join(", ")})`, attempts }, 502, {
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

  // Native Apple HLS v7 fMP4 VOD playlist for iOS Safari <audio>
  if (mode === "hls") {
    const cache = caches.default;
    const hlsCacheKey = new Request(`${url.origin}/__opus_hls_v8/${videoId}`);
    if (!bypassCache) {
      try {
        const cachedHls = await cache.match(hlsCacheKey);
        if (cachedHls) return cachedHls;
      } catch {}
    }

    let hls = await buildHlsPlaylist(resolved, videoId, url.origin);
    if (!hls && !bypassCache) {
      const fresh = await resolveAudioStream(videoId, "mp4", request.url, cookie, true);
      if (fresh.resolved) {
        hls = await buildHlsPlaylist(fresh.resolved, videoId, url.origin);
      }
    }
    if (!hls) {
      return jsonResponse({ error: "HLS index unavailable (non-fragmented MP4)" }, 404, {
        "Cache-Control": "no-store",
        "X-Opus-Hls": "unavailable",
      });
    }

    const hlsHeaders = new Headers(CORS_HEADERS);
    hlsHeaders.set("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
    hlsHeaders.set("Cache-Control", "private, max-age=1200");
    hlsHeaders.set(
      "Access-Control-Expose-Headers",
      "X-Opus-Quality, X-Opus-Source, X-Opus-Itag, X-Opus-Codec, X-Opus-Segments"
    );
    hlsHeaders.set("X-Opus-Quality", resolved.qualityLabel);
    if (resolved.source) hlsHeaders.set("X-Opus-Source", resolved.source);
    if (resolved.itag) hlsHeaders.set("X-Opus-Itag", String(resolved.itag));
    if (resolved.codec) hlsHeaders.set("X-Opus-Codec", resolved.codec);
    hlsHeaders.set("X-Opus-Segments", String(hls.segmentCount));

    const hlsResp = new Response(hls.m3u8, { status: 200, headers: hlsHeaders });
    try {
      await cache.put(hlsCacheKey, hlsResp.clone());
    } catch {}
    return hlsResp;
  }

  if (!resolved.url) {
    return jsonResponse({ error: "Direct MP4 unavailable (use HLS mode)" }, 502, { "Cache-Control": "no-store" });
  }

  const segRangeParam = (url.searchParams.get("r") || "").trim();
  const isHlsSeg = /^\d+-\d+$/.test(segRangeParam);
  const rangeHeader = isHlsSeg ? `bytes=${segRangeParam}` : request.headers.get("Range");
  const CHUNK = 8 * 1024 * 1024;

  // Never rewrite explicit bounded byte ranges; only cap open-ended `bytes=start-` requests to 8 MB chunks.
  let upstreamRange = rangeHeader;
  const m = !isHlsSeg && rangeHeader && rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
  if (m && m[2] === "") {
    const start = Number(m[1]);
    upstreamRange = `bytes=${start}-${start + CHUNK - 1}`;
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
    if (!freshRes.resolved || !freshRes.resolved.url) {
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
  if (!isHlsSeg && contentRange) outHeaders.set("Content-Range", contentRange);

  return new Response(upstream.body, {
    status: isHlsSeg && upstream.status === 206 ? 200 : upstream.status,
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
