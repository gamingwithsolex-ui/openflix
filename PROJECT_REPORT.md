# CINOVA — Complete Technical Project Report

> **Generated:** 2026-12-23  
> **Scope:** Full read-only source analysis of `cinova/` (web SPA, Cloudflare Worker & local Node backend, Render relays, Rust N-API/WASM ports, native Rust + Slint + Media3 Android app, legacy WebView Android app, DB migrations, tests, and CI).  
> **Security Rule:** No secret values (API keys, tokens, passwords, signing secrets, `.env` values, or keystores) are included in this report — only variable names and file locations.  
> **Note on verification:** Items not directly inspected line-by-line or not runtime-tested in this session are explicitly marked as *unverified* or *not checked*.

---

## 1. Overview

**CINOVA** is a dark-themed entertainment discovery and streaming platform for **movies, TV series, K-Dramas, and anime**, built by **amaljoe** (`@gamingwithsolex-ui`). Metadata, posters, cast/crew credits, episode guides, official YouTube trailers, and JustWatch availability come from **TMDB**. Playback combines a primary **MovieBox HTML5** MP4/HLS adapter (Server 1) with third-party HTTPS iframe embed fallbacks (`vidrift`, `viduki`, `vidfast`, `vidbackup`), while accounts sync watchlists, watch history, continue-watching progress, and preferences across devices via **Cloudflare D1** (or local SQLite) with **Firebase Auth** (Google & Email/Password) plus legacy credential auth and single-use recovery codes.

**Target audience:** Viewers on desktop/mobile web browsers and Android phones (Android 7.0–16, `minSdk 24` / `targetSdk 36`) looking for a cinematic, ad-minimized discovery + streaming experience with offline downloads on native Android.

**Platforms in this repo:**
1. **Web SPA / PWA-like app** (`src/`) — hosted on Cloudflare Workers (`https://cinova.coderxx.workers.dev`).
2. **Native Android App (`v1.4.2`, `versionCode 6`)** (`native-android/`) — standalone **Rust + Slint 1.19.1 + Jetpack Media3** APK (`com.cinova.app`), published at `/cinova.apk` (`15,243,862` bytes / ~`14.54 MiB`, `arm64-v8a` only). Uses an isolated `EmbedPlayerActivity` WebView *only* for third-party HTTPS embed Servers 2–5.
3. **Legacy WebView Android App (`v1.4.0`, `versionCode 5`)** (`android/`) — older thin Kotlin `WebView` wrapper kept in-repo; versions `< 1.4.2` are now blocked server-side with HTTP `426`.
4. **Edge & Backend API** (`worker/`, `server/`, `shared/`) — Cloudflare Worker + D1 + KV + Edge Cache, mirrored by a local Node HTTP server using `node:sqlite`.
5. **Streaming Relays** (`relay/`) — two Render free-tier Node web services (`cinova-moviebox-relay` and `cinova-netmirror-proxy`).
6. **Rust Port Crates** (`rust/`) — 5 `rust-anything` N-API crates plus 1 browser WASM crate (`title-similarity-rs-wasm`, compiled into `src/wasm/title-similarity/`).

---

## 2. Tech Stack (with Verified Versions)

### Web Frontend & Build (`package.json`)
| Area | Package / Tool | Version |
| --- | --- | --- |
| Runtime / Build | Vite (`vite`) | `^6.0.3` (resolved `v6.4.6` during build) |
| UI Framework | React (`react`, `react-dom`) | `^18.3.1` |
| React Vite Plugin | `@vitejs/plugin-react` | `^4.3.4` |
| Styling | Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) | `^4.0.0` |
| Icons | `lucide-react` | `^0.468.0` |
| HLS Video Playback | `hls.js` | `^1.7.4` |
| Auth SDK | `firebase` | `^13.5.1` |
| Client Fuzzy Search | Compiled Rust/WASM (`title_similarity_bg.wasm`) | `103,842` B (lazy-loaded) |
| Fonts (Web) | Google Fonts: `Inter`, `Space Grotesk`, `Instrument Serif` | CDN (`index.html`) |
| Test Runner | Node built-in `node --test tests/*.test.mjs` | Node.js `v22.x` (`node:sqlite` experimental) |

### Backend, Edge & Relays (`wrangler.jsonc`, `render.yaml`, `server/`, `relay/`)
| Area | Technology | Details |
| --- | --- | --- |
| Edge Hosting | Cloudflare Workers (`wrangler`) | `compatibility_date`: `2026-12-03`, observability enabled |
| Edge Database | Cloudflare D1 (`cinova-db`, binding `DB`) | SQLite, migrations in `migrations/` |
| Edge Cache / KV | Workers Cache API + KV (`TMDB_CACHE`) | Cron warmup `*/12 * * * *` |
| Local Server | Node.js HTTP + `node:sqlite` (`DatabaseSync`) | Zero extra runtime deps (`server/sqliteD1.mjs`) |
| JWT Verification | Web Crypto RS256 against Google JWKS | `shared/firebaseAuthVerifier.mjs` |
| Relays | Node.js HTTP on Render (`singapore`, `free` plan) | `relay/server.mjs`, `relay/netmirrorServer.mjs` |

### Native Android App (`native-android/Cargo.toml`, `native-android/android/gradle/libs.versions.toml`)
| Area | Technology / Crate | Version |
| --- | --- | --- |
| Rust Workspace | Rust Edition `2024`, package `1.4.2` | `opt-level = 3`, `lto = "thin"`, `panic = "abort"`, `strip = "symbols"` |
| Native UI | `slint` / `slint-build` (`renderer-femtovg`, `backend-android-activity-06`) | `1.19.1` (with vendored `vendor/i-slint-core` patch) |
| Async & HTTP | `tokio`, `reqwest` (`rustls-tls`, `json`, `cookies`, `gzip`) | `tokio 1`, `reqwest 0.12` |
| Serialization | `serde`, `serde_json`, `url`, `chrono`, `thiserror`, `log` | `1`, `1`, `2`, `0.4`, `2`, `0.4` |
| Local DB | `rusqlite` (`bundled`) | `0.37` |
| Images & Cache | `image` (`jpeg`, `png`, `webp`), `lru` | `0.25`, `0.16` |
| Android JNI | `jni`, `android_logger` | `0.21`, `0.14` |
| AGP & SDK | Android Gradle Plugin, `compileSdk` / `targetSdk`, `minSdk`, JDK | AGP `9.0.1`, SDK `36` / `36`, min `24`, Java `17` |
| Android NDK | Referenced in `native-android/scripts/build-rust.ps1` | `28.2.13676358` |
| AndroidX | `core-ktx`, `activity-ktx`, `appcompat`, `biometric`, `browser`, `core-splashscreen` | `1.18.0`, `1.13.0`, `1.7.1`, `1.1.0`, `1.9.0`, `1.0.1` |
| Media Playback | Jetpack Media3 (`exoplayer`, `exoplayer-hls`, `ui`, `session`) | `1.9.4` |
| Firebase Android | `com.google.firebase:firebase-auth` (declared in Gradle) | `23.2.1` |

