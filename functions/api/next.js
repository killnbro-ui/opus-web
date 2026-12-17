import { CORS_HEADERS, jsonResponse, parseDurationToSec, upgradeThumbUrl, ytmPost } from "./_innertube.js";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const videoId = (url.searchParams.get("id") || "").trim();
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return jsonResponse({ tracks: [] }, 400);
  }

  try {
    const data = await ytmPost("next", {
      videoId,
      playlistId: `RDAMVM${videoId}`,
      isAudioOnly: true,
    });

    const tracks = [];
    const seen = new Set([videoId]);

    function walk(node) {
      if (!node || typeof node !== "object" || tracks.length >= 20) return;
      if (Array.isArray(node)) {
        for (const x of node) walk(x);
        return;
      }
      const r = node.playlistPanelVideoRenderer;
      if (r?.videoId && !seen.has(r.videoId)) {
        seen.add(r.videoId);
        const title = (r.title?.runs || []).map((x) => x.text).join("").trim();
        const artist = (r.longBylineText?.runs || r.shortBylineText?.runs || [])
          .map((x) => (x.text || "").trim())
          .filter((t) => t && t !== "•" && t !== "·")[0] || "Unknown Artist";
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
            thumbnail: upgradeThumbUrl(rawThumb, r.videoId),
          });
        }
      }
      for (const k of Object.keys(node)) walk(node[k]);
    }

    walk(data);
    return jsonResponse({ tracks }, 200, { "Cache-Control": "public, max-age=600" });
  } catch (err) {
    return jsonResponse({ tracks: [], error: err.message }, 502);
  }
}
