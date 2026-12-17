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
  libraryBucket: null, // null | "liked" | "history" | "ytm_liked" | "ytm_history" | "ytm_pl:<id>" | playlistId
  playlistSort: "recent", // recent | az | count
  ytmPlaylists: [],
  ytmPlaylistsLoaded: false,
  ytmPlaylistsLoading: false,
  ytmBucketTitle: "",
  ytmBucketTracks: [],
  ytmBucketLoading: false,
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
function setTab(tab, push = true) {
  if (push && (uiState.tab !== tab || uiState.libraryBucket)) {
    history.pushState({ opus: true, tab, libraryBucket: null }, "", `#${tab}`);
  }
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

function parseYtmCookieInput(raw) {
  const txt = (raw || "").trim();
  if (!txt) return "";
  // Support DevTools "Copy as cURL" (-b '...' or -H 'cookie: ...')
  const curlB = txt.match(/(?:^|\s)-b\s+['"]([^'"]+)['"]/i);
  if (curlB?.[1] && curlB[1].includes("=")) return curlB[1].trim();
  const curlH = txt.match(/-H\s+['"]cookie:\s*([^'"]+)['"]/i);
  if (curlH?.[1]) return curlH[1].trim();
  // Support DevTools "Copy as fetch" ("cookie": "...")
  const fetchC = txt.match(/["']cookie["']\s*:\s*["']([^"']+)["']/i);
  if (fetchC?.[1]) return fetchC[1].trim();
  // Support DevTools "Copy request headers" (multi-line with cookie: ...)
  const headerLine = txt.match(/^cookie:\s*(.+)$/im);
  if (headerLine?.[1]) return headerLine[1].trim();
  // Raw cookie string
  return txt.replace(/^cookie:\s*/i, "").replace(/^['"]|['"]$/g, "").replace(/[\r\n]+/g, " ").trim();
}

async function fetchHome(mood = uiState.mood, force = false) {
  if (!force && uiState.homeCache[mood]) return;
  uiState.homeLoading = true;
  if (uiState.tab === "home") renderMain();
  try {
    const cookie = store.getYtmCookie();
    const resp = cookie
      ? await fetch("/api/home", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-YTM-Cookie": cookie },
          body: JSON.stringify({ mood }),
        })
      : await fetch(`/api/home?mood=${encodeURIComponent(mood)}`);

    if (resp.status === 401 && cookie) {
      showToast("YouTube Music session expired — reconnect in Settings");
      // Fallback to unauthenticated feed so Home still loads
      const fallback = await fetch(`/api/home?mood=${encodeURIComponent(mood)}`);
      if (fallback.ok) uiState.homeCache[mood] = await fallback.json();
    } else if (resp.ok) {
      uiState.homeCache[mood] = await resp.json();
    }
  } catch {
    showToast("Could not load feed — check connection");
  } finally {
    uiState.homeLoading = false;
    if (uiState.tab === "home") renderMain();
  }
}

async function fetchYtmPlaylists(force = false) {
  const cookie = store.getYtmCookie();
  if (!cookie) return;
  if (!force && (uiState.ytmPlaylistsLoaded || uiState.ytmPlaylistsLoading)) return;
  uiState.ytmPlaylistsLoading = true;
  if (uiState.tab === "library") renderMain();
  try {
    const resp = await fetch("/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-YTM-Cookie": cookie },
      body: JSON.stringify({ type: "playlists" }),
    });
    if (resp.ok) {
      const data = await resp.json();
      uiState.ytmPlaylists = data.playlists || [];
      uiState.ytmPlaylistsLoaded = true;
    }
  } catch {
    // Silent fallback
  } finally {
    uiState.ytmPlaylistsLoading = false;
    if (uiState.tab === "library") renderMain();
  }
}

async function openYtmBucket(type, title, browseId = "") {
  const cookie = store.getYtmCookie();
  uiState.libraryBucket = type === "playlist" ? `ytm_pl:${browseId}` : `ytm_${type}`;
  history.pushState({ opus: true, tab: "library", libraryBucket: uiState.libraryBucket }, "", `#library/${encodeURIComponent(uiState.libraryBucket)}`);
  uiState.ytmBucketTitle = title;
  uiState.ytmBucketTracks = [];
  uiState.ytmBucketLoading = true;
  renderMain();
  try {
    const resp = await fetch("/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(cookie ? { "X-YTM-Cookie": cookie } : {}) },
      body: JSON.stringify({ type, browseId }),
    });
    if (resp.ok) {
      const data = await resp.json();
      uiState.ytmBucketTracks = data.tracks || [];
    } else {
      showToast("Could not load YouTube Music list");
    }
  } catch {
    showToast("Network error loading playlist");
  } finally {
    uiState.ytmBucketLoading = false;
    if (uiState.tab === "library") renderMain();
  }
}

let searchDebounceTimer = null;
let searchReqSeq = 0;

function renderSearchResultsOnly() {
  const wrap = document.getElementById("searchResultsWrap");
  if (!wrap) {
    if (uiState.tab === "search") renderMain();
    return;
  }
  if (uiState.searchLoading) {
    wrap.innerHTML = `<div class="empty-state"><strong>Searching…</strong>Finding songs on YouTube Music</div>`;
    return;
  }
  if (uiState.searchResults.length) {
    wrap.innerHTML = `<div id="searchResults" class="track-list">${uiState.searchResults
      .map((t, i) => renderTrackRow(t, i, uiState.searchResults))
      .join("")}</div>`;
    bindTrackList(wrap.querySelector("#searchResults"), uiState.searchResults);
    return;
  }
  if (uiState.searchQuery) {
    wrap.innerHTML = `<div class="empty-state"><strong>No songs found</strong>Try a different song name or artist</div>`;
    return;
  }
  if (store.state.recentSearches.length) {
    wrap.innerHTML = `<div class="section-header"><h2 class="section-title">Recent searches</h2></div>
      <div class="chip-row">${store.state.recentSearches
        .map((q) => `<button class="chip" data-recent-q="${esc(q)}">${esc(q)}</button>`)
        .join("")}</div>`;
    wrap.querySelectorAll("[data-recent-q]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inp = document.getElementById("searchInput");
        if (inp) inp.value = btn.dataset.recentQ;
        runSearch(btn.dataset.recentQ, true);
      });
    });
    return;
  }
  wrap.innerHTML = `<div class="empty-state"><strong>Find any song</strong>Search YouTube Music ad-free with lock-screen playback</div>`;
}

