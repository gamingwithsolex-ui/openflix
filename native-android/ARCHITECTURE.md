# CINOVA Native Architecture Documentation

## 1. Module Separation

| Layer | Crate / Module | Responsibility |
| --- | --- | --- |
| **Domain Core** | `crates/cinova-core` | Platform-agnostic structs (`MediaItem`, `TitleDetails`, `ResolvedStreamData`, `PlaybackProgressEntry`, `UserProfile`, `UserPreferences`), URL guards, `VERTEXX` sponsor config, fuzzy title similarity (`score_title_similarity`), TV next-episode air-date progression (`resolve_next_episode_in_season`, `candidate_next_seasons`). Zero UI/OS dependencies. |
| **Local Persistence** | `crates/cinova-storage` | Parameterized SQLite (`rusqlite` bundled, WAL mode) storing `watchlist`, `watch_history`, `playback_progress`, `user_preferences`, `recent_searches`, `read_notifications`, `pending_sync_ops`, and bounded `tmdb_cache` SWR entries isolated cleanly per `owner_key` (`guest` vs `user:<id>`). |
| **Networking & Auth** | `crates/cinova-api` | `Tokio` + `Reqwest` (`rustls-tls`) client attaching `CinovaApp/1.4.0` headers (`X-Cinova-App-Version: 1.4.0`, `X-Cinova-Version-Code: 5`) and `cinova_session` cookies; TMDB discovery/search/details/person APIs, Firebase Identity Toolkit REST (`accounts:signInWithPassword`, `signUp`, `sendOobCode`), `/api/auth/*` exchange/recovery/session management, `/api/streams/*`, `/api/user/*` offline-queued sync, and bounded image byte disk cache. |
| **Native UI & Controller** | `crates/cinova-app` | Modular Slint UI (`ui/*.slint`) with bundled `Inter` & `Space Grotesk` OFL fonts, Tokiospawned `app_controller` actor updating UI cleanly via `slint::invoke_from_event_loop`, bounded 6-concurrent `ImageLoader` LRU RGBA decoder (`<=96` GPU textures in RAM), and JNI `android_bridge`. |
| **Android Platform Host** | `android/` | Kotlin integration strictly where Android APIs mandate JVM (`MainActivity : NativeActivity` for Android 12+ SplashScreen, Edge-to-Edge insets, Chrome Custom Tabs Google OAuth deep-link handoff, ConnectivityManager, and Notification Channels; `CinovaBridge` for Android Keystore `AES-256-GCM` session vault; `BiometricActivity : FragmentActivity` for hardware `BiometricPrompt`; `PlayerActivity : AppCompatActivity` for Jetpack Media3 `ExoPlayer`, PiP, `MediaSession`, subtitles, dubs, and custom `CinovaChunkedDataSource`). |

## 2. Streaming Format Audit & Playback Pipeline

1. **Server 1 (MovieBox Direct):** Worker `/api/streams/:mediaType/:id` resolves direct `.mp4` (`2160p/1080p/720p/480p`) and `.m3u8` URLs via `/api/streams/media`, multi-language dub variants (`subjectId`/`detailPath`), and WebVTT subtitles (`/api/streams/subtitle`).
2. **Bounded 1 MB Chunk Handling:** Cloudflare Workers caps open-ended `Range: bytes=<start>-` requests to `1 MB`. `PlayerActivity.CinovaChunkedDataSource` transparently issues exact bounded `Range` slices across 1 MB boundaries and exposes full resource length to Media3's `Mp4Extractor`, allowing instant random seeking anywhere inside large feature films without buffering stalls.
3. **Servers 2–5 (External HTML Embeds) & Trailers:** Providers `vidrift`, `viduki`, `vidfast`, and `vidly` serve JavaScript iframe pages rather than direct media URLs. Consistent with the zero-WebView architecture, native Media3 handles all Server 1 streams with automatic quality step-down and switches cleanly to Chrome Custom Tabs / external browser intents for external fallback servers or YouTube official trailers when Server 1 has no source.

## 3. Security Model

- Zero private secrets (`TMDB_ACCESS_TOKEN`, `AUTH_SECRET`, relay keys) exist in the APK or Rust binary; TMDB & MovieBox signing remain server-side on `cinova.coderxx.workers.dev`.
- Session tokens (`cinova_session`) and cached profile payloads are sealed in `SharedPreferences` using a non-exportable `AES-256-GCM` key stored inside `AndroidKeyStore`.
- Hardware biometric lock (`BiometricPrompt`) gates app unlock and vault unlock cleanly via `FragmentActivity` + `BiometricManager`.
- Release builds enable R8 minification & resource shrinking (`proguard-rules.pro` retains JNI entrypoints).
