import {
  CORS_HEADERS,
  extractPlaylistsFromYtm,
  extractTracksFromYtm,
  jsonResponse,
  ytmPost,
} from "./_innertube.js";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost({ request }) {
  try {
    const body = await request.json().catch(() => ({}));
    const type = (body.type || "playlists").toLowerCase();
    const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();

    if (type === "playlists") {
      if (!cookie) {
        return jsonResponse({ playlists: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store",
        });
      }
      const data = await ytmPost("browse", { browseId: "FEmusic_liked_playlists" }, cookie);
      const playlists = extractPlaylistsFromYtm(data);
      return jsonResponse({ playlists }, 200, { "Cache-Control": "private, no-store" });
    }

    if (type === "liked") {
      if (!cookie) {
        return jsonResponse({ tracks: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store",
        });
      }
      const data = await ytmPost("browse", { browseId: "FEmusic_liked_videos" }, cookie);
      const tracks = extractTracksFromYtm(data, 100);
      return jsonResponse({ tracks }, 200, { "Cache-Control": "private, no-store" });
    }

    if (type === "history") {
      if (!cookie) {
        return jsonResponse({ tracks: [], error: "Not signed in" }, 401, {
          "Cache-Control": "private, no-store",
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
        "Cache-Control": cookie ? "private, no-store" : "public, max-age=300",
      });
    }

    return jsonResponse({ error: "Unsupported library type" }, 400);
  } catch (err) {
    return jsonResponse({ error: err.message || "Library fetch failed" }, 502, {
      "Cache-Control": "private, no-store",
    });
  }
}
