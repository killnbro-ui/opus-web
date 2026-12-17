# Opus Web (iPhone & Browser PWA — $0 Forever)

A zero-cost browser & iPhone PWA port of **Opus**, designed for **background & lock-screen playback on iOS Safari** with full Lock Screen artwork, scrubber, and AirPods/Bluetooth controls.

## Why It Works on iPhone Minimized & Locked
- **Native HTML5 `<audio playsinline>` + AAC (`audio/mp4`)**: Never uses YouTube `<iframe>` embeds (which iOS always pauses on screen lock).
- **Full HTTP `Range` / `206 Partial Content` Edge Proxy**: Cloudflare Pages Functions (`/api/stream`) resolve streams via multi-client InnerTube (`IOS` → `ANDROID_VR` → `TVHTML5`) + Piped fallback and forward byte ranges cleanly so iOS Safari buffers and seeks natively.
- **Pre-Warmed Locked Auto-Advance**: Reuses the user-unlocked `<audio>` deck and pre-warms the next track on Cloudflare's edge 18 seconds early so the next song starts automatically even when your iPhone is locked in your pocket.
- **Full Media Session API**: Displays song title, artist, album art, live scrubber, and Play/Pause/Next/Previous on the iPhone Lock Screen, Dynamic Island, and Control Center.

## Deploy for $0/month Forever (Cloudflare Pages — No Credit Card)
1. Push this folder to a new branch (e.g., `web` on `killnbro-ui/Opus`) or a standalone GitHub repository.
2. Go to **[Cloudflare Dashboard](https://dash.cloudflare.com)** → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
3. Select your repository and branch:
   - **Framework preset**: `None`
   - **Build command**: *(leave blank)*
   - **Build output directory**: `public`
4. Click **Save and Deploy**. Cloudflare gives you a free HTTPS URL (`https://opus-web.pages.dev`) with **100,000 free API requests/day** and unlimited static bandwidth.

## Use on iPhone (Native App Feel + Lock-Screen Playback)
1. Open your `https://<your-site>.pages.dev` URL in **Safari** on your iPhone.
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open **Opus** from your Home Screen, tap any song to play, then minimize Safari/Opus or lock your iPhone — playback continues seamlessly with full Lock Screen controls.

## Local Testing
```bash
npm run dev
```
Then open `http://localhost:8788` in your browser.


## v1.1 stability update
- Bounded YouTube player/probe requests so a blocked upstream cannot stall resolution indefinitely.
- Reduced signed stream URL cache lifetime and ensured refreshed stream metadata is used for response headers.
- Added track-request guards so late playback retries and radio responses cannot override a newer selection.
- Reset the active media element cleanly between tracks and reduced unnecessary UI update frequency.
- Added browser history support for tab and library-detail navigation, plus iOS viewport/safe-area hardening.


## v1.2 playback stability fixes

- Kept radio queue fetching independent from playback request IDs and retry state.
- Removed forced empty-source `load()` cycles during track changes and stream refresh retries.
- Increased the browser-private stream cache lifetime to 30 minutes; retained `Vary: Range`.
- These are code-level fixes; background/lock-screen behavior still requires testing on physical iOS Safari devices.


## v1.3 playback & lyrics reliability fixes
- Stream resolution races all InnerTube clients in parallel (staggered), then all Piped/Invidious mirrors in parallel, instead of trying ~12 providers one after another (worst case was well over a minute of "buffering").
- Concurrent Range requests for one track share a single resolve (in-flight de-dupe); stream URL cache lifetime raised to 25 min, with automatic re-resolve on 403/404/410/429/5xx/timeout.
- Open-ended `Range: bytes=N-` requests are converted to bounded 8 MB upstream chunks (googlevideo throttles/rejects huge ranges) and answered as correct 206s.
- MP4/AAC is now strict when requested: WebM/Opus is never served to Safari (it caused "playing" with no sound). A refresh keeps the same itag so byte ranges stay consistent.
- Client: stall watchdog (12 s) refreshes the stream and resumes at the same position, then skips; `canplay`/`stalled` handled so the buffering state no longer sticks.
- Lyrics: LRCLIB exact `/get` first, parallel search fallback, per-request timeouts, real edge caching, 9 s client timeout.
