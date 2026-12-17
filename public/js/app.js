import { DEFAULT_SETTINGS, ensureReadableAccent, store } from "./store.js";
import { IS_IOS, OpusAudioEngine } from "./audio-engine.js";

const PLAY_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';
const MINI_PLAY_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const MINI_PAUSE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>';

const MOODS = [
  { id: "all", label: "All" },
  { id: "chill", label: "Chill" },
  { id: "romance", label: "Romance" },
  { id: "focus", label: "Focus" },
  { id: "bollywood", label: "Bollywood" },
  { id: "pop", label: "Pop" },
  { id: "workout", label: "Workout" },
  { id: "rock", label: "Rock" },
];

const ACCENT_PRESETS = ["#FFFFFF", "#34D399", "#60A5FA", "#F472B6", "#FBBF24", "#A78BFA", "#FB7185"];

const uiState = {
  tab: "home", // home | library | settings | search
  mood: "all",
  homeCache: {},
  homeLoading: false,
  searchQuery: "",
  searchResults: [],
  searchLoading: false,
  libraryBucket: null, // null | "liked" | "history" | playlistId
  playlistSort: "recent", // recent | az | count
  npOpen: false,
  npTab: "player", // player | lyrics | queue
  lyricsTrackId: null,
  lyricsLines: [],
  lyricsLoading: false,
  lyricsOffsetMs: 0,
  activeLyricIdx: -1,
  seeking: false,
};

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2400);
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function greetingText() {
  const h = new Date().getHours();
  if (h < 5) return "Late night";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  if (h < 22) return "Good evening";
  return "Late night";
}

const engine = new OpusAudioEngine(
  store,
  (trackChanged) => {
    syncPlayerUI(trackChanged);
    if (trackChanged) loadLyricsForCurrent();
  },
  showToast
);

// Apply theme & contrast-safe accent
function applyTheme() {
  const s = store.state.settings;
  document.documentElement.setAttribute("data-theme", s.themeMode);
  const readableAccent = ensureReadableAccent(s.accentHex, s.themeMode);
  document.documentElement.style.setProperty("--accent", readableAccent);

  const isLight = s.themeMode === "light" || s.themeMode === "pink";
  document.getElementById("brandMark").src = isLight
    ? "/icons/opus-mark-dark.png"
    : "/icons/opus-mark-white.png";
  document.getElementById("themeColorMeta").setAttribute(
    "content",
    s.themeMode === "amoled" ? "#000000" : s.themeMode === "light" ? "#F4F4F7" : s.themeMode === "pink" ? "#FCECF2" : "#0A0A0E"
  );
  document.body.classList.toggle("no-glass", !s.liquidGlass);
  document.getElementById("nowPlayingSheet").setAttribute("data-style", s.playerStyle);
}

// Navigation
function setTab(tab) {
  uiState.tab = tab;
  if (tab !== "library") uiState.libraryBucket = null;

  const navItems = document.querySelectorAll(".nav-item");
  const idxMap = { home: 0, library: 1, settings: 2 };
  navItems.forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));
  document.getElementById("searchFab").classList.toggle("active", tab === "search");

  const slider = document.getElementById("navSlider");
  if (tab in idxMap) {
    slider.style.opacity = "1";
    slider.style.transform = `translateX(${idxMap[tab] * 100}%)`;
  } else {
    slider.style.opacity = "0";
  }

  renderMain();
}

async function fetchHome(mood = uiState.mood, force = false) {
  if (!force && uiState.homeCache[mood]) return;
  uiState.homeLoading = true;
  if (uiState.tab === "home") renderMain();
  try {
    const resp = await fetch(`/api/home?mood=${encodeURIComponent(mood)}`);
    if (resp.ok) {
      uiState.homeCache[mood] = await resp.json();
    }
  } catch {
    showToast("Could not load feed — check connection");
  } finally {
    uiState.homeLoading = false;
    if (uiState.tab === "home") renderMain();
  }
}

async function runSearch(query) {
  const q = (query || "").trim();
  uiState.searchQuery = q;
  if (!q) {
    uiState.searchResults = [];
    renderMain();
    return;
  }
  store.addRecentSearch(q);
  uiState.searchLoading = true;
  renderMain();
  try {
    const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
    const data = resp.ok ? await resp.json() : { tracks: [] };
    uiState.searchResults = data.tracks || [];
  } catch {
    showToast("Search failed");
    uiState.searchResults = [];
  } finally {
    uiState.searchLoading = false;
    renderMain();
  }
}

function renderTrackRow(t, idx, list) {
  const isPlaying = engine.currentTrack?.id === t.id;
  return `
    <div class="track-row ${isPlaying ? "playing" : ""}" data-play-idx="${idx}">
      <img class="track-thumb" src="${esc(t.thumbnail || "/icons/icon-192.png")}" loading="lazy" alt="" />
      <div class="track-meta">
        <div class="track-title">${esc(t.title)}</div>
        <div class="track-sub">${esc(t.channel)}${t.durationStr ? ` · ${esc(t.durationStr)}` : ""}</div>
      </div>
      <button class="track-more" data-more-idx="${idx}" aria-label="Track options">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>
      </button>
    </div>
  `;
}