### Legacy WebView Android App (`android/gradle/libs.versions.toml`)
- AGP `9.0.1`, Kotlin `2.3.20`, `androidx.core:core-ktx 1.18.0`, `androidx.activity:activity-ktx 1.13.0`, `compileSdk 36`, `minSdk 24`, `versionName "1.4.0"`, `versionCode 5`.

### Rust Port Crates (`rust/`)
- `rust-anything` N-API ports (built as `.node` binaries):
  - `app-update-policy-rs` (`last-diff`: 1308/1308 pass)
  - `moviebox-core-rs` (`last-diff`: 1364/1364 pass)
  - `netmirror-url-rs` (`last-diff`: 550/550 pass)
  - `seo-core-rs` (`last-diff`: 1069/1069 pass)
  - `title-similarity-rs` (`last-diff`: 772/772 pass + 393/393 batch rank checks)
- Browser WASM port: `title-similarity-rs-wasm` (artifact committed at `src/wasm/title-similarity/`).
- **Important:** `napi-rs` `.node` binaries cannot run inside Cloudflare Workers or browsers; only `title_similarity_bg.wasm` is loaded in production web clients.

---

## 3. Folder Structure

Skipped generated/dependency dirs: `node_modules/`, `build/`, `dist/`, `.gradle/`, `.kotlin/`, `target/`, `.git/`, `.wrangler/`, `.local/`, `vendor/`.

```text
cinova/
├── .env.example                 # Template of required/optional env var names (never commit .env)
├── .firebaserc                  # Firebase project alias (cinova-stream-auth)
├── firebase.json                # Firebase Auth provider & OAuth redirect URI config
├── wrangler.jsonc               # Cloudflare Worker config, D1/KV bindings, cron, assets
├── render.yaml                  # Two Render free-tier web services (MovieBox + NetMirror)
├── vite.config.js               # Vite 6 + React + Tailwind v4 + manual chunks + /api proxy
├── package.json                 # Web/server scripts, dependencies, and test command
├── index.html                   # SPA shell, SEO/OG tags, Google Fonts, JSON-LD
├── CHANGELOG.md                 # Chronological log of project edits
├── RUST_PORT_PLAN.md            # rust-anything port analysis, benchmarks, and decisions
├── NEXSTREAM_SETUP.md / PLAYBACK_UPDATE.md / README.md  # Project docs (older notes)
├── .github/workflows/
│   └── keep-alive.yml           # Cron (*/10m) pinging both Render /health endpoints
├── docs/
│   ├── motion-audit.md          # Phase 1 motion/interaction audit of web app
│   ├── motion-study.md          # Phase 0 motion token & spring design study
│   └── openflix-logo.png        # Legacy OpenFlix logo asset
├── migrations/
│   ├── 0001_init.sql            # Core D1 schema: users, watchlist, watch_history, playback_progress, user_preferences
│   └── 0002_firebase_account_security.sql  # Adds firebase_uid, email, email_verified_at, token_version, user_recovery_codes
├── public/
│   ├── _headers                 # Static asset & APK headers (stale filename CINOVA-v1.0.0.apk; overridden by Worker)
│   ├── cinova.apk               # Published v1.4.2 arm64-v8a release APK (15.2 MB)
│   ├── cinova-logo.png / favicon.svg  # Branding assets
│   ├── ads/                     # Sponsored VERTEXX hero desktop/mobile images & SVG logo
│   ├── google5335e4460155bbfc.html  # Google Search Console verification file
│   ├── llms.txt / robots.txt / sitemap.xml / site.webmanifest  # SEO & PWA metadata
├── scripts/
│   ├── dev.mjs                  # Runs node server/index.mjs and npx vite concurrently
│   └── generate-motion-tokens.mjs  # Generates src/styles/motion-tokens.css from shared/motionTokens.mjs
├── shared/
│   ├── apiHandlers.mjs          # All /api/* handlers, TMDB/media/subtitle proxies, auth, sync, /embed/player wrapper (3,300 lines)
│   ├── appUpdatePolicy.mjs      # Android version gate (1.4.2 / code 6), exempt paths, 426 JSON/HTML builders
│   ├── appUpdatePolicyCore.mjs  # Pure header/path classification extracted for Rust parity
│   ├── firebaseAuthVerifier.mjs # Web Crypto RS256 Firebase ID token JWT verifier + JWKS cache
│   ├── motionTokens.mjs         # Single source of truth for web durations, easings, zero-bounce springs
│   ├── movieboxCore.mjs         # Pure MD5, HMAC-MD5, signing & media URL allowlist/trap guards
│   ├── movieboxProvider.mjs     # MovieBox H5/gateway resolver, dub parsing, SRT→VTT converter (1,695 lines)
│   ├── seoCore.mjs              # Pure route/title path parsing & HTML escaping helpers
│   └── seoMetadata.mjs          # Dynamic per-route meta tags, JSON-LD, sitemap XML builder
├── worker/
│   └── index.mjs                # Cloudflare Worker entrypoint: /__/auth proxy, /api/*, /embed/player, /sitemap.xml, 426 gate, HTML SEO rewrite, cron
├── server/
│   ├── index.mjs                # Local Node HTTP server mirroring Worker routes + DNS/DoH fallback
│   └── sqliteD1.mjs             # D1-compatible wrapper over Node's node:sqlite with migration runner
├── relay/
│   ├── server.mjs               # Render MovieBox relay (/health, /probe, /resolve, /media) + /netmirror mount + 9m self-ping
│   ├── netmirrorServer.mjs      # Standalone Render NetMirror proxy service
│   ├── netmirrorProxy.mjs       # Rewriting reverse proxy for netmirror.live with ad-host blocklist
│   └── netmirrorUrlCore.mjs     # Pure URL validation & rewriting helpers
├── src/
│   ├── main.jsx                 # React root mount
│   ├── App.jsx                  # State, routing, lazy modals/pages, catalog loader, 426 update guard (1,304 lines)
│   ├── index.css                # Tailwind v4 theme (@source not "../native-android"), keyframes, fullscreen CSS
│   ├── config/sponsoredSlides.js  # VERTEXX sponsored hero carousel slot config & link guard
│   ├── styles/                  # motion-{tokens,overlays,interactions,player,feedback}.css
│   ├── hooks/
│   │   ├── useDebounce.js       # Input debounce hook
│   │   ├── useOverlayLifecycle.js  # Portals, ref-counted scroll lock, #root inert, focus trap, Escape stack, sheet drag
│   │   ├── usePressFeedback.js  # Scroll-safe tactile press feedback hook
│   │   └── useUserLibrary.js    # Auth + local/cloud watchlist, history, progress, prefs, rollback queue
│   ├── services/
│   │   ├── tmdbService.js       # TMDB client via /api/tmdb/* with memory + localStorage stale cache + fuzzy fallback
│   │   ├── streamingService.js  # /api/streams/* client + iframe postMessage classifier + failover watchdog
│   │   ├── accountService.js    # Auth/sync/library/security HTTP client (credentials: 'include')
│   │   ├── firebaseClient.js    # Firebase Auth wrapper (email, Google popup/redirect, Android Chrome handoff)
│   │   └── storageService.js    # localStorage persistence (guest library, read notifications, prefs)
│   ├── utils/                   # adGuard, appVersion, episodeProgression, haptics, mobileFullscreen, navScrollVisibility, overlayLifecycle, playerPresentation, seo, titleSimilarity, titleSimilarityBridge, watchlistQueue
│   ├── wasm/title-similarity/   # Compiled browser WASM bundle + JS/TS bindings
│   └── components/              # 27 React UI components (see Sections 6 & 8)
├── tests/
│   ├── cinova.test.mjs          # Main integration/unit test suite (49 tests, 181 KB)
│   └── {motionTokens,overlayLifecycle,motionInteractions,playerPresentation,phase5Feedback,phase6Responsive}.test.mjs  # Phase 2–6 UI/motion tests (26 tests)
├── rust/                        # 5 N-API rust-anything ports + 1 WASM crate + audit.jsonl
├── native-android/
│   ├── Cargo.toml               # Rust workspace (edition 2024, v1.4.2) + vendor/i-slint-core patch
│   ├── scripts/{build-rust,build-apks}.ps1  # NDK + Gradle APK build scripts
│   ├── crates/
│   │   ├── cinova-core/         # Models, config constants, episode progression, title similarity
│   │   ├── cinova-storage/      # SQLite WAL schema & StorageRepo (library, cache, sync queue, downloads)
│   │   ├── cinova-api/          # Reqwest client, TMDB/auth/streams/library_sync + LRU image cache
│   │   └── cinova-app/          # Slint 1.19.1 UI (*.slint, Inter/SpaceGrotesk TTFs), Tokio controller (167 KB), JNI bridge
│   └── android/                 # Gradle shell (AGP 9.0.1) + Kotlin activities
│       └── app/src/main/kotlin/com/cinova/app/
│           ├── MainActivity.kt        # NativeActivity host, splash, edge-to-edge safe insets, connectivity, deep links
│           ├── CinovaBridge.kt        # JNI callbacks, Android Keystore AES-256-GCM vault, Custom Tabs, notifications
│           ├── BiometricActivity.kt   # FragmentActivity wrapping AndroidX BiometricPrompt
│           ├── PlayerActivity.kt      # Landscape Media3/ExoPlayer player (MP4/HLS, subtitles, PiP, downloads)
│           └── EmbedPlayerActivity.kt # Isolated landscape WebView for Servers 2–5 HTTPS embeds only
└── android/                     # Legacy Kotlin WebView wrapper (v1.4.0, MainActivity.kt 579 lines)
```

