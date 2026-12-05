<div align="center">
  <img src="docs/openflix-logo.png" alt="OpenFlix Logo" width="440" />

  # OpenFlix (`CINOVA` Streaming Discovery Platform)

  **Full-stack movie, TV series, K-Drama, and anime streaming discovery platform built with React, Vite, Tailwind CSS, Cloudflare Workers, Cloudflare D1 (SQLite), and KV Edge Caching.**

  [![Live App](https://img.shields.io/badge/Live_Demo-cinova.coderxx.workers.dev-E50914?style=for-the-badge&logo=cloudflare&logoColor=white)](https://cinova.coderxx.workers.dev/)
  [![Author](https://img.shields.io/badge/Maintainer-gamingwithsolex--ui-181818?style=for-the-badge&logo=github&logoColor=white)](https://github.com/gamingwithsolex-ui)
  [![React](https://img.shields.io/badge/React-18.3-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
  [![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
  [![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
  [![Tests](https://img.shields.io/badge/Tests-27_Passing-46D369?style=for-the-badge&logo=node.js&logoColor=white)](#testing)

</div>

---

## Overview

**OpenFlix** is the public open-source repository for the **CINOVA** entertainment discovery & streaming web application, built and maintained by **[gamingwithsolex-ui](https://github.com/gamingwithsolex-ui)**.

It combines a fast, responsive Netflix-inspired UI with a dual-runtime backend (Cloudflare Workers + D1/KV in production, Node proxy + local SQLite D1 adapter in development) that keeps all TMDB API keys and authentication secrets strictly server-side.

---

## Features

### Catalog Discovery & Dynamic Hubs
- **Hero Spotlight Carousel**: Auto-rotating featured titles with high-priority backdrop loading, runtime/certification metadata, quick **Play Now**, **More Info**, and **My List** actions.
- **Dedicated Genre & Category Hubs**: Smooth client-side & URL-synced tabs for **Home**, **Movies**, **TV Shows**, **K-Drama**, **Anime**, and **Trending** (`/movies`, `/tv`, `/kdrama`, `/anime`, `/trending`), plus lazy-loaded sub-carousels on K-Drama and Anime tabs.
- **Top 10 Trending Today**: Custom oversized outlined SVG rank cards (`1`–`10`) synced with live daily TMDB trending rankings.
- **Personalized Recommendations**: Dynamic **Recommended for You** row seeded from the user's saved Watchlist (`myListSeedKey`).
- **Desktop Hover Previews & Details Modals**: Floating viewport-clamped hover cards (`MovieHoverPreview`) and deep **Movie / TV Details** modals (`MovieDetailsModal`) featuring trailers, cast carousels, regional JustWatch/TMDB lawful watch providers (`US`, `IN`, `GB`, `CA`, `AU`), full season episode lists, and **More Like This / Recommended Next**.

### Smart Search & Filmography Profiles
- **Multi-Entity Search (`/search?q=...`)**: Debounced search across movies, TV series, actors, directors, and genre tags with live `?q=` URL synchronization.
- **Typo-Tolerant Fuzzy Suggestions**: Client-side Levenshtein/token similarity engine (`findClosestMatches`) offers **"Did you mean...?"** recovery when an exact TMDB search returns no results.
- **Recent Searches & Genre Pills**: Persistent recent queries and one-click genre discovery chips.
- **Person Profiles (`PersonDetailsModal`)**: Actor and director biographies, birth metadata, and deduplicated **All / Acting / Directing** credit grids.

### Streaming Player, Auto-Failover & Ad-Shield
- **Primary & Fallback Embed Servers**:
  - **Server 1 (`vidsrc.sh`)** primary stream embed for movies and TV episodes.
  - **Server 2 (`vidlink.pro`)** secondary embed with timestamp resume (`?starttime=`) and bidirectional playback progress synchronization (`PLAYER_EVENT` / `MEDIA_DATA`).
- **Two-Phase Automatic Server Failover (`createServerFailoverWatchdog`)**:
  - **Immediate failover**: Switches to Server 2 on `MEDIA_NOT_FOUND`, `VS_DEVTOOLS`, `PLAYER_EVENT` errors, or iframe load errors.
  - **Boot watchdog (`8.5s`)**: Automatically switches to Server 2 if Server 1 stalls or returns an unreported upstream error / blank screen.
  - **Playback watchdog (`11s`)**: Arms after iframe interaction (`blur` / active focus) or `PLAYER_UI` and switches to Server 2 if stream playback fails to begin; cancels automatically once `playing` events confirm healthy playback.
- **Optional HTML5 / HLS.js Stream Player (`VideoPlayer.jsx`)**: Activated when `STREAM_PROVIDER_URL` is configured on the backend, supporting `.m3u8` adaptive quality levels, multi-track audio switching, WebVTT subtitles, `0.75x`–`2x` speeds, seek/skip (`±10s`), keyboard shortcuts (`Space`, `K`, `←`, `→`, `M`, `F`), and auto-hiding controls on idle/touch.
- **Runtime Ad-Shield (`adGuard.js`)**: Non-sandboxed click-ad defense that intercepts `window.open` popups, blocks cross-origin top-frame navigation hijacks (Chromium Navigation API + `beforeunload` fallback), and detects popunder focus theft with a live blocked-attempt badge in the player UI.
- **Official Trailer Fallback**: Seamless toggle between **Full Stream** and privacy-enhanced YouTube **Trailer** (`youtube-nocookie.com`) inside the same modal.

### TV Season & Episode Navigator
- **Responsive Drawer (`EpisodeNavigatorPanel`)**: Side-by-side episode panel on desktop (`lg+`) and bottom-sheet drawer on mobile (`<1024px`) with season dropdown (`Season 1..N` + `Specials`) and per-episode progress bars.
- **Watched Indicators**: Marks episodes as **Watched** at `>= 92%` completion.
- **Automatic Next Episode (`resolveNextEpisodeTarget`)**: `Prev` / `Next Ep` header buttons and an **Up Next** countdown overlay that automatically transitions across episodes and seasons while skipping `Season 0` specials and unaired future episodes (`isEpisodeAvailable`).

### Accounts, Watchlist & Offline Sync
- **Authentication (`PBKDF2` + `HMAC-SHA256`)**: Register and sign in (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`) backed by **Cloudflare D1** (or local Node SQLite via `server/sqliteD1.mjs`) using `HttpOnly`, `SameSite=Lax`, `Secure` cookies and live user existence checks.
- **Cross-Device User State (`/api/user/*`)**:
  - **My List (`/watchlist`)**: Filter by All / Movies / Series and sort by Recently Added, Rating, or Release Year.
  - **Continue Watching**: Resumes in-progress movies and the latest active episode per TV series; dismissible independently from history.
  - **Recently Watched (`/history`)**: Paginated watch history (`LIMIT`/`OFFSET`) filterable by Movies or TV Episodes with per-item removal.
  - **Offline Sync Queue**: Queues watchlist, progress, history, and preference changes locally while offline and flushes via `/api/user/sync` on reconnect.
  - **Cross-Account Storage Isolation**: Tracks `cinova_storage_owner` in `localStorage` and wipes cached user state on logout or user switch so shared browsers never leak previous account history.

### Mobile Landscape Fullscreen & PWA
- **Mobile Landscape Lock (`mobileFullscreen.js`)**: Automatically requests `'landscape'` via `ScreenOrientation.lock` when entering fullscreen on mobile viewports, with native video fullscreen fallback for iOS Safari and CSS pseudo-fullscreen stage rotation (`src/index.css`) when native Fullscreen API is unavailable.
- **Installable PWA**: Includes `public/site.webmanifest`, custom theme colors, icons (`/cinova-logo.png`, `/favicon.svg`), and notched safe-area padding (`.safe-bottom`).

### Edge SEO, GEO & Hardened Proxy
- **Per-Route Edge HTML Rewriting (`worker/index.mjs` + `shared/seoMetadata.mjs`)**: Dynamically injects route-specific `<title>`, `<meta name="description">`, `<meta name="robots">`, self-referencing `<link rel="canonical">`, Open Graph / Twitter tags, `<noscript>` crawlable links, and Schema.org `@graph` JSON-LD (`Organization`, `WebSite` + `SearchAction`, `WebApplication`, `FAQPage`, `BreadcrumbList`, `ItemList`, `Movie`, `TVSeries`).
- **Proper 404 Handling**: Unmatched paths pass through `wrangler.jsonc` `run_worker_first` exclusions and return HTTP `404` with `noindex, nofollow` and `Cache-Control: no-store`.
- **Dynamic Sitemap & AI Crawler Support**: Edge-cached `/sitemap.xml` built from live trending movies, TV shows, K-Drama, and anime alongside `public/robots.txt` and `public/llms.txt`.
- **Multi-Layer Caching & DNS Resilience**: Caches TMDB API responses across local memory / Cloudflare Edge Cache (`caches.default`) / Cloudflare KV (`TMDB_CACHE`), deduplicates concurrent in-flight lookups, enforces path traversal validation, and falls back to public DNS (`1.1.1.1`, `8.8.8.8`) and DoH (`cloudflare-dns.com`, `dns.google`) in the Node proxy (`server/index.mjs`).

---

## Architecture

```mermaid
flowchart LR
  U["Browser / Mobile PWA"] -->|"HTTPS Routes & /api/*"| W["Cloudflare Worker (worker/index.mjs)"]
  W -->|"HTML Routes & 404"| SEO["Edge SEO Injector (shared/seoMetadata.mjs)"]
  W -->|"Static /assets/*"| A["Cloudflare Assets (dist/)"]
  W -->|"/api/*"| H["API Handlers (shared/apiHandlers.mjs)"]
  H -->|"/api/tmdb/*"| C["Edge Cache + KV (TMDB_CACHE)"]
  C -->|"Cache Miss"| TMDB["TMDB v3 API"]
  H -->|"/api/auth/* & /api/user/*"| D1["Cloudflare D1 (cinova-db)"]
  U -->|"Stream Iframes / HLS"| S["Server 1 (vidsrc.sh) -> Server 2 (vidlink.pro) / HLS.js"]
```

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 18, Vite 6, Tailwind CSS v4, Lucide Icons, `hls.js` |
| **Edge & Backend** | Cloudflare Workers, Node HTTP Proxy (`server/index.mjs`), ESM shared router (`shared/apiHandlers.mjs`) |
| **Database & Cache** | Cloudflare D1 (`migrations/0001_init.sql`), Node SQLite shim (`server/sqliteD1.mjs`), Cloudflare KV, Cache API |
| **Auth & Security** | WebCrypto PBKDF2-SHA256 (`100,000` rounds), HMAC-SHA256 cookies, COOP, `X-Content-Type-Options`, CORS allowlist, adGuard |
| **Testing** | Built-in Node test runner (`node --test tests/*.test.mjs`) |

---

## Getting Started

### Prerequisites
- **Node.js 22+** (uses built-in `node:test` and `node:sqlite` for local D1 simulation)
- A **TMDB API v3 Read Access Token** (`TMDB_ACCESS_TOKEN`) or API key (`VITE_TMDB_API_KEY`)
- Optional: **Cloudflare Wrangler CLI** (`wrangler`) for Cloudflare Workers / D1 / KV deployment

### 1. Clone & Install

```bash
git clone https://github.com/gamingwithsolex-ui/openflix.git
cd openflix
npm install
```

### 2. Configure Environment Variables (Keep Secrets Private!)

Copy `.env.example` to `.env` and fill in your own credentials:

```bash
cp .env.example .env
```

> **Security Warning**: `.env` is ignored by `.gitignore`. **Never** commit `.env`, API tokens, or `AUTH_SECRET` to version control, and never expose server secrets with a `VITE_` prefix.

| Variable | Scope | Description |
| --- | --- | --- |
| `TMDB_ACCESS_TOKEN` | Server / Worker Secret | TMDB v3 Bearer Read Access Token (recommended) |
| `VITE_TMDB_API_KEY` | Fallback Key | Optional TMDB v3 API key fallback |
| `AUTH_SECRET` | Server / Worker Secret | Random 32+ char secret for HMAC session signing (required in production) |
| `PORT` | Local Server | Local API/proxy port (default `3001`) |
| `HOST` | Local Server | Bind address for Node server (default `127.0.0.1`) |
| `STREAM_PROVIDER_URL` | Optional Server Env | Custom licensed JSON stream endpoint returning `{ authorized, sources, subtitles }` |
| `STREAM_PROVIDER_TOKEN` | Optional Server Secret | Bearer token sent when querying `STREAM_PROVIDER_URL` |
| `ALLOWED_ORIGIN` | Optional Server / Worker | Explicit CORS origin allowlist override |

### 3. Run Locally

```bash
# Runs Vite frontend dev server + local Node API/SQLite proxy concurrently
npm run dev
```

Or run production build + Node server locally:

```bash
npm run build
npm start
```

---

## Cloudflare Workers Deployment

1. Update D1/KV resource IDs in `wrangler.jsonc` if deploying to your own Cloudflare account and apply migrations:

   ```bash
   npx wrangler d1 migrations apply DB --remote
   ```

2. Upload production secrets securely via Wrangler (never commit secrets into `wrangler.jsonc`):

   ```bash
   npx wrangler secret put TMDB_ACCESS_TOKEN
   npx wrangler secret put AUTH_SECRET
   ```

3. Build and deploy:

   ```bash
   npm run cf:deploy
   ```

---

## Testing

The repository includes 27 unit & integration tests covering TMDB proxy sanitization, DNS fallback, embed capabilities, automatic Server 1 → Server 2 failover watchdog, D1 auth & user state isolation, mobile fullscreen & ad-guard logic, Worker edge SEO rewriting, HTTP 404 responses, and secret hygiene:

```bash
npm test
```

---

## Project Structure

```text
openflix/
├── docs/
│   └── openflix-logo.png          # Transparent OpenFlix repository brand logo
├── migrations/
│   └── 0001_init.sql              # D1 database schema (users, watchlist, history, progress, preferences)
├── public/                        # Static PWA icons, _headers, robots.txt, llms.txt, static sitemap
├── scripts/
│   └── dev.mjs                    # Concurrent Vite + Node API dev launcher
├── server/
│   ├── index.mjs                  # Node HTTP/proxy server with public DNS + DoH fallback
│   └── sqliteD1.mjs               # Local node:sqlite D1-compatible adapter
├── shared/
│   ├── apiHandlers.mjs            # Shared API router (TMDB, Streams, Auth, User Sync/History/Watchlist)
│   └── seoMetadata.mjs            # Route parsing, canonical/Schema.org JSON-LD builder & HTML injector
├── src/
│   ├── components/                # UI components (Hero, Navbar, TrailerPlayer, VideoPlayer, Modals, Pages)
│   ├── hooks/                     # useDebounce, useUserLibrary (D1 + localStorage sync)
│   ├── services/                  # tmdbService, streamingService (+ auto-failover), accountService, storageService
│   └── utils/                     # adGuard, episodeProgression, mobileFullscreen, seo
├── tests/
│   └── cinova.test.mjs            # Full Node test suite (27 tests)
├── worker/
│   └── index.mjs                  # Cloudflare Worker entrypoint (Assets, Edge SEO, Dynamic Sitemap, /api/*)
├── .env.example                   # Environment variable template (no credentials)
├── wrangler.jsonc                 # Cloudflare Workers, D1, KV, and run_worker_first config
└── package.json
```

---

## Credits

- **Creator & Maintainer**: **[gamingwithsolex-ui](https://github.com/gamingwithsolex-ui)**
- **Metadata & Artwork**: Powered by [The Movie Database (TMDB)](https://www.themoviedb.org/) *(this product uses the TMDB API but is not endorsed or certified by TMDB)*.
- **Live Production Deployment**: [cinova.coderxx.workers.dev](https://cinova.coderxx.workers.dev/)
