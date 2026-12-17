// Shared YouTube Music InnerTube + Auth helpers for Cloudflare Pages Functions (Zero-Cost Edge)

export const IOS_UA =
  "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
export const VR_UA =
  "com.google.android.apps.youtube.vr.oculus/1.71.26 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
export const TV_UA = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";
export const WEB_REMIX_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range, X-YTM-Cookie, X-YT-Token",
};

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS,
  });
  for (const [k, v] of Object.entries(extraHeaders || {})) {
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else if (v !== undefined && v !== null) {
      h.set(k, String(v));
    }
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}

export function upgradeThumbUrl(raw, videoId = "") {
  if (!raw && videoId) {
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
  if (!raw) return "";
  let url = raw.startsWith("//") ? `https:${raw}` : raw;
  if (url.includes("lh3.googleusercontent.com") || url.includes("yt3.ggpht.com")) {
    url = url.replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-l90-rj");
  }
  return url;
}

export function parseDurationToSec(str) {
  if (!str || typeof str !== "string") return 0;
  const parts = str
    .trim()
    .split(":")
    .map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

// Parse SAPISID / __Secure-3PAPISID from a raw Cookie header string
export function extractSapisid(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== "string") return "";
  const names = ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"];
  for (const name of names) {
    const re = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);
    const m = cookieHeader.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return "";
}

// Keep only essential Google/YouTube auth cookies so they fit cleanly in a <4KB HttpOnly session cookie
const ESSENTIAL_YTM_COOKIES = new Set([
  "SAPISID",
  "__Secure-3PAPISID",
  "__Secure-1PAPISID",
  "SID",
  "__Secure-1PSID",
  "__Secure-3PSID",
  "HSID",
  "SSID",
  "APISID",
  "LOGIN_INFO",
  "SIDCC",
  "__Secure-1PSIDCC",
  "__Secure-3PSIDCC",
  "__Secure-1PSIDTS",
  "__Secure-3PSIDTS",
  "VISITOR_INFO1_LIVE",
  "PREF",
]);

export function extractEssentialYtmCookies(rawCookie) {
  if (!rawCookie || typeof rawCookie !== "string") return "";
  const kept = [];
  for (const part of rawCookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (ESSENTIAL_YTM_COOKIES.has(name) && val) {
      kept.push(`${name}=${val}`);
    }
  }
  return kept.join("; ");
}

export function encodeB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeB64Url(b64) {
  try {
    const pad = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

export function getRequestCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  if (!raw) return "";
  const re = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);
  const m = raw.match(re);
  return m?.[1] ? m[1].trim() : "";
}

export function makeSessionCookie(name, value, maxAge = 2592000) {
  if (!value) {
    return `${name}=; Path=/api/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  }
  return `${name}=${value}; Path=/api/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

// Read YouTube auth (Cookie + OAuth Bearer + PO-Token) from either custom headers OR HttpOnly same-origin cookies
// (so iOS Safari <audio src="/api/stream?mode=hls"> automatically authenticates every request!)
export function readAuthFromRequest(request) {
  let ytmCookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!ytmCookie) {
    const raw = getRequestCookie(request, "opus_ytm_auth");
    if (raw) ytmCookie = decodeB64Url(raw);
  }

  let oauth = null;
  const rawOauth = getRequestCookie(request, "opus_yt_oauth");
  if (rawOauth) {
    try { oauth = JSON.parse(decodeB64Url(rawOauth)); } catch {}
  }

  const hdrToken = (request.headers.get("X-YT-Token") || "").trim();
  if (hdrToken && !oauth?.accessToken) {
    oauth = { ...(oauth || {}), accessToken: hdrToken };
  }

  return {
    ytmCookie,
    accessToken: oauth?.accessToken || "",
    refreshToken: oauth?.refreshToken || "",
    clientId: oauth?.clientId || "",
    clientSecret: oauth?.clientSecret || "",
    expiresAt: Number(oauth?.expiresAt) || 0,
    poToken: oauth?.poToken || "",
  };
}

async function sha1Hex(input) {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function buildYtmAuthHeaders(cookieHeader, origin = "https://music.youtube.com") {
  const cleanCookie = (cookieHeader || "").replace(/[\r\n]+/g, " ").trim();
  if (!cleanCookie) return {};
  const sapisid = extractSapisid(cleanCookie);
  if (!sapisid) {
    throw new Error("Missing SAPISID in cookie — please copy the full Cookie header from music.youtube.com");
  }
  const ts = Math.floor(Date.now() / 1000);
  const digest = await sha1Hex(`${ts} ${sapisid} ${origin}`);
  return {
    Cookie: cleanCookie,
    Authorization: `SAPISIDHASH ${ts}_${digest}`,
    Origin: origin,
    Referer: `${origin}/`,
    "X-Origin": origin,
    "X-Goog-AuthUser": "0",
  };
}

export async function ytmPost(endpoint, body, cookieHeader = "") {
  const payload = {
    context: {
      client: {
        clientName: "WEB_REMIX",
        clientVersion: "1.20250303.01.00",
        hl: "en",
        gl: "US",
      },
    },
    ...body,
  };

  const authHeaders = cookieHeader ? await buildYtmAuthHeaders(cookieHeader, "https://music.youtube.com") : {};

  const resp = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": WEB_REMIX_UA,
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
      "X-YouTube-Client-Name": "67",
      "X-YouTube-Client-Version": "1.20250303.01.00",
      ...authHeaders,
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw new Error(`YTM ${endpoint} HTTP ${resp.status}`);
  return resp.json();
}

export function extractTracksFromYtm(root, limit = 30) {
  const seen = new Set();
  const out = [];

  function walk(node) {
    if (!node || typeof node !== "object" || out.length >= limit) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const r = node.musicResponsiveListItemRenderer || node.musicTwoRowItemRenderer;
    if (r) {
      const vid =
        r.playlistItemData?.videoId ||
        r.navigationEndpoint?.watchEndpoint?.videoId ||
        r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint?.watchEndpoint?.videoId;

      if (vid && !seen.has(vid)) {
        let title = "";
        let artist = "";
        let durationStr = "";

        if (r.flexColumns) {
          const cols = r.flexColumns.map(
            (c) =>
              c.musicResponsiveListItemFlexColumnRenderer?.text?.runs
                ?.map((x) => x.text)
                .join("") || ""
          );
          title = (cols[0] || "").trim();
          const metaRuns =
            r.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
          const cleanParts = metaRuns
            .map((x) => (x.text || "").trim())
            .filter((t) => t && t !== "•" && t !== "·" && !/^(Song|Video|Episode)$/i.test(t));

          for (const part of cleanParts) {
            if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(part)) {
              durationStr = part;
            } else if (!artist && !/plays|views/i.test(part)) {
              artist = part;
            }
          }
          if (!durationStr && r.fixedColumns?.[0]) {
            durationStr =
              r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer?.text?.runs
                ?.map((x) => x.text)
                .join("")
                .trim() || "";
          }
        } else if (r.title) {
          title = (r.title.runs || []).map((x) => x.text).join("").trim();
          const subRuns = r.subtitle?.runs || [];
          artist =
            subRuns
              .map((x) => (x.text || "").trim())
              .filter((t) => t && t !== "•" && t !== "·" && !/^(Song|Video|Single|Album)$/i.test(t))[0] || "";
        }

        const thumbs =
          r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
          r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
          [];
        const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : "";

        if (title) {
          seen.add(vid);
          out.push({
            id: vid,
            title,
            channel: artist || "Unknown Artist",
            durationStr: durationStr || "",
            durationSec: parseDurationToSec(durationStr),
            thumbnail: upgradeThumbUrl(rawThumb, vid),
          });
        }
      }
    }

    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }

  walk(root);
  return out;
}

export function extractHomeShelves(root) {
  const shelves = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const shelf = node.musicCarouselShelfRenderer || node.musicShelfRenderer;
    if (shelf) {
      const header =
        shelf.header?.musicCarouselShelfBasicHeaderRenderer ||
        shelf.header?.musicShelfRenderer;
      const title =
        (header?.title?.runs || shelf.title?.runs || [])
          .map((r) => r.text)
          .join("")
          .trim() || "";
      const eyebrow =
        (header?.strapline?.runs || [])
          .map((r) => r.text)
          .join("")
          .trim() || "";

      const tracks = extractTracksFromYtm(shelf.contents || [], 18);
      if (tracks.length >= 2) {
        shelves.push({
          title: title || "Recommended for you",
          eyebrow,
          tracks,
        });
      }
      return;
    }

    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }

  walk(root);
  return shelves.slice(0, 8);
}

export function extractPlaylistsFromYtm(root) {
  const seen = new Set();
  const out = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const r = node.musicTwoRowItemRenderer || node.musicResponsiveListItemRenderer;
    if (r) {
      const browseId = r.navigationEndpoint?.browseEndpoint?.browseId || "";
      const playlistId =
        r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer
          ?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
        (browseId.startsWith("VL") ? browseId.slice(2) : "");

      const key = browseId || playlistId;
      if (key && (browseId.startsWith("VL") || browseId === "FEmusic_liked_videos" || playlistId) && !seen.has(key)) {
        let title = "";
        let subtitle = "";
        if (r.title?.runs) {
          title = r.title.runs.map((x) => x.text).join("").trim();
          subtitle = (r.subtitle?.runs || []).map((x) => x.text).join("").trim();
        } else if (r.flexColumns) {
          title =
            r.flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
              ?.map((x) => x.text)
              .join("")
              .trim() || "";
          subtitle =
            r.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
              ?.map((x) => x.text)
              .join("")
              .trim() || "";
        }

        const thumbs =
          r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
          r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
          [];
        const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : "";

        if (title && !/^New playlist$/i.test(title)) {
          seen.add(key);
          out.push({
            browseId: browseId || `VL${playlistId}`,
            playlistId: playlistId || browseId.replace(/^VL/, ""),
            title,
            subtitle,
            thumbnail: upgradeThumbUrl(rawThumb),
          });
        }
      }
    }

    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }

  walk(root);
  return out.slice(0, 60);
}