---

## 4. Architecture

```text
  [Web Browser / PWA]                    [Native Android App v1.4.2]
   React 18 + Tailwind v4                 Rust + Slint 1.19.1 + Media3
   WASM title_similarity                  SQLite WAL + Keystore Vault
   hls.js + iframe embeds                 EmbedPlayerActivity (S2–S5)
            │                                        │
            └─────────────── HTTPS ──────────────────┘
                                │
                                ▼
              [Cloudflare Worker: worker/index.mjs]
               (Local dev mirror: server/index.mjs)
               • /__/auth/*  ──► Firebase Hosting auth proxy
               • /embed/player ─► Same-origin <iframe> wrapper (native UA)
               • /api/app/version & 426 update gate (< v1.4.2 blocked)
               • /sitemap.xml & edge HTML SEO/JSON-LD rewriting
               • /cinova.apk static download handler
               • /api/* ──► shared/apiHandlers.mjs
                  ├── D1 SQLite (DB) / local node:sqlite
                  ├── KV (TMDB_CACHE) + Workers Edge Cache
                  ├── TMDB API v3 & image.tmdb.org proxy
                  ├── Firebase JWKS RS256 verification
                  ├── MovieBox resolver & Range media/subtitle proxy
                  └── Optional custom STREAM_PROVIDER_URL
                                │
                  ┌─────────────┴──────────────┐
                  ▼                            ▼
    [Render: cinova-moviebox-relay]   [Render: cinova-netmirror-proxy]
     relay/server.mjs                  relay/netmirrorServer.mjs
     • /health, /probe, /resolve       • /health, /netmirror/*
     • /media Range streaming proxy    • Rewrites netmirror.live + blocks ads
     • Self-pings every 9 min          • Pinged by GitHub Actions (*/10m)
                                         and Worker cron (*/12m)
```

**Key architectural choices:**
- **Shared Worker/Node core:** `shared/apiHandlers.mjs` uses Web-standard `Request`/`Response`/Web Crypto APIs so Cloudflare Workers (`worker/index.mjs`) and local Node (`server/index.mjs`) execute the exact same API logic.
- **Native Android separation:** Rust owns UI state (`app_controller.rs`), networking (`cinova-api`), SQLite persistence (`cinova-storage`), and business models (`cinova-core`). Kotlin is used only for platform APIs: `NativeActivity` lifecycle/insets, Keystore vault, `BiometricPrompt`, Chrome Custom Tabs OAuth, Media3 playback (`PlayerActivity`), and isolated HTTPS embed hosting (`EmbedPlayerActivity`).
- **Native vs. Web embed handling:** `wrapEmbedProvidersForNativeApp()` (`shared/apiHandlers.mjs:246-260`) rewrites embed URLs to same-origin `/embed/player?p=...&t=...&id=...` *only* when the `User-Agent` matches `CinovaApp/<ver> (Android; Native Rust)`. This lets `EmbedPlayerActivity` load providers inside a real `<iframe>` (bypassing top-level frame blocks on `vidly.pro`/`vidrift.net` and cross-host redirect blocks) while leaving web `TrailerPlayer.jsx` with direct URLs and `postMessage` failover intact.
- **Update enforcement:** `appUpdatePolicy.mjs` blocks app clients `< 1.4.2` (`versionCode < 6`) and legacy WebView UAs with HTTP `426`. Exempt paths (`/download*`, `/cinova.apk`, `/api/app/version`, `/api/health`, `/api/streams/media`, `/api/streams/subtitle`, `/embed/player`, static assets, SEO files) bypass the gate.

