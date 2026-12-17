import { CORS_HEADERS, extractTracksFromYtm, jsonResponse, ytmPost } from "./_innertube.js";

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://api.piped.private.coffee",
  "https://pipedapi.darkness.services",
];

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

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
          thumbnail: it.thumbnail || `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        });
      }
      if (tracks.length) return tracks.slice(0, 24);
    } catch {
      // Try next instance
    }
  }
  return [];
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const cookie = (request.headers.get("X-YTM-Cookie") || "").trim();
  if (!q) return jsonResponse({ tracks: [] });

  const tracks = [];
  const seen = new Set();
  const pushUnique = (list) => {
    for (const t of list) {
      if (t?.id && !seen.has(t.id)) {
        seen.add(t.id);
        tracks.push(t);
      }
    }
  };

  // 1. YouTube Music Songs-filtered search (raw base64 params with ==, NOT %3D%3D)
  try {
    const data = await ytmPost(
      "search",
      {
        query: q,
        params: "EgWKAQIIAWoKEAkQBRAKEAMQBA==",
      },
      cookie
    );
    pushUnique(extractTracksFromYtm(data, 28));
  } catch {
    // Fall through to broad YTM search
  }

  // 2. Broad YouTube Music search (covers albums, videos, covers, regional tracks)
  if (tracks.length < 8) {
    try {
      const broad = await ytmPost("search", { query: q }, cookie);
      pushUnique(extractTracksFromYtm(broad, 28));
    } catch {
      // Fall through to Piped fallback
    }
  }

  // 3. Piped fallback if YouTube Music edge IP is rate-limited
  if (tracks.length === 0) {
    pushUnique(await searchPipedFallback(q));
  }

  return jsonResponse({ tracks }, 200, {
    "Cache-Control": cookie ? "private, no-store" : "public, max-age=300",
  });
}
