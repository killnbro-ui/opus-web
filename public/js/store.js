// Persistent localStorage state for Opus Web (Likes, Playlists, History, Settings, Queue, YTM Auth)

const STORAGE_KEY = "opus_web_state_v1";

export const DEFAULT_SETTINGS = {
  themeMode: "dark", // "dark" | "amoled" | "light" | "pink"
  accentHex: "#FFFFFF",
  playerStyle: "blur", // "blur" | "adaptive" | "classic"
  crossfadeSeconds: 5,
  liquidGlass: true,
  lyricsEnabled: true,
  autoRadio: true,
};

function createInitialState() {
  return {
    liked: [],
    history: [],
    playlists: [],
    recentSearches: [],
    settings: { ...DEFAULT_SETTINGS },
    queue: [],
    queueIndex: -1,
    ytmAuth: {
      cookie: "",
      name: "",
      handle: "",
      avatar: "",
      connectedAt: 0,
    },
  };
}

class OpusStore {
  constructor() {
    this.state = this.load();
    this.listeners = new Set();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createInitialState();
      const parsed = JSON.parse(raw);
      return {
        ...createInitialState(),
        ...parsed,
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        ytmAuth: { ...createInitialState().ytmAuth, ...(parsed.ytmAuth || {}) },
      };
    } catch {
      return createInitialState();
    }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore quota errors
    }
    for (const fn of this.listeners) fn(this.state);
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  isYtmSignedIn() {
    return Boolean(this.state.ytmAuth?.cookie && this.state.ytmAuth?.name);
  }

  getYtmCookie() {
    return this.state.ytmAuth?.cookie || "";
  }

  setYtmAuth({ cookie, name, handle, avatar }) {
    this.state.ytmAuth = {
      cookie: cookie || "",
      name: name || "YouTube Music",
      handle: handle || "",
      avatar: avatar || "",
      connectedAt: Date.now(),
    };
    this.save();
  }

  clearYtmAuth() {
    this.state.ytmAuth = { cookie: "", name: "", handle: "", avatar: "", connectedAt: 0 };
    this.save();
  }

  updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    this.save();
  }

  resetSetting(key) {
    if (key in DEFAULT_SETTINGS) {
      this.state.settings = { ...this.state.settings, [key]: DEFAULT_SETTINGS[key] };
      this.save();
    }
  }

  isLiked(trackId) {
    return this.state.liked.some((t) => t.id === trackId);
  }

  toggleLike(track) {
    if (!track?.id) return false;
    const idx = this.state.liked.findIndex((t) => t.id === track.id);
    if (idx >= 0) {
      this.state.liked.splice(idx, 1);
      this.save();
      return false;
    }
    this.state.liked.unshift({ ...track, localUrl: undefined });
    this.save();
    return true;
  }

  addHistory(track) {
    if (!track?.id || track.isLocal) return;
    this.state.history = [
      { ...track, localUrl: undefined },
      ...this.state.history.filter((t) => t.id !== track.id),
    ].slice(0, 60);
    this.save();
  }

  addRecentSearch(q) {
    const clean = (q || "").trim();
    if (!clean) return;
    this.state.recentSearches = [
      clean,
      ...this.state.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, 10);
    this.save();
  }

  createPlaylist(name) {
    const clean = (name || "").trim();
    if (!clean) return null;
    const pl = {
      id: `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: clean,
      createdAt: Date.now(),
      tracks: [],
    };
    this.state.playlists.unshift(pl);
    this.save();
    return pl;
  }

  addTrackToPlaylist(playlistId, track) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl || !track?.id) return false;
    if (!pl.tracks.some((t) => t.id === track.id)) {
      pl.tracks.push({ ...track, localUrl: undefined });
      this.save();
      return true;
    }
    return false;
  }

  removeTrackFromPlaylist(playlistId, trackId) {
    const pl = this.state.playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    pl.tracks = pl.tracks.filter((t) => t.id !== trackId);
    this.save();
  }

  deletePlaylist(playlistId) {
    this.state.playlists = this.state.playlists.filter((p) => p.id !== playlistId);
    this.save();
  }

  setQueueSnapshot(queue, queueIndex) {
    this.state.queue = queue.filter((t) => !t.isLocal).slice(0, 80);
    this.state.queueIndex = Math.min(queueIndex, this.state.queue.length - 1);
    this.save();
  }
}

export const store = new OpusStore();

// Contrast-safe accent helper (ported from Opus Android OpusTheme.kt)
export function ensureReadableAccent(hex, themeMode) {
  const clean = (hex || "#FFFFFF").replace("#", "");
  if (clean.length !== 6) return themeMode === "light" ? "#18181F" : themeMode === "pink" ? "#D81B60" : "#FFFFFF";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (themeMode === "light" && lum > 0.68) return "#18181F";
  if (themeMode === "pink" && lum > 0.65) return "#D81B60";
  if ((themeMode === "dark" || themeMode === "amoled") && lum < 0.22) return "#FFFFFF";
  return `#${clean}`;
}