---

## 5. Features & Status

| Feature | Key Files | Status | Notes |
| --- | --- | --- | --- |
| Home, Movies, TV, K-Drama, Anime, Trending catalogs | `src/App.jsx`, `src/services/tmdbService.js`, `native-android/.../home_view.slint`, `tmdb.rs` | **Working** | TMDB proxied with KV/Edge/localStorage/SQLite caching. |
| Hero carousel + VERTEXX sponsored slide | `src/components/Hero.jsx`, `src/config/sponsoredSlides.js`, `home_view.slint` | **Working** | Sponsored slide injected at slot index `1` on Home tab only. |
| Smart typo-tolerant search (with WASM fallback) | `src/components/SearchPage.jsx`, `src/utils/titleSimilarityBridge.js`, `native-android/.../search_view.slint` | **Working** | `title_similarity_bg.wasm` lazy-loaded; falls back to JS cleanly. |
| Title details, cast/crew, person modal, watch providers | `MovieDetailsModal.jsx`, `PersonDetailsModal.jsx`, `details_views.slint` | **Working** | Includes trailers, similar/recommended titles, JustWatch links. |
| Season & episode navigator + auto Up-Next | `EpisodeNavigatorPanel.jsx`, `src/utils/episodeProgression.js`, `episode_progression.rs` | **Working** | Tracks watched state and advances seasons automatically. |
| Server 1 (MovieBox HTML5) + audio dub switching | `shared/movieboxProvider.mjs`, `relay/server.mjs`, `VideoPlayer.jsx`, `PlayerActivity.kt` | **Partial** | Server-side `426` exemption deployed & verified live (`969681` returned `206 video/mp4`), but `PlayerActivity.kt` still hardcodes `1.4.0`/code `5`, and on-device playback after the deploy was not verified. MovieBox lacks some unreleased/brand-new titles (e.g., *Avengers: Doomsday* `1003596`). |
| Servers 2–5 embeds (`vidrift`, `viduki`, `vidfast`, `vidbackup`) | `shared/apiHandlers.mjs`, `TrailerPlayer.jsx`, `EmbedPlayerActivity.kt` | **Partial** | Switched `vidfast.pro` → `vidfast.vc` and wrapped native embeds behind `/embed/player` (10/10 live HTTP probes passed). On-device rendering inside `EmbedPlayerActivity` (especially `embed.vidrift.net` and `vidly.pro`) was not verified in this session. |
| Official YouTube trailer mode | `TrailerPlayer.jsx`, `tmdbService.js` | **Working** | Fallback when stream playback is unavailable or user selects Trailer. |
| Ad/popup shield (web & native) | `src/utils/adGuard.js`, `EmbedPlayerActivity.kt`, `relay/netmirrorProxy.mjs` | **Working** | Blocks popups/known ad hosts; note `netmirrorProxy.mjs:28` blocks `vidly.pro` while `apiHandlers.mjs:150` uses it. |
| Firebase Auth (Email/Password + Google) & legacy auth | `firebaseClient.js`, `firebaseAuthVerifier.mjs`, `apiHandlers.mjs`, `auth_security.slint` | **Working** | Google Sign-In on Android hands off via Chrome Custom Tabs + 64-hex one-time `app_auth_ticket` deep link. |
| Recovery codes, password change, session revocation | `AccountSecurityModal.jsx`, `RecoveryCodesPanel.jsx`, `apiHandlers.mjs`, `migrations/0002_*.sql` | **Working** | Uses `token_version` bump to invalidate older cookies + single-use hashed recovery codes. |
| Cloud sync: Watchlist, History, Continue Watching, Prefs | `useUserLibrary.js`, `accountService.js`, `library_sync.rs`, `repo.rs` | **Working** | Web Phase 5 adds sequence guard & rollback on non-offline errors. |
| Offline downloads (native Android only) | `native-android/crates/cinova-storage/src/repo.rs`, `cinova-api/src/client.rs`, `library_views.slint`, `PlayerActivity.kt` | **Partial / Unverified on device** | Implemented with SQLite `downloads` table, bounded `Range` chunks, quality/subtitle picker, delete-watched. Not runtime-tested on hardware during this analysis. |
| Biometric lock (native Android only) | `BiometricActivity.kt`, `settings_view.slint` | **Working (implemented)** | Uses real AndroidX `BiometricPrompt`; not hardware-tested in this session. |
| Forced app update gate (`< v1.4.2` → HTTP `426`) | `appUpdatePolicy.mjs`, `src/utils/appVersion.js`, `App.jsx`, `app.slint` | **Working** | Active live on Worker. Note: old `v1.4.0` APK had caching behavior that could mask `426` on cached catalog reads. |
| `/download` APK marketing page | `src/components/DownloadAppPage.jsx` | **Working** | Serves `v1.4.2` (`14.5 MB`), live trending posters, install guide, GitHub creator badge. |
| Web motion & responsive overhaul (Phases 2–6) | `src/styles/motion-*.css`, `useOverlayLifecycle.js`, `ToastHost.jsx`, etc. | **Working (uncommitted)** | Present in working tree (`git status` shows modified/untracked); all 75/75 tests pass. |
| SEO / Dynamic Sitemap / Edge HTML rewriting | `worker/index.mjs`, `shared/seoMetadata.mjs`, `src/utils/seo.js` | **Working** | Per-route canonicals, OG/Twitter tags, Schema.org JSON-LD, `/sitemap.xml`. |
| Picture-in-Picture (native Android) | `PlayerActivity.kt`, `AndroidManifest.xml` | **Implemented (unverified)** | `supportsPictureInPicture="true"` declared; not hardware-tested here. |

---

## 6. Screens & Navigation

### Web SPA Routes (`src/App.jsx`, `shared/seoMetadata.mjs`)
All navigation uses History API paths with View Transitions cross-fade and `popstate` scroll restoration.