function bindTrackList(container, tracks) {
  container.querySelectorAll("[data-play-idx]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-more-idx]")) return;
      const i = Number(row.dataset.playIdx);
      if (tracks[i]) engine.playTrack(tracks[i], tracks, i);
    });
  });
  container.querySelectorAll("[data-more-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = Number(btn.dataset.moreIdx);
      if (tracks[i]) openTrackMenu(tracks[i]);
    });
  });
}

function renderMain() {
  const main = document.getElementById("mainView");
  const titleEl = document.getElementById("pageTitle");

  if (uiState.tab === "home") {
    titleEl.textContent = greetingText();
    const data = uiState.homeCache[uiState.mood];
    const quick = data?.quickPicks || [];
    const mixes = data?.mixes || [];

    const chipsHtml = MOODS.map(
      (m) => `<button class="chip ${uiState.mood === m.id ? "active" : ""}" data-mood="${m.id}">${m.label}</button>`
    ).join("");

    const recentGrid = (store.state.history.length ? store.state.history : quick).slice(0, 6);
    const gridHtml = recentGrid.length
      ? `<div class="quick-grid">${recentGrid
          .map(
            (t, i) => `
          <div class="quick-card ${engine.currentTrack?.id === t.id ? "playing" : ""}" data-recent-idx="${i}">
            <img src="${esc(t.thumbnail || "/icons/icon-192.png")}" loading="lazy" alt="" />
            <div class="quick-card-title">${esc(t.title)}</div>
          </div>`
          )
          .join("")}</div>`
      : "";

    main.innerHTML = `
      <div class="chip-row">${chipsHtml}</div>
      ${gridHtml}
      <div class="section-header">
        <div>
          <div class="section-eyebrow">START RADIO FROM A SONG</div>
          <h2 class="section-title">Quick picks</h2>
        </div>
        ${quick.length ? `<button id="playAllQuick" class="pill-action glass">Play all</button>` : ""}
      </div>
      ${
        uiState.homeLoading && !quick.length
          ? `<div class="empty-state"><strong>Loading music…</strong>Fetching fresh tracks from YouTube Music</div>`
          : `<div id="quickList" class="track-list">${quick.map((t, i) => renderTrackRow(t, i, quick)).join("")}</div>`
      }
      ${
        mixes.length
          ? `<div class="section-header"><div><h2 class="section-title">More mixes</h2></div></div>
             <div id="mixList" class="track-list">${mixes.map((t, i) => renderTrackRow(t, i, mixes)).join("")}</div>`
          : ""
      }
    `;

    main.querySelectorAll("[data-mood]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.mood = btn.dataset.mood;
        fetchHome(uiState.mood);
        renderMain();
      });
    });
    main.querySelectorAll("[data-recent-idx]").forEach((card) => {
      card.addEventListener("click", () => {
        const i = Number(card.dataset.recentIdx);
        if (recentGrid[i]) engine.playTrack(recentGrid[i], recentGrid, i);
      });
    });
    const playAll = main.querySelector("#playAllQuick");
    if (playAll && quick.length) {
      playAll.addEventListener("click", () => engine.playTrack(quick[0], quick, 0));
    }
    const qList = main.querySelector("#quickList");
    if (qList) bindTrackList(qList, quick);
    const mList = main.querySelector("#mixList");
    if (mList) bindTrackList(mList, mixes);
  } else if (uiState.tab === "search") {
    titleEl.textContent = "Search";
    main.innerHTML = `
      <form id="searchForm" class="search-box glass">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>
        <input id="searchInput" type="search" placeholder="Songs, artists, albums…" value="${esc(uiState.searchQuery)}" autocomplete="off" />
      </form>
      ${
        uiState.searchLoading
          ? `<div class="empty-state"><strong>Searching…</strong></div>`
          : uiState.searchResults.length
          ? `<div id="searchResults" class="track-list">${uiState.searchResults.map((t, i) => renderTrackRow(t, i, uiState.searchResults)).join("")}</div>`
          : store.state.recentSearches.length
          ? `<div class="section-header"><h2 class="section-title">Recent searches</h2></div>
             <div class="chip-row">${store.state.recentSearches.map((q) => `<button class="chip" data-recent-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>`
          : `<div class="empty-state"><strong>Find any song</strong>Search YouTube Music ad-free with lock-screen playback</div>`
      }
    `;
    const form = main.querySelector("#searchForm");
    const input = main.querySelector("#searchInput");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      input.blur();
      runSearch(input.value);
    });
    main.querySelectorAll("[data-recent-q]").forEach((btn) => {
      btn.addEventListener("click", () => runSearch(btn.dataset.recentQ));
    });
    const resEl = main.querySelector("#searchResults");
    if (resEl) bindTrackList(resEl, uiState.searchResults);
  } else if (uiState.tab === "library") {
    if (uiState.libraryBucket) {
      renderLibraryDetail(main, titleEl);
      return;
    }
    titleEl.textContent = "Library";
    const playlists = [...store.state.playlists];
    if (uiState.playlistSort === "az") playlists.sort((a, b) => a.name.localeCompare(b.name));
    else if (uiState.playlistSort === "count") playlists.sort((a, b) => b.tracks.length - a.tracks.length);

    main.innerHTML = `
      <div class="lib-buckets">
        <button class="lib-bucket glass" data-bucket="liked">
          <div style="font-size:20px">♥</div>
          <div class="lib-bucket-title">Liked Songs</div>
          <div class="lib-bucket-sub">${store.state.liked.length} tracks</div>
        </button>
        <button class="lib-bucket glass" data-bucket="history">
          <div style="font-size:20px">↺</div>
          <div class="lib-bucket-title">Recently Played</div>
          <div class="lib-bucket-sub">${store.state.history.length} tracks</div>
        </button>
      </div>

      <div class="section-header">
        <div><h2 class="section-title">Playlists</h2></div>
        <div style="display:flex;gap:6px">
          <button id="importLocalBtn" class="pill-action glass">Import Audio</button>
          <button id="newPlBtn" class="pill-action glass">+ New</button>
        </div>
      </div>
      <div class="chip-row">
        <button class="chip ${uiState.playlistSort === "recent" ? "active" : ""}" data-psort="recent">Recent</button>
        <button class="chip ${uiState.playlistSort === "az" ? "active" : ""}" data-psort="az">A–Z</button>
        <button class="chip ${uiState.playlistSort === "count" ? "active" : ""}" data-psort="count">Most songs</button>
      </div>
      ${
        playlists.length
          ? `<div class="track-list">${playlists
              .map(
                (pl) => `
              <div class="track-row" data-bucket="${esc(pl.id)}">
                <img class="track-thumb" src="${esc(pl.tracks[0]?.thumbnail || "/icons/icon-192.png")}" alt="" />
                <div class="track-meta">
                  <div class="track-title">${esc(pl.name)}</div>
                  <div class="track-sub">${pl.tracks.length} songs</div>
                </div>
              </div>`
              )
              .join("")}</div>`
          : `<div class="empty-state"><strong>No playlists yet</strong>Tap + New to create a playlist or Import Audio to play local files from your iPhone.</div>`
      }
    `;
    main.querySelectorAll("[data-bucket]").forEach((el) => {
      el.addEventListener("click", () => {
        uiState.libraryBucket = el.dataset.bucket;
        renderMain();
      });
    });
    main.querySelectorAll("[data-psort]").forEach((el) => {
      el.addEventListener("click", () => {
        uiState.playlistSort = el.dataset.psort;
        renderMain();
      });
    });
    main.querySelector("#newPlBtn").addEventListener("click", openCreatePlaylistModal);
    main.querySelector("#importLocalBtn").addEventListener("click", () => {
      document.getElementById("localAudioInput").click();
    });
  } else if (uiState.tab === "settings") {
    titleEl.textContent = "Settings";
    const s = store.state.settings;
    main.innerHTML = `
      <div class="ios-banner glass">
        <strong>iPhone Lock-Screen & Background Playback</strong>
        For the smoothest native feel on iPhone, tap Safari's <b>Share</b> button → <b>Add to Home Screen</b>, then launch Opus from your Home Screen. Audio stays playing when minimized or locked, with full Lock Screen artwork & AirPods controls.
      </div>

      <div class="settings-group glass">
        <h3 class="settings-group-title">Appearance</h3>
        <div class="setting-row">
          <div>
            <div class="setting-label">Theme</div>
            <div class="setting-desc">Adaptive contrast keeps Light & Baby Pink legible.</div>
          </div>
        </div>
        <div class="chip-row" style="padding-bottom:6px">
          ${["dark", "amoled", "light", "pink"]
            .map(
              (m) => `<button class="chip ${s.themeMode === m ? "active" : ""}" data-set-theme="${m}">${m === "amoled" ? "AMOLED" : m === "pink" ? "Baby Pink" : m[0].toUpperCase() + m.slice(1)}</button>`
            )
            .join("")}
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Accent Color</div>
            <div class="swatch-row">
              ${ACCENT_PRESETS.map(
                (hex) => `<button class="swatch ${s.accentHex.toUpperCase() === hex ? "active" : ""}" style="background:${hex}" data-set-accent="${hex}" aria-label="${hex}"></button>`
              ).join("")}
            </div>
          </div>
          <button class="pill-action glass" data-reset="accentHex">Reset</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Liquid Glass Blur</div>
            <div class="setting-desc">Real-time frosted glass surfaces across tabs and mini-player.</div>
          </div>
          <button class="switch ${s.liquidGlass ? "on" : ""}" data-toggle="liquidGlass" aria-label="Toggle Liquid Glass"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Now Playing Style</div>
          </div>
        </div>
        <div class="chip-row" style="padding-bottom:2px">
          ${["blur", "adaptive", "classic"]
            .map(
              (st) => `<button class="chip ${s.playerStyle === st ? "active" : ""}" data-set-style="${st}">${st === "blur" ? "Blur Glass" : st[0].toUpperCase() + st.slice(1)}</button>`
            )
            .join("")}
        </div>
      </div>

      <div class="settings-group glass">
        <h3 class="settings-group-title">Playback</h3>
        <div class="setting-row">
          <div>
            <div class="setting-label">Crossfade (${s.crossfadeSeconds}s)</div>
            <div class="setting-desc">${IS_IOS ? "iOS Safari controls volume via hardware; locked iPhone uses instant pre-warmed track handoff." : "Spotify-style dual-deck smoothstep overlap between tracks."}</div>
          </div>
          <button class="pill-action glass" data-reset="crossfadeSeconds">Reset</button>
        </div>
        <input id="cfRange" type="range" min="0" max="12" value="${s.crossfadeSeconds}" style="width:100%;margin-bottom:8px" />
        <div class="setting-row">
          <div>
            <div class="setting-label">Infinite Radio Queue</div>
            <div class="setting-desc">Automatically queues similar tracks so music keeps playing while locked.</div>
          </div>
          <button class="switch ${s.autoRadio ? "on" : ""}" data-toggle="autoRadio" aria-label="Toggle Auto Radio"></button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-label">Synced Lyrics</div>
            <div class="setting-desc">Gliding time-synced lyrics via LRCLIB.</div>
          </div>
          <button class="switch ${s.lyricsEnabled ? "on" : ""}" data-toggle="lyricsEnabled" aria-label="Toggle Lyrics"></button>
        </div>
      </div>
    `;

    main.querySelectorAll("[data-set-theme]").forEach((b) =>
      b.addEventListener("click", () => {
        store.updateSettings({ themeMode: b.dataset.setTheme });
        applyTheme();
        renderMain();
        showToast("Theme updated");
      })
    );
    main.querySelectorAll("[data-set-accent]").forEach((b) =>
      b.addEventListener("click", () => {
        store.updateSettings({ accentHex: b.dataset.setAccent });
        applyTheme();
        renderMain();
        showToast("Accent updated");
      })
    );
    main.querySelectorAll("[data-set-style]").forEach((b) =>
      b.addEventListener("click", () => {
        store.updateSettings({ playerStyle: b.dataset.setStyle });
        applyTheme();
        renderMain();
        showToast("Player style updated");
      })
    );
    main.querySelectorAll("[data-toggle]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.toggle;
        store.updateSettings({ [k]: !store.state.settings[k] });
        applyTheme();
        renderMain();
      })
    );
    main.querySelectorAll("[data-reset]").forEach((b) =>
      b.addEventListener("click", () => {
        store.resetSetting(b.dataset.reset);
        applyTheme();
        renderMain();
        showToast("Reset to default");
      })
    );
    const cf = main.querySelector("#cfRange");
    cf.addEventListener("change", () => {
      store.updateSettings({ crossfadeSeconds: Number(cf.value) });
      renderMain();
      showToast(`Crossfade: ${cf.value}s`);
    });
  }
}

function renderLibraryDetail(main, titleEl) {
  let tracks = [];
  let label = "Library";
  let plObj = null;

  if (uiState.libraryBucket === "liked") {
    label = "Liked Songs";
    tracks = store.state.liked;
  } else if (uiState.libraryBucket === "history") {
    label = "Recently Played";
    tracks = store.state.history;
  } else {
    plObj = store.state.playlists.find((p) => p.id === uiState.libraryBucket);
    label = plObj?.name || "Playlist";
    tracks = plObj?.tracks || [];
  }
  titleEl.textContent = label;

  main.innerHTML = `
    <div class="section-header" style="margin-top:4px">
      <button id="libBackBtn" class="pill-action glass">← Back</button>
      <div style="display:flex;gap:8px">
        ${tracks.length ? `<button id="libPlayAllBtn" class="pill-action glass">Play all</button>` : ""}
        ${plObj ? `<button id="libDelPlBtn" class="pill-action glass" style="color:var(--danger)">Delete</button>` : ""}
      </div>
    </div>
    ${
      tracks.length
        ? `<div id="libDetailList" class="track-list">${tracks.map((t, i) => renderTrackRow(t, i, tracks)).join("")}</div>`
        : `<div class="empty-state"><strong>Nothing here yet</strong>Like songs or add tracks from any menu.</div>`
    }
  `;

  main.querySelector("#libBackBtn").addEventListener("click", () => {
    uiState.libraryBucket = null;
    renderMain();
  });
  const playAll = main.querySelector("#libPlayAllBtn");
  if (playAll) playAll.addEventListener("click", () => engine.playTrack(tracks[0], tracks, 0));
  const delBtn = main.querySelector("#libDelPlBtn");
  if (delBtn && plObj) {
    delBtn.addEventListener("click", () => {
      store.deletePlaylist(plObj.id);
      uiState.libraryBucket = null;
      showToast("Playlist deleted");
      renderMain();
    });
  }
  const listEl = main.querySelector("#libDetailList");
  if (listEl) bindTrackList(listEl, tracks);
}

// Now Playing Sync
function syncPlayerUI(trackChanged = false) {
  const t = engine.currentTrack;
  const mini = document.getElementById("miniPlayer");

  if (!t) {
    mini.classList.add("hidden");
    return;
  }

  mini.classList.remove("hidden");
  document.getElementById("miniThumb").src = t.thumbnail || "/icons/icon-192.png";
  document.getElementById("miniTitle").textContent = t.title;
  document.getElementById("miniArtist").textContent = engine.isBuffering ? "Buffering…" : t.channel;
  document.getElementById("miniPlayBtn").innerHTML = engine.isPlaying ? MINI_PAUSE_SVG : MINI_PLAY_SVG;

  const pos = engine.currentTime;
  const dur = engine.duration || 1;
  const pct = Math.max(0, Math.min(100, (pos / dur) * 100));
  document.getElementById("miniProgressFill").style.width = `${pct}%`;

  if (trackChanged) {
    const art = t.thumbnail || "/icons/icon-512.png";
    document.getElementById("npArt").src = art;
    document.getElementById("npBackdrop").style.backgroundImage = `url("${art}")`;
    document.getElementById("ambientGlow").style.backgroundImage = `url("${art}")`;
    document.getElementById("npTitle").textContent = t.title;
    document.getElementById("npArtist").textContent = t.channel;
    renderQueue();
    if (uiState.tab === "home" || uiState.tab === "search" || uiState.tab === "library") {
      renderMain();
    }
  }

  document.getElementById("npQuality").textContent = engine.qualityLabel;
  document.getElementById("npPlayBtn").innerHTML = engine.isPlaying ? PAUSE_SVG : PLAY_SVG;
  document.getElementById("npLikeBtn").classList.toggle("liked", store.isLiked(t.id));
  document.getElementById("npShuffleBtn").classList.toggle("active", engine.shuffle);
  document.getElementById("npRepeatBtn").classList.toggle("active", engine.repeatMode !== "off");

  if (!uiState.seeking) {
    const seek = document.getElementById("npSeek");
    seek.max = String(dur);
    seek.value = String(Math.min(pos, dur));
  }
  document.getElementById("npPos").textContent = fmtTime(pos);
  document.getElementById("npRem").textContent = `-${fmtTime(Math.max(0, dur - pos))}`;

  syncActiveLyric(pos * 1000);
}

async function loadLyricsForCurrent() {
  const t = engine.currentTrack;
  uiState.lyricsOffsetMs = 0;
  updateSyncLabel();
  if (!t || !store.state.settings.lyricsEnabled) {
    uiState.lyricsLines = [];
    uiState.lyricsTrackId = null;
    renderLyrics();
    return;
  }
  if (uiState.lyricsTrackId === t.id) return;
  uiState.lyricsTrackId = t.id;
  uiState.lyricsLoading = true;
  uiState.lyricsLines = [];
  uiState.activeLyricIdx = -1;
  renderLyrics();

  try {
    const params = new URLSearchParams({
      title: t.title || "",
      artist: t.channel || "",
      duration: String(Math.round(t.durationSec || 0)),
    });
    const resp = await fetch(`/api/lyrics?${params.toString()}`);
    const data = resp.ok ? await resp.json() : { lines: [] };
    if (uiState.lyricsTrackId === t.id) {
      uiState.lyricsLines = data.lines || [];
    }
  } catch {
    uiState.lyricsLines = [];
  } finally {
    if (uiState.lyricsTrackId === t.id) {
      uiState.lyricsLoading = false;
      renderLyrics();
    }
  }
}

function renderLyrics() {
  const box = document.getElementById("lyricsContainer");
  const inlineBtn = document.getElementById("npInlineLyric");
  if (!store.state.settings.lyricsEnabled) {
    box.innerHTML = `<div class="lyrics-empty">Lyrics disabled in Settings</div>`;
    inlineBtn.textContent = "Lyrics disabled";
    inlineBtn.classList.remove("has-lyric");
    return;
  }
  if (uiState.lyricsLoading) {
    box.innerHTML = `<div class="lyrics-empty">Fetching synced lyrics…</div>`;
    inlineBtn.textContent = "Loading lyrics…";
    inlineBtn.classList.remove("has-lyric");
    return;
  }
  if (!uiState.lyricsLines.length) {
    box.innerHTML = `<div class="lyrics-empty">No lyrics found for this track</div>`;
    inlineBtn.textContent = "Tap for lyrics";
    inlineBtn.classList.remove("has-lyric");
    return;
  }
  box.innerHTML = uiState.lyricsLines
    .map((l, i) => `<div class="lyric-line" data-lidx="${i}">${esc(l.text)}</div>`)
    .join("");
  box.querySelectorAll(".lyric-line").forEach((el) => {
    el.addEventListener("click", () => {
      const i = Number(el.dataset.lidx);
      const line = uiState.lyricsLines[i];
      if (line) {
        engine.seekTo(Math.max(0, (line.timeMs - uiState.lyricsOffsetMs) / 1000));
      }
    });
  });
}

function syncActiveLyric(posMs) {
  if (!uiState.lyricsLines.length) return;
  const adj = Math.max(0, posMs + uiState.lyricsOffsetMs);
  let idx = -1;
  for (let i = 0; i < uiState.lyricsLines.length; i++) {
    if (uiState.lyricsLines[i].timeMs <= adj + 90) idx = i;
    else break;
  }
  if (idx === uiState.activeLyricIdx) return;
  uiState.activeLyricIdx = idx;

  const inlineBtn = document.getElementById("npInlineLyric");
  if (idx >= 0 && uiState.lyricsLines[idx]) {
    inlineBtn.textContent = uiState.lyricsLines[idx].text;
    inlineBtn.classList.add("has-lyric");
  }

  const nodes = document.querySelectorAll("#lyricsContainer .lyric-line");
  nodes.forEach((n, i) => {
    n.classList.toggle("active", i === idx);
    n.classList.toggle("near", Math.abs(i - idx) === 1);
  });
  if (idx >= 0 && nodes[idx] && uiState.npOpen && uiState.npTab === "lyrics") {
    nodes[idx].scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function updateSyncLabel() {
  const btn = document.getElementById("syncResetBtn");
  if (uiState.lyricsOffsetMs === 0) btn.textContent = "Sync";
  else {
    const s = (uiState.lyricsOffsetMs / 1000).toFixed(1);
    btn.textContent = uiState.lyricsOffsetMs > 0 ? `+${s}s` : `${s}s`;
  }
}

function renderQueue() {
  const qEl = document.getElementById("queueList");
  if (!engine.queue.length) {
    qEl.innerHTML = `<div class="lyrics-empty">Queue is empty</div>`;
    return;
  }
  qEl.innerHTML = engine.queue
    .map(
      (t, i) => `
      <div class="track-row ${i === engine.queueIndex ? "playing" : ""}" data-qidx="${i}">
        <img class="track-thumb" src="${esc(t.thumbnail || "/icons/icon-192.png")}" alt="" />
        <div class="track-meta">
          <div class="track-title">${esc(t.title)}</div>
          <div class="track-sub">${esc(t.channel)}</div>
        </div>
        ${i !== engine.queueIndex ? `<button class="track-more" data-qdel="${i}" aria-label="Remove">✕</button>` : ""}
      </div>`
    )
    .join("");
  qEl.querySelectorAll("[data-qidx]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-qdel]")) return;
      const i = Number(row.dataset.qidx);
      engine.playTrack(engine.queue[i], engine.queue, i);
    });
  });
  qEl.querySelectorAll("[data-qdel]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      engine.removeFromQueue(Number(btn.dataset.qdel));
      renderQueue();
    });
  });
}

// Modals
function openModal(html) {
  const overlay = document.getElementById("modalOverlay");
  const card = document.getElementById("modalCard");
  card.innerHTML = html;
  overlay.classList.remove("hidden");
}
function closeModal() {
  document.getElementById("modalOverlay").classList.add("hidden");
}

function openTrackMenu(track) {
  const liked = store.isLiked(track.id);
  openModal(`
    <h3 class="modal-title">${esc(track.title)}</h3>
    <div class="modal-btn-list">
      <button class="modal-btn" id="mPlayNext">Play Next</button>
      <button class="modal-btn" id="mAddQ">Add to Queue</button>
      <button class="modal-btn" id="mLike">${liked ? "Remove from Liked Songs" : "Add to Liked Songs"}</button>
      <button class="modal-btn" id="mAddPl">Add to Playlist…</button>
      <button class="modal-btn" id="mCancel" style="text-align:center;opacity:0.7">Cancel</button>
    </div>
  `);
  document.getElementById("mPlayNext").onclick = () => { engine.playNextInQueue(track); closeModal(); };
  document.getElementById("mAddQ").onclick = () => { engine.addToQueue(track); closeModal(); };
  document.getElementById("mLike").onclick = () => {
    const nowLiked = store.toggleLike(track);
    showToast(nowLiked ? "Added to Liked Songs" : "Removed from Liked Songs");
    syncPlayerUI();
    closeModal();
  };
  document.getElementById("mAddPl").onclick = () => openAddToPlaylistModal(track);
  document.getElementById("mCancel").onclick = closeModal;
}

function openCreatePlaylistModal(trackToAdd = null) {
  openModal(`
    <h3 class="modal-title">New Playlist</h3>
    <input id="plNameInput" class="modal-input" type="text" placeholder="Playlist name…" />
    <div class="modal-btn-list">
      <button class="modal-btn" id="plSaveBtn" style="text-align:center">Create</button>
      <button class="modal-btn" id="plCancelBtn" style="text-align:center;opacity:0.7">Cancel</button>
    </div>
  `);
  const inp = document.getElementById("plNameInput");
  inp.focus();
  document.getElementById("plSaveBtn").onclick = () => {
    const pl = store.createPlaylist(inp.value);
    if (!pl) return;
    if (trackToAdd) store.addTrackToPlaylist(pl.id, trackToAdd);
    showToast(`Created "${pl.name}"`);
    closeModal();
    renderMain();
  };
  document.getElementById("plCancelBtn").onclick = closeModal;
}

function openAddToPlaylistModal(track) {
  const pls = store.state.playlists;
  openModal(`
    <h3 class="modal-title">Add to Playlist</h3>
    <div class="modal-btn-list">
      <button class="modal-btn" id="mNewPl">+ Create New Playlist</button>
      ${pls.map((p) => `<button class="modal-btn" data-add-pl="${esc(p.id)}">${esc(p.name)} (${p.tracks.length})</button>`).join("")}
      <button class="modal-btn" id="mClosePl" style="text-align:center;opacity:0.7">Cancel</button>
    </div>
  `);
  document.getElementById("mNewPl").onclick = () => openCreatePlaylistModal(track);
  document.getElementById("mClosePl").onclick = closeModal;
  document.querySelectorAll("[data-add-pl]").forEach((btn) => {
    btn.onclick = () => {
      const added = store.addTrackToPlaylist(btn.dataset.addPl, track);
      showToast(added ? "Added to playlist" : "Already in playlist");
      closeModal();
    };
  });
}

function openSleepModal() {
  openModal(`
    <h3 class="modal-title">Sleep Timer</h3>
    <div class="modal-btn-list">
      ${[15, 30, 45, 60].map((m) => `<button class="modal-btn" data-sleep="${m}">${m} minutes</button>`).join("")}
      <button class="modal-btn" data-sleep="0" style="color:var(--danger)">Turn Off</button>
      <button class="modal-btn" id="sleepCancel" style="text-align:center;opacity:0.7">Close</button>
    </div>
  `);
  document.querySelectorAll("[data-sleep]").forEach((b) => {
    b.onclick = () => { engine.setSleepTimer(Number(b.dataset.sleep)); closeModal(); };
  });
  document.getElementById("sleepCancel").onclick = closeModal;
}

// Now Playing Sheet open/close & tabs
function setNpOpen(open) {
  uiState.npOpen = open;
  const sheet = document.getElementById("nowPlayingSheet");
  sheet.classList.toggle("hidden", !open);
  sheet.setAttribute("aria-hidden", String(!open));
  if (open && uiState.npTab === "lyrics") {
    const active = document.querySelector("#lyricsContainer .lyric-line.active");
    if (active) active.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function setNpTab(tab) {
  uiState.npTab = tab;
  document.querySelectorAll(".np-tab").forEach((b) => b.classList.toggle("active", b.dataset.npTab === tab));
  document.getElementById("npPlayerPane").classList.toggle("active", tab === "player");
  document.getElementById("npLyricsPane").classList.toggle("active", tab === "lyrics");
  document.getElementById("npQueuePane").classList.toggle("active", tab === "queue");
  if (tab === "queue") renderQueue();
  if (tab === "lyrics") {
    const active = document.querySelector("#lyricsContainer .lyric-line.active");
    if (active) active.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

// Wire Static Events
function wireEvents() {
  document.body.addEventListener("touchstart", () => engine.unlockForIOS(), { once: true, passive: true });
  document.body.addEventListener("click", () => engine.unlockForIOS(), { once: true });

  document.querySelectorAll(".nav-item, #searchFab").forEach((btn) => {
    btn.addEventListener("click", () => setTab(btn.dataset.tab));
  });
  document.getElementById("brandBtn").addEventListener("click", () => setTab("home"));
  document.getElementById("topSleepBtn").addEventListener("click", openSleepModal);
  document.getElementById("topLikedBtn").addEventListener("click", () => {
    uiState.libraryBucket = "liked";
    setTab("library");
  });

  document.getElementById("miniPlayer").addEventListener("click", (e) => {
    if (e.target.closest(".mini-btn")) return;
    setNpOpen(true);
  });
  document.getElementById("miniPlayBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    engine.togglePlayPause();
  });
  document.getElementById("miniNextBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    engine.playNext();
  });

  document.getElementById("npCloseBtn").addEventListener("click", () => setNpOpen(false));
  document.querySelectorAll(".np-tab").forEach((b) => {
    b.addEventListener("click", () => setNpTab(b.dataset.npTab));
  });
  document.getElementById("npLyricsQuickBtn").addEventListener("click", () => setNpTab("lyrics"));
  document.getElementById("npInlineLyric").addEventListener("click", () => setNpTab("lyrics"));
  document.getElementById("npQueueQuickBtn").addEventListener("click", () => setNpTab("queue"));

  document.getElementById("npStyleCycleBtn").addEventListener("click", () => {
    const order = ["blur", "adaptive", "classic"];
    const next = order[(order.indexOf(store.state.settings.playerStyle) + 1) % order.length];
    store.updateSettings({ playerStyle: next });
    applyTheme();
    showToast(`Player style: ${next === "blur" ? "Blur Glass" : next[0].toUpperCase() + next.slice(1)}`);
  });

  document.getElementById("npPlayBtn").addEventListener("click", () => engine.togglePlayPause());
  document.getElementById("npPrevBtn").addEventListener("click", () => engine.playPrev());
  document.getElementById("npNextBtn").addEventListener("click", () => engine.playNext());
  document.getElementById("npLikeBtn").addEventListener("click", () => {
    if (!engine.currentTrack) return;
    const liked = store.toggleLike(engine.currentTrack);
    showToast(liked ? "Added to Liked Songs" : "Removed from Liked Songs");
    syncPlayerUI();
  });
  document.getElementById("npAddPlBtn").addEventListener("click", () => {
    if (engine.currentTrack) openAddToPlaylistModal(engine.currentTrack);
  });
  document.getElementById("npShuffleBtn").addEventListener("click", () => {
    engine.shuffle = !engine.shuffle;
    showToast(engine.shuffle ? "Shuffle on" : "Shuffle off");
    syncPlayerUI();
  });
  document.getElementById("npRepeatBtn").addEventListener("click", () => {
    const order = ["off", "all", "one"];
    engine.repeatMode = order[(order.indexOf(engine.repeatMode) + 1) % order.length];
    showToast(`Repeat: ${engine.repeatMode}`);
    syncPlayerUI();
  });

  const seek = document.getElementById("npSeek");
  seek.addEventListener("input", () => {
    uiState.seeking = true;
    document.getElementById("npPos").textContent = fmtTime(Number(seek.value));
  });
  seek.addEventListener("change", () => {
    uiState.seeking = false;
    engine.seekTo(Number(seek.value));
  });

  document.getElementById("syncMinusBtn").addEventListener("click", () => {
    uiState.lyricsOffsetMs -= 500;
    updateSyncLabel();
  });
  document.getElementById("syncResetBtn").addEventListener("click", () => {
    uiState.lyricsOffsetMs = 0;
    updateSyncLabel();
  });
  document.getElementById("syncPlusBtn").addEventListener("click", () => {
    uiState.lyricsOffsetMs += 500;
    updateSyncLabel();
  });

  document.getElementById("modalOverlay").addEventListener("click", (e) => {
    if (e.target.id === "modalOverlay") closeModal();
  });

  // Local audio file import (works offline on iPhone Files & Desktop)
  document.getElementById("localAudioInput").addEventListener("change", (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    const localTracks = files.map((f, idx) => ({
      id: `local_${Date.now()}_${idx}`,
      title: f.name.replace(/\.[^.]+$/, ""),
      channel: "Local Audio",
      durationStr: "",
      durationSec: 0,
      thumbnail: "/icons/icon-512.png",
      isLocal: true,
      localUrl: URL.createObjectURL(f),
    }));
    engine.playTrack(localTracks[0], localTracks, 0);
    showToast(`Loaded ${localTracks.length} local track(s)`);
    e.target.value = "";
  });

  // Swipe down on Now Playing header to dismiss
  let touchStartY = 0;
  const npHeader = document.querySelector(".np-header");
  npHeader.addEventListener("touchstart", (e) => { touchStartY = e.touches[0].clientY; }, { passive: true });
  npHeader.addEventListener("touchend", (e) => {
    if (e.changedTouches[0].clientY - touchStartY > 55) setNpOpen(false);
  }, { passive: true });
}

// Register Service Worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

// Restore saved queue metadata (without autoplaying)
if (store.state.queue.length && store.state.queueIndex >= 0) {
  engine.queue = [...store.state.queue];
  engine.queueIndex = store.state.queueIndex;
}

applyTheme();
wireEvents();
setTab("home");
fetchHome("all");
syncPlayerUI(true);
