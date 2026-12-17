import { CORS_HEADERS, jsonResponse } from "./_innertube.js";

const NOISE_RE =
  /\s*[\(\[](?:official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?|visualizer|mv)|lyric(?:s)?(?:\s*video)?|audio|hd|4k|hq|full\s*song|explicit|clean|remastered[^)\]]*|feat\.?[^)\]]*|ft\.?[^)\]]*|slowed[^)\]]*|reverb[^)\]]*)[\)\]]/gi;
const LRC_RE = /\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]/g;
const OFFSET_RE = /\[offset:\s*([+-]?\d+)\s*\]/i;

function cleanMeta(rawTitle, rawArtist) {
  let artist = (rawArtist || "")
    .replace(/\s*-\s*Topic/gi, "")
    .replace(/VEVO/gi, "")
    .replace(/Official/gi, "")
    .split(",")[0]
    .split("&")[0]
    .split(/ feat\.| ft\./i)[0]
    .trim();

  let title = (rawTitle || "")
    .replace(NOISE_RE, "")
    .split(" | ")[0]
    .split(" // ")[0]
    .trim();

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
      const ms =
        frac.length === 1
          ? Number.parseInt(frac, 10) * 100
          : frac.length === 2
          ? Number.parseInt(frac, 10) * 10
          : frac.length === 3
          ? Number.parseInt(frac, 10)
          : 0;
      const timeMs = Math.max(0, mins * 60000 + secs * 1000 + ms - offsetMs);
      out.push({ timeMs, text });
    }
  }
  out.sort((a, b) => a.timeMs - b.timeMs);
  return out;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const rawTitle = url.searchParams.get("title") || "";
  const rawArtist = url.searchParams.get("artist") || "";
  const durationSec = Number.parseInt(url.searchParams.get("duration") || "0", 10) || 0;

  if (!rawTitle.trim()) return jsonResponse({ synced: false, lines: [] });

  const { title, artist } = cleanMeta(rawTitle, rawArtist);

  try {
    const params = new URLSearchParams({ track_name: title });
    if (artist) params.set("artist_name", artist);
    const resp = await fetch(`https://lrclib.net/api/search?${params.toString()}`, {
      headers: { "User-Agent": "OpusWeb/1.0 (https://github.com/killnbro-ui/Opus)" },
    });
    if (!resp.ok) return jsonResponse({ synced: false, lines: [] });
    const items = await resp.json();
    if (!Array.isArray(items) || !items.length) {
      return jsonResponse({ synced: false, lines: [] });
    }

    // Score candidates: prefer syncedLyrics + matching duration
    let best = null;
    let bestScore = -1e9;
    for (const it of items) {
      let score = 0;
      if (it.syncedLyrics) score += 1000;
      else if (it.plainLyrics) score += 200;
      else continue;
      if (durationSec > 10 && it.duration > 10) {
        score -= Math.abs(it.duration - durationSec) * 15;
      }
      if (score > bestScore) {
        bestScore = score;
        best = it;
      }
    }

    if (!best) return jsonResponse({ synced: false, lines: [] });
    if (best.syncedLyrics) {
      return jsonResponse(
        { synced: true, lines: parseLrc(best.syncedLyrics) },
        200,
        { "Cache-Control": "public, max-age=86400" }
      );
    }

    const plainLines = (best.plainLyrics || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const step = durationSec > 15 ? Math.floor((durationSec * 1000) / Math.max(plainLines.length, 1)) : 3500;
    return jsonResponse(
      {
        synced: false,
        lines: plainLines.map((text, idx) => ({ timeMs: idx * step, text })),
      },
      200,
      { "Cache-Control": "public, max-age=86400" }
    );
  } catch {
    return jsonResponse({ synced: false, lines: [] });
  }
}