| Tab / State | Path(s) | Component | Access |
| --- | --- | --- | --- |
| Home | `/` | `Hero`, `TopTenRow`, `ContinueWatchingRow`, `RecentlyWatchedRow`, `HomeRedesignSections`, `MovieRow` | Public |
| Movies | `/movies` | Category view in `App.jsx` | Public |
| TV Shows | `/tv` | Category view in `App.jsx` | Public |
| K-Drama | `/kdrama` | Category view in `App.jsx` | Public |
| Anime | `/anime` | Category view in `App.jsx` | Public |
| Trending | `/trending` | Category view in `App.jsx` | Public |
| Search | `/search?q=...` | `SearchPage.jsx` | Public |
| My List | `/watchlist`, `/mylist` | `MyListPage.jsx` (`noindex`) | Public (local guest) / Synced |
| History | `/history` | `HistoryPage.jsx` (`noindex`) | Public (local guest) / Synced |
| Download App | `/download`, `/download-app`, `/download app` | `DownloadAppPage.jsx` | Public |
| Title deep link | `/movie/:id(-slug)`, `/tv/:id(-slug)` | Opens `MovieDetailsModal` over current view | Public |

**Web overlays (portaled to `document.body` via `useOverlayLifecycle`):**
- `MovieDetailsModal`, `PersonDetailsModal`, `TrailerPlayer` (hosts `VideoPlayer` for Server 1 HTML5 or `<iframe>` for Servers 2–5 + YouTube trailer + `EpisodeNavigatorPanel`), `AuthModal`, `AccountSecurityModal`, forced `update-required` modal, `ToastHost`.
- **Navigation chrome:** Desktop top `Navbar` (with sliding pill indicator, search input, notification popover, profile menu, mobile drawer) + mobile floating `MobileBottomNav` (`Home`, `Movies`, `TV`, `Search`, `My List`).

### Native Android Screens (`native-android/crates/cinova-app/ui/*.slint` & Activities)
- **Tabs (`active-tab`):** `home` (`HomeView`), `movies`, `tv`, `search` (`SearchView`), `downloads` (`DownloadsView` — replaces web `My List` tab), plus `MyListView` & `HistoryView` in `library_views.slint`.
- **Slint overlays (`MainWindow`):** `MovieDetailsOverlay`, `PersonDetailsOverlay`, `DownloadPickerOverlay`, `AuthModalOverlay`, `AccountSecurityOverlay`, `SettingsOverlay`, `NotificationsOverlay`, `About` modal, `BiometricLockOverlay`, non-dismissible `update-required` overlay.
- **Native Android Activities:**
  - `MainActivity` (`singleTask`, deep links on `https://cinova.coderxx.workers.dev`)
  - `PlayerActivity` (`sensorLandscape`, PiP enabled, Media3/ExoPlayer for Server 1 & offline `file://` downloads)
  - `EmbedPlayerActivity` (`sensorLandscape`, isolated WebView for Servers 2–5 HTTPS embeds with auto-hiding 3s top bar)
  - `BiometricActivity` (translucent `FragmentActivity` for `BiometricPrompt`)

---

## 7. Data, Schema, API Endpoints & Authentication

### Cloud D1 / Local SQLite Schema (`migrations/0001_init.sql`, `0002_firebase_account_security.sql`)
- **`users`**: `id` (TEXT PK), `auth_identifier` (UNIQUE), `display_name`, `password_hash`, `created_at`, plus `0002`: `firebase_uid` (partial UNIQUE), `email` (partial UNIQUE), `email_verified_at`, `token_version` (DEFAULT `1`), `updated_at`.
- **`watchlist`**: `(user_id, tmdb_id, media_type)` UNIQUE, title/overview/paths/release_date/vote_average/genre_ids/added_at; FK CASCADE.
- **`watch_history`**: `(user_id, tmdb_id, media_type, season_number, episode_number)` UNIQUE, metadata + `last_watched_at`.
- **`playback_progress`**: same unique key + `position_seconds`, `duration_seconds`, `completed`, `dismissed_from_continue`, `updated_at`.
- **`user_preferences`**: `user_id` PK, `preferred_provider` (DEFAULT `'vidsrc'`), `autoplay_next_episode`, `region` (DEFAULT `'US'`), `show_watch_providers`, `updated_at`.
- **`user_recovery_codes`**: `id` PK, `user_id` FK CASCADE, `code_hash`, `used_at`, `created_at`.

### Native Android Local SQLite Schema (`native-android/crates/cinova-storage/src/schema.rs`)
WAL mode with owner-scoped (`owner_key`) tables: `app_meta`, `watchlist`, `watch_history`, `playback_progress`, `user_preferences` (adds `biometric_lock_enabled`, defaults `preferred_provider` to `'stream'`), `recent_searches`, `read_notifications`, `pending_sync_ops`, `tmdb_cache`, and **`downloads`** (tracks quality, audio, subtitle paths, bytes downloaded/total, `status`, `error_message`, `watched`).

### Key Rust Models (`native-android/crates/cinova-core/src/models.rs`)
`MediaType` (`movie`|`tv`|`person`), `MediaItem`, `Genre`, `CastMember`, `TmdbVideo`, `SeasonSummary`, `EpisodeInfo`, `WatchProviderEntry`, `RegionWatchProviders`, `TitleDetails`, `PersonSummary`, `PersonDetails`, `StreamSource`, `SubtitleTrack`, `AudioDub`, `StreamProviderInfo`, `ResolvedStreamData`, `UserProfile` (`id` uses `deserialize_id_as_string` to accept UUID strings or legacy integers), `PlaybackProgressEntry`, `WatchHistoryEntry`, `UserPreferences`, `NotificationItem`.

### API Endpoints (`shared/apiHandlers.mjs`, `worker/index.mjs`, `server/index.mjs`)
- **Non-`/api` special routes:**
  - `GET/HEAD /__/auth/*`, `/__/firebase/*` — Worker proxy to `https://<FIREBASE_PROJECT_ID>.firebaseapp.com`.
  - `GET/HEAD /embed/player?p=&t=&id=[&se=&ep=]` — Allowlisted full-viewport `<iframe>` wrapper (`400` on invalid provider/ID).
  - `GET/HEAD /sitemap.xml` — Dynamic TMDB-backed sitemap (Workers).
  - `GET /cinova.apk` — Serves APK with dynamic `Content-Disposition: attachment; filename="CINOVA-v<ver>.apk"`.
- **Health, Version & Proxies:**
  - `GET /api/health` (exempt)
  - `GET /api/app/version` (exempt)
  - `GET /api/streams/status` (alias `/api/nexstream/status`)
  - `GET /api/streams/:mediaType/:id` (`movie`|`tv`, optional `season`, `episode`, `subjectId`, `detailPath`, `startAt`, `refresh=1`)
  - `GET/HEAD /api/streams/media` (exempt; allowlisted `Range` proxy)
  - `GET /api/streams/subtitle` (exempt; SRT→VTT proxy)
  - `GET /api/tmdb/*` (strict path regex, strips `api_key`, caches in Edge/KV)
  - `GET/HEAD /api/tmdb-image/*` (`image.tmdb.org` proxy)
