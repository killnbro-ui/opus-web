import {
  CORS_HEADERS,
  extractHomeShelves,
  extractTracksFromYtm,
  jsonResponse,
  ytmPost,
} from "./_innertube.js";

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

async function handleHome(mood, cookie) {
  // Personalized YouTube Music Home feed when signed in and on "all"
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
            mixes,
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
          mixes: [],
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
          params: "EgWKAQIIAWoKEAkQBRAKEAMQBA==",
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
        mixes: tracks.slice(12, 24),
      },
      200,
      { "Cache-Control": cookie ? "private, no-store" : "public, max-age=600" }
    );
  } catch (err) {
    return jsonResponse({ mood, quickPicks: [], mixes: [], error: err.message }, 502);
  }
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const mood = (url.searchParams.get("mood") || "all").toLowerCase();
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  return handleHome(mood, cookie);
}

export async function onRequestPost({ request }) {
  const body = await request.json().catch(() => ({}));
  const mood = (body.mood || "all").toLowerCase();
  const cookie = (request.headers.get("X-YTM-Cookie") || body.cookie || "").trim();
  return handleHome(mood, cookie);
}
