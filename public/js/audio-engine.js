// Single-Deck iOS Lock-Screen & Background Audio Engine for Opus Web v2.5
// - Pure single <audio playsinline> element attached to document.body (zero crossfade, zero audio-session conflicts)
// - On iOS Safari: uses native Apple HLS v7 fMP4 (.m3u8 via /api/stream?mode=hls) so DASH-fragmented
//   YouTube itag 140 AAC-LC streams play natively with zero MEDIA_ERR_SRC_NOT_SUPPORTED (code4),
//   instant startup, Lock Screen / AirPods controls, and background playback.
// - Fast startup watchdog (8s) + mid-playback stall watchdog (12s) + silent-playback watchdog (5s)
// - Ordered recovery: 0) iOS HLS<->direct MP4 fallback -> 1) refresh stream URL -> 2) controlled Blob fallback (<=25MB) -> 3) bounded skip

export const IS_IOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const CAN_NATIVE_HLS = (() => {
  try {
    const a = document.createElement("audio");
    return Boolean(a.canPlayType("application/vnd.apple.mpegurl"));
  } catch {
    return false;
  }
})();

const STARTUP_TIMEOUT_MS = 8000;
const STALL_TIMEOUT_MS = 12000;
const MAX_BLOB_BYTES = 25 * 1024 * 1024;

export class OpusAudioEngine {
  constructor(store, onUpdate, onToast) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.onToast = onToast;

    this.deck = this.createAudioElement();

    this.queue = [];
    this.queueIndex = -1;
    this.shuffle = false;
    this.repeatMode = "off"; // "off" | "all" | "one"
    this.qualityLabel = "AAC · 128 kbps";
    this.isBuffering = false;
    this.bufferingSince = 0;
    this.hasStartedTrack = false;

    this.consecutiveErrors = 0;
    this.retriedTrackId = null;
    this.blobTriedId = null;
    this.hlsFallbackTriedId = null;
    this.blobUrl = null;
    this.webmFallback = new Set();
    this.directMp4Fallback = new Set();
    this.metaDuration = null;
    this.endHandledFor = null;
    this.prefetchedId = null;
    this.radioLoading = false;
    this.playRequestId = 0;
    this.errorRetrying = false;
    this.lastMediaError = null;
    this.silenceWatch = null;

    this.sleepTimerEndMs = 0;