async function runSearch(query, saveHistory = true) {
  const q = (query || "").trim();
  uiState.searchQuery = q;
  if (!q) {
    uiState.searchResults = [];
    uiState.searchLoading = false;
    renderSearchResultsOnly();
    return;
  }
  if (saveHistory) store.addRecentSearch(q);
  const seq = ++searchReqSeq;
  uiState.searchLoading = true;
  renderSearchResultsOnly();
  try {
    const cookie = store.getYtmCookie();
    const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}`, {
      headers: cookie ? { "X-YTM-Cookie": cookie } : {},
    });
    if (seq !== searchReqSeq) return;
    const data = resp.ok ? await resp.json() : { tracks: [] };
    uiState.searchResults = data.tracks || [];
  } catch {
    if (seq !== searchReqSeq) return;
    showToast("Search failed — check connection");
    uiState.searchResults = [];
  } finally {
    if (seq === searchReqSeq) {
      uiState.searchLoading = false;
      renderSearchResultsOnly();
    }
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
    const shelves = data?.shelves || [];
    const signedIn = store.isYtmSignedIn();
    const auth = store.state.ytmAuth;

    const chipsHtml = MOODS.map(
      (m) => `<button class="chip ${uiState.mood === m.id ? "active" : ""}" data-mood="${m.id}">${m.label}</button>`
    ).join("");

    const accountBannerHtml = signedIn
      ? `<div class="ytm-connect-banner glass">
          <div class="ytm-connect-meta">
            ${auth.avatar ? `<img class="ytm-avatar" src="${esc(auth.avatar)}" alt="" />` : ""}
            <div style="min-width:0">
              <div class="ytm-badge"><span class="ytm-dot"></span>Your YouTube Music Feed</div>
              <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(auth.name)}</div>
            </div>
          </div>
          <button id="refreshFeedBtn" class="pill-action glass">Refresh</button>
        </div>`
      : `<div class="ytm-connect-banner glass">
          <div style="min-width:0">
            <div style="font-size:13.5px;font-weight:700">Get your personal YouTube Music feed</div>
            <div style="font-size:12px;color:var(--text-dim);margin-top:2px">Sync Quick Picks, Listen Again, Liked Songs & Playlists</div>
          </div>
          <button id="homeConnectYtmBtn" class="pill-action glass" style="flex-shrink:0">Connect</button>
        </div>`;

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

    let feedBodyHtml = "";
    if (uiState.homeLoading && !quick.length && !shelves.length) {
      feedBodyHtml = `<div class="empty-state"><strong>Loading music…</strong>${signedIn ? "Syncing your personalized YouTube Music feed" : "Fetching fresh tracks from YouTube Music"}</div>`;
    } else if (signedIn && uiState.mood === "all" && shelves.length > 0) {
      feedBodyHtml = shelves
        .map((sh, sIdx) => {
          if (sIdx === 0) {
            return `
              <div class="section-header">
                <div>
                  ${sh.eyebrow ? `<div class="section-eyebrow">${esc(sh.eyebrow)}</div>` : ""}
                  <h2 class="section-title">${esc(sh.title)}</h2>
                </div>
                <button class="pill-action glass" data-play-shelf="${sIdx}">Play all</button>
              </div>
              <div class="track-list" data-shelf-list="${sIdx}">${sh.tracks.slice(0, 12).map((t, i) => renderTrackRow(t, i, sh.tracks)).join("")}</div>
            `;
          }
          return `
            <div class="section-header">
              <div>
                ${sh.eyebrow ? `<div class="section-eyebrow">${esc(sh.eyebrow)}</div>` : ""}
                <h2 class="section-title">${esc(sh.title)}</h2>
              </div>
              <button class="pill-action glass" data-play-shelf="${sIdx}">Play all</button>
            </div>
            <div class="shelf-scroll" data-shelf-scroll="${sIdx}">
              ${sh.tracks
                .map(
                  (t, i) => `
                <div class="shelf-card ${engine.currentTrack?.id === t.id ? "playing" : ""}" data-shelf-idx="${sIdx}" data-track-idx="${i}">
                  <img src="${esc(t.thumbnail || "/icons/icon-192.png")}" loading="lazy" alt="" />
                  <div class="shelf-card-title">${esc(t.title)}</div>
                  <div class="shelf-card-sub">${esc(t.channel)}</div>
                </div>`
                )
                .join("")}
            </div>
          `;
        })
        .join("");
    } else {
      feedBodyHtml = `
        <div class="section-header">
          <div>
            <div class="section-eyebrow">START RADIO FROM A SONG</div>
            <h2 class="section-title">Quick picks</h2>
          </div>
          ${quick.length ? `<button id="playAllQuick" class="pill-action glass">Play all</button>` : ""}
        </div>
        <div id="quickList" class="track-list">${quick.map((t, i) => renderTrackRow(t, i, quick)).join("")}</div>
        ${
          mixes.length
            ? `<div class="section-header"><div><h2 class="section-title">More mixes</h2></div></div>
               <div id="mixList" class="track-list">${mixes.map((t, i) => renderTrackRow(t, i, mixes)).join("")}</div>`
            : ""
        }
      `;
    }

    main.innerHTML = `
      ${accountBannerHtml}
      <div class="chip-row">${chipsHtml}</div>
      ${gridHtml}
      ${feedBodyHtml}
    `;

    const connBtn = main.querySelector("#homeConnectYtmBtn");
    if (connBtn) connBtn.addEventListener("click", openYtmLoginModal);
    const refBtn = main.querySelector("#refreshFeedBtn");
    if (refBtn) {
      refBtn.addEventListener("click", () => {
        showToast("Refreshing your feed…");
        fetchHome(uiState.mood, true);
      });
    }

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
    main.querySelectorAll("[data-play-shelf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sh = shelves[Number(btn.dataset.playShelf)];
        if (sh?.tracks?.length) engine.playTrack(sh.tracks[0], sh.tracks, 0);
      });
    });
    main.querySelectorAll("[data-shelf-list]").forEach((el) => {
      const sh = shelves[Number(el.dataset.shelfList)];
      if (sh?.tracks) bindTrackList(el, sh.tracks.slice(0, 12));
    });
    main.querySelectorAll(".shelf-card").forEach((card) => {
      card.addEventListener("click", () => {
        const sh = shelves[Number(card.dataset.shelfIdx)];
        const tIdx = Number(card.dataset.trackIdx);
        if (sh?.tracks?.[tIdx]) engine.playTrack(sh.tracks[tIdx], sh.tracks, tIdx);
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
      <form id="searchForm" class="search-box glass" action="#">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.2" y2="16.2"/></svg>
        <input id="searchInput" type="search" enterkeyhint="search" placeholder="Songs, artists, albums…" value="${esc(uiState.searchQuery)}" autocomplete="off" autocorrect="off" autocapitalize="off" />
        <button id="searchSubmitBtn" type="submit" class="pill-action glass" style="padding:6px 12px;font-size:12px">Search</button>
      </form>
      <div id="searchResultsWrap"></div>
    `;
    const form = main.querySelector("#searchForm");
    const input = main.querySelector("#searchInput");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      clearTimeout(searchDebounceTimer);
      input.blur();
      runSearch(input.value, true);
    });
    input.addEventListener("input", () => {
      clearTimeout(searchDebounceTimer);
      const val = input.value.trim();
      if (!val) {
        runSearch("", false);
        return;
      }
      searchDebounceTimer = setTimeout(() => runSearch(val, false), 420);
    });
    renderSearchResultsOnly();
  } else if (uiState.tab === "library") {
    if (uiState.libraryBucket) {
      renderLibraryDetail(main, titleEl);
      return;
    }
    titleEl.textContent = "Library";
    const signedIn = store.isYtmSignedIn();
    if (signedIn && !uiState.ytmPlaylistsLoaded && !uiState.ytmPlaylistsLoading) {
      fetchYtmPlaylists();
    }
    const playlists = [...store.state.playlists];
    if (uiState.playlistSort === "az") playlists.sort((a, b) => a.name.localeCompare(b.name));
    else if (uiState.playlistSort === "count") playlists.sort((a, b) => b.tracks.length - a.tracks.length);

    const ytmLibHtml = signedIn
      ? `
        <div class="section-header" style="margin-top:4px">
          <div>
            <div class="section-eyebrow">YOUTUBE MUSIC ACCOUNT</div>
            <h2 class="section-title">${esc(store.state.ytmAuth.name)}</h2>
          </div>
          <button id="refreshYtmLibBtn" class="pill-action glass">Sync</button>
        </div>
        <div class="lib-buckets">
          <button class="lib-bucket glass" id="ytmLikedBucket">
            <div style="font-size:20px">★</div>
            <div class="lib-bucket-title">YT Liked Songs</div>
            <div class="lib-bucket-sub">From YouTube Music</div>
          </button>
          <button class="lib-bucket glass" id="ytmHistoryBucket">
            <div style="font-size:20px">♪</div>
            <div class="lib-bucket-title">YT History</div>
            <div class="lib-bucket-sub">Recently listened</div>
          </button>
        </div>
        ${
          uiState.ytmPlaylistsLoading && !uiState.ytmPlaylists.length
            ? `<div class="empty-state" style="padding:18px"><strong>Syncing YouTube playlists…</strong></div>`
            : uiState.ytmPlaylists.length
            ? `<div class="track-list" style="margin-bottom:18px">${uiState.ytmPlaylists
                .map(
                  (pl, idx) => `
                <div class="track-row" data-ytm-pl="${idx}">
                  <img class="track-thumb" src="${esc(pl.thumbnail || "/icons/icon-192.png")}" loading="lazy" alt="" />
                  <div class="track-meta">
                    <div class="track-title">${esc(pl.title)}</div>
                    <div class="track-sub">${esc(pl.subtitle || "YouTube Music Playlist")}</div>
                  </div>
                </div>`
                )
                .join("")}</div>`
            : ""
        }
      `
      : "";

    main.innerHTML = `
      ${ytmLibHtml}
      <div class="section-header" style="margin-top:${signedIn ? "6px" : "0"}">
        <div><h2 class="section-title">On This Device</h2></div>
      </div>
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
        history.pushState({ opus: true, tab: "library", libraryBucket: uiState.libraryBucket }, "", `#library/${encodeURIComponent(uiState.libraryBucket)}`);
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
    const ytmLikedBtn = main.querySelector("#ytmLikedBucket");
    if (ytmLikedBtn) ytmLikedBtn.addEventListener("click", () => openYtmBucket("liked", "YT Liked Songs"));
    const ytmHistBtn = main.querySelector("#ytmHistoryBucket");
    if (ytmHistBtn) ytmHistBtn.addEventListener("click", () => openYtmBucket("history", "YT History"));
    const refYtmLib = main.querySelector("#refreshYtmLibBtn");
    if (refYtmLib) refYtmLib.addEventListener("click", () => { showToast("Syncing playlists…"); fetchYtmPlaylists(true); });
    main.querySelectorAll("[data-ytm-pl]").forEach((el) => {
      el.addEventListener("click", () => {
        const pl = uiState.ytmPlaylists[Number(el.dataset.ytmPl)];
        if (pl) openYtmBucket("playlist", pl.title, pl.browseId);
      });
    });
  } else if (uiState.tab === "settings") {
    titleEl.textContent = "Settings";
    const s = store.state.settings;
    main.innerHTML = `
      <div class="settings-group glass">
        <h3 class="settings-group-title">YouTube Music Account</h3>
        ${
          store.isYtmSignedIn()
            ? `<div class="setting-row">
                <div class="ytm-connect-meta">
                  ${store.state.ytmAuth.avatar ? `<img class="ytm-avatar" src="${esc(store.state.ytmAuth.avatar)}" alt="" />` : ""}
                  <div style="min-width:0">
                    <div class="setting-label">${esc(store.state.ytmAuth.name)}</div>
                    <div class="setting-desc">${esc(store.state.ytmAuth.handle || "Connected · Personal feed active")}</div>
                  </div>
                </div>
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
                <button id="setRefreshYtmBtn" class="pill-action glass">Refresh Feed</button>
                <button id="setReconnectYtmBtn" class="pill-action glass">Update Cookie</button>
                <button id="setYtTokenBtn" class="pill-action glass">Token Login</button>
                <button id="setSignOutYtmBtn" class="pill-action glass" style="color:var(--danger)">Sign Out</button>
              </div>`
            : `<div class="setting-row">
                <div>
                  <div class="setting-label">Connect Your YouTube Music Feed</div>
                  <div class="setting-desc">Sync your personal Quick Picks, Listen Again, Liked Songs, and Playlists at $0 cost. Your session stays strictly on your device.</div>
                </div>
              </div>
              <div style="margin-top:6px">
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button id="setConnectYtmBtn" class="pill-action glass">Connect YouTube Music</button>
                  <button id="setYtTokenBtn" class="pill-action glass">YouTube Token Login</button>
                </div>
              </div>`
        }
      </div>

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

      <div class="settings-group glass">
        <h3 class="settings-group-title">Diagnostics · Opus Web v2.5</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button id="diagStreamBtn" class="pill-action glass">Test Audio Stream</button>
          <button id="forceReloadBtn" class="pill-action glass">Clear Cache & Reload</button>
        </div>
        <div id="diagOut" style="font-size:11.5px;color:var(--muted);margin-top:8px;word-break:break-word"></div>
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
    const setConn = main.querySelector("#setConnectYtmBtn");
    if (setConn) setConn.addEventListener("click", openYtmLoginModal);
    const setReconn = main.querySelector("#setReconnectYtmBtn");
    if (setReconn) setReconn.addEventListener("click", openYtmLoginModal);
    const setRef = main.querySelector("#setRefreshYtmBtn");
    if (setRef) {
      setRef.addEventListener("click", () => {
        uiState.homeCache = {};
        fetchHome("all", true);
        fetchYtmPlaylists(true);
        showToast("Syncing your YouTube Music feed…");
      });
    }
    const setTok = main.querySelector("#setYtTokenBtn");
    if (setTok) setTok.addEventListener("click", openYtTokenModal);
    const setOut = main.querySelector("#setSignOutYtmBtn");
    if (setOut) {
      setOut.addEventListener("click", () => {
        fetch("/api/account", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "signout" }),
        }).catch(() => {});
        store.clearYtmAuth();
        uiState.homeCache = {};
        uiState.ytmPlaylists = [];
        uiState.ytmPlaylistsLoaded = false;
        fetchHome("all", true);
        renderMain();
        showToast("Signed out of YouTube Music");
      });
    }
    const diagBtn = main.querySelector("#diagStreamBtn");
    const diagOut = main.querySelector("#diagOut");
    if (diagBtn && diagOut) {
      diagBtn.addEventListener("click", async () => {
        diagOut.textContent = "Testing Cloudflare Edge audio providers…";
        try {
          const cookie = store.getYtmCookie();
          const r = await fetch("/api/stream?id=dQw4w9WgXcQ&mode=debug", {
            credentials: "include",
            headers: cookie ? { "X-YTM-Cookie": cookie } : {},
          });
          const d = await r.json();
          let hlsNote = "";
          if (d.ok) {
            const hr = await fetch("/api/stream?id=dQw4w9WgXcQ&mode=hls", { credentials: "include" });
            hlsNote = hr.ok ? ` · HLS v7 OK (${hr.headers.get("X-Opus-Segments") || "?"} segs)` : ` · HLS ${hr.status}`;
          }
          const authInfo = `Auth:${d.authMode || "none"}`;
          diagOut.textContent = d.ok
            ? `OK (${authInfo}) via ${d.source} (${d.qualityLabel})${hlsNote} · ${(d.attempts || []).join(" | ")}`
            : `FAILED (${authInfo}) · ${(d.attempts || [d.error]).join(" | ")}`;
        } catch (e) {
          diagOut.textContent = `Error: ${e.message}`;
        }
      });
    }
    const reloadBtn = main.querySelector("#forceReloadBtn");
    if (reloadBtn) {
      reloadBtn.addEventListener("click", async () => {
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        location.reload();
      });
    }
  }
}

function renderLibraryDetail(main, titleEl) {
  let tracks = [];
  let label = "Library";
  let plObj = null;

  const isYtmBucket = String(uiState.libraryBucket || "").startsWith("ytm_");
  if (isYtmBucket) {
    label = uiState.ytmBucketTitle || "YouTube Music";
    tracks = uiState.ytmBucketTracks || [];
  } else if (uiState.libraryBucket === "liked") {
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
      isYtmBucket && uiState.ytmBucketLoading
        ? `<div class="empty-state"><strong>Loading from YouTube Music…</strong>Fetching your tracks</div>`
        : tracks.length
        ? `<div id="libDetailList" class="track-list">${tracks.map((t, i) => renderTrackRow(t, i, tracks)).join("")}</div>`
        : `<div class="empty-state"><strong>Nothing here yet</strong>Like songs or add tracks from any menu.</div>`
    }
  `;

  main.querySelector("#libBackBtn").addEventListener("click", () => {
    if (history.state?.opus && history.state.libraryBucket) history.back();
    else { uiState.libraryBucket = null; renderMain(); }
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
      duration: String(Math.round(t.durationSec || engine.duration || 0)),
    });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    let resp;
    try {
      resp = await fetch(`/api/lyrics?${params.toString()}`, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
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

function openYtmLoginModal() {
  openModal(`
    <h3 class="modal-title">Connect YouTube Music</h3>
    <ol class="ytm-steps">
      <li>Open <b>music.youtube.com</b> on your PC/Mac (signed in).</li>
      <li>Press <b>F12</b> → <b>Network</b> tab → type <b>browse</b> in the filter box (click Home if empty).</li>
      <li>Right-click any <b>browse</b> request → <b>Copy</b> → <b>Copy as cURL (bash)</b> or <b>Copy as fetch</b>, and paste it below.</li>
    </ol>
    <textarea id="ytmCookieInput" class="ytm-textarea" placeholder="Paste Copy as cURL, Copy as fetch, or raw Cookie header here…"></textarea>
    <div id="ytmLoginErr" style="font-size:12px;color:var(--danger);margin-bottom:8px;display:none"></div>
    <div class="modal-btn-list">
      <button id="ytmConnectSubmit" class="modal-btn" style="text-align:center;font-weight:700;background:var(--accent);color:var(--bg)">Connect & Sync Feed</button>
      <button id="ytmConnectCancel" class="modal-btn" style="text-align:center;opacity:0.7">Cancel</button>
    </div>
  `);

  const ta = document.getElementById("ytmCookieInput");
  const errEl = document.getElementById("ytmLoginErr");
  const submitBtn = document.getElementById("ytmConnectSubmit");
  document.getElementById("ytmConnectCancel").onclick = closeModal;

  submitBtn.onclick = async () => {
    const parsedCookie = parseYtmCookieInput(ta.value);
    if (!parsedCookie) {
      errEl.textContent = "Please paste your cURL, fetch, or Cookie header first.";
      errEl.style.display = "block";
      return;
    }
    errEl.style.display = "none";
    submitBtn.disabled = true;
    submitBtn.textContent = "Verifying account…";
    try {
      const resp = await fetch("/api/account", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-YTM-Cookie": parsedCookie },
        body: JSON.stringify({}),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        errEl.textContent = data.error || "Could not verify YouTube Music session.";
        errEl.style.display = "block";
        submitBtn.disabled = false;
        submitBtn.textContent = "Connect & Sync Feed";
        return;
      }
      store.setYtmAuth({
        cookie: parsedCookie,
        name: data.name,
        handle: data.handle,
        avatar: data.avatar,
      });
      uiState.homeCache = {};
      uiState.ytmPlaylists = [];
      uiState.ytmPlaylistsLoaded = false;
      closeModal();
      showToast(`Connected as ${data.name}`);
      setTab("home");
      fetchHome("all", true);
      fetchYtmPlaylists(true);
    } catch {
      errEl.textContent = "Network error — please try again.";
      errEl.style.display = "block";
      submitBtn.disabled = false;
      submitBtn.textContent = "Connect & Sync Feed";
    }
  };
}


function openYtTokenModal() {
  let pollTimer = null;
  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  const savedCid = localStorage.getItem("opus_oauth_cid") || "";
  const savedSec = localStorage.getItem("opus_oauth_sec") || "";

  openModal(`
    <div class="modal-title">YouTube Stream Token Login</div>
    <p style="font-size:12.5px;color:var(--muted);margin:0 0 10px;line-height:1.45">
      Authenticates every iOS <code>&lt;audio&gt;</code> stream with your own Google account via an HttpOnly session cookie so YouTube stops blocking Cloudflare edge IPs.
    </p>
    <div style="font-size:12px;font-weight:700;margin-bottom:6px">Option A · 1-Tap Device Code (google.com/device)</div>
    <p style="font-size:11.5px;color:var(--muted);margin:0 0 8px;line-height:1.4">
      Create a free OAuth Client ID (type: <b>TVs and Limited Input devices</b>) in Google Cloud Console, paste it below, and tap <b>Get 1-Tap Login Code</b>.
    </p>
    <input id="ytOauthCid" class="search-input" style="width:100%;margin-bottom:6px;padding:10px 12px;font-size:12.5px" placeholder="Google OAuth TV Client ID (*.apps.googleusercontent.com)" value="${esc(savedCid)}" />
    <input id="ytOauthSec" class="search-input" style="width:100%;margin-bottom:8px;padding:10px 12px;font-size:12.5px" placeholder="Client Secret (optional if public)" value="${esc(savedSec)}" />
    <div id="ytDeviceBox" style="display:none;padding:10px;border-radius:12px;background:rgba(255,255,255,0.06);margin-bottom:8px;text-align:center">
      <div style="font-size:11.5px;color:var(--muted)">Enter this code on Google:</div>
      <div id="ytUserCode" style="font-size:24px;font-weight:800;letter-spacing:3px;margin:4px 0"></div>
      <a id="ytVerifyLink" href="https://www.google.com/device" target="_blank" rel="noopener" class="pill-action glass" style="display:inline-block;margin-top:4px;text-decoration:none">Open google.com/device ↗</a>
      <div id="ytPollStatus" style="font-size:11.5px;color:var(--muted);margin-top:6px">Waiting for you to tap Allow…</div>
    </div>
    <button id="ytStartDeviceBtn" class="modal-btn" style="text-align:center;font-weight:700;background:var(--accent);color:var(--bg);margin-bottom:12px">Get 1-Tap Login Code</button>

    <div style="font-size:12px;font-weight:700;margin-bottom:6px">Option B · Paste OAuth Bearer or PO-Token</div>
    <input id="ytDirectToken" class="search-input" style="width:100%;margin-bottom:6px;padding:10px 12px;font-size:12.5px" placeholder="OAuth Access Token (ya29.…)" />
    <input id="ytPoToken" class="search-input" style="width:100%;margin-bottom:8px;padding:10px 12px;font-size:12.5px" placeholder="Optional YouTube PO-Token" />
    <div id="ytTokErr" style="display:none;color:#ff8a96;font-size:12px;margin-bottom:8px"></div>
    <div class="modal-btn-list">
      <button id="ytSaveDirectTok" class="modal-btn" style="text-align:center;font-weight:700">Save Token</button>
      <button id="ytTokClose" class="modal-btn" style="text-align:center;opacity:0.7">Close</button>
    </div>
  `);

  const errEl = document.getElementById("ytTokErr");
  const showErr = (msg) => { errEl.textContent = msg; errEl.style.display = "block"; };
  document.getElementById("ytTokClose").onclick = () => { stopPoll(); closeModal(); };

  document.getElementById("ytStartDeviceBtn").onclick = async () => {
    stopPoll();
    errEl.style.display = "none";
    const clientId = document.getElementById("ytOauthCid").value.trim();
    const clientSecret = document.getElementById("ytOauthSec").value.trim();
    if (!clientId) return showErr("Paste your Google OAuth TV Client ID first.");
    localStorage.setItem("opus_oauth_cid", clientId);
    if (clientSecret) localStorage.setItem("opus_oauth_sec", clientSecret);
    const btn = document.getElementById("ytStartDeviceBtn");
    btn.disabled = true;
    btn.textContent = "Requesting code…";
    try {
      const r = await fetch("/api/oauth", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", clientId }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        showErr(d.error || "Failed to start Google device login.");
        btn.disabled = false;
        btn.textContent = "Get 1-Tap Login Code";
        return;
      }
      document.getElementById("ytDeviceBox").style.display = "block";
      document.getElementById("ytUserCode").textContent = d.userCode;
      document.getElementById("ytVerifyLink").href = d.verificationUrl || "https://www.google.com/device";
      btn.textContent = "Code Active — Tap Link Above";

      const intervalMs = Math.max(4000, (d.interval || 5) * 1000);
      pollTimer = setInterval(async () => {
        try {
          const pr = await fetch("/api/oauth", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "poll", clientId, clientSecret, deviceCode: d.deviceCode }),
          });
          const pd = await pr.json();
          if (pd.status === "authorized") {
            stopPoll();
            closeModal();
            showToast("YouTube OAuth token active for streaming!");
          } else if (pd.status === "error") {
            stopPoll();
            showErr(pd.error || "Authorization failed.");
            btn.disabled = false;
            btn.textContent = "Get 1-Tap Login Code";
          }
        } catch {}
      }, intervalMs);
    } catch {
      showErr("Network error starting device login.");
      btn.disabled = false;
      btn.textContent = "Get 1-Tap Login Code";
    }
  };

  document.getElementById("ytSaveDirectTok").onclick = async () => {
    errEl.style.display = "none";
    const accessToken = document.getElementById("ytDirectToken").value.trim();
    const poToken = document.getElementById("ytPoToken").value.trim();
    if (!accessToken && !poToken) return showErr("Paste an Access Token or PO-Token first.");
    try {
      const r = await fetch("/api/account", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_token", accessToken, poToken }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return showErr(d.error || "Could not save token.");
      stopPoll();
      closeModal();
      showToast("YouTube stream token saved!");
    } catch {
      showErr("Network error saving token.");
    }
  };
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
  if (!history.state?.opus) history.replaceState({ opus: true, tab: "home", libraryBucket: null }, "", location.pathname + location.search + "#home");
  window.addEventListener("popstate", (event) => {
    const state = event.state;
    if (!state?.opus) {
      uiState.libraryBucket = null;
      setTab("home", false);
      return;
    }
    uiState.libraryBucket = state.libraryBucket || null;
    setTab(state.tab || "home", false);
    if (uiState.tab === "library" && uiState.libraryBucket) renderMain();
  });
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
    navigator.serviceWorker.register("/sw.js").then((reg) => reg.update()).catch(() => {});
  });
}

// Restore saved queue metadata (without autoplaying)
if (store.state.queue.length && store.state.queueIndex >= 0) {
  engine.queue = [...store.state.queue];
  engine.queueIndex = store.state.queueIndex;
}

// Silently sync any saved YouTube Music cookie into HttpOnly stream cookie for iOS <audio>
if (store.getYtmCookie && store.getYtmCookie()) {
  fetch("/api/account", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-YTM-Cookie": store.getYtmCookie() },
    body: "{}",
  }).catch(() => {});
}

applyTheme();
wireEvents();
setTab("home");
fetchHome("all");
syncPlayerUI(true);
