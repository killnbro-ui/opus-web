var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// api/_innertube.js
var IOS_UA = "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
var VR_UA = "com.google.android.apps.youtube.vr.oculus/1.71.26 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
var WEB_REMIX_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";
var CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range, X-YTM-Cookie, X-YT-Token"
};
function jsonResponse(data, status = 200, extraHeaders = {}) {
  const h = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...CORS_HEADERS
  });
  for (const [k, v] of Object.entries(extraHeaders || {})) {
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else if (v !== void 0 && v !== null) {
      h.set(k, String(v));
    }
  }
  return new Response(JSON.stringify(data), { status, headers: h });
}
__name(jsonResponse, "jsonResponse");
function upgradeThumbUrl(raw, videoId = "") {
  if (!raw && videoId) {
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }
  if (!raw) return "";
  let url2 = raw.startsWith("//") ? `https:${raw}` : raw;
  if (url2.includes("lh3.googleusercontent.com") || url2.includes("yt3.ggpht.com")) {
    url2 = url2.replace(/=w\d+-h\d+[^&]*/i, "=w544-h544-l90-rj");
  }
  return url2;
}
__name(upgradeThumbUrl, "upgradeThumbUrl");
function parseDurationToSec(str) {
  if (!str || typeof str !== "string") return 0;
  const parts = str.trim().split(":").map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0;
  return parts.reduce((acc, v) => acc * 60 + v, 0);
}
__name(parseDurationToSec, "parseDurationToSec");
function extractSapisid(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== "string") return "";
  const names = ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"];
  for (const name of names) {
    const re = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);
    const m = cookieHeader.match(re);
    if (m?.[1]) return m[1].trim();
  }
  return "";
}
__name(extractSapisid, "extractSapisid");
var ESSENTIAL_YTM_COOKIES = /* @__PURE__ */ new Set([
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
  "PREF"
]);
function extractEssentialYtmCookies(rawCookie) {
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
__name(extractEssentialYtmCookies, "extractEssentialYtmCookies");
function encodeB64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
__name(encodeB64Url, "encodeB64Url");
function decodeB64Url(b64) {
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
__name(decodeB64Url, "decodeB64Url");
function getRequestCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  if (!raw) return "";
  const re = new RegExp(`(?:^|;\\s*)${name}=([^;\\s]+)`);
  const m = raw.match(re);
  return m?.[1] ? m[1].trim() : "";
}
__name(getRequestCookie, "getRequestCookie");
function makeSessionCookie(name, value, maxAge = 2592e3) {
  if (!value) {
    return `${name}=; Path=/api/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
  }
  return `${name}=${value}; Path=/api/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}
__name(makeSessionCookie, "makeSessionCookie");
function readAuthFromRequest(request) {
  let ytmCookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!ytmCookie) {
    const raw = getRequestCookie(request, "opus_ytm_auth");
    if (raw) ytmCookie = decodeB64Url(raw);
  }
  let oauth = null;
  const rawOauth = getRequestCookie(request, "opus_yt_oauth");
  if (rawOauth) {
    try {
      oauth = JSON.parse(decodeB64Url(rawOauth));
    } catch {
    }
  }
  const hdrToken = (request.headers.get("X-YT-Token") || "").trim();
  if (hdrToken && !oauth?.accessToken) {
    oauth = { ...oauth || {}, accessToken: hdrToken };
  }
  return {
    ytmCookie,
    accessToken: oauth?.accessToken || "",
    refreshToken: oauth?.refreshToken || "",
    clientId: oauth?.clientId || "",
    clientSecret: oauth?.clientSecret || "",
    expiresAt: Number(oauth?.expiresAt) || 0,
    poToken: oauth?.poToken || ""
  };
}
__name(readAuthFromRequest, "readAuthFromRequest");
async function sha1Hex(input) {
  const data = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha1Hex, "sha1Hex");
async function buildYtmAuthHeaders(cookieHeader, origin = "https://music.youtube.com") {
  const cleanCookie = (cookieHeader || "").replace(/[\r\n]+/g, " ").trim();
  if (!cleanCookie) return {};
  const sapisid = extractSapisid(cleanCookie);
  if (!sapisid) {
    throw new Error("Missing SAPISID in cookie \u2014 please copy the full Cookie header from music.youtube.com");
  }
  const ts = Math.floor(Date.now() / 1e3);
  const digest = await sha1Hex(`${ts} ${sapisid} ${origin}`);
  return {
    Cookie: cleanCookie,
    Authorization: `SAPISIDHASH ${ts}_${digest}`,
    Origin: origin,
    Referer: `${origin}/`,
    "X-Origin": origin,
    "X-Goog-AuthUser": "0"
  };
}
__name(buildYtmAuthHeaders, "buildYtmAuthHeaders");
async function ytmPost(endpoint, body, cookieHeader = "") {
  const payload = {
    context: {
      client: {
        clientName: "WEB_REMIX",
        clientVersion: "1.20250303.01.00",
        hl: "en",
        gl: "US"
      }
    },
    ...body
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
      ...authHeaders
    },
    body: JSON.stringify(payload)
  });
  if (!resp.ok) throw new Error(`YTM ${endpoint} HTTP ${resp.status}`);
  return resp.json();
}
__name(ytmPost, "ytmPost");
function extractTracksFromYtm(root, limit = 30) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  function walk(node) {
    if (!node || typeof node !== "object" || out.length >= limit) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const r = node.musicResponsiveListItemRenderer || node.musicTwoRowItemRenderer;
    if (r) {
      const vid = r.playlistItemData?.videoId || r.navigationEndpoint?.watchEndpoint?.videoId || r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId;
      if (vid && !seen.has(vid)) {
        let title = "";
        let artist = "";
        let durationStr = "";
        if (r.flexColumns) {
          const cols = r.flexColumns.map(
            (c) => c.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x) => x.text).join("") || ""
          );
          title = (cols[0] || "").trim();
          const metaRuns = r.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
          const cleanParts = metaRuns.map((x) => (x.text || "").trim()).filter((t) => t && t !== "\u2022" && t !== "\xB7" && !/^(Song|Video|Episode)$/i.test(t));
          for (const part of cleanParts) {
            if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(part)) {
              durationStr = part;
            } else if (!artist && !/plays|views/i.test(part)) {
              artist = part;
            }
          }
          if (!durationStr && r.fixedColumns?.[0]) {
            durationStr = r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer?.text?.runs?.map((x) => x.text).join("").trim() || "";
          }
        } else if (r.title) {
          title = (r.title.runs || []).map((x) => x.text).join("").trim();
          const subRuns = r.subtitle?.runs || [];
          artist = subRuns.map((x) => (x.text || "").trim()).filter((t) => t && t !== "\u2022" && t !== "\xB7" && !/^(Song|Video|Single|Album)$/i.test(t))[0] || "";
        }
        const thumbs = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : "";
        if (title) {
          seen.add(vid);
          out.push({
            id: vid,
            title,
            channel: artist || "Unknown Artist",
            durationStr: durationStr || "",
            durationSec: parseDurationToSec(durationStr),
            thumbnail: upgradeThumbUrl(rawThumb, vid)
          });
        }
      }
    }
    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }
  __name(walk, "walk");
  walk(root);
  return out;
}
__name(extractTracksFromYtm, "extractTracksFromYtm");
function extractHomeShelves(root) {
  const shelves = [];
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const shelf = node.musicCarouselShelfRenderer || node.musicShelfRenderer;
    if (shelf) {
      const header = shelf.header?.musicCarouselShelfBasicHeaderRenderer || shelf.header?.musicShelfRenderer;
      const title = (header?.title?.runs || shelf.title?.runs || []).map((r) => r.text).join("").trim() || "";
      const eyebrow = (header?.strapline?.runs || []).map((r) => r.text).join("").trim() || "";
      const tracks = extractTracksFromYtm(shelf.contents || [], 18);
      if (tracks.length >= 2) {
        shelves.push({
          title: title || "Recommended for you",
          eyebrow,
          tracks
        });
      }
      return;
    }
    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }
  __name(walk, "walk");
  walk(root);
  return shelves.slice(0, 8);
}
__name(extractHomeShelves, "extractHomeShelves");
function extractPlaylistsFromYtm(root) {
  const seen = /* @__PURE__ */ new Set();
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
      const playlistId = r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.playlistId || (browseId.startsWith("VL") ? browseId.slice(2) : "");
      const key = browseId || playlistId;
      if (key && (browseId.startsWith("VL") || browseId === "FEmusic_liked_videos" || playlistId) && !seen.has(key)) {
        let title = "";
        let subtitle = "";
        if (r.title?.runs) {
          title = r.title.runs.map((x) => x.text).join("").trim();
          subtitle = (r.subtitle?.runs || []).map((x) => x.text).join("").trim();
        } else if (r.flexColumns) {
          title = r.flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x) => x.text).join("").trim() || "";
          subtitle = r.flexColumns[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x) => x.text).join("").trim() || "";
        }
        const thumbs = r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails || r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails || [];
        const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : "";
        if (title && !/^New playlist$/i.test(title)) {
          seen.add(key);
          out.push({
            browseId: browseId || `VL${playlistId}`,
            playlistId: playlistId || browseId.replace(/^VL/, ""),
            title,
            subtitle,
            thumbnail: upgradeThumbUrl(rawThumb)
          });
        }
      }
    }
    for (const k of Object.keys(node)) {
      walk(node[k]);
    }
  }
  __name(walk, "walk");
  walk(root);
  return out.slice(0, 60);
}
__name(extractPlaylistsFromYtm, "extractPlaylistsFromYtm");

