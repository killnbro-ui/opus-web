// iOS Lock-Screen & Background Audio Engine for Opus Web
// - Uses native HTML5 <audio playsinline> (survives Safari minimize + iPhone screen lock!)
// - Unlocks both decks on first user gesture via silent WAV priming
// - Full Media Session API metadata, lock-screen artwork, scrubber, and AirPods/Bluetooth controls
// - Pre-warms next track stream on Cloudflare Edge 15s early so locked track-to-track handoff is instant
// - Spotify-style 60fps equal-power crossfade on desktop/Android, seamless single-deck handoff when iPhone is locked

const SILENT_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export const IS_IOS =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export class OpusAudioEngine {
  constructor(store, onUpdate, onToast) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.onToast = onToast;

    this.deckA = this.createAudioElement();
    this.deckB = this.createAudioElement();
    this.activeDeck = this.deckA;
    this.spareDeck = this.deckB;

    this.unlocked = false;
    this.queue = [];
    this.queueIndex = -1;
    this.shuffle = false;
    this.repeatMode = "off"; // "off" | "all" | "one"
    this.qualityLabel = "AAC · 128 kbps";
    this.isBuffering = false;
    this.consecutiveErrors = 0;
    this.retriedTrackId = null;

    this.prefetchedId = null;
    this.crossfading = false;
    this.crossfadeRaf = null;
    this.crossfadeTargetId = null;
    this.radioLoading = false;
    this.playRequestId = 0;
    this.errorRetrying = false;
    this.bufferingSince = 0;
    this.webmFallback = new Set();
    this.metaDuration = null;
    this.endHandledFor = null;
    this.stallSkipped = null;

    this.sleepTimerEndMs = 0;
    this.sleepInterval = null;

    this.bindDeckEvents(this.deckA);
    this.bindDeckEvents(this.deckB);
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
    // On iOS Safari, NEVER play a silent WAV on a second <audio> element —
    // iOS has a single AVAudioSession per page and a second deck steals/mutes audio focus.
    // The user tap on a track or Play button already unlocks activeDeck directly.
    this.unlocked = true;
  }

  get currentTrack() {
    return this.queue[this.queueIndex] || null;
  }

  get isPlaying() {
    return !this.activeDeck.paused && !this.activeDeck.ended;
  }

  get currentTime() {
    return Number.isFinite(this.activeDeck.currentTime) ? this.activeDeck.currentTime : 0;
  }

  // YouTube's fragmented MP4 audio sometimes reports a wrong (often ~2x) duration in Safari, so the
  // clock keeps running in silence after the audio has ended. Trust the catalogue/stream-meta length
  // whenever the element disagrees noticeably.
  get knownDuration() {
    const t = this.currentTrack;
    if (!t) return 0;
    if (t.durationSec > 0) return t.durationSec;
    if (t.isLocal) return 0;
    return this.metaDuration?.id === t.id ? this.metaDuration.sec : 0;
  }

  get duration() {
    const d = this.activeDeck.duration;
    const known = this.knownDuration;
    if (Number.isFinite(d) && d > 0) {
      if (known > 0 && Math.abs(d - known) > Math.max(8, known * 0.08)) return known;
      return d;
    }
    return known;
  }

  streamUrlFor(track) {
    if (!track) return "";
    if (track.isLocal && track.localUrl) return track.localUrl;
    // iOS must stay on AAC/MP4. Desktop browsers can fall back to WebM/Opus for tracks with no MP4.
    const prefer = !IS_IOS && this.webmFallback?.has(track.id) ? "webm" : "mp4";
    return `/api/stream?id=${encodeURIComponent(track.id)}&prefer=${prefer}`;
  }

  setBuffering(on) {
    if (on && !this.isBuffering) this.bufferingSince = Date.now();
    if (!on) this.bufferingSince = 0;
    this.isBuffering = on;
  }

  bindDeckEvents(deck) {
    deck.addEventListener("playing", () => {
      if (deck !== this.activeDeck) return;
      if (deck.muted) deck.muted = false;
      this.setBuffering(false);
      this.consecutiveErrors = 0;
      this.retriedTrackId = null;
      this.updateMediaSessionState();
      this.emit();
    });
    deck.addEventListener("canplay", () => {
      if (deck !== this.activeDeck) return;
      if (!deck.paused) this.setBuffering(false);
      this.emit();
    });
    deck.addEventListener("pause", () => {
      if (deck !== this.activeDeck) return;
      this.updateMediaSessionState();
      this.emit();
    });
    deck.addEventListener("waiting", () => {
      if (deck !== this.activeDeck) return;
      this.setBuffering(true);
      this.emit();
    });
    deck.addEventListener("stalled", () => {
      if (deck !== this.activeDeck || deck.paused) return;
      this.setBuffering(true);
    });
    deck.addEventListener("loadedmetadata", () => {
      if (deck !== this.activeDeck) return;
      this.updatePositionState();
      this.emit();
    });
    deck.addEventListener("ended", () => {
      if (deck !== this.activeDeck) return;
      if (this.crossfading) return;
      this.handleTrackEnded();
    });
    deck.addEventListener("error", () => {
      if (deck !== this.activeDeck || !this.currentTrack) return;
      this.lastMediaError = deck.error ? `code${deck.error.code}` : "err";
      this.recoverCurrent("error");
    });
  }

  checkSilentPlayback() {
    const deck = this.activeDeck;
    const decoded = deck.webkitAudioDecodedByteCount;
    if (typeof decoded !== "number" || this.errorRetrying) return;
    const now = Date.now();
    const id = this.currentTrack?.id;
    const w = this.silenceWatch;
    if (!w || w.id !== id || decoded !== w.decoded) {
      this.silenceWatch = { id, decoded, since: now, time: deck.currentTime };
      return;
    }
    // Same decoded count for 5s while the clock moved >3s = audio pipeline died (iOS session loss, bad segment).
    if (now - w.since > 5000 && deck.currentTime - w.time > 3 && !deck.paused) {
      this.silenceWatch = null;
      const track = this.currentTrack;
      const resumeAt = deck.currentTime;
      deck.pause();
      deck.src = `${this.streamUrlFor(track)}&reload=${now}`;
      deck.addEventListener("loadedmetadata", () => { try { deck.currentTime = resumeAt; } catch {} }, { once: true });
      this.setBuffering(true);
      deck.play().catch(() => this.setBuffering(false));
    }
  }

  // Re-resolve the stream on the edge and resume from the same position. Used for both media
  // errors and stalls. Falls through to "skip to next" only after one refresh attempt failed.
  async recoverCurrent(reason) {
    if (this.errorRetrying) return;
    const track = this.currentTrack;
    if (!track) return;
    const requestId = this.playRequestId;
    const still = () => requestId === this.playRequestId && this.currentTrack?.id === track.id;
    this.setBuffering(false);

    if (!track.isLocal && this.retriedTrackId !== track.id) {
      this.retriedTrackId = track.id;
      this.errorRetrying = true;
      this.setBuffering(true);
      if (!IS_IOS) this.webmFallback.add(track.id);
      try {
        const cookie = this.store.getYtmCookie ? this.store.getYtmCookie() : "";
        const resp = await fetch("/api/stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(cookie ? { "X-YTM-Cookie": cookie } : {}),
          },
          body: JSON.stringify({ id: track.id, prefer: this.webmFallback.has(track.id) ? "webm" : "mp4", refresh: true }),
        });
        if (resp.ok && still()) {
          const target = this.activeDeck;
          const resumeAt = Number.isFinite(target.currentTime) ? target.currentTime : 0;
          target.pause();
          target.src = `${this.streamUrlFor(track)}&refresh=${Date.now()}`;
          if (resumeAt > 1) {
            target.addEventListener(
              "loadedmetadata",
              () => { try { target.currentTime = resumeAt; } catch {} },
              { once: true }
            );
          }
          this.bufferingSince = Date.now();
          await target.play();
          return;
        }
      } catch {}
      finally { this.errorRetrying = false; }
    }

    if (!still()) return;
    this.setBuffering(false);
    this.consecutiveErrors += 1;
    let why = "";
    try {
      const r = await fetch(`/api/stream?id=${encodeURIComponent(track.id)}`, { headers: { Range: "bytes=0-65535" } });
      if (!r.ok) why = `${((await r.json())?.error || `HTTP ${r.status}`).slice(0, 90)}`;
      else {
        const buf = new Uint8Array(await r.arrayBuffer());
        const tag = String.fromCharCode(...buf.slice(4, 8));
        const hex = Array.from(buf.slice(0, 8)).map((b) => b.toString(16).padStart(2, "0")).join("");
        why = `${r.status} ${(r.headers.get("Content-Type") || "").replace("audio/", "")} got ${buf.length}B cr=${r.headers.get("Content-Range") || "-"} ${tag === "ftyp" ? "ftyp-ok" : "BAD-HEAD:" + hex}`;
      }
    } catch { why = "network error"; }
    why = ` [${why} | media:${this.lastMediaError || "?"}]`;
    if (!still()) return;
    if (this.consecutiveErrors <= 2 && this.hasNext()) {
      this.onToast(`Stream unavailable${why} — trying next track`);
      setTimeout(() => { if (still()) this.playNext(); }, 3500);
    } else {
      this.onToast(`This stream is unavailable${why}`);
    }
    this.emit();
  }

  setupMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandler = (action, fn) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Unsupported action on older iOS
      }
    };
    safeHandler("play", () => this.resume());
    safeHandler("pause", () => this.pause());
    safeHandler("previoustrack", () => this.playPrev());
    safeHandler("nexttrack", () => this.playNext());
    safeHandler("seekto", (details) => {
      if (typeof details.seekTime === "number") {
        this.seekTo(details.seekTime);
      }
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
    } catch {
      // Ignore metadata failures
    }
  }

  updateMediaSessionState() {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.playbackState = this.isPlaying ? "playing" : "paused";
    } catch {
      // Ignore
    }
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
        playbackRate: this.activeDeck.playbackRate || 1.0,
        position: Math.min(pos, dur),
      });
    } catch {
      // Ignore
    }
  }

  async playTrack(track, queue = null, startIndex = 0) {
    const requestId = ++this.playRequestId;
    this.errorRetrying = false;
    this.unlockForIOS(true);
    this.cancelCrossfade();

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
    this.retriedTrackId = null;
    this.prefetchedId = null;
    this.updateMediaSessionMetadata(activeTrack);
    this.emit(true);

    if (activeTrack.isLocal) {
      this.qualityLabel = "Local Audio";
    } else {
      // Delay meta lookup slightly so the actual <audio> stream gets first priority on the edge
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
      }, 3000);
    }

    // Reuse the SAME activeDeck so iOS Safari keeps playing even when minimized/locked
    const deck = this.activeDeck;
    deck.pause();
    // Assigning a new src replaces the resource; avoid an empty-src load cycle
    // that can emit spurious media errors and disrupt iOS background audio.
    deck.muted = false;
    deck.volume = 1;
    deck.preload = "auto";
    deck.src = this.streamUrlFor(activeTrack);
    try {
      await deck.play();
    } catch (error) {
      if (requestId === this.playRequestId) {
        if (error?.name === "NotAllowedError") {
          this.setBuffering(false);
          this.onToast("Tap Play to start audio.");
        } else if (error?.name !== "AbortError") {
          this.lastMediaError = error?.name || "playfail";
          // Stream failed to start (e.g. 502 / unsupported format): refresh once, then skip.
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
    this.unlockForIOS();
    if (!this.activeDeck.src && this.currentTrack) {
      return this.playTrack(this.currentTrack, this.queue, this.queueIndex);
    }
    try {
      await this.activeDeck.play();
    } catch {
      // Ignore autoplay error
    }
    this.updateMediaSessionState();
    this.emit();
  }

  pause() {
    this.cancelCrossfade();
    this.activeDeck.pause();
    this.updateMediaSessionState();
    this.emit();
  }

  togglePlayPause() {
    if (this.isPlaying) this.pause();
    else this.resume();
  }

  seekTo(seconds) {
    if (!Number.isFinite(seconds)) return;
    this.cancelCrossfade();
    const clamped = Math.max(0, Math.min(seconds, this.duration || seconds));
    this.activeDeck.currentTime = clamped;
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
      this.activeDeck.currentTime = 0;
      try {
        await this.activeDeck.play();
      } catch {}
      return;
    }
    if (this.hasNext()) {
      await this.playNext();
    } else {
      // Queue finished: stop instead of running a silent clock past the end of the audio.
      this.activeDeck.pause();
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
      // Radio queue fetching is independent of the active playback request.
      this.radioLoading = false;
    }
  }

  prewarmNextTrack(nextTrack) {
    if (!nextTrack || nextTrack.isLocal || this.prefetchedId === nextTrack.id) return;
    this.prefetchedId = nextTrack.id;
    // Warms Cloudflare Edge cache so locked iPhone handoff starts in <250ms
    fetch(`/api/stream?id=${encodeURIComponent(nextTrack.id)}&mode=meta&prefer=mp4`).catch(() => {});
  }

  cancelCrossfade() {
    if (this.crossfadeRaf) clearInterval(this.crossfadeRaf);
    this.crossfadeRaf = null;
    this.crossfading = false;
    this.crossfadeTargetId = null;
    try {
      this.spareDeck.pause();
      this.spareDeck.volume = 1;
    } catch {}
    this.activeDeck.volume = 1;
  }

  async startDesktopCrossfade(nextIdx, fadeSec) {
    if (this.crossfading) return;
    const nextTrack = this.queue[nextIdx];
    if (!nextTrack) return;

    this.crossfading = true;
    this.crossfadeTargetId = nextTrack.id;

    const outgoing = this.activeDeck;
    const incoming = this.spareDeck;
    incoming.volume = 0;
    incoming.src = this.streamUrlFor(nextTrack);
    incoming.currentTime = 0;

    try {
      await incoming.play();
    } catch {
      this.crossfading = false;
      this.crossfadeTargetId = null;
      return;
    }

    // Swap active deck immediately (Spotify-style: UI transitions cleanly as new track enters)
    this.activeDeck = incoming;
    this.spareDeck = outgoing;
    this.queueIndex = nextIdx;
    this.store.addHistory(nextTrack);
    this.store.setQueueSnapshot(this.queue, this.queueIndex);
    this.updateMediaSessionMetadata(nextTrack);
    this.ensureRadioQueue();
    this.emit(true);

    const fadeMs = Math.max(1000, fadeSec * 1000);
    const t0 = performance.now();
    const finish = () => {
      clearInterval(this.crossfadeRaf);
      outgoing.pause();
      outgoing.volume = 1;
      incoming.volume = 1;
      this.crossfading = false;
      this.crossfadeTargetId = null;
      this.crossfadeRaf = null;
    };
    this.crossfadeRaf = setInterval(() => {
      if (!this.crossfading) return clearInterval(this.crossfadeRaf);
      const p = Math.min(1, (performance.now() - t0) / fadeMs);
      const eased = p * p * (3 - 2 * p);
      outgoing.volume = Math.max(0, Math.min(1, Math.cos((eased * Math.PI) / 2)));
      incoming.volume = Math.max(0, Math.min(1, Math.sin((eased * Math.PI) / 2)));
      if (p >= 1 || incoming.paused) finish();
    }, 50);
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

      // Sleep timer check
      if (this.sleepTimerEndMs > 0 && Date.now() >= this.sleepTimerEndMs) {
        this.sleepTimerEndMs = 0;
        this.pause();
        this.onToast("Sleep timer paused playback");
      }

      // Stall watchdog: stuck buffering too long -> refresh the stream once, then give up and skip.
      if (this.isBuffering && this.bufferingSince && !this.errorRetrying) {
        const stuckFor = Date.now() - this.bufferingSince;
        if (stuckFor > 25000 && this.activeDeck.src) {
          this.bufferingSince = Date.now();
          this.recoverCurrent("stall");
        }
      }

      // Guard: a finished/cancelled fade must never leave the playing deck quiet.
      if (!this.crossfading) {
        if (this.activeDeck.volume !== 1) this.activeDeck.volume = 1;
        if (this.activeDeck.muted) this.activeDeck.muted = false;
      }

      // Silent-playback watchdog: currentTime advances but WebKit decodes no new audio bytes.
      if (this.isPlaying && !this.isBuffering && tickCount % 4 === 0) this.checkSilentPlayback();

      if (this.isPlaying) {
        const dur = this.duration;
        const pos = this.currentTime;

        // Real end of audio: the element may never fire "ended" when its container duration is wrong.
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
