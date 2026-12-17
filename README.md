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