// api/account.js
async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions, "onRequestOptions");
async function onRequestGet({ request }) {
  const auth = readAuthFromRequest(request);
  return jsonResponse(
    {
      ok: true,
      hasCookieSession: Boolean(auth.ytmCookie),
      hasOAuthToken: Boolean(auth.accessToken),
      hasPoToken: Boolean(auth.poToken)
    },
    200,
    { "Cache-Control": "private, no-store" }
  );
}
__name(onRequestGet, "onRequestGet");
function extractAccountInfo(root) {
  let name = "";
  let handle = "";
  let avatar = "";
  function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const hdr = node.activeAccountHeaderRenderer;
    if (hdr) {
      name = (hdr.accountName?.runs || []).map((r) => r.text).join("").trim() || hdr.accountName?.simpleText || "";
      handle = (hdr.channelHandle?.runs || []).map((r) => r.text).join("").trim() || hdr.channelHandle?.simpleText || (hdr.email?.runs || []).map((r) => r.text).join("").trim() || hdr.email?.simpleText || "";
      const thumbs = hdr.accountPhoto?.thumbnails || [];
      if (thumbs.length) avatar = upgradeThumbUrl(thumbs[thumbs.length - 1].url);
      return;
    }
    for (const k of Object.keys(node)) walk(node[k]);
  }
  __name(walk, "walk");
  walk(root);
  return { name, handle, avatar };
}
__name(extractAccountInfo, "extractAccountInfo");
async function onRequestPost({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    if (body.action === "signout") {
      return jsonResponse(
        { ok: true, signedOut: true },
        200,
        {
          "Cache-Control": "private, no-store",
          "Set-Cookie": [
            makeSessionCookie("opus_ytm_auth", ""),
            makeSessionCookie("opus_yt_oauth", "")
          ]
        }
      );
    }
    if (body.action === "save_token") {
      const accessToken = String(body.accessToken || "").trim();
      const poToken = String(body.poToken || "").trim();
      if (!accessToken && !poToken) {
        return jsonResponse({ ok: false, error: "Provide an OAuth access token or PO-Token" }, 400, {
          "Cache-Control": "private, no-store"
        });
      }
      const payload = encodeB64Url(
        JSON.stringify({
          accessToken,
          refreshToken: String(body.refreshToken || "").trim(),
          clientId: String(body.clientId || "").trim(),
          clientSecret: String(body.clientSecret || "").trim(),
          expiresAt: Number(body.expiresAt) || 0,
          poToken
        })
      );
      return jsonResponse(
        { ok: true, hasOAuthToken: Boolean(accessToken), hasPoToken: Boolean(poToken) },
        200,
        {
          "Cache-Control": "private, no-store",
          "Set-Cookie": makeSessionCookie("opus_yt_oauth", payload)
        }
      );
    }
    const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();
    if (!cookie) {
      return jsonResponse({ ok: false, error: "Cookie is required" }, 400, {
        "Cache-Control": "private, no-store"
      });
    }
    const data = await ytmPost("account/account_menu", {}, cookie);
    const info = extractAccountInfo(data);
    if (!info.name) {
      return jsonResponse(
        {
          ok: false,
          error: "Could not verify YouTube Music session. Make sure you are signed in to music.youtube.com and copied the full Cookie header."
        },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }
    const essential = extractEssentialYtmCookies(cookie) || cookie.slice(0, 3500);
    const encoded = encodeB64Url(essential);
    return jsonResponse(
      {
        ok: true,
        signedIn: true,
        streamAuthSynced: true,
        name: info.name,
        handle: info.handle,
        avatar: info.avatar
      },
      200,
      {
        "Cache-Control": "private, no-store",
        "Set-Cookie": makeSessionCookie("opus_ytm_auth", encoded)
      }
    );
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err.message || "Authentication failed" },
      401,
      { "Cache-Control": "private, no-store" }
    );
  }
}
__name(onRequestPost, "onRequestPost");

// api/home.js
var MOOD_QUERIES = {
  all: "top hits official audio",
  chill: "chill indie late night hits official audio",
  romance: "romantic love songs official audio",
  focus: "lofi chill beats focus official audio",
  workout: "high energy workout hip hop hits official audio",
  bollywood: "latest bollywood hindi hits official audio",
  pop: "trending pop hits official audio",
  rock: "classic rock hits official audio"
};
async function onRequestOptions2() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions2, "onRequestOptions");
async function handleHome(mood, cookie) {
  if (cookie && mood === "all") {
    try {
      const data = await ytmPost("browse", { browseId: "FEmusic_home" }, cookie);
      const shelves = extractHomeShelves(data);
      if (shelves.length > 0) {
        const quickPicks = shelves[0]?.tracks || [];
        const mixes = shelves[1]?.tracks || [];
        return jsonResponse(
          {
            mood,
            personalized: true,
            shelves,
            quickPicks,
            mixes
          },
          200,
          { "Cache-Control": "private, no-store" }
        );
      }
    } catch (err) {
      return jsonResponse(
        {
          mood,
          personalized: false,
          authError: err.message,
          shelves: [],
          quickPicks: [],
          mixes: []
        },
        401,
        { "Cache-Control": "private, no-store" }
      );
    }
  }
  const query = MOOD_QUERIES[mood] || MOOD_QUERIES.all;
  try {
    let tracks = [];
    try {
      const data = await ytmPost(
        "search",
        {
          query,
          params: "EgWKAQIIAWoKEAkQBRAKEAMQBA=="
        },
        cookie
      );
      tracks = extractTracksFromYtm(data, 24);
    } catch {
      const broad = await ytmPost("search", { query }, cookie);
      tracks = extractTracksFromYtm(broad, 24);
    }
    return jsonResponse(
      {
        mood,
        personalized: Boolean(cookie),
        shelves: [],
        quickPicks: tracks.slice(0, 12),
        mixes: tracks.slice(12, 24)
      },
      200,
      { "Cache-Control": cookie ? "private, no-store" : "public, max-age=600" }
    );
  } catch (err) {
    return jsonResponse({ mood, quickPicks: [], mixes: [], error: err.message }, 502);
  }
}
__name(handleHome, "handleHome");
async function onRequestGet2({ request }) {
  const url2 = new URL(request.url);
  const mood = (url2.searchParams.get("mood") || "all").toLowerCase();
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  return handleHome(mood, cookie);
}
__name(onRequestGet2, "onRequestGet");
async function onRequestPost2({ request }) {
  const body = await request.json().catch(() => ({}));
  const mood = (body.mood || "all").toLowerCase();
  const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();
  return handleHome(mood, cookie);
}
__name(onRequestPost2, "onRequestPost");

// api/library.js
async function onRequestOptions3() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions3, "onRequestOptions");
async function onRequestPost3({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const type = (body.type || "playlists").toLowerCase();
    const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();
    if (type === "playlists") {
      if (!cookie) {
        return jsonResponse({ playlists: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store"
        });
      }
      const data = await ytmPost("browse", { browseId: "FEmusic_liked_playlists" }, cookie);
      const playlists = extractPlaylistsFromYtm(data);
      return jsonResponse({ playlists }, 200, { "Cache-Control": "private, no-store" });
    }
    if (type === "liked") {
      if (!cookie) {
        return jsonResponse({ tracks: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store"
        });
      }
      const data = await ytmPost("browse", { browseId: "FEmusic_liked_videos" }, cookie);
      const tracks = extractTracksFromYtm(data, 100);
      return jsonResponse({ tracks }, 200, { "Cache-Control": "private, no-store" });
    }
    if (type === "history") {
      if (!cookie) {
        return jsonResponse({ tracks: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store"
        });
      }
      const data = await ytmPost("browse", { browseId: "FEmusic_history" }, cookie);
      const tracks = extractTracksFromYtm(data, 80);
      return jsonResponse({ tracks }, 200, { "Cache-Control": "private, no-store" });
    }
    if (type === "playlist") {
      let browseId = (body.browseId || "").trim();
      if (!browseId) {
        return jsonResponse({ tracks: [], error: "Missing browseId" }, 400);
      }
      if (!browseId.startsWith("VL") && !browseId.startsWith("FE") && !browseId.startsWith("MPRE")) {
        browseId = `VL${browseId}`;
      }
      const data = await ytmPost("browse", { browseId }, cookie);
      const tracks = extractTracksFromYtm(data, 120);
      return jsonResponse({ tracks }, 200, {
        "Cache-Control": cookie ? "private, no-store" : "public, max-age=300"
      });
    }
    return jsonResponse({ error: "Unsupported library type" }, 400);
  } catch (err) {
    return jsonResponse({ error: err.message || "Library fetch failed" }, 502, {
      "Cache-Control": "private, no-store"
    });
  }
}
__name(onRequestPost3, "onRequestPost");

