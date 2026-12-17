import { CORS_HEADERS, extractTracksFromYtm, jsonResponse, ytmPost } from "./_innertube.js";

const MOOD_QUERIES = {
  all: "top hits official audio",
  chill: "chill indie late night hits official audio",
  romance: "romantic love songs official audio",
  focus: "lofi chill beats focus official audio",
  workout: "high energy workout hip hop hits official audio",
  bollywood: "latest bollywood hindi hits official audio",
  pop: "trending pop hits official audio",
  rock: "classic rock hits official audio",
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const mood = (url.searchParams.get("mood") || "all").toLowerCase();
  const query = MOOD_QUERIES[mood] || MOOD_QUERIES.all;

  try {
    const data = await ytmPost("search", {
      query,
      params: "EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D",
    });
    const tracks = extractTracksFromYtm(data, 24);
    return jsonResponse(
      {
        mood,
        quickPicks: tracks.slice(0, 12),
        mixes: tracks.slice(12, 24),
      },
      200,
      { "Cache-Control": "public, max-age=600" }
    );
  } catch (err) {
    return jsonResponse({ mood, quickPicks: [], mixes: [], error: err.message }, 502);
  }
}
