// Shared YouTube Music InnerTube helpers for Cloudflare Pages Functions (Zero-Cost Edge)

export const IOS_UA =
  "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)";
export const VR_UA =
  "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
export const TV_UA = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version";
export const WEB_REMIX_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Range",
};

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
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

export async function ytmPost(endpoint, body) {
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
  const resp = await fetch(`https://music.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": WEB_REMIX_UA,
      Origin: "https://music.youtube.com",
      Referer: "https://music.youtube.com/",
      "X-YouTube-Client-Name": "67",
      "X-YouTube-Client-Version": "1.20250303.01.00",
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
          artist = subRuns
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