// api/lyrics.js
var NOISE_RE = /\s*[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?|visualizer|mv)|lyric(?:s)?(?:\s*video)?|audio|hd|4k|hq|full\s*song|explicit|clean|remastered[^)\]]*|feat\.?[^)\]]*|ft\.?[^)\]]*|slowed[^)\]]*|reverb[^)\]]*)[\)\]]/gi;
var LRC_RE = /\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]/g;
var OFFSET_RE = /\[offset:\s*([+-]?\d+)\s*\]/i;
function cleanMeta(rawTitle, rawArtist) {
  let artist = (rawArtist || "").replace(/\s*-\s*Topic/gi, "").replace(/VEVO/gi, "").replace(/Official/gi, "").split(",")[0].split("&")[0].split(/ feat\.| ft\./i)[0].trim();
  let title = (rawTitle || "").replace(NOISE_RE, "").split(" | ")[0].split(" // ")[0].trim();
  const dash = title.indexOf(" - ");
  if (dash > 0) {
    const left = title.slice(0, dash).trim();
    const right = title.slice(dash + 3).trim();
    if (left && right) {
      if (!artist || artist.length > 28 || left.toLowerCase().includes(artist.toLowerCase())) {
        artist = left;
      }
      title = right;
    }
  }
  return { title, artist };
}
__name(cleanMeta, "cleanMeta");
function parseLrc(raw) {
  const out = [];
  let offsetMs = 0;
  for (const line of raw.split(/\r?\n/)) {
    const om = line.match(OFFSET_RE);
    if (om) offsetMs = Number.parseInt(om[1], 10) || 0;
  }
  for (const line of raw.split(/\r?\n/)) {
    const matches = [...line.matchAll(LRC_RE)];
    if (!matches.length) continue;
    const text = line.replace(LRC_RE, "").trim();
    if (!text) continue;
    for (const m of matches) {
      const mins = Number.parseInt(m[1], 10) || 0;
      const secs = Number.parseInt(m[2], 10) || 0;
      const frac = m[3] || "";
      const ms = frac.length === 1 ? Number.parseInt(frac, 10) * 100 : frac.length === 2 ? Number.parseInt(frac, 10) * 10 : frac.length === 3 ? Number.parseInt(frac, 10) : 0;
      const timeMs = Math.max(0, mins * 6e4 + secs * 1e3 + ms - offsetMs);
      out.push({ timeMs, text });
    }
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}
__name(parseLrc, "parseLrc");
async function onRequestOptions4() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions4, "onRequestOptions");
var UA = { "User-Agent": "OpusWeb/1.0 (https://github.com/killnbro-ui/Opus)" };
async function lrclib(path, params, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const resp = await fetch(`https://lrclib.net/api/${path}?${params.toString()}`, {
      headers: UA,
      signal: ctrl.signal
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
__name(lrclib, "lrclib");
function pickBest(items, durationSec) {
  let best = null;
  let bestScore = -1e9;
  for (const it of items) {
    let score = 0;
    if (it.syncedLyrics) score += 1e3;
    else if (it.plainLyrics) score += 200;
    else continue;
    if (durationSec > 10 && it.duration > 10) score -= Math.abs(it.duration - durationSec) * 15;
    if (score > bestScore) {
      bestScore = score;
      best = it;
    }
  }
  return best;
}
__name(pickBest, "pickBest");
function toPayload(best, durationSec) {
  if (!best) return { synced: false, lines: [] };
  if (best.syncedLyrics) return { synced: true, lines: parseLrc(best.syncedLyrics) };
  const plainLines = (best.plainLyrics || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const step = durationSec > 15 ? Math.floor(durationSec * 1e3 / Math.max(plainLines.length, 1)) : 3500;
  return { synced: false, lines: plainLines.map((text, idx) => ({ timeMs: idx * step, text })) };
}
__name(toPayload, "toPayload");
async function onRequestGet3({ request }) {
  const url2 = new URL(request.url);
  const rawTitle = url2.searchParams.get("title") || "";
  const rawArtist = url2.searchParams.get("artist") || "";
  const durationSec = Number.parseInt(url2.searchParams.get("duration") || "0", 10) || 0;
  if (!rawTitle.trim()) return jsonResponse({ synced: false, lines: [] });
  const { title, artist } = cleanMeta(rawTitle, rawArtist);
  const cache = caches.default;
  const cacheKey = new Request(
    `${url2.origin}/__opus_lyrics_v2?t=${encodeURIComponent(title.toLowerCase())}&a=${encodeURIComponent(artist.toLowerCase())}&d=${Math.round(durationSec / 5)}`
  );
  try {
    const hit = await cache.match(cacheKey);
    if (hit) return new Response(hit.body, { status: 200, headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "X-Opus-Cache": "hit" } });
  } catch {
  }
  const save = /* @__PURE__ */ __name(async (payload2, ttl) => {
    try {
      await cache.put(
        cacheKey,
        new Response(JSON.stringify(payload2), {
          headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttl}` }
        })
      );
    } catch {
    }
  }, "save");
  let payload = null;
  if (artist && durationSec > 10) {
    const p = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(durationSec) });
    const exact = await lrclib("get", p, 3500);
    if (exact && (exact.syncedLyrics || exact.plainLyrics)) payload = toPayload(exact, durationSec);
  }
  if (!payload) {
    const structured = new URLSearchParams({ track_name: title });
    if (artist) structured.set("artist_name", artist);
    const jobs = [lrclib("search", structured, 5e3)];
    if (artist) jobs.push(lrclib("search", new URLSearchParams({ q: `${artist} ${title}` }), 5e3));
    const results = (await Promise.all(jobs)).flatMap((r) => Array.isArray(r) ? r : []);
    const best = pickBest(results, durationSec);
    if (best) payload = toPayload(best, durationSec);
    else if (results.length === 0 && jobs.length) {
      return jsonResponse({ synced: false, lines: [] }, 200, { "Cache-Control": "no-store" });
    }
  }
  payload = payload || { synced: false, lines: [] };
  await save(payload, payload.lines.length ? 604800 : 3600);
  return jsonResponse(payload, 200, { "Cache-Control": "public, max-age=3600" });
}
__name(onRequestGet3, "onRequestGet");

// api/next.js
async function onRequestOptions5() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions5, "onRequestOptions");
async function onRequestGet4({ request }) {
  const url2 = new URL(request.url);
  const videoId = (url2.searchParams.get("id") || "").trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ tracks: [] }, 400);
  }
  try {
    let walk = function(node) {
      if (!node || typeof node !== "object" || tracks.length >= 20) return;
      if (Array.isArray(node)) {
        for (const x of node) walk(x);
        return;
      }
      const r = node.playlistPanelVideoRenderer;
      if (r?.videoId && !seen.has(r.videoId)) {
        seen.add(r.videoId);
        const title = (r.title?.runs || []).map((x) => x.text).join("").trim();
        const artist = (r.longBylineText?.runs || r.shortBylineText?.runs || []).map((x) => (x.text || "").trim()).filter((t) => t && t !== "\u2022" && t !== "\xB7")[0] || "Unknown Artist";
        const durStr = (r.lengthText?.runs || []).map((x) => x.text).join("").trim();
        const thumbs = r.thumbnail?.thumbnails || [];
        const rawThumb = thumbs.length ? thumbs[thumbs.length - 1].url : "";
        if (title) {
          tracks.push({
            id: r.videoId,
            title,
            channel: artist,
            durationStr: durStr,
            durationSec: parseDurationToSec(durStr),
            thumbnail: upgradeThumbUrl(rawThumb, r.videoId)
          });
        }
      }
      for (const k of Object.keys(node)) walk(node[k]);
    };
    __name(walk, "walk");
    const data = await ytmPost("next", {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true
    });
    const tracks = [];
    const seen = /* @__PURE__ */ new Set([videoId]);
    walk(data);
    return jsonResponse({ tracks }, 200, { "Cache-Control": "public, max-age=600" });
  } catch (err) {
    return jsonResponse({ tracks: [], error: err.message }, 502);
  }
}
__name(onRequestGet4, "onRequestGet");

// api/oauth.js
var DEVICE_CODE_URL = "https://oauth2.googleapis.com/device/code";
var TOKEN_URL = "https://oauth2.googleapis.com/token";
var SCOPE = "https://www.googleapis.com/auth/youtube";
async function onRequestOptions6() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions6, "onRequestOptions");
async function onRequestPost4({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const action = (body.action || "").trim();
    const clientId = String(body.clientId || "").trim();
    const clientSecret = String(body.clientSecret || "").trim();
    if (action === "start") {
      if (!clientId) {
        return jsonResponse({ ok: false, error: "Google OAuth TV Client ID is required" }, 400, {
          "Cache-Control": "no-store"
        });
      }
      const resp = await fetch(DEVICE_CODE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, scope: SCOPE })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.device_code) {
        return jsonResponse(
          { ok: false, error: data.error_description || data.error || `Google OAuth HTTP ${resp.status}` },
          400,
          { "Cache-Control": "no-store" }
        );
      }
      return jsonResponse(
        {
          ok: true,
          deviceCode: data.device_code,
          userCode: data.user_code,
          verificationUrl: data.verification_url || "https://www.google.com/device",
          expiresIn: data.expires_in || 1800,
          interval: data.interval || 5
        },
        200,
        { "Cache-Control": "no-store" }
      );
    }
    if (action === "poll") {
      const deviceCode = String(body.deviceCode || "").trim();
      if (!clientId || !deviceCode) {
        return jsonResponse({ ok: false, error: "Missing clientId or deviceCode" }, 400, {
          "Cache-Control": "no-store"
        });
      }
      const params = new URLSearchParams({
        client_id: clientId,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code"
      });
      if (clientSecret) params.set("client_secret", clientSecret);
      const resp = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params
      });
      const data = await resp.json().catch(() => ({}));
      if (data.error === "authorization_pending" || data.error === "slow_down") {
        return jsonResponse({ ok: true, status: "pending" }, 200, { "Cache-Control": "no-store" });
      }
      if (!resp.ok || !data.access_token) {
        return jsonResponse(
          { ok: false, status: "error", error: data.error_description || data.error || `Token HTTP ${resp.status}` },
          400,
          { "Cache-Control": "no-store" }
        );
      }
      const payload = encodeB64Url(
        JSON.stringify({
          accessToken: data.access_token,
          refreshToken: data.refresh_token || "",
          clientId,
          clientSecret,
          expiresAt: Date.now() + (Number(data.expires_in) || 3500) * 1e3,
          poToken: ""
        })
      );
      return jsonResponse(
        { ok: true, status: "authorized", hasOAuthToken: true },
        200,
        {
          "Cache-Control": "no-store",
          "Set-Cookie": makeSessionCookie("opus_yt_oauth", payload)
        }
      );
    }
    return jsonResponse({ ok: false, error: "Invalid action" }, 400, { "Cache-Control": "no-store" });
  } catch (err) {
    return jsonResponse({ ok: false, error: err.message || "OAuth request failed" }, 500, {
      "Cache-Control": "no-store"
    });
  }
}
__name(onRequestPost4, "onRequestPost");

// api/search.js
var PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://api.piped.private.coffee",
  "https://pipedapi.darkness.services"
];
async function onRequestOptions7() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions7, "onRequestOptions");
async function searchPipedFallback(q) {
  for (const base of PIPED_INSTANCES) {
    try {
      const resp = await fetch(
        `${base}/search?q=${encodeURIComponent(q)}&filter=music_songs`,
        { headers: { Accept: "application/json" } }
      );
      if (!resp.ok) continue;
      const data = await resp.json();
      const items = data.items || [];
      const tracks = [];
      for (const it of items) {
        const m = String(it.url || "").match(/[?&]v=([a-zA-Z0-9_-]{11})/);
        const vid = m?.[1];
        if (!vid || !it.title) continue;
        const durSec = Number(it.duration) || 0;
        const mins = Math.floor(durSec / 60);
        const secs = durSec % 60;
        tracks.push({
          id: vid,
          title: it.title,
          channel: it.uploaderName || "Unknown Artist",
          durationStr: durSec > 0 ? `${mins}:${String(secs).padStart(2, "0")}` : "",
          durationSec: durSec,
          thumbnail: it.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`
        });
      }
      if (tracks.length) return tracks.slice(0, 24);
    } catch {
    }
  }
  return [];
}
__name(searchPipedFallback, "searchPipedFallback");
async function onRequestGet5({ request }) {
  const url2 = new URL(request.url);
  const q = (url2.searchParams.get("q") || "").trim();
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!q) return jsonResponse({ tracks: [] });
  const tracks = [];
  const seen = /* @__PURE__ */ new Set();
  const pushUnique = /* @__PURE__ */ __name((list) => {
    for (const t of list) {
      if (t?.id && !seen.has(t.id)) {
        seen.add(t.id);
        tracks.push(t);
      }
    }
  }, "pushUnique");
  try {
    const data = await ytmPost(
      "search",
      {
        query: q,
        params: "EgWKAQIIAWoKEAkQBRAKEAMQBA=="
      },
      cookie
    );
    pushUnique(extractTracksFromYtm(data, 28));
  } catch {
  }
  if (tracks.length < 8) {
    try {
      const broad = await ytmPost("search", { query: q }, cookie);
      pushUnique(extractTracksFromYtm(broad, 28));
    } catch {
    }
  }
  if (tracks.length === 0) {
    pushUnique(await searchPipedFallback(q));
  }
  return jsonResponse({ tracks }, 200, {
    "Cache-Control": cookie ? "private, no-store" : "public, max-age=300"
  });
}
__name(onRequestGet5, "onRequestGet");

// api/stream.js
var ANDROID_MUSIC_UA = "com.google.android.apps.youtube.music/7.27.52 (Linux; U; Android 14; Pixel 8 Pro Build/AP2A.240805.005) gzip";
var VISIONOS_UA = "com.google.ios.youtube/1.02 (RealityDevice14,1; U; CPU OS 26_5 like Mac OS X)";
var TV_SAMSUNG_UA = "Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) 94.0.4606.31/7.0 TV Safari/537.36";
var SAFARI_MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";
var CLIENTS = [
  {
    tag: "TV_SAMSUNG",
    ua: TV_SAMSUNG_UA,
    origin: "https://www.youtube.com",
    endpoint: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "7",
    clientVer: "5.20260707",
    sendAuth: true,
    allowOAuth: true,
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "TVHTML5",
      clientVersion: "5.20260707",
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "WEB_REMIX",
    ua: WEB_REMIX_UA,
    origin: "https://music.youtube.com",
    endpoint: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "67",
    clientVer: "1.20260708.01.00",
    sendAuth: true,
    requireAuth: true,
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "WEB_REMIX",
      clientVersion: "1.20260708.01.00",
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "ANDROID_MUSIC",
    ua: ANDROID_MUSIC_UA,
    origin: "https://music.youtube.com",
    endpoint: "https://music.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "21",
    clientVer: "7.27.52",
    allowOAuth: true,
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "ANDROID_MUSIC",
      clientVersion: "7.27.52",
      androidSdkVersion: 34,
      osName: "Android",
      osVersion: "14",
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "VISIONOS",
    ua: VISIONOS_UA,
    origin: "https://www.youtube.com",
    endpoint: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "101",
    clientVer: "1.02",
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "VISIONOS",
      clientVersion: "1.02",
      deviceMake: "Apple",
      deviceModel: "RealityDevice14,1",
      osName: "visionOS",
      osVersion: "26.5.23O471",
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "WEB_EMBEDDED",
    ua: SAFARI_MAC_UA,
    origin: "https://www.youtube.com",
    endpoint: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "56",
    clientVer: "1.20260708.01.00",
    thirdPartyEmbed: true,
    sendAuth: true,
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "WEB_EMBEDDED_PLAYER",
      clientVersion: "1.20260708.01.00",
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "ANDROID_VR",
    ua: VR_UA,
    origin: "https://www.youtube.com",
    endpoint: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "28",
    clientVer: "1.71.26",
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "ANDROID_VR",
      clientVersion: "1.71.26",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12L",
      androidSdkVersion: 32,
      hl: "en",
      gl: "US"
    }), "buildClient")
  },
  {
    tag: "IOS",
    ua: IOS_UA,
    origin: "https://www.youtube.com",
    endpoint: "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
    clientId: "5",
    clientVer: "20.10.4",
    buildClient: /* @__PURE__ */ __name(() => ({
      clientName: "IOS",
      clientVersion: "20.10.4",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
      hl: "en",
      gl: "US"
    }), "buildClient")
  }
];
var PIPED_INSTANCES2 = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.r4fo.com",
  "https://api.piped.private.coffee",
  "https://pipedapi.darkness.services",
  "https://pipedapi.syncpundit.io"
];
var INVIDIOUS_INSTANCES = [
  "https://invidious.f5.si",
  "https://inv.nadeko.net",
  "https://yewtu.be"
];
var SAFARI_AAC_ITAGS = /* @__PURE__ */ new Set([140, 141, 139]);
var UNSUPPORTED_CODEC_RE = /\b(ec-3|ac-3|opus|flac|vorbis|alac|dtsc|dtse|dtsh|dtsl)\b/i;
function extractCodec(mimeType, fallbackCodec = "") {
  const m = String(mimeType || "").match(/codecs=["']?([^"';]+)/i);
  return (m?.[1] || fallbackCodec || "").trim().toLowerCase();
}
__name(extractCodec, "extractCodec");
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
__name(isSafariCompatibleAac, "isSafariCompatibleAac");
function scoreFormat(fmt, preferMp4, pinItag) {
  const mime = (fmt.mimeType || "").toLowerCase();
  if (!mime.startsWith("audio/")) return -1;
  const itag = Number(fmt.itag) || 0;
  const codec = extractCodec(mime);
  const channels = Number(fmt.audioChannels) || 2;
  if (preferMp4) {
    if (!isSafariCompatibleAac(mime, itag, channels)) return -1;
  }
  const kbps = (fmt.averageBitrate || fmt.bitrate || 0) / 1e3;
  let score = kbps;
  if (preferMp4) {
    if (itag === 140 || itag === 141) score += 2e3;
    else if (codec === "mp4a.40.2") score += 1800;
    else score += 1e3;
  } else {
    if (mime.includes("opus") || mime.includes("webm")) score += 200;
    else if (isSafariCompatibleAac(mime, itag, channels)) score += 150;
  }
  const track = fmt.audioTrack;
  if (track?.audioIsDefault) score += 300;
  if (track?.displayName && /original/i.test(track.displayName)) score += 250;
  if (pinItag && itag === pinItag) score += 5e3;
  return score;
}
__name(scoreFormat, "scoreFormat");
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
__name(parseRangeObj, "parseRangeObj");
var sleep = /* @__PURE__ */ __name((ms) => new Promise((r) => setTimeout(r, ms)), "sleep");
function raceFirst(tasks) {
  return new Promise((resolve) => {
    let pending = tasks.length;
    if (!pending) return resolve(null);
    for (const t of tasks) {
      Promise.resolve(t).then((v) => {
        if (v) resolve(v);
      }).catch(() => {
      }).finally(() => {
        if (--pending === 0) resolve(null);
      });
    }
  });
}
__name(raceFirst, "raceFirst");
async function ensureFreshAccessToken(auth) {
  if (!auth?.accessToken) return "";
  if (!auth.expiresAt || Date.now() < auth.expiresAt - 6e4) return auth.accessToken;
  if (!auth.refreshToken || !auth.clientId) return auth.accessToken;
  try {
    const params = new URLSearchParams({
      client_id: auth.clientId,
      refresh_token: auth.refreshToken,
      grant_type: "refresh_token"
    });
    if (auth.clientSecret) params.set("client_secret", auth.clientSecret);
    const resp = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.access_token) {
      auth.accessToken = data.access_token;
      auth.expiresAt = Date.now() + (Number(data.expires_in) || 3500) * 1e3;
    }
  } catch {
  }
  return auth.accessToken;
}
__name(ensureFreshAccessToken, "ensureFreshAccessToken");
async function probeStreamUrl(streamUrl, ua) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const resp = await fetch(streamUrl, {
      headers: {
        "User-Agent": ua || VISIONOS_UA,
        Range: "bytes=0-1",
        Accept: "*/*"
      },
      signal: ctrl.signal
    });
    clearTimeout(timer);
    const ok = resp.status === 200 || resp.status === 206;
    const status = resp.status;
    try {
      await resp.body?.cancel();
    } catch {
    }
    return { ok, status };
  } catch (e) {
    return { ok: false, status: e?.name === "AbortError" ? "timeout" : "err" };
  }
}
__name(probeStreamUrl, "probeStreamUrl");
async function resolveWithClient(spec, videoId, preferMode, auth, attempts, pinItag) {
  try {
    const hasCookie = Boolean(auth?.ytmCookie);
    const hasOAuth = Boolean(auth?.accessToken);
    if (spec.requireAuth && !hasCookie) return null;
    const ctx = { client: spec.buildClient() };
    if (spec.thirdPartyEmbed) ctx.thirdParty = { embedUrl: "https://www.youtube.com/" };
    let authHeaders = {};
    if (spec.allowOAuth && hasOAuth) {
      authHeaders = { Authorization: `Bearer ${auth.accessToken}` };
    } else if (spec.sendAuth && hasCookie) {
      try {
        authHeaders = await buildYtmAuthHeaders(auth.ytmCookie, spec.origin || "https://www.youtube.com");
      } catch {
      }
    }
    const headers = {
      "Content-Type": "application/json",
      "User-Agent": spec.ua,
      "X-YouTube-Client-Name": spec.clientId,
      "X-YouTube-Client-Version": spec.clientVer,
      ...authHeaders
    };
    const reqBody = { videoId, context: ctx, contentCheckOk: true, racyCheckOk: true };
    if (auth?.poToken) {
      reqBody.serviceIntegrityDimensions = { poToken: auth.poToken };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5e3);
    let resp;
    try {
      resp = await fetch(spec.endpoint, {
        method: "POST",
        headers,
        signal: controller.signal,
        body: JSON.stringify(reqBody)
      });
    } finally {
      clearTimeout(timeout);
    }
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
        if (sc > bestScore) {
          bestScore = sc;
          best = f;
        }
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
        const kbps = Math.round((best.averageBitrate || best.bitrate || 128e3) / 1e3);
        const labelCodec = codec.startsWith("mp4a") ? `AAC \xB7 ${Math.min(kbps, 320)} kbps` : `Opus \xB7 ${Math.min(kbps, 320)} kbps`;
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
          indexRange: parseRangeObj(best.indexRange)
        };
      }
      attempts.push(`${spec.tag}: probe_${probe.status}`);
      if (!hlsManifestUrl) return null;
    }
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
        qualityLabel: "AAC \xB7 HLS",
        durationSec: Number.parseInt(data?.videoDetails?.lengthSeconds || "0", 10) || 0,
        initRange: null,
        indexRange: null
      };
    }
    return null;
  } catch (e) {
    attempts.push(`${spec.tag}: ${e?.name === "AbortError" ? "timeout" : "exc"}`);
    return null;
  }
}
__name(resolveWithClient, "resolveWithClient");
async function resolveWithInnerTube(videoId, preferMode, auth, attempts, pinItag) {
  if (auth?.accessToken) {
    await ensureFreshAccessToken(auth);
  }
  const hasAuth = Boolean(auth?.ytmCookie || auth?.accessToken);
  const ordered = hasAuth ? CLIENTS : CLIENTS.filter((c) => !c.requireAuth).sort((a, b) => (a.tag === "VISIONOS" ? -2 : a.tag === "ANDROID_MUSIC" ? -1 : 0) - (b.tag === "VISIONOS" ? -2 : b.tag === "ANDROID_MUSIC" ? -1 : 0));
  return raceFirst(
    ordered.map(async (spec, i) => {
      if (i > 0) await sleep(i * 220);
      return resolveWithClient(spec, videoId, preferMode, auth, attempts, pinItag);
    })
  );
}
__name(resolveWithInnerTube, "resolveWithInnerTube");
async function tryPiped(base, videoId, preferMode, attempts) {
  const host = new URL(base).host;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4e3);
    let resp;
    try {
      resp = await fetch(`${base}/streams/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) {
      attempts.push(`piped(${host}): http_${resp.status}`);
      return null;
    }
    const data = await resp.json();
    let streams = [];
    if (preferMode === "prog") {
      streams = (data.videoStreams || []).filter(
        (s) => s.url && !s.videoOnly && String(s.mimeType || "").toLowerCase().includes("mp4")
      );
    } else {
      streams = (data.audioStreams || []).filter((s) => s.url);
      if (preferMode !== "webm") {
        streams = streams.filter(
          (s) => isSafariCompatibleAac(s.mimeType, s.itag, 2, s.codec)
        );
      }
    }
    if (!streams.length) {
      attempts.push(`piped(${host}): no_aac`);
      return null;
    }
    streams.sort((a, b) => {
      const a140 = a.itag === 140 || a.itag === 141 ? 1 : 0;
      const b140 = b.itag === 140 || b.itag === 141 ? 1 : 0;
      if (a140 !== b140) return b140 - a140;
      return (b.bitrate || 0) - (a.bitrate || 0);
    });
    const pick = streams[0];
    const probe = await probeStreamUrl(pick.url, WEB_REMIX_UA);
    if (!probe.ok) {
      attempts.push(`piped(${host}): probe_${probe.status}`);
      return null;
    }
    const cleanMime = (pick.mimeType || "audio/mp4").split(";")[0].trim();
    const codec = extractCodec(pick.mimeType, pick.codec) || "mp4a.40.2";
    const kbps = Math.round((pick.bitrate || 128e3) / 1e3);
    attempts.push(`piped(${host}): ok_${probe.status}(itag${pick.itag || 0}/${codec})`);
    return {
      url: pick.url,
      hlsManifestUrl: data.hls || null,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "PIPED",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} \xB7 ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.duration) || 0,
      initRange: Number.isFinite(pick.initStart) && Number.isFinite(pick.initEnd) ? { start: pick.initStart, end: pick.initEnd } : null,
      indexRange: Number.isFinite(pick.indexStart) && Number.isFinite(pick.indexEnd) ? { start: pick.indexStart, end: pick.indexEnd } : null
    };
  } catch {
    attempts.push(`piped(${host}): err`);
    return null;
  }
}
__name(tryPiped, "tryPiped");
async function tryInvidious(base, videoId, preferMode, attempts) {
  const host = new URL(base).host;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4e3);
    let resp;
    try {
      resp = await fetch(`${base}/api/v1/videos/${encodeURIComponent(videoId)}`, {
        headers: { Accept: "application/json" },
        signal: ctrl.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!resp.ok) {
      attempts.push(`inv(${host}): http_${resp.status}`);
      return null;
    }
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
        fmts = fmts.filter(
          (f) => isSafariCompatibleAac(f.type, f.itag, f.audioChannels || 2)
        );
      }
    }
    if (!fmts.length) {
      attempts.push(`inv(${host}): no_aac`);
      return null;
    }
    fmts.sort((a, b) => {
      const a140 = Number(a.itag) === 140 || Number(a.itag) === 141 ? 1 : 0;
      const b140 = Number(b.itag) === 140 || Number(b.itag) === 141 ? 1 : 0;
      if (a140 !== b140) return b140 - a140;
      return (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0);
    });
    const pick = fmts[0];
    const proxiedUrl = pick.url.startsWith("/") ? `${base}${pick.url}` : `${base}/latest_version?id=${encodeURIComponent(videoId)}&itag=${encodeURIComponent(pick.itag || "140")}&local=true`;
    let finalUrl = pick.url.startsWith("/") ? proxiedUrl : pick.url;
    let probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
    if (!probe.ok && finalUrl !== proxiedUrl) {
      finalUrl = proxiedUrl;
      probe = await probeStreamUrl(finalUrl, WEB_REMIX_UA);
    }
    if (!probe.ok) {
      attempts.push(`inv(${host}): probe_${probe.status}`);
      return null;
    }
    const cleanMime = String(pick.type || "audio/mp4").split(";")[0].trim();
    const codec = extractCodec(pick.type) || "mp4a.40.2";
    const kbps = Math.round((Number(pick.bitrate) || 128e3) / 1e3);
    attempts.push(`inv(${host}): ok_${probe.status}(itag${pick.itag || 0}/${codec})`);
    return {
      url: finalUrl,
      hlsManifestUrl: data.hlsUrl || null,
      mimeType: cleanMime,
      codec,
      itag: Number(pick.itag) || 0,
      ua: WEB_REMIX_UA,
      source: "INVIDIOUS",
      qualityLabel: `${codec.startsWith("mp4a") ? "AAC" : "Opus"} \xB7 ${Math.min(kbps, 320)} kbps`,
      durationSec: Number(data.lengthSeconds) || 0,
      initRange: parseRangeObj(pick.init),
      indexRange: parseRangeObj(pick.index)
    };
  } catch {
    attempts.push(`inv(${host}): err`);
    return null;
  }
}
__name(tryInvidious, "tryInvidious");
function resolveWithFallbacks(videoId, preferMode, attempts) {
  return raceFirst([
    ...PIPED_INSTANCES2.map((b) => tryPiped(b, videoId, preferMode, attempts)),
    ...INVIDIOUS_INSTANCES.map((b) => tryInvidious(b, videoId, preferMode, attempts))
  ]);
}
__name(resolveWithFallbacks, "resolveWithFallbacks");
function parseSidxBox(buf, sidxFileOffset) {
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
    const refType = w0 >>> 31 & 1;
    const refSize = w0 & 2147483647;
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
__name(parseSidxBox, "parseSidxBox");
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
        indexRange: { start: pos, end: pos + size - 1 }
      };
    }
    pos += size;
  }
  return null;
}
__name(findSidxInHeader, "findSidxInHeader");
async function fetchRangeBuffer(streamUrl, ua, start, end) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5e3);
  try {
    const r = await fetch(streamUrl, {
      headers: {
        "User-Agent": ua || VISIONOS_UA,
        Range: `bytes=${start}-${end}`,
        Accept: "*/*"
      },
      signal: ctrl.signal
    });
    if (r.status !== 206 && r.status !== 200) return null;
    return await r.arrayBuffer();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
__name(fetchRangeBuffer, "fetchRangeBuffer");
function isAllowedMediaHost(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return h.endsWith(".googlevideo.com") || h.endsWith(".youtube.com") || h.endsWith(".ytimg.com");
  } catch {
    return false;
  }
}
__name(isAllowedMediaHost, "isAllowedMediaHost");
function rewriteHlsPlaylistUrls(plText, videoId, origin) {
  const wrap = /* @__PURE__ */ __name((u) => `${origin}/api/stream?id=${encodeURIComponent(videoId)}&mode=hlsseg&u=${encodeURIComponent(encodeB64Url(u))}`, "wrap");
  return plText.split(/\r?\n/).map((line) => {
    const trimmed = line.trim();
    if (!trimmed) return line;
    if (trimmed.startsWith("#")) {
      return line.replace(/URI="(https?:\/\/[^"]+)"/g, (_, u) => `URI="${wrap(u)}"`);
    }
    if (/^https?:\/\//i.test(trimmed)) return wrap(trimmed);
    return line;
  }).join("\n");
}
__name(rewriteHlsPlaylistUrls, "rewriteHlsPlaylistUrls");
async function fetchUpstreamHlsAudioPlaylist(hlsManifestUrl, ua, videoId, origin) {
  if (!hlsManifestUrl) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5e3);
    let masterResp;
    try {
      masterResp = await fetch(hlsManifestUrl, { headers: { "User-Agent": ua || VISIONOS_UA }, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!masterResp.ok) return null;
    const masterText = await masterResp.text();
    if (masterText.includes("#EXTINF:")) {
      const segs2 = (masterText.match(/#EXTINF:/g) || []).length;
      return { m3u8: rewriteHlsPlaylistUrls(masterText, videoId, origin), segmentCount: segs2 };
    }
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
    return { m3u8: rewriteHlsPlaylistUrls(plText, videoId, origin), segmentCount: segs };
  } catch {
    return null;
  }
}
__name(fetchUpstreamHlsAudioPlaylist, "fetchUpstreamHlsAudioPlaylist");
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
          `#EXT-X-MAP:URI="${baseSegUrl}&r=${initRange.start}-${initRange.end}"`
        ];
        for (const seg of segments) {
          const segEnd = seg.offset + seg.length - 1;
          lines.push(`#EXTINF:${seg.duration.toFixed(6)},`);
          lines.push(`${baseSegUrl}&r=${seg.offset}-${segEnd}`);
        }
        lines.push("#EXT-X-ENDLIST");
        return { m3u8: `${lines.join("\n")}
`, segmentCount: segments.length };
      }
    }
  }
  if (resolved.hlsManifestUrl) {
    return fetchUpstreamHlsAudioPlaylist(resolved.hlsManifestUrl, resolved.ua, videoId, origin);
  }
  return null;
}
__name(buildHlsPlaylist, "buildHlsPlaylist");
var INFLIGHT = /* @__PURE__ */ new Map();
var STREAM_CACHE_SECONDS = 1500;
function authTag(auth) {
  const parts = [];
  if (auth?.accessToken) parts.push("oauth");
  if (auth?.ytmCookie) parts.push("cookie");
  if (auth?.poToken) parts.push("pot");
  return parts.length ? parts.join("+") : "none";
}
__name(authTag, "authTag");
async function resolveAudioStream(videoId, preferMode, requestUrl, auth, bypassCache = false) {
  const aFlag = auth?.accessToken || auth?.ytmCookie ? 1 : 0;
  const key = `${videoId}|${preferMode}|${aFlag}|${bypassCache ? 1 : 0}`;
  const existing = INFLIGHT.get(key);
  if (existing) return existing;
  const job = doResolve(videoId, preferMode, requestUrl, auth, bypassCache, aFlag).finally(() => {
    INFLIGHT.delete(key);
  });
  INFLIGHT.set(key, job);
  return job;
}
__name(resolveAudioStream, "resolveAudioStream");
async function doResolve(videoId, preferMode, requestUrl, auth, bypassCache, aFlag) {
  const cache = caches.default;
  const cacheKey = new Request(
    `${new URL(requestUrl).origin}/__opus_stream_v8/${videoId}?prefer=${preferMode}&auth=${aFlag}`
  );
  let pinItag = 0;
  try {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const parsed = await cached.json();
      if (!bypassCache) return { resolved: parsed, attempts: [`cache:${parsed.source || "hit"}(itag${parsed.itag || 0})`] };
      pinItag = parsed.itag || 0;
    }
  } catch {
  }
  const attempts = [];
  let resolved = await resolveWithInnerTube(videoId, preferMode, auth, attempts, pinItag);
  if (!resolved) resolved = await resolveWithFallbacks(videoId, preferMode, attempts);
  if (resolved) {
    try {
      await cache.put(
        cacheKey,
        new Response(JSON.stringify(resolved), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": `public, max-age=${STREAM_CACHE_SECONDS}`
          }
        })
      );
    } catch {
    }
  }
  return { resolved, attempts };
}
__name(doResolve, "doResolve");
async function onRequestOptions8() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}
__name(onRequestOptions8, "onRequestOptions");
async function onRequestPost5({ request }) {
  const body = await request.json().catch(() => ({}));
  const videoId = (body.id || "").trim();
  const preferMode = body.prefer === "prog" ? "prog" : body.prefer === "webm" ? "webm" : "mp4";
  const auth = readAuthFromRequest(request);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }
  if (mode === "hlsseg") {
    const rawU = (url.searchParams.get("u") || "").trim();
    const targetUrl = decodeB64Url(rawU);
    if (!targetUrl || !isAllowedMediaHost(targetUrl)) {
      return jsonResponse({ error: "Invalid segment host" }, 400);
    }
    const segResp = await fetch(targetUrl, {
      headers: { "User-Agent": VISIONOS_UA, Accept: "*/*" }
    });
    if (!segResp.ok) {
      return jsonResponse({ error: `Segment HTTP ${segResp.status}` }, 502, { "Cache-Control": "no-store" });
    }
    const sh = new Headers(CORS_HEADERS);
    sh.set("Content-Type", segResp.headers.get("Content-Type") || "audio/mp4");
    sh.set("Cache-Control", "private, max-age=1800");
    const cl = segResp.headers.get("Content-Length");
    if (cl) sh.set("Content-Length", cl);
    return new Response(segResp.body, { status: 200, headers: sh });
  }
  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMode,
    request.url,
    auth,
    Boolean(body.refresh)
  );
  if (!resolved) {
    return jsonResponse(
      { ok: false, authMode: authTag(auth), error: `No AAC (${attempts.slice(0, 4).join(", ")})`, attempts },
      502,
      { "Cache-Control": "no-store" }
    );
  }
  return jsonResponse(
    {
      ok: true,
      id: videoId,
      authMode: authTag(auth),
      source: resolved.source,
      mimeType: resolved.mimeType,
      codec: resolved.codec || "mp4a.40.2",
      itag: resolved.itag || 0,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec
    },
    200,
    { "Cache-Control": "no-store" }
  );
}
__name(onRequestPost5, "onRequestPost");
async function onRequestGet6({ request }) {
  const url2 = new URL(request.url);
  const videoId = (url2.searchParams.get("id") || "").trim();
  const mode2 = url2.searchParams.get("mode") || "audio";
  const pRaw = url2.searchParams.get("prefer");
  const preferMode = mode2 === "hls" ? "mp4" : pRaw === "prog" ? "prog" : pRaw === "webm" ? "webm" : "mp4";
  const auth = readAuthFromRequest(request);
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ error: "Invalid video id" }, 400);
  }
  const bypassCache = mode2 === "debug" || Boolean(url2.searchParams.get("refresh"));
  const { resolved, attempts } = await resolveAudioStream(
    videoId,
    preferMode,
    request.url,
    auth,
    bypassCache
  );
  if (mode2 === "debug") {
    return jsonResponse(
      {
        id: videoId,
        ok: Boolean(resolved),
        authMode: authTag(auth),
        source: resolved?.source || null,
        mimeType: resolved?.mimeType || null,
        codec: resolved?.codec || null,
        itag: resolved?.itag || null,
        qualityLabel: resolved?.qualityLabel || null,
        hasSidx: Boolean(resolved?.initRange && resolved?.indexRange),
        hasHlsManifest: Boolean(resolved?.hlsManifestUrl),
        attempts
      },
      resolved ? 200 : 502,
      { "Cache-Control": "no-store" }
    );
  }
  if (!resolved) {
    return jsonResponse(
      { error: `No AAC (${attempts.slice(0, 4).join(", ")})`, authMode: authTag(auth), attempts },
      502,
      { "Cache-Control": "no-store" }
    );
  }
  if (mode2 === "meta") {
    return jsonResponse({
      id: videoId,
      authMode: authTag(auth),
      source: resolved.source,
      mimeType: resolved.mimeType,
      codec: resolved.codec || "mp4a.40.2",
      itag: resolved.itag || 0,
      qualityLabel: resolved.qualityLabel,
      durationSec: resolved.durationSec
    });
  }
  if (mode2 === "hls") {
    const cache = caches.default;
    const aFlag = auth?.accessToken || auth?.ytmCookie ? 1 : 0;
    const hlsCacheKey = new Request(`${url2.origin}/__opus_hls_v9/${videoId}?auth=${aFlag}`);
    if (!bypassCache) {
      try {
        const cachedHls = await cache.match(hlsCacheKey);
        if (cachedHls) return cachedHls;
      } catch {
      }
    }
    let hls = await buildHlsPlaylist(resolved, videoId, url2.origin);
    if (!hls && !bypassCache) {
      const fresh = await resolveAudioStream(videoId, "mp4", request.url, auth, true);
      if (fresh.resolved) {
        hls = await buildHlsPlaylist(fresh.resolved, videoId, url2.origin);
      }
    }
    if (!hls) {
      return jsonResponse({ error: "HLS index unavailable (non-fragmented MP4)" }, 404, {
        "Cache-Control": "no-store",
        "X-Opus-Hls": "unavailable"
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
    } catch {
    }
    return hlsResp;
  }
  if (!resolved.url) {
    return jsonResponse({ error: "Direct MP4 unavailable (use HLS mode)" }, 502, { "Cache-Control": "no-store" });
  }
  const segRangeParam = (url2.searchParams.get("r") || "").trim();
  const isHlsSeg = /^\d+-\d+$/.test(segRangeParam);
  const rangeHeader = isHlsSeg ? `bytes=${segRangeParam}` : request.headers.get("Range");
  const CHUNK = 8 * 1024 * 1024;
  let upstreamRange = rangeHeader;
  const m = !isHlsSeg && rangeHeader && rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
  if (m && m[2] === "") {
    const start = Number(m[1]);
    upstreamRange = `bytes=${start}-${start + CHUNK - 1}`;
  }
  const fetchStream = /* @__PURE__ */ __name(async (r, range) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1e4);
    try {
      return await fetch(r.url, {
        headers: {
          "User-Agent": r.ua,
          Accept: "*/*",
          ...range ? { Range: range } : {}
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
  }, "fetchStream");
  const isBad = /* @__PURE__ */ __name((u) => !u || [403, 404, 410, 429].includes(u.status) || u.status >= 500, "isBad");
  let activeResolved = resolved;
  let upstream = null;
  let lastError = "Upstream stream unavailable";
  const note = /* @__PURE__ */ __name((u, err) => {
    lastError = u ? `Upstream HTTP ${u.status}` : err?.name === "AbortError" ? "Upstream stream timed out" : "Upstream stream unavailable";
  }, "note");
  for (let attempt = 0; attempt < 2; attempt++) {
    const ranges = upstreamRange !== rangeHeader ? [upstreamRange, rangeHeader] : [upstreamRange];
    for (const range of ranges) {
      let u = null;
      try {
        u = await fetchStream(activeResolved, range);
      } catch (e) {
        note(null, e);
      }
      if (u && !isBad(u)) {
        upstream = u;
        break;
      }
      if (u) {
        note(u);
        try {
          await u.body?.cancel();
        } catch {
        }
      }
    }
    if (upstream || attempt === 1) break;
    const freshRes = await resolveAudioStream(videoId, preferMode, request.url, auth, true);
    if (!freshRes.resolved || !freshRes.resolved.url) {
      return jsonResponse(
        {
          error: `Stream refresh failed (${lastError}) ${freshRes.attempts.slice(0, 4).join(" | ")}`,
          attempts: freshRes.attempts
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
    try {
      await upstream.body?.cancel();
    } catch {
    }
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
    headers: outHeaders
  });
}
__name(onRequestGet6, "onRequestGet");
async function onRequestHead(context) {
  const resp = await onRequestGet6(context);
  return new Response(null, {
    status: resp.status,
    headers: resp.headers
  });
}
__name(onRequestHead, "onRequestHead");

// ../.wrangler/tmp/pages-sS6PUL/functionsRoutes-0.1774994576786577.mjs
var routes = [
  {
    routePath: "/api/account",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet]
  },
  {
    routePath: "/api/account",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions]
  },
  {
    routePath: "/api/account",
    mountPath: "/api",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost]
  },
  {
    routePath: "/api/home",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet2]
  },
  {
    routePath: "/api/home",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions2]
  },
  {
    routePath: "/api/home",
    mountPath: "/api",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost2]
  },
  {
    routePath: "/api/library",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions3]
  },
  {
    routePath: "/api/library",
    mountPath: "/api",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost3]
  },
  {
    routePath: "/api/lyrics",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet3]
  },
  {
    routePath: "/api/lyrics",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions4]
  },
  {
    routePath: "/api/next",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet4]
  },
  {
    routePath: "/api/next",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions5]
  },
  {
    routePath: "/api/oauth",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions6]
  },
  {
    routePath: "/api/oauth",
    mountPath: "/api",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost4]
  },
  {
    routePath: "/api/search",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet5]
  },
  {
    routePath: "/api/search",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions7]
  },
  {
    routePath: "/api/stream",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet6]
  },
  {
    routePath: "/api/stream",
    mountPath: "/api",
    method: "HEAD",
    middlewares: [],
    modules: [onRequestHead]
  },
  {
    routePath: "/api/stream",
    mountPath: "/api",
    method: "OPTIONS",
    middlewares: [],
    modules: [onRequestOptions8]
  },
  {
    routePath: "/api/stream",
    mountPath: "/api",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost5]
  }
];