- **Authentication (`/api/auth/*`, rate-limited 30/min/IP):**
  - `GET /api/auth/config`, `GET /api/auth/me`, `POST /api/auth/logout`
  - `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/firebase`
  - `POST /api/auth/app-ticket`, `POST /api/auth/app-ticket/redeem` (Android Chrome handoff)
  - `POST /api/auth/recovery/reset`, `POST /api/auth/recovery-codes/regenerate`
  - `POST /api/auth/password/change`, `POST /api/auth/sessions/revoke`
- **User Library (`/api/user/*`):**
  - `GET /api/user/state`, `POST /api/user/sync`
  - `GET /api/user/watchlist`, `POST /api/user/watchlist`, `DELETE /api/user/watchlist/:mediaType/:id`
  - `GET /api/user/history`, `POST /api/user/history`, `DELETE /api/user/history/:entryId`, `DELETE /api/user/history/:mediaType/:id`
  - `PUT /api/user/progress`, `DELETE /api/user/progress/continue/:mediaType/:id`
  - `PUT /api/user/preferences`
- **Render Relays (`relay/server.mjs`, `relay/netmirrorServer.mjs`):**
  - `GET /`, `GET /health`, `GET /probe`, `GET /resolve`, `GET/HEAD /media` (optional Bearer `MOVIEBOX_RELAY_SECRET`), plus `/netmirror/*`.

### Authentication Flow
1. **Web (Email/Password or Google):** Firebase Auth JS SDK signs in via popup (desktop) or redirect (mobile), obtains an ID token, and `POST /api/auth/firebase` verifies it via Web Crypto RS256 against Google's JWKS (`shared/firebaseAuthVerifier.mjs`), bridges to `users.firebase_uid` in D1, and sets an `HttpOnly` signed `cinova_session` cookie (30-day TTL, checked against `users.token_version`).
2. **Legacy credential auth:** `POST /api/auth/register` / `login` use PBKDF2 (`100000` iterations) hashes stored in D1. Recovery codes (8 single-use codes) are hashed in `user_recovery_codes`.
3. **Native Android Google Sign-In:** Launches Chrome Custom Tabs to `/?app_google_login=1` → user authenticates in browser → web calls `POST /api/auth/app-ticket` → redirects via `intent://.../?app_auth_ticket=<64-hex>#Intent;scheme=https;package=com.cinova.app;end` → `MainActivity` receives deep link → Rust calls `POST /api/auth/app-ticket/redeem` → stores session cookie in Android Keystore `AES-256-GCM` vault (`CinovaBridge.kt`).

---

## 8. UI Design System

### Color Tokens
- **Web OLED redesign (`src/index.css`):** Canvas `#000000`, card/sheet `#1C1C1E`, brand red `#E50914` (hover `#F40612`), iOS accent red `#FF453A`, rating yellow `#FFD60A`, primary text `#FFFFFF`, secondary `rgba(235,235,245,0.72)`, muted `rgba(235,235,245,0.58)`.
- **Native Android Slint (`native-android/crates/cinova-app/ui/theme.slint`):** Primary bg `#080808`, canvas `#0B0B0D`, surface `#141418`, alt `#1C1C22`, glass `#141418CC`, accent `#E50914` (hover `#F40612`), green `#46D369`, amber `#F59E0B`, text `#F4F4F5` / `#A1A1AA` / `#71717A`, active pill `#F4F4F5` on `#0B0B0D`.

### Typography
- **Web (`index.html`, `src/index.css`):** `Inter` (400–900, sans), `Space Grotesk` (500–700, display), `Instrument Serif` (editorial).
- **Native Android (`ui/app.slint`):** Bundled `Inter` (Regular/Medium/SemiBold/Bold TTFs) and `SpaceGrotesk-Bold.ttf`, base `14px`.

### Spacing, Hit Targets & Safe Areas
- Web uses `viewport-fit=cover`, `env(safe-area-inset-top/bottom)`, `100dvh`/`100svh` fullscreen stages, minimum `44px` touch targets (`--motion-hit-target-min: 44px`), and landscape CSS rotation fallback for portrait mobile pseudo-fullscreen.
- Native Android computes dynamic safe insets via `WindowInsetsCompat` (`statusBars`, `navigationBars`, `displayCutout`, `ime`) with `status_bar_height` fallback (`MainActivity.kt:127-147`).

### Reusable Components & Motion System
- **Web components (`src/components/`):** `Navbar`, `MobileBottomNav`, `Hero`, `TopTenRow`, `MovieRow`, `ContinueWatchingRow`, `RecentlyWatchedRow`, `MovieCard`, `MovieHoverPreview`, `HomeRedesignSections`, `LoadingSkeleton`, `ErrorState`, `ToastHost`, `MovieDetailsModal`, `PersonDetailsModal`, `TrailerPlayer`, `VideoPlayer`, `EpisodeNavigatorPanel`, `AuthModal`, `AccountSecurityModal`, `RecoveryCodesPanel`, `SearchPage`, `MyListPage`, `HistoryPage`, `DownloadAppPage`, `Footer`.
- **Web motion tokens (`src/styles/motion-tokens.css`, auto-generated from `shared/motionTokens.mjs`):**
  - Durations: press `100ms`, micro `150ms`, standard `250ms`, emphasized `400ms`, overlay-in `350ms`, overlay-out `200ms`.
  - Delays: search spinner `200ms`, player buffering `300ms`, player controls auto-hide `3000ms`.
  - Springs (all `bounce = 0`, sampled `linear()` with `cubic-bezier(0.2, 0, 0, 1)` fallback): `snappy` (`250ms` / settle `368ms`), `smooth` (`350ms` / settle `515ms`), `sheet` (`450ms` / settle `662ms`).
  - Full `prefers-reduced-motion: reduce` overrides (zero movement/scale, opacity `≤ 150ms`).
- **Native Slint components (`ui/components.slint`):** Vector SVG `Path` icons (`Search`, `Bell`, `Settings`, etc.), `CinovaGlassButton`, `CinovaPrimaryButton`, `CinovaInputField`, floating pill `MobileBottomBar`.

---

## 9. Setup, Run, Build & Deploy

