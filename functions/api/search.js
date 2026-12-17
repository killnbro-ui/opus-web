import { CORS_HEADERS, extractTracksFromYtm, jsonResponse, ytmPost } from "./_innertube.js";

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  if (!q) return jsonResponse({ tracks: [] });

  try {
    // params "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D" filters YouTube Music specifically to Songs
    const data = await ytmPost("search", {
      query: q,
      params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D",
    });
    let tracks = extractTracksFromYtm(data, 28);
    if (tracks.length < 4) {
      const broad = await ytmPost("search", { query: q });
      const seen = new Set(tracks.map((t) => t.id));
      for (const t of extractTracksFromYtm(broad, 24)) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          tracks.push(t);
        }
      }
    }
    return jsonResponse({ tracks }, 200, { "Cache-Control": "public, max-age=300" });
  } catch (err) {
    return jsonResponse({ tracks: [], error: err.message || "Search failed" }, 502);
  }
}