// C:/Users/KILLIN/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/path-to-regexp/dist.es2015/index.js
function lexer(str) {
  var tokens = [];
  var i = 0;
  while (i < str.length) {
    var char = str[i];
    if (char === "*" || char === "+" || char === "?") {
      tokens.push({ type: "MODIFIER", index: i, value: str[i++] });
      continue;
    }
    if (char === "\\") {
      tokens.push({ type: "ESCAPED_CHAR", index: i++, value: str[i++] });
      continue;
    }
    if (char === "{") {
      tokens.push({ type: "OPEN", index: i, value: str[i++] });
      continue;
    }
    if (char === "}") {
      tokens.push({ type: "CLOSE", index: i, value: str[i++] });
      continue;
    }
    if (char === ":") {
      var name = "";
      var j = i + 1;
      while (j < str.length) {
        var code = str.charCodeAt(j);
        if (
          // `0-9`
          code >= 48 && code <= 57 || // `A-Z`
          code >= 65 && code <= 90 || // `a-z`
          code >= 97 && code <= 122 || // `_`
          code === 95
        ) {
          name += str[j++];
          continue;
        }
        break;
      }
      if (!name)
        throw new TypeError("Missing parameter name at ".concat(i));
      tokens.push({ type: "NAME", index: i, value: name });
      i = j;
      continue;
    }
    if (char === "(") {
      var count = 1;
      var pattern = "";
      var j = i + 1;
      if (str[j] === "?") {
        throw new TypeError('Pattern cannot start with "?" at '.concat(j));
      }
      while (j < str.length) {
        if (str[j] === "\\") {
          pattern += str[j++] + str[j++];
          continue;
        }
        if (str[j] === ")") {
          count--;
          if (count === 0) {
            j++;
            break;
          }
        } else if (str[j] === "(") {
          count++;
          if (str[j + 1] !== "?") {
            throw new TypeError("Capturing groups are not allowed at ".concat(j));
          }
        }
        pattern += str[j++];
      }
      if (count)
        throw new TypeError("Unbalanced pattern at ".concat(i));
      if (!pattern)
        throw new TypeError("Missing pattern at ".concat(i));
      tokens.push({ type: "PATTERN", index: i, value: pattern });
      i = j;
      continue;
    }
    tokens.push({ type: "CHAR", index: i, value: str[i++] });
  }
  tokens.push({ type: "END", index: i, value: "" });
  return tokens;
}
__name(lexer, "lexer");
function parse(str, options) {
  if (options === void 0) {
    options = {};
  }
  var tokens = lexer(str);
  var _a = options.prefixes, prefixes = _a === void 0 ? "./" : _a, _b = options.delimiter, delimiter = _b === void 0 ? "/#?" : _b;
  var result = [];
  var key = 0;
  var i = 0;
  var path = "";
  var tryConsume = /* @__PURE__ */ __name(function(type) {
    if (i < tokens.length && tokens[i].type === type)
      return tokens[i++].value;
  }, "tryConsume");
  var mustConsume = /* @__PURE__ */ __name(function(type) {
    var value2 = tryConsume(type);
    if (value2 !== void 0)
      return value2;
    var _a2 = tokens[i], nextType = _a2.type, index = _a2.index;
    throw new TypeError("Unexpected ".concat(nextType, " at ").concat(index, ", expected ").concat(type));
  }, "mustConsume");
  var consumeText = /* @__PURE__ */ __name(function() {
    var result2 = "";
    var value2;
    while (value2 = tryConsume("CHAR") || tryConsume("ESCAPED_CHAR")) {
      result2 += value2;
    }
    return result2;
  }, "consumeText");
  var isSafe = /* @__PURE__ */ __name(function(value2) {
    for (var _i = 0, delimiter_1 = delimiter; _i < delimiter_1.length; _i++) {
      var char2 = delimiter_1[_i];
      if (value2.indexOf(char2) > -1)
        return true;
    }
    return false;
  }, "isSafe");
  var safePattern = /* @__PURE__ */ __name(function(prefix2) {
    var prev = result[result.length - 1];
    var prevText = prefix2 || (prev && typeof prev === "string" ? prev : "");
    if (prev && !prevText) {
      throw new TypeError('Must have text between two parameters, missing text after "'.concat(prev.name, '"'));
    }
    if (!prevText || isSafe(prevText))
      return "[^".concat(escapeString(delimiter), "]+?");
    return "(?:(?!".concat(escapeString(prevText), ")[^").concat(escapeString(delimiter), "])+?");
  }, "safePattern");
  while (i < tokens.length) {
    var char = tryConsume("CHAR");
    var name = tryConsume("NAME");
    var pattern = tryConsume("PATTERN");
    if (name || pattern) {
      var prefix = char || "";
      if (prefixes.indexOf(prefix) === -1) {
        path += prefix;
        prefix = "";
      }
      if (path) {
        result.push(path);
        path = "";
      }
      result.push({
        name: name || key++,
        prefix,
        suffix: "",
        pattern: pattern || safePattern(prefix),
        modifier: tryConsume("MODIFIER") || ""
      });
      continue;
    }
    var value = char || tryConsume("ESCAPED_CHAR");
    if (value) {
      path += value;
      continue;
    }
    if (path) {
      result.push(path);
      path = "";
    }
    var open = tryConsume("OPEN");
    if (open) {
      var prefix = consumeText();
      var name_1 = tryConsume("NAME") || "";
      var pattern_1 = tryConsume("PATTERN") || "";
      var suffix = consumeText();
      mustConsume("CLOSE");
      result.push({
        name: name_1 || (pattern_1 ? key++ : ""),
        pattern: name_1 && !pattern_1 ? safePattern(prefix) : pattern_1,
        prefix,
        suffix,
        modifier: tryConsume("MODIFIER") || ""
      });
      continue;
    }
    mustConsume("END");
  }
  return result;
}
__name(parse, "parse");
function match(str, options) {
  var keys = [];
  var re = pathToRegexp(str, keys, options);
  return regexpToFunction(re, keys, options);
}
__name(match, "match");
function regexpToFunction(re, keys, options) {
  if (options === void 0) {
    options = {};
  }
  var _a = options.decode, decode = _a === void 0 ? function(x) {
    return x;
  } : _a;
  return function(pathname) {
    var m = re.exec(pathname);
    if (!m)
      return false;
    var path = m[0], index = m.index;
    var params = /* @__PURE__ */ Object.create(null);
    var _loop_1 = /* @__PURE__ */ __name(function(i2) {
      if (m[i2] === void 0)
        return "continue";
      var key = keys[i2 - 1];
      if (key.modifier === "*" || key.modifier === "+") {
        params[key.name] = m[i2].split(key.prefix + key.suffix).map(function(value) {
          return decode(value, key);
        });
      } else {
        params[key.name] = decode(m[i2], key);
      }
    }, "_loop_1");
    for (var i = 1; i < m.length; i++) {
      _loop_1(i);
    }
    return { path, index, params };
  };
}
__name(regexpToFunction, "regexpToFunction");
function escapeString(str) {
  return str.replace(/([.+*?=^!:${}()[\]|/\\])/g, "\\$1");
}
__name(escapeString, "escapeString");
function flags(options) {
  return options && options.sensitive ? "" : "i";
}
__name(flags, "flags");
function regexpToRegexp(path, keys) {
  if (!keys)
    return path;
  var groupsRegex = /\((?:\?<(.*?)>)?(?!\?)/g;
  var index = 0;
  var execResult = groupsRegex.exec(path.source);
  while (execResult) {
    keys.push({
      // Use parenthesized substring match if available, index otherwise
      name: execResult[1] || index++,
      prefix: "",
      suffix: "",
      modifier: "",
      pattern: ""
    });
    execResult = groupsRegex.exec(path.source);
  }
  return path;
}
__name(regexpToRegexp, "regexpToRegexp");
function arrayToRegexp(paths, keys, options) {
  var parts = paths.map(function(path) {
    return pathToRegexp(path, keys, options).source;
  });
  return new RegExp("(?:".concat(parts.join("|"), ")"), flags(options));
}
__name(arrayToRegexp, "arrayToRegexp");
function stringToRegexp(path, keys, options) {
  return tokensToRegexp(parse(path, options), keys, options);
}
__name(stringToRegexp, "stringToRegexp");
function tokensToRegexp(tokens, keys, options) {
  if (options === void 0) {
    options = {};
  }
  var _a = options.strict, strict = _a === void 0 ? false : _a, _b = options.start, start = _b === void 0 ? true : _b, _c = options.end, end = _c === void 0 ? true : _c, _d = options.encode, encode = _d === void 0 ? function(x) {
    return x;
  } : _d, _e = options.delimiter, delimiter = _e === void 0 ? "/#?" : _e, _f = options.endsWith, endsWith = _f === void 0 ? "" : _f;
  var endsWithRe = "[".concat(escapeString(endsWith), "]|$");
  var delimiterRe = "[".concat(escapeString(delimiter), "]");
  var route = start ? "^" : "";
  for (var _i = 0, tokens_1 = tokens; _i < tokens_1.length; _i++) {
    var token = tokens_1[_i];
    if (typeof token === "string") {
      route += escapeString(encode(token));
    } else {
      var prefix = escapeString(encode(token.prefix));
      var suffix = escapeString(encode(token.suffix));
      if (token.pattern) {
        if (keys)
          keys.push(token);
        if (prefix || suffix) {
          if (token.modifier === "+" || token.modifier === "*") {
            var mod = token.modifier === "*" ? "?" : "";
            route += "(?:".concat(prefix, "((?:").concat(token.pattern, ")(?:").concat(suffix).concat(prefix, "(?:").concat(token.pattern, "))*)").concat(suffix, ")").concat(mod);
          } else {
            route += "(?:".concat(prefix, "(").concat(token.pattern, ")").concat(suffix, ")").concat(token.modifier);
          }
        } else {
          if (token.modifier === "+" || token.modifier === "*") {
            throw new TypeError('Can not repeat "'.concat(token.name, '" without a prefix and suffix'));
          }
          route += "(".concat(token.pattern, ")").concat(token.modifier);
        }
      } else {
        route += "(?:".concat(prefix).concat(suffix, ")").concat(token.modifier);
      }
    }
  }
  if (end) {
    if (!strict)
      route += "".concat(delimiterRe, "?");
    route += !options.endsWith ? "$" : "(?=".concat(endsWithRe, ")");
  } else {
    var endToken = tokens[tokens.length - 1];
    var isEndDelimited = typeof endToken === "string" ? delimiterRe.indexOf(endToken[endToken.length - 1]) > -1 : endToken === void 0;
    if (!strict) {
      route += "(?:".concat(delimiterRe, "(?=").concat(endsWithRe, "))?");
    }
    if (!isEndDelimited) {
      route += "(?=".concat(delimiterRe, "|").concat(endsWithRe, ")");
    }
  }
  return new RegExp(route, flags(options));
}
__name(tokensToRegexp, "tokensToRegexp");
function pathToRegexp(path, keys, options) {
  if (path instanceof RegExp)
    return regexpToRegexp(path, keys);
  if (Array.isArray(path))
    return arrayToRegexp(path, keys, options);
  return stringToRegexp(path, keys, options);
}
__name(pathToRegexp, "pathToRegexp");

// C:/Users/KILLIN/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/pages-template-worker.ts
var escapeRegex = /[.+?^${}()|[\]\\]/g;
function getOriginalPathPrefix(requestPath, normalizedPrefix) {
  let end = 0;
  for (let index = 0; index < normalizedPrefix.length; index++) {
    end++;
    if (normalizedPrefix[index] === "/") {
      while (requestPath[end] === "/") {
        end++;
      }
    }
  }
  return requestPath.slice(0, end);
}
__name(getOriginalPathPrefix, "getOriginalPathPrefix");
function* executeRequest(request) {
  const requestPath = new URL(request.url).pathname;
  const normalizedRequestPath = requestPath.replace(/\/+/g, "/");
  for (const route of [...routes].reverse()) {
    if (route.method && route.method !== request.method) {
      continue;
    }
    const routeMatcher = match(route.routePath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const mountMatcher = match(route.mountPath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const matchResult = routeMatcher(requestPath) || routeMatcher(normalizedRequestPath);
    const originalMountMatch = mountMatcher(requestPath);
    const mountMatchResult = originalMountMatch || mountMatcher(normalizedRequestPath);
    if (matchResult && mountMatchResult) {
      const path = originalMountMatch ? originalMountMatch.path : getOriginalPathPrefix(requestPath, mountMatchResult.path);
      for (const handler of route.middlewares.flat()) {
        yield {
          handler,
          params: matchResult.params,
          path
        };
      }
    }
  }
  for (const route of routes) {
    if (route.method && route.method !== request.method) {
      continue;
    }
    const routeMatcher = match(route.routePath.replace(escapeRegex, "\\$&"), {
      end: true
    });
    const mountMatcher = match(route.mountPath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const matchResult = routeMatcher(requestPath);
    const mountMatchResult = mountMatcher(requestPath);
    if (matchResult && mountMatchResult && route.modules.length) {
      for (const handler of route.modules.flat()) {
        yield {
          handler,
          params: matchResult.params,
          path: matchResult.path
        };
      }
      break;
    }
  }
}
__name(executeRequest, "executeRequest");
var pages_template_worker_default = {
  async fetch(originalRequest, env, workerContext) {
    let request = originalRequest;
    const handlerIterator = executeRequest(request);
    let data = {};
    let isFailOpen = false;
    const next = /* @__PURE__ */ __name(async (input, init) => {
      if (input !== void 0) {
        let url2 = input;
        if (typeof input === "string") {
          url2 = new URL(input, request.url).toString();
        }
        request = new Request(url2, init);
      }
      const result = handlerIterator.next();
      if (result.done === false) {
        const { handler, params, path } = result.value;
        const context = {
          request: new Request(request.clone()),
          functionPath: path,
          next,
          params,
          get data() {
            return data;
          },
          set data(value) {
            if (typeof value !== "object" || value === null) {
              throw new Error("context.data must be an object");
            }
            data = value;
          },
          env,
          waitUntil: workerContext.waitUntil.bind(workerContext),
          passThroughOnException: /* @__PURE__ */ __name(() => {
            isFailOpen = true;
          }, "passThroughOnException")
        };
        const response = await handler(context);
        if (!(response instanceof Response)) {
          throw new Error("Your Pages function should return a Response");
        }
        return cloneResponse(response);
      } else if ("ASSETS") {
        const response = await env["ASSETS"].fetch(request);
        return cloneResponse(response);
      } else {
        const response = await fetch(request);
        return cloneResponse(response);
      }
    }, "next");
    try {
      return await next();
    } catch (error) {
      if (isFailOpen) {
        const response = await env["ASSETS"].fetch(request);
        return cloneResponse(response);
      }
      throw error;
    }
  }
};
var cloneResponse = /* @__PURE__ */ __name((response) => (
  // https://fetch.spec.whatwg.org/#null-body-status
  new Response(
    [101, 204, 205, 304].includes(response.status) ? null : response.body,
    response
  )
), "cloneResponse");
export {
  pages_template_worker_default as default
};