### Environment Variable Names (Values Omitted)
- **Web / Vite client (`.env` / build env):** `VITE_TMDB_API_KEY` (optional fallback), `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`.
- **Cloudflare Worker `vars` (`wrangler.jsonc`):** `ENVIRONMENT`, `FIREBASE_PROJECT_ID`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_API_KEY`, `FIREBASE_APP_ID`.
- **Cloudflare Worker secrets / Local server `.env`:** `TMDB_ACCESS_TOKEN`, `AUTH_SECRET`, `PORT`, `HOST`, `CINOVA_DB_PATH`, `STREAM_PROVIDER_URL`, `STREAM_PROVIDER_TOKEN`, `MOVIEBOX_API_URL`, `MOVIEBOX_RELAY_SECRET`, `MOVIEBOX_ENABLED`, `NETMIRROR_PROXY_URL`.
- **Render Relays (`render.yaml`, `relay/*.mjs`):** `NODE_ENV`, `PORT`, `HOST`, `RENDER`, `RENDER_REGION`, `FLY_REGION`, `RENDER_EXTERNAL_URL`, `RENDER_KEEP_ALIVE_MINUTES`, `MOVIEBOX_RELAY_SECRET`.
- **GitHub Actions (`.github/workflows/keep-alive.yml`):** `vars.MOVIEBOX_API_URL`, `vars.NETMIRROR_PROXY_URL`.
- **Native Android build (`build-rust.ps1`, `build-apks.ps1`):** `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `ANDROID_NDK_HOME`, `ANDROID_NDK`, `ANDROID_JAR`, `ANDROID_PLATFORM`, `ANDROID_BUILD_TOOLS_VERSION`, `ANDROID_D8_JAR`, `JAVA_HOME`, Gradle property `-PcinovaAbis=arm64-v8a`.

### Commands
```bash
# Install web deps (inside cinova/)
npm install

# Run local full-stack dev (Node API :3001 + Vite :5173)
npm run dev

# Run tests & production web build
npm test
npm run build

# Cloudflare Workers local dev / D1 migrations / deploy
npm run cf:dev
npm run cf:d1:migrate:local
npm run cf:d1:migrate:remote
npm run cf:deploy

# Native Android (PowerShell, inside cinova/native-android/)
./scripts/build-rust.ps1 -Profile release -Abis arm64-v8a
./scripts/build-apks.ps1 -Abis arm64-v8a
```

---

## 10. Problems, Bugs, Security Risks & Unfinished Work

### Bugs & Stale Values
1. **`PlayerActivity.kt` sends outdated app version headers** (`native-android/android/app/src/main/kotlin/com/cinova/app/PlayerActivity.kt:78,348-349`): Hardcodes `CinovaApp/1.4.0 (Android; Native Rust)`, `X-Cinova-App-Version: "1.4.0"`, and `X-Cinova-Version-Code: "5"` instead of `1.4.2` / `6`. Currently worked around server-side by exempting `/api/streams/media` and `/api/streams/subtitle` from the `426` gate; should be bumped in the next APK release.
2. **Unhandled invalid URL exception in NetMirror standalone server** (`relay/netmirrorServer.mjs:27`): `new URL(req.url || '/', ...)` is not wrapped in `try/catch` (unlike `relay/server.mjs:44-48`).
3. **Provider blocklist vs. live fallback mismatch** (`relay/netmirrorProxy.mjs:28` vs `shared/apiHandlers.mjs:150`): `BLOCKED_EMBED_HOSTS` includes `'vidly.pro'`, while `DIRECT_NETMIRROR_EMBEDS` actively uses `https://vidly.pro/movie/${id}?color=e50914` as Server 5.
4. **Stale `ALLOWED_PROVIDERS` set** (`shared/apiHandlers.mjs:24`): Contains `new Set(['stream', 'vidsrc', 'vidlink'])`, which no longer matches `PROVIDER_CAPABILITIES` (`stream`, `vidrift`, `viduki`, `vidfast`, `vidbackup`).
5. **Stale DB default `preferred_provider`** (`migrations/0001_init.sql:93`): Defaults to `'vidsrc'`, whereas native Android (`schema.rs:76`) defaults to `'stream'`.
6. **Stale `public/_headers` APK filename** (`public/_headers:12`): Still specifies `filename="CINOVA-v1.0.0.apk"` (overridden dynamically by `worker/index.mjs:263`).
7. **Stale copy in native auth UI** (`native-android/crates/cinova-app/ui/auth_security.slint:208`): Still displays `"Forgot password? Send Firebase reset email"` even though `auth-provider` label defaults to `"vertexx"` (`auth_security.slint:236`).
8. **`build-apks.ps1` ABI packaging gap** (`native-android/scripts/build-apks.ps1:2,27,35`): Defaults to `arm64-v8a` + `x86_64` and invokes Gradle without `-PcinovaAbis=arm64-v8a`; dual-ABI builds can exceed Cloudflare Workers' `25 MiB` static asset limit if copied directly to `public/cinova.apk`.
9. **Stale/legacy `android/` directory**: Keeps the old WebView app (`v1.4.0`) alongside `native-android/` (`v1.4.2`), which can confuse contributors or tooling.
10. **Native `cinova-api` stale cache masking `426`** (`native-android/crates/cinova-api/src/tmdb.rs:42-67`): Fresh or stale SQLite `tmdb_cache` entries return before surfacing `ApiError::UpdateRequired` (`426`).

### Security & Privacy Notes
1. **Debug signing on release APKs** (`native-android/android/app/build.gradle.kts:34`, `android/app/build.gradle.kts:22`): Release builds use `signingConfigs.getByName("debug")` rather than a dedicated production keystore.
2. **Hardcoded upstream signing key in source** (`shared/movieboxCore.mjs:6`, duplicated at `shared/movieboxProvider.mjs:17`): `MOVIEBOX_SECRET_B64` is embedded directly in source code (value omitted here) and duplicated across two files.
3. **Firebase client config literals in tracked config/code** (`wrangler.jsonc:28-29`, `native-android/crates/cinova-core/src/config.rs:10-11`): `FIREBASE_API_KEY` and `FIREBASE_APP_ID` are hardcoded (Firebase Web API keys are public client identifiers, but values are intentionally omitted from this report).
4. **Rate limiting is isolate-local** (`shared/apiHandlers.mjs:30-32`): `sharedRateLimitBuckets` is an in-memory `Map` per Cloudflare Worker isolate, so limits are not globally coordinated across edge PoPs.
5. **Unverified `/embed/player` upstream compatibility on-device**: In Node `fetch` tests during this session, `embed.vidrift.net` returned `403`, and third-party embed iframes inside Android's `EmbedPlayerActivity` were not hardware-verified.

### Build / Unfinished / Uncommitted Work
- **Large uncommitted working tree:** `git status` shows modified/untracked files from the Phase 2–6 web motion/responsive sweep (`src/styles/*`, `docs/motion-*.md`, `tests/motion*.test.mjs`, `tests/phase*.test.mjs`, etc.) and the Server 1/3/4 playback fixes (`shared/*`, `worker/index.mjs`, `server/index.mjs`, `rust/app-update-policy-rs/src/port.rs`, `CHANGELOG.md`).
- **Vite chunk size warning:** `vendor-hls` builds to `598.08 kB` minified (`> 500 kB` warning).
- **Native Rust/Android build not re-run in this report pass:** Only `npm test` and `npm run build` were executed; `cargo test` / Gradle APK builds were skipped to keep this pass non-mutating and fast.
- **No explicit `TODO`/`FIXME` comments** were found across the scanned source directories (only UI `placeholder` attributes and `generatePlaceholderPasswordHash()`).

---

## 11. Key Code Snippets (No Secrets)

### A. Update Gate & Same-Origin `/embed/player` Route (`worker/index.mjs:233-256`)
```js
if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/embed/player') {
  return buildEmbedWrapperHtmlResponse(url, request.method);
}
if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/sitemap.xml') {
  return handleDynamicSitemap(request, env, edgeCache, ctx);
}
if (shouldRedirectAppDownloadToChromeApk(request, url.pathname)) {
  return new Response(null, {
    status: 302,
    headers: { Location: 'https://cinova.coderxx.workers.dev/cinova.apk', 'Cache-Control': 'no-store, no-cache, must-revalidate, private' },
  });
}
if (!isUpdateEnforcementExemptPath(url.pathname)) {
  const appStatus = inspectCinovaAppRequest(request);
  if (appStatus.isBlocked) return buildLegacyAppBlockedHtmlResponse({ appStatus });
}
```

### B. Native-Only Embed Wrapping (`shared/apiHandlers.mjs:246-260`)
```js
function wrapEmbedProvidersForNativeApp(embedProviders, { request, url, mediaType, id, season, episode }) {
  const ua = request.headers.get('user-agent') || '';
  if (!NATIVE_RUST_APP_UA_RE.test(ua)) return embedProviders;
  const wrapperOrigin = url.origin.startsWith('https://')
    ? url.origin
    : 'https://cinova.coderxx.workers.dev';
  return embedProviders.map((provider) => {
    const params = new URLSearchParams({ p: provider.id, t: mediaType, id: String(id) });
    if (mediaType === 'tv') {
      params.set('se', String(season ?? 1));
      params.set('ep', String(episode ?? 1));
    }
    return { ...provider, url: `${wrapperOrigin}/embed/player?${params.toString()}` };
  });
}
```

### C. API Update Gate Enforcement (`shared/apiHandlers.mjs:2298-2301`)
```js
const appStatus = inspectCinovaAppRequest(request);
if (appStatus.isBlocked && !isUpdateEnforcementExemptPath(url.pathname)) {
  return buildLegacyAppBlockedApiResponse({ appStatus, corsHeaders });
}
```

### D. Native Android Flexible User ID Deserializer (`native-android/crates/cinova-core/src/models.rs:295-319`)
```rust
fn deserialize_id_as_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where D: serde::Deserializer<'de> {
    struct IdVisitor;
    impl serde::de::Visitor<'_> for IdVisitor {
        type Value = String;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a string or integer user id")
        }
        fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> { Ok(v.to_string()) }
        fn visit_string<E: serde::de::Error>(self, v: String) -> Result<Self::Value, E> { Ok(v) }
        fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> { Ok(v.to_string()) }
        fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> { Ok(v.to_string()) }
    }
    deserializer.deserialize_any(IdVisitor)
}
```

### E. Lazy Rust/WASM Fuzzy Search Bridge (`src/utils/titleSimilarityBridge.js:99-117`)
```js
export function scoreTitlesBatch(query, titles) {
  if (!Array.isArray(titles) || titles.length === 0) return [];
  const q = String(query || '');
  if (wasmModule && titles.length >= 8) {
    try {
      const { text, ends } = packJoined(titles);
      return wasmModule.scoreTitlesBatchJoined(q, text, ends);
    } catch { /* Fall back cleanly to pure JS */ }
  }
  const out = new Array(titles.length);
  for (let i = 0; i < titles.length; i++) out[i] = jsScoreTitleSimilarity(q, titles[i]);
  return out;
}
```

---

## 12. Build & Test Output (Executed 2026-12-23)

### `npm test` (`exit 0`)
- Warning emitted by Node.js:
  `(node:5236) ExperimentalWarning: SQLite is an experimental feature and might change at any time`
- Result: **`tests 75`, `pass 75`, `fail 0`, `cancelled 0`, `skipped 0`, `todo 0`, `duration_ms 2500.4562`**.

### `npm run build` (`exit 0`, `vite v6.4.6`)
```text
✓ 1643 modules transformed.
dist/index.html                                  5.14 kB │ gzip:   1.60 kB
dist/assets/title_similarity_bg-BP4riJOj.wasm  103.84 kB │ gzip:  39.02 kB
dist/assets/index-BV3ZC9CB.css                 138.31 kB │ gzip:  19.94 kB
dist/assets/RecoveryCodesPanel-B-U1kyut.js       2.32 kB │ gzip:   1.12 kB
dist/assets/MyListPage-BPlwdwUW.js               4.77 kB │ gzip:   2.00 kB
dist/assets/PersonDetailsModal-BujgsQZw.js       6.08 kB │ gzip:   2.36 kB
dist/assets/title_similarity-C2SQlB-F.js         6.17 kB │ gzip:   2.21 kB
dist/assets/HistoryPage-ezn41atW.js              6.65 kB │ gzip:   2.53 kB
dist/assets/AccountSecurityModal-Cb_98Gm2.js     9.14 kB │ gzip:   2.72 kB
dist/assets/SearchPage-D535OLGW.js              12.79 kB │ gzip:   3.98 kB
dist/assets/AuthModal-BMCvENB9.js               13.56 kB │ gzip:   4.15 kB
dist/assets/MovieDetailsModal-R9MAaqq6.js       16.92 kB │ gzip:   4.91 kB
dist/assets/vendor-icons-C5I_3MYs.js            36.61 kB │ gzip:   8.70 kB
dist/assets/DownloadAppPage-CadVC-dQ.js         41.83 kB │ gzip:  11.07 kB
dist/assets/TrailerPlayer-BZreTIZr.js           69.49 kB │ gzip:  18.99 kB
dist/assets/vendor-react-BKXzoYGv.js           134.67 kB │ gzip:  43.23 kB
dist/assets/index-CIRz2nmC.js                  376.58 kB │ gzip:  93.09 kB
dist/assets/vendor-hls-CZTZMMbW.js             598.08 kB │ gzip: 186.70 kB

(!) Some chunks are larger than 500 kB after minification. Consider:
- Using dynamic import() to code-split the application
- Use build.rollupOptions.output.manualChunks to improve chunking: https://rollupjs.org/configuration-options/#output-manualchunks
- Adjust chunk size limit for this warning via build.chunkSizeWarningLimit.
✓ built in 7.29s
```