    this.bindDeckEvents(this.deck);
    this.setupMediaSession();
    this.startTicker();
  }

  createAudioElement() {
    const el = document.createElement("audio");
    el.preload = "auto";
    el.muted = false;
    el.volume = 1;
    el.hidden = true;
    el.setAttribute("playsinline", "");
    el.setAttribute("webkit-playsinline", "");
    el.setAttribute("x-webkit-airplay", "allow");
    if (document.body) {
      document.body.appendChild(el);
    } else {
      window.addEventListener("DOMContentLoaded", () => document.body.appendChild(el), { once: true });
    }
    return el;
  }

  unlockForIOS() {
    // Single-deck architecture: user gesture on Play / track tap directly unlocks this.deck.
  }

  get currentTrack() {
    return this.queue[this.queueIndex] || null;
  }

  get isPlaying() {
    return !this.deck.paused && !this.deck.ended;
  }

  get currentTime() {
    return Number.isFinite(this.deck.currentTime) ? this.deck.currentTime : 0;
  }

  get knownDuration() {
    const t = this.currentTrack;
    if (!t) return 0;
    if (t.durationSec > 0) return t.durationSec;
    if (t.isLocal) return 0;
    return this.metaDuration?.id === t.id ? this.metaDuration.sec : 0;
  }

  get duration() {
    const d = this.deck.duration;
    const known = this.knownDuration;
    if (Number.isFinite(d) && d > 0) {
      if (known > 0 && Math.abs(d - known) > Math.max(8, known * 0.08)) return known;
      return d;
    }
    return known;
  }

  usesHlsFor(track) {
    return Boolean(IS_IOS && CAN_NATIVE_HLS && track && !track.isLocal && !this.directMp4Fallback.has(track.id));
  }

  streamUrlFor(track) {
    if (!track) return "";
    if (track.isLocal && track.localUrl) return track.localUrl;
    if (this.usesHlsFor(track)) {
      return `/api/stream?id=${encodeURIComponent(track.id)}&mode=hls&v=25`;
    }
    const prefer = IS_IOS ? "mp4" : (this.webmFallback.has(track.id) ? "webm" : "mp4");
    return `/api/stream?id=${encodeURIComponent(track.id)}&prefer=${prefer}&v=25`;
  }

  rawAudioUrlFor(track) {
    const prefer = IS_IOS ? "mp4" : (this.webmFallback.has(track.id) ? "webm" : "mp4");
    return `/api/stream?id=${encodeURIComponent(track.id)}&prefer=${prefer}&v=25`;
  }

  setBuffering(on) {
    if (on && !this.isBuffering) this.bufferingSince = Date.now();
    if (!on) this.bufferingSince = 0;
    this.isBuffering = on;
  }

  bindDeckEvents(deck) {
    deck.addEventListener("playing", () => {
      if (deck.muted) deck.muted = false;
      if (deck.volume !== 1) deck.volume = 1;
      this.hasStartedTrack = true;
      this.setBuffering(false);
      this.consecutiveErrors = 0;
      this.updateMediaSessionState();
      this.emit();
    });
    deck.addEventListener("canplay", () => {
      if (!deck.paused) this.setBuffering(false);
      this.emit();
    });
    deck.addEventListener("pause", () => {
      this.updateMediaSessionState();
      this.emit();
    });
    deck.addEventListener("waiting", () => {
      this.setBuffering(true);
      this.emit();
    });
    deck.addEventListener("stalled", () => {
      if (deck.paused) return;
      this.setBuffering(true);
    });
    deck.addEventListener("loadedmetadata", () => {
      this.updatePositionState();
      this.emit();
    });
    deck.addEventListener("ended", () => {
      this.handleTrackEnded();
    });
    deck.addEventListener("error", () => {
      if (!this.currentTrack) return;
      this.lastMediaError = deck.error ? `code${deck.error.code}` : "err";
      this.recoverCurrent("error");
    });
  }

  checkSilentPlayback() {
    // iOS AVFoundation HLS does not increment webkitAudioDecodedByteCount (it stays 0 while playing audio!)
    if (IS_IOS || this.usesHlsFor(this.currentTrack)) return;
    const deck = this.deck;
    const decoded = deck.webkitAudioDecodedByteCount;
    if (typeof decoded !== "number" || this.errorRetrying) return;
    const now = Date.now();
    const id = this.currentTrack?.id;
    const w = this.silenceWatch;
    if (!w || w.id !== id || decoded !== w.decoded) {
      this.silenceWatch = { id, decoded, since: now, time: deck.currentTime };
      return;
    }
    if (now - w.since > 5000 && deck.currentTime - w.time > 3 && !deck.paused) {
      this.silenceWatch = null;
      this.recoverCurrent("silent");
    }
  }

  revokeBlob() {
    if (this.blobUrl) {
      try { URL.revokeObjectURL(this.blobUrl); } catch {}
      this.blobUrl = null;
    }
  }

  // Controlled fallback only: downloads raw AAC chunks up to MAX_BLOB_BYTES if streaming fails
  async fetchAsBlobUrl(track, requestId) {
    const parts = [];
    let start = 0;
    let total = Infinity;
    let received = 0;
    let type = "audio/mp4";
    const baseUrl = this.rawAudioUrlFor(track);
    while (start < total) {
      const r = await fetch(`${baseUrl}&blob=1`, {
        credentials: "include",
        headers: { Range: `bytes=${start}-` },
      });
      if (r.status !== 206 && r.status !== 200) throw new Error(`HTTP ${r.status}`);
      type = (r.headers.get("Content-Type") || type).split(";")[0];
      const chunk = await r.arrayBuffer();
      received += chunk.byteLength;
      if (received > MAX_BLOB_BYTES) throw new Error("track too large for memory fallback");
      parts.push(chunk);
      if (requestId !== this.playRequestId || this.currentTrack?.id !== track.id) {
        throw new Error("superseded");
      }
      if (r.status === 200) break;
      const m = (r.headers.get("Content-Range") || "").match(/bytes (\d+)-(\d+)\/(\d+)/);
      if (!m) break;
      total = Number(m[3]);
      if (total > MAX_BLOB_BYTES) throw new Error("track too large for memory fallback");
      start = Number(m[2]) + 1;
    }
    return URL.createObjectURL(new Blob(parts, { type }));
  }

  // Ordered recovery pipeline:
  // 0. On iOS, if HLS failed (e.g. non-fragmented MP4 with no sidx), switch to direct MP4.
  // 1. Refresh upstream AAC stream URL on the edge and retry immediately.
  // 2. Only if refreshed stream fails, use controlled Blob fallback (<=25MB).
  // 3. Only after all fail, report exact diagnostic and skip (max 2 consecutive skips).
  async recoverCurrent(reason) {
    if (this.errorRetrying) return;
    const track = this.currentTrack;
    if (!track) return;
    const requestId = this.playRequestId;
    const still = () => requestId === this.playRequestId && this.currentTrack?.id === track.id;
    this.setBuffering(false);

    // Step 0 (iOS): If HLS failed BEFORE starting (e.g. non-fragmented track with no sidx), fall back to direct MP4
    if (IS_IOS && CAN_NATIVE_HLS && !track.isLocal && !this.hasStartedTrack && this.usesHlsFor(track) && this.hlsFallbackTriedId !== track.id) {
      this.hlsFallbackTriedId = track.id;
      this.directMp4Fallback.add(track.id);
      this.errorRetrying = true;
      this.setBuffering(true);
      try {
        const target = this.deck;
        const resumeAt = Number.isFinite(target.currentTime) ? target.currentTime : 0;
        target.pause();
        target.muted = false;
        target.volume = 1;
        target.src = `${this.streamUrlFor(track)}&fb=${Date.now()}`;
        if (resumeAt > 1) {
          target.addEventListener("loadedmetadata", () => { try { target.currentTime = resumeAt; } catch {} }, { once: true });
        }
        this.bufferingSince = Date.now();
        this.errorRetrying = false;
        await target.play();
        return;
      } catch {}
      finally { this.errorRetrying = false; }
      if (!still()) return;
    }

    // Step 1: Refresh normal stream URL first (fast, low memory)
    if (!track.isLocal && this.retriedTrackId !== track.id) {
      this.retriedTrackId = track.id;
      this.errorRetrying = true;
      this.setBuffering(true);
      if (!IS_IOS && reason === "error") this.webmFallback.add(track.id);
      try {
        const cookie = this.store.getYtmCookie ? this.store.getYtmCookie() : "";
        const resp = await fetch("/api/stream", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { "X-YTM-Cookie": cookie } : {}),
          },
          body: JSON.stringify({
            id: track.id,
            prefer: IS_IOS ? "mp4" : (this.webmFallback.has(track.id) ? "webm" : "mp4"),
            refresh: true,
          }),
        });
        if (resp.ok && still()) {
          const target = this.deck;
          const resumeAt = Number.isFinite(target.currentTime) ? target.currentTime : 0;
          target.pause();
          target.muted = false;
          target.volume = 1;
          if (IS_IOS && CAN_NATIVE_HLS) this.directMp4Fallback.delete(track.id);
          target.src = `${this.streamUrlFor(track)}&refresh=${Date.now()}`;
          target.load();
          if (resumeAt > 1) {
            target.addEventListener(
              "loadedmetadata",
              () => { try { target.currentTime = resumeAt; } catch {} },
              { once: true }
            );
          }
          this.bufferingSince = Date.now();
          this.errorRetrying = false;
          await target.play();
          return;
        }
      } catch {}
      finally { this.errorRetrying = false; }
      if (!still()) return;
    }

    // Step 2: Controlled Blob fallback only if refreshed stream failed
    if (!track.isLocal && this.blobTriedId !== track.id) {
      this.blobTriedId = track.id;
      this.errorRetrying = true;
      this.setBuffering(true);
      try {
        const url = await this.fetchAsBlobUrl(track, requestId);
        if (still()) {
          const target = this.deck;
          const resumeAt = Number.isFinite(target.currentTime) ? target.currentTime : 0;
          target.pause();
          this.revokeBlob();
          this.blobUrl = url;
          target.muted = false;
          target.volume = 1;
          target.src = url;
          if (resumeAt > 1) {
            target.addEventListener(
              "loadedmetadata",
              () => { try { target.currentTime = resumeAt; } catch {} },
              { once: true }
            );
          }
          this.bufferingSince = Date.now();
          this.errorRetrying = false;
          await target.play();
          return;
        }
        try { URL.revokeObjectURL(url); } catch {}
      } catch {}
      finally { this.errorRetrying = false; }
      if (!still()) return;
    }

    // Step 3: All recovery attempts failed -> accurate diagnostic + bounded skip
    if (!still()) return;
    this.setBuffering(false);
    this.consecutiveErrors += 1;
    let why = "";
    try {
      const checkUrl = this.usesHlsFor(track)
        ? `/api/stream?id=${encodeURIComponent(track.id)}&mode=hls`
        : this.rawAudioUrlFor(track);
      const r = await fetch(checkUrl, this.usesHlsFor(track) ? { credentials: "include" } : { credentials: "include", headers: { Range: "bytes=0-1023" } });
      if (!r.ok) {
        why = `${((await r.json().catch(() => null))?.error || `HTTP ${r.status}`).slice(0, 80)}`;
      } else {
        const itag = r.headers.get("X-Opus-Itag") || "?";
        const codec = r.headers.get("X-Opus-Codec") || "?";
        const segs = r.headers.get("X-Opus-Segments");
        why = segs ? `hls ${r.status} itag${itag}/${codec} (${segs}s)` : `${r.status} itag${itag}/${codec}`;
      }
    } catch {
      why = "network error";
    }
    const diag = ` [${why} | ${this.lastMediaError || reason}]`;
    if (!still()) return;

    if (this.consecutiveErrors <= 2 && this.hasNext()) {
      this.onToast(`Stream unavailable${diag} — trying next track`);
      setTimeout(() => { if (still()) this.playNext(); }, 1800);
    } else {
      this.onToast(`Stream unavailable${diag}`);
    }
    this.emit();
  }

  setupMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandler = (action, fn) => {
      try { ms.setActionHandler(action, fn); } catch {}
    };
    safeHandler("play", () => this.resume());
    safeHandler("pause", () => this.pause());
    safeHandler("previoustrack", () => this.playPrev());
    safeHandler("nexttrack", () => this.playNext());
    safeHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") this.seekTo(details.seekTime);
    });
    safeHandler("seekbackward", (d) => this.seekTo(Math.max(0, this.currentTime - (d.seekOffset || 10))));
    safeHandler("seekforward", (d) => this.seekTo(Math.min(this.duration, this.currentTime + (d.seekOffset || 10))));
  }

  updateMediaSessionMetadata(track) {
    if (!("mediaSession" in navigator) || !track) return;
    const art = track.thumbnail || "/icons/icon-512.png";
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || "Opus",
        artist: track.channel || "Unknown Artist",
        album: "Opus",
        artwork: [
          { src: art, sizes: "192x192", type: "image/jpeg" },
          { src: art, sizes: "512x512", type: "image/jpeg" },
        ],
      });
    } catch {}
  }

  updateMediaSessionState() {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = this.isPlaying ? "playing" : "paused";
    } catch {}
    this.updatePositionState();
  }

  updatePositionState() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    const dur = this.duration;
    const pos = this.currentTime;
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(pos) || pos < 0 || pos > dur) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: this.deck.playbackRate || 1.0,
        position: Math.min(pos, dur),
      });
    } catch {}
  }

  async playTrack(track, queue = null, startIndex = 0) {
    const requestId = ++this.playRequestId;
    this.errorRetrying = false;
    this.hasStartedTrack = false;
    this.lastMediaError = null;
    this.silenceWatch = null;

    if (Array.isArray(queue) && queue.length) {
      this.queue = [...queue];
      this.queueIndex = Math.max(0, Math.min(startIndex, this.queue.length - 1));
    } else if (track) {
      const existing = this.queue.findIndex((t) => t.id === track.id);
      if (existing >= 0) {
        this.queueIndex = existing;
      } else {
        this.queue = [track];
        this.queueIndex = 0;
      }
    }

    const activeTrack = this.currentTrack;
    if (!activeTrack) return;

    this.store.addHistory(activeTrack);
    this.store.setQueueSnapshot(this.queue, this.queueIndex);
    this.setBuffering(true);
    this.endHandledFor = null;
    this.blobTriedId = null;
    this.hlsFallbackTriedId = null;
    this.revokeBlob();
    this.retriedTrackId = null;
    this.prefetchedId = null;
    this.updateMediaSessionMetadata(activeTrack);
    this.emit(true);

    if (activeTrack.isLocal) {
      this.qualityLabel = "Local Audio";
    } else {
      const tid = activeTrack.id;
      setTimeout(() => {
        if (this.currentTrack?.id !== tid) return;
        fetch(`/api/stream?id=${encodeURIComponent(tid)}&mode=meta&prefer=mp4`)
          .then((r) => (r.ok ? r.json() : null))
          .then((m) => {
            if (m?.qualityLabel && this.currentTrack?.id === tid) {
              this.qualityLabel = m.qualityLabel;
              if (m.durationSec) this.metaDuration = { id: tid, sec: m.durationSec };
              this.emit();
            }
          })
          .catch(() => {});
      }, 2500);
    }

    const deck = this.deck;
    deck.pause();
    deck.muted = false;
    deck.volume = 1;
    deck.preload = "auto";
    deck.src = this.streamUrlFor(activeTrack);
    deck.load();
    try {
      await deck.play();
    } catch (error) {
      if (requestId === this.playRequestId) {
        if (error?.name === "NotAllowedError") {
          this.setBuffering(false);
          this.onToast("Tap Play to start audio.");
        } else if (error?.name !== "AbortError") {
          this.lastMediaError = error?.name || "playfail";
          this.recoverCurrent("start");
        }
      }
    }
    if (requestId !== this.playRequestId) return;

    this.updateMediaSessionState();
    this.ensureRadioQueue();
    this.emit();
  }

  async resume() {
    if (!this.deck.src && this.currentTrack) {
      return this.playTrack(this.currentTrack, this.queue, this.queueIndex);
    }
    this.deck.muted = false;
    this.deck.volume = 1;
    try {
      await this.deck.play();
    } catch {}
    this.updateMediaSessionState();
    this.emit();
  }

  pause() {
    this.deck.pause();
    this.setBuffering(false);
    this.updateMediaSessionState();
    this.emit();
  }

  togglePlayPause() {
    if (this.isPlaying) this.pause();
    else this.resume();
  }

  seekTo(seconds) {
    if (!Number.isFinite(seconds)) return;
    const clamped = Math.max(0, Math.min(seconds, this.duration || seconds));
    this.deck.currentTime = clamped;
    this.updatePositionState();
    this.emit();
  }

  getNextIndex() {
    if (!this.queue.length) return -1;
    if (this.repeatMode === "one") return this.queueIndex;
    if (this.shuffle && this.queue.length > 1) {
      let pick = this.queueIndex;
      while (pick === this.queueIndex) {
        pick = Math.floor(Math.random() * this.queue.length);
      }
      return pick;
    }
    if (this.queueIndex + 1 < this.queue.length) return this.queueIndex + 1;
    if (this.repeatMode === "all") return 0;
    return -1;
  }

  hasNext() {
    return this.getNextIndex() >= 0;
  }

  async playNext() {
    const nextIdx = this.getNextIndex();
    if (nextIdx < 0) return;
    this.queueIndex = nextIdx;
    await this.playTrack(this.queue[nextIdx], this.queue, nextIdx);
  }

  async playPrev() {
    if (this.currentTime > 3.5) {
      this.seekTo(0);
      return;
    }
    if (this.queueIndex > 0) {
      this.queueIndex -= 1;
      await this.playTrack(this.queue[this.queueIndex], this.queue, this.queueIndex);
    } else {
      this.seekTo(0);
    }
  }

  async handleTrackEnded() {
    if (this.repeatMode === "one" && this.currentTrack) {
      this.endHandledFor = null;
      this.deck.currentTime = 0;
      try { await this.deck.play(); } catch {}
      return;
    }
    if (this.hasNext()) {
      await this.playNext();
    } else {
      this.deck.pause();
      this.updateMediaSessionState();
      this.emit();
    }
  }

  playNextInQueue(track) {
    if (!track?.id) return;
    if (!this.queue.length) {
      this.playTrack(track, [track], 0);
      return;
    }
    const insertAt = Math.min(this.queueIndex + 1, this.queue.length);
    this.queue.splice(insertAt, 0, track);
    this.store.setQueueSnapshot(this.queue, this.queueIndex);
    this.onToast(`Playing "${track.title}" next`);
    this.emit();
  }

  addToQueue(track) {
    if (!track?.id) return;
    if (!this.queue.length) {
      this.playTrack(track, [track], 0);
      return;
    }
    this.queue.push(track);
    this.store.setQueueSnapshot(this.queue, this.queueIndex);
    this.onToast(`Added "${track.title}" to queue`);
    this.emit();
  }

  removeFromQueue(index) {
    if (index < 0 || index >= this.queue.length || index === this.queueIndex) return;
    this.queue.splice(index, 1);
    if (index < this.queueIndex) this.queueIndex -= 1;
    this.store.setQueueSnapshot(this.queue, this.queueIndex);
    this.emit();
  }

  async ensureRadioQueue() {
    if (!this.store.state.settings.autoRadio || this.radioLoading) return;
    const cur = this.currentTrack;
    if (!cur || cur.isLocal) return;
    const remaining = this.queue.length - 1 - this.queueIndex;
    if (remaining > 2) return;

    this.radioLoading = true;
    const sourceTrackId = cur.id;
    try {
      const resp = await fetch(`/api/next?id=${encodeURIComponent(sourceTrackId)}`);
      if (!resp.ok) return;
      const data = await resp.json();
      if (this.currentTrack?.id !== sourceTrackId) return;
      const seen = new Set(this.queue.map((t) => t.id));
      const added = (data.tracks || []).filter((t) => t.id && !seen.has(t.id));
      if (added.length) {
        this.queue.push(...added);
        this.store.setQueueSnapshot(this.queue, this.queueIndex);
        this.emit();
      }
    } catch {
      // Silent radio failure
    } finally {
      this.radioLoading = false;
    }
  }

  prewarmNextTrack(nextTrack) {
    if (!nextTrack || nextTrack.isLocal || this.prefetchedId === nextTrack.id) return;
    this.prefetchedId = nextTrack.id;
    const cookie = this.store.getYtmCookie ? this.store.getYtmCookie() : "";
    fetch("/api/stream", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(cookie ? { "X-YTM-Cookie": cookie } : {}),
      },
      body: JSON.stringify({ id: nextTrack.id, prefer: "mp4" }),
    })
      .then(() => {
        if (this.usesHlsFor(nextTrack)) {
          fetch(`/api/stream?id=${encodeURIComponent(nextTrack.id)}&mode=hls&v=25`, { credentials: "include" }).catch(() => {});
        }
      })
      .catch(() => {});
  }

  setSleepTimer(minutes) {
    if (minutes <= 0) {
      this.sleepTimerEndMs = 0;
      this.onToast("Sleep timer cleared");
    } else {
      this.sleepTimerEndMs = Date.now() + minutes * 60000;
      this.onToast(`Sleep timer set for ${minutes} min`);
    }
    this.emit();
  }

  startTicker() {
    let tickCount = 0;
    setInterval(() => {
      tickCount += 1;
      if (!this.currentTrack) return;

      if (this.sleepTimerEndMs > 0 && Date.now() >= this.sleepTimerEndMs) {
        this.sleepTimerEndMs = 0;
        this.pause();
        this.onToast("Sleep timer paused playback");
      }

      // Separate startup (8s) vs mid-playback stall (12s) watchdogs
      if (!this.deck.paused && this.isBuffering && this.bufferingSince && !this.errorRetrying && this.deck.src) {
        const stuckFor = Date.now() - this.bufferingSince;
        const limit = this.hasStartedTrack ? STALL_TIMEOUT_MS : STARTUP_TIMEOUT_MS;
        if (stuckFor > limit) {
          this.bufferingSince = Date.now();
          this.recoverCurrent(this.hasStartedTrack ? "stall" : "startup_timeout");
        }
      }

      // Always keep single deck unmuted and at full volume
      if (this.deck.volume !== 1) this.deck.volume = 1;
      if (this.deck.muted) this.deck.muted = false;

      // Silent-playback watchdog
      if (this.isPlaying && !this.isBuffering && tickCount % 4 === 0) {
        this.checkSilentPlayback();
      }

      if (this.isPlaying) {
        const dur = this.duration;
        const pos = this.currentTime;

        const kd = this.knownDuration;
        if (kd > 20 && pos >= kd - 0.3 && this.endHandledFor !== this.currentTrack.id) {
          this.endHandledFor = this.currentTrack.id;
          this.handleTrackEnded();
          return;
        }

        const remaining = dur > 0 ? dur - pos : 999;
        const nextIdx = this.getNextIndex();
        if (nextIdx >= 0 && remaining <= 18) {
          this.prewarmNextTrack(this.queue[nextIdx]);
        }

        if (tickCount % 20 === 0) {
          this.updatePositionState();
        }
      }
      if (tickCount % 4 === 0) this.emit();
    }, 250);
  }

  emit(trackChanged = false) {
    this.onUpdate(trackChanged);
  }
}
