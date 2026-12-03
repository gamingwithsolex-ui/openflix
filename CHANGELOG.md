# Changelog

## 2026-12-01
- Created `.gitignore`, `.env.example`, `.env`, `package.json`, `vite.config.js`, `index.html`, `public/favicon.svg`, and `src/index.css` for CINOVA project setup and credential hygiene.
- Created `server/index.mjs` and `scripts/dev.mjs` for secure server-side TMDB proxying, in-memory TTL caching, and NexStream capability verification.
- Created `src/services/tmdbService.js`, `src/services/nexstreamService.js`, `src/services/storageService.js`, `src/hooks/useDebounce.js`, and `src/hooks/useUserLibrary.js` for API integration, caching, abort handling, and LocalStorage persistence.
- Created UI components (`Navbar.jsx`, `Hero.jsx`, `MovieRow.jsx`, `MovieCard.jsx`, `MovieHoverPreview.jsx`, `TopTenRow.jsx`, `MovieDetailsModal.jsx`, `TrailerPlayer.jsx`, `SearchPage.jsx`, `MyListPage.jsx`, `Footer.jsx`, `LoadingSkeleton.jsx`, `ErrorState.jsx`) and `src/App.jsx`, `src/main.jsx`.
- Created `tests/cinova.test.mjs` for unit and integration verification of proxy security, NexStream policy, storage persistence, and TMDB normalization.
- Updated `Hero.jsx`, `MovieCard.jsx`, `TopTenRow.jsx`, and `Navbar.jsx` to add shimmer loading transitions, next-slide backdrop preloading, image error fallbacks, and proper `w300` backdrop thumbnails in Notifications.
- Added `/api/streams/:mediaType/:id` resolver in `server/index.mjs`, `STREAM_PROVIDER_URL`/`STREAM_PROVIDER_TOKEN` placeholders in `.env.example`, `getAuthorizedStream` in `nexstreamService.js`, playback progress persistence in `storageService.js`, `VideoPlayer.jsx` (HTML5/native-HLS player with subtitles, audio tracks, fullscreen, error/format handling), `TrailerPlayer.jsx` stream-or-trailer mode switching, and unit tests in `tests/cinova.test.mjs`.
- Installed `hls.js` (`package.json`, `package-lock.json`) and wired adaptive `.m3u8` HLS playback, quality level switching, HLS audio track selection, and fatal error recovery into `VideoPlayer.jsx`.
- Upgraded streaming architecture and TV/Movie playback flow: created `src/services/streamingService.js`, added `/api/streams/status` and path-template support in `server/index.mjs`, upgraded `VideoPlayer.jsx` with custom overlay controls (play/pause, seek/buffered bar, ±10s, volume, speed, Next Episode, keyboard shortcuts, and cleanup), added `Play Movie`/`Play S{s} E{e}` and clickable episode playback with progress bars in `MovieDetailsModal.jsx`, added episode navigation and dynamic episode stream loading in `TrailerPlayer.jsx`, and expanded `tests/cinova.test.mjs`.
- Updated `Hero.jsx` to check `getStreamingStatus` and initiate stream-first playback (`Play Now` when configured, `Watch Trailer` fallback).
- Hardened `server/index.mjs` (`net.setDefaultAutoSelectFamilyAttemptTimeout(1500)` + 1 automatic retry in `handleTmdbProxy`) and raised client timeout to `20000ms` in `src/services/tmdbService.js` to prevent intermittent TMDB IPv4 fallback timeouts.
- Fixed `SyntaxError` in `server/index.mjs` (`handleNexstreamCapability`) caused by literal URL/key text in `process.env.*` property access, restoring `process.env.NEXSTREAM_API_KEY`, `process.env.NEXSTREAM_BASE_URL`, and `process.env.STREAM_PROVIDER_URL`.


## CINOVA playback update

- Added movie embed provider order: NexStream, VidSrc, VidLink.
- Added in-player provider selection and a Next server control for movie playback.
- Kept TV playback on NexStream's documented TV route; no unprovided third-party TV routes were invented.
- Added responsive mobile embed sizing, touch-sized provider controls, embed fullscreen controls, and a CSS fullscreen fallback.
- Improved HTML5 player fullscreen compatibility with WebKit/iOS handling.
- Preserved the existing HLS/MP4 JSON resolver and trailer fallback.
- Removed `.env` from the distributable archive; configure credentials locally from `.env.example`.

## 2026-12-03
- Updated `server/index.mjs`, `src/App.jsx`, and `tests/cinova.test.mjs` to add automatic public DNS (1.1.1.1 / 8.8.8.8) and DoH fallback with connect-timeout detection for TMDB proxy requests, full retry recovery for genres/recommendations, and regression tests.
- Updated `server/index.mjs`, `src/components/TrailerPlayer.jsx`, `src/services/streamingService.js`, `.env.example`, and `tests/cinova.test.mjs` to remove NexStream, set VidSrc (`vidsrc.sh` directly, bypassing `vidsrc.mov`'s outer ad-wrapper scripts) as primary and VidLink as secondary for movies and TV, and remove iframe `sandbox` so third-party embeds play.
- Added `public/cinova-logo.png` (cropped transparent PNG from uploaded logo), updated `CinovaWordmark` and `NAV_ITEMS` in `src/components/Navbar.jsx` with `K-Drama` and `Anime` tabs, added dedicated `kdrama` and `anime` sections in `src/App.jsx`, updated `src/components/Footer.jsx`, and added tests in `tests/cinova.test.mjs`.
- Updated `src/components/Navbar.jsx`, `server/index.mjs`, `src/services/tmdbService.js`, `src/components/SearchPage.jsx`, `src/App.jsx`, and `tests/cinova.test.mjs` to isolate nav overflow so the search bar never overlaps My List, add server in-flight TMDB deduplication, fallback IP rotation retry, and client retry on transient 429/5xx, fix K-Drama OR genre filters, and add closest-match fuzzy search fallback.
- Updated `src/components/Footer.jsx` to add a clickable `Designed and engineered by Amal` portfolio link (`https://amal42.pages.dev`) at the bottom of the footer.
- Updated `index.html`, `src/index.css`, and `src/components/Footer.jsx` to style the footer credit link with `Space Grotesk`, gradient accent styling, and a subtle glowing pill badge.
