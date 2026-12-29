# CINOVA Native Android — Function & Wiring Inventory (`FUNCTIONS.md`)

> **Phase 0 Audit Snapshot** — Generated from direct source inspection of `cinova/native-android/` (no application code changed during Phase 0).
> Version source of truth: `native-android/app-version.properties` (`versionName=1.4.3`, `versionCode=7`).
> Package ID: `com.cinova.app` (`minSdk = 24`, `targetSdk = 36`, `compileSdk = 36`).

---

## 1. Runtime, Renderer & Video Surface Composition

| Item | Current Value / Fact | Source |
| --- | --- | --- |
| **Slint Version** | `1.19.1` (workspace `slint-build = "1.19.1"`, `slint = "1.19.1"`), with vendored patch `[patch.crates-io] i-slint-core = { path = "vendor/i-slint-core" }` for nested horizontal/vertical `Flickable` axis locking. | `Cargo.toml`, `Cargo.lock` |
| **Active Renderer** | **`renderer-femtovg`** (OpenGL ES on Android via `backend-android-activity-06`; `winit` + `femtovg` on desktop). **`renderer-skia` is NOT enabled.** (`i-slint-renderer-skia 1.19.1` exists in `Cargo.lock` via backend dependencies; `README.md` notes `skia-bindings 0.157.0` is pulled in unconditionally by the Android backend and omits `armeabi-v7a`.) | `crates/cinova-app/Cargo.toml`, `Cargo.lock`, `README.md` |
| **NDK Installed** | **`28.2.13676358` (NDK r28)** only. NDK r29/r30+ is **not** installed. | `scripts/build-rust.ps1`, SDK directory |
| **NDK r28 Shim** | `_ZNSt6__ndk113__hash_memoryEPKvm` (MurmurHash64A) exported in `cinova-app` for `skia-bindings 0.157.0` compatibility on NDK r28 (`arm64-v8a` / 64-bit Android). | `crates/cinova-app/src/lib.rs:298-309` |
| **Rust Toolchain** | `rustc 1.100.1` / `cargo 1.100.1`, Rust edition `2024`. | `Cargo.toml`, toolchain output |
| **Connected Device / Emulator** | **None attached** (`adb devices -l` empty during Phase 0). | `adb devices -l` |
| **Video Surface Composition** | Video is **NOT** composited inside Slint. Server 1 & offline downloads launch a separate Activity **`com.cinova.app.PlayerActivity`** (`sensorLandscape`, `singleTask`, `taskAffinity="com.cinova.app.player"`, PiP enabled) using Jetpack Media3 `ExoPlayer` + `PlayerView` (`1.9.4`) with Android View overlays. Servers 2–6 launch a separate Activity **`com.cinova.app.EmbedPlayerActivity`** (`sensorLandscape`, `singleTop`) hosting an Android `WebView` with Android View overlays. **Slint cannot sample or blur the video surface.** | `AndroidManifest.xml`, `PlayerActivity.kt`, `EmbedPlayerActivity.kt` |
| **Other Activities** | `MainActivity : NativeActivity` (Slint UI, splash screen, edge-to-edge insets, connectivity watcher, deep links, JNI host); `BiometricActivity : FragmentActivity` (`Theme.CINOVA.Translucent`, `BiometricPrompt`). | `MainActivity.kt`, `BiometricActivity.kt` |
| **State & Threading** | Rust `tokio` multi-thread runtime (`4` workers, thread `cinova-tokio-core`) owns `AppState`; Slint UI runs on main thread and receives updates via `slint::invoke_from_event_loop`. SQLite (`rusqlite` bundled, WAL) isolated per `owner_key` (`"guest"` vs `"user:<id>"`). | `app_controller.rs`, `repo.rs`, `schema.rs` |
| **Image Pipeline** | `ImageLoader` (`Semaphore(6)` concurrent fetches, LRU `96` decoded RGBA textures in RAM, `140`-item disk/memory byte cache in `ImageByteCache` under `cacheDir/images`, max `8 MB` file guard, avatar HTTPS fetches capped at `2 MB` without cookies). Images decode via `image` crate (`jpeg`, `png`, `webp`) on `spawn_blocking`. | `image_loader.rs`, `image_cache.rs`, `app_controller.rs` |

---

## 2. Global Persistent Shell (`MainWindow` — `ui/app.slint`)

| Element / Control | Gesture / Trigger | Slint Callback / Binding | Rust Handler (`lib.rs` / `app_controller.rs`) | API / Storage / Platform Call |
| --- | --- | --- | --- | --- |
| Status bar & display cutout spacer | Automatic | `safe-top`, `safe-bottom` | `PlatformEvent::SafeInsets` | `MainActivity.dispatchSafeInsets()` (`ViewCompat.setOnApplyWindowInsetsListener` + `status_bar_height` fallback) → `CinovaBridge.nativeSetSafeInsets` |
| Offline mode banner | Shown when `!is-online` | `is-online` | `PlatformEvent::ConnectivityChanged` | `ConnectivityManager.NetworkCallback` → `CinovaBridge.nativeOnConnectivityChanged`; flushes `pending_sync_ops` & retries empty catalog on reconnect |
| CINOVA logo (top-left) | Tap | `navigate("home")` | `UiCommand::Navigate("home")` | Updates `active_tab`, `rebuild_hero_slides()`, `refresh_catalog_ui()` |
| Header Search icon | Tap | `navigate("search")` | `UiCommand::Navigate("search")` | Shows `SearchView` |
| Header Notifications bell (+ unread crimson dot) | Tap | `open-notifications()` | `UiCommand::OpenNotifications` | SQLite `mark_notifications_read(owner, ids)`, `push_notifications_ui()`, sets `notifications-open = true` |
| Header Saved / My List bookmark *(uncommitted)* | Tap | `navigate("mylist")` | `UiCommand::Navigate("mylist")` | Shows `MyListView` (crimson active fill when `active-tab == "mylist"`) |
| Header Settings gear | Tap | `open-settings()` | Direct UI closure in `lib.rs:39-46` | Clears `settings_info`, sets `settings-open = true` |
| Header Profile / `Sign In` badge (avatar or initials) | Tap | `open-auth-or-security()` | `UiCommand::OpenAuthOrSecurity` | Refreshes `biometric-hardware-supported`; opens `security-open` if signed in, else `auth-open` |
| `MobileBottomBar` — Home | Tap | `navigate("home")` | `UiCommand::Navigate("home")` | Switches to Home feed |
| `MobileBottomBar` — Movies | Tap | `navigate("movies")` | `UiCommand::Navigate("movies")` | Switches to Movies tab (`popular_movies` / `top_rated_movies`) |
| `MobileBottomBar` — TV | Tap | `navigate("tv")` | `UiCommand::Navigate("tv")` | Switches to TV tab (`popular_tv` / `top_rated_tv`) |
| `MobileBottomBar` — Search | Tap | `navigate("search")` | `UiCommand::Navigate("search")` | Switches to `SearchView` |
| `MobileBottomBar` — Downloads (+ count `"Down (N)"`) | Tap | `navigate("downloads")` | `UiCommand::Navigate("downloads")` | Switches to `DownloadsView` |
| Hardware Back / Escape key | Key press (`Key.Back` / `Key.Escape`) | `handle-back-key()` | `UiCommand::HandleBackKey` | Priority chain: ignore if `update_required` → close `dl_picker` → close `person` → close `details` → close `notifications` → close `settings` → close `auth` → close `security` → close `about` → set `active-tab = "home"` *(bug noted in §9)* |

---

## 3. Screens & Tabs

### 3.1 `HomeView` (`ui/home_view.slint`) — `active-tab` ∈ `{home, movies, tv, kdrama, anime, trending}`

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage / Media3 Call |
| --- | --- | --- | --- | --- |
| `CategoryChipRail` (`All`, `Movies`, `TV Shows`, `K-Drama`, `Anime`, `Trending`) | Horizontal flick, Tap | `select-tab(tab)` → `navigate(tab)` | `UiCommand::Navigate(tab)` | `load_tab_if_needed`: lazy-loads `GET /api/tmdb/discover/tv` for `kdrama` (`ko`, genre `18`) & `anime` (`ja`, genre `16`) if empty |
| Catalog Error banner + `Retry` | Shown when `error-message != ""`; Tap `Retry` | `retry-catalog()` | `UiCommand::RetryCatalog` | `load_initial_data()` (10 parallel TMDB endpoints + auth config/me/sync) |
| Catalog Loading state | Shown when `is-loading && popular-items.length == 0` | — | `set_catalog_loading(true/false)` | Text `"Loading CINOVA catalog..."` (no skeleton cards yet) |
| `HeroBannerCard` — `Watch Now` / `Visit Vertexx` | Tap | `hero-play(slide)` | `UiCommand::HeroPlay` | Sponsored (`slot_index = 1`, `VERTEXX`): `open_browser_url`. Organic: `launch_media3_for_title(mt, id, 1, 1, None, None)` |
| `HeroBannerCard` — `+ List` / `Listed` | Tap | `hero-toggle-list(slide)` | `UiCommand::HeroToggleList` | `toggle_watchlist_and_sync` → SQLite `toggle_watchlist` + `POST /api/user/watchlist` or `DELETE /api/user/watchlist/:mt/:id` (queues offline if error) |
| `HeroBannerCard` — `Details` | Tap | `hero-info(slide)` | `UiCommand::OpenDetails` | `open_details_flow` |
| `HeroBannerCard` — `Prev` / `Next` *(no swipe yet)* | Tap | `hero-prev()`, `hero-next()` | `UiCommand::HeroPrev` / `HeroNext` | Wraps `hero_index` across `hero_slides` (up to 5 trending + 1 sponsored on Home) |
| **Top 10 Trending Today** carousel | Horizontal flick, Tap card | `open-details(id, mt)` | `UiCommand::OpenDetails` | `trending_all[0..10]` |
| **Continue Watching** carousel — Card tap | Horizontal flick, Tap card | `resume-continue(cw)` | `UiCommand::ResumeContinue` | `launch_media3_for_title` resuming at saved `current_time` |
| **Continue Watching** — Dismiss `X` | Tap `X` | `dismiss-continue(key)` | `UiCommand::DismissContinue` | SQLite `remove_progress` + `DELETE /api/user/progress/continue/:mt/:id` (if signed in) |
| **Recently Watched** row + `History >` | Horizontal flick, Tap poster / `History >` | `open-details(id, mt)`, `navigate("history")` | `UiCommand::OpenDetails` / `Navigate("history")` | Up to 12 recent `watch_history` items |
| **Popular** row + `Movies`/`TV Shows` toggle | Toggle tap, Horizontal flick, Tap poster | `change-popular-segment(val)`, `open-details` | `UiCommand::ChangePopularSegment` | Switches cached `popular_movies` / `popular_tv` |
| **Top Rated** row + `Movies`/`TV Shows` toggle | Toggle tap, Horizontal flick, Tap poster | `change-top-rated-segment(val)`, `open-details` | `UiCommand::ChangeTopRatedSegment` | Switches cached `top_rated_movies` / `top_rated_tv` |
| **Coming Soon** row | Horizontal flick, Tap poster | `open-details(id, mt)` | `UiCommand::OpenDetails` | Strictly upcoming US releases (`filter_strictly_upcoming_movies`) |
| **Genre Explorer** (`Action`, `Sci-Fi`, `Thriller`, `Comedy`) | Chip rail flick, Tap chip, Poster tap | `change-genre-explorer(key)`, `open-details` | `UiCommand::ChangeGenreExplorer` | Lazy `GET /api/tmdb/discover/movie?with_genres={28|878|53|35}` if empty |
| **Trending Movies** / **Trending Series** rows | Horizontal flick, Tap poster | `open-details(id, mt)` | `UiCommand::OpenDetails` | `trending_movies`, `trending_tv` |
| **Dedicated Category Tab Rows** (`movies`, `tv`, `kdrama`, `anime`, `trending`) | Horizontal flick, Tap poster | `open-details(id, mt)` | `UiCommand::OpenDetails` | `tab-primary-items`, `tab-secondary-items` (`Top Picks`) |
| Footer — `Settings & Region` | Tap | `open-settings()` | Direct UI closure (`lib.rs:39-46`) | Opens `SettingsOverlay` |
| Footer — `About & Help` | Tap | `open-about("about")` | `UiCommand::OpenAboutDoc("about")` | Opens inline `about-open` modal |
| Footer — `Designed and engineered by Amal` | Tap | `open-external-url("https://amal42.pages.dev")` | `UiCommand::OpenExternalUrl` | Chrome Custom Tabs / browser |

### 3.2 `SearchView` (`ui/search_view.slint`) — `active-tab == "search"`

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage Call |
| --- | --- | --- | --- | --- |
| Search `CinovaInputField` | Typing (340 ms debounce) | `query-edited(val)` | `UiCommand::SearchEdited` | Schedules `execute_search(false)`; clears results/genres/people immediately when empty |
| Search input submit / Red Search button | Keyboard Enter / Tap | `search-submitted()` | `UiCommand::SearchSubmitted` | `execute_search(true)` → adds recent search + `GET /api/tmdb/search/multi` + genre matching + fuzzy fallback (`score_titles_batch`) |
| Clear `X` button | Shown when `query != ""`; Tap | `query = ""; query-edited("")` | `UiCommand::SearchEdited("")` | Resets search state |
| Recent Searches chips (tap / `X`) | Horizontal flick, Tap chip, Tap `X` | `apply-recent(q)`, `remove-recent(q)` | `UiCommand::ApplyRecentSearch` / `RemoveRecentSearch` | SQLite `recent_searches` + runs search on apply |
| Recent Searches `Clear All` | Tap | `clear-recent()` | `UiCommand::ClearRecentSearches` | SQLite `clear_recent_searches` |
| Matching Genres chips | Horizontal flick, Tap | `select-genre(id, name)` | `UiCommand::SelectSearchGenre` | `GET /api/tmdb/discover/movie?with_genres={id}` |
| Search Error banner + `Retry Search` | Shown when `search-error != ""` | `search-submitted()` | `UiCommand::SearchSubmitted` | Retries search |
| Fuzzy Fallback banner | Shown when `used-fuzzy-fallback && suggested-title != ""` | — | `push_search_results_to_ui` | Displays closest title suggestion |
| Loading state | Shown when `is-searching` | — | — | Text `"Searching TMDB catalog..."` |
| Cast & Creators rail | Horizontal flick, Tap avatar | `open-person(person-id)` | `UiCommand::OpenPerson` | Opens `PersonDetailsOverlay` (`GET /api/tmdb/person/:id`) |
| Search Results list | Vertical scroll, Tap card | `open-details(id, mt)` | `UiCommand::OpenDetails` | Opens `MovieDetailsOverlay` |
| Empty / No-matches state | `!is-searching && query != "" && results.length == 0 && search-error == ""` | — | — | Text `"No matching titles found"` |
| Default Trending Searches rail | `query == "" && results.length == 0` | `open-details(id, mt)` | `UiCommand::OpenDetails` | `trending_all[0..16]` |

### 3.3 `DownloadsView` (`ui/library_views.slint`) — `active-tab == "downloads"`

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage / Media3 Call |
| --- | --- | --- | --- | --- |
| `Delete Watched` pill | Shown when `watched-count > 0`; Tap | `delete-watched()` | `UiCommand::DeleteWatchedDownloads` | SQLite `delete_watched_downloads` + deletes local `.mp4`/`.vtt` files |
| Empty state + `Explore Titles` | `items.length == 0`; Tap | `browse-home()` → `navigate("home")` | `UiCommand::Navigate("home")` | Navigates to Home |
| Item poster | Tap | `open-details(id, mt)` | `UiCommand::OpenDetails` | Opens `MovieDetailsOverlay` |
| Downloading state (progress bar + size label) | Automatic (~600 ms updates) | — | `UiCommand::RefreshDownloads` | SQLite `update_download_progress` from `download_stream_to_file` (`1 MB` Range chunks → `.mp4.part` → atomic rename) |
| Failed state (error text) | Shown when `status == "failed"` | — | — | Shows `dl.error_message` |
| Watched badge | Shown when `dl.watched` | — | `PlayerPlaybackEnded` / `>=92%` progress | SQLite `mark_download_watched` |
| `Play Offline` button | Shown when `status == "completed"`; Tap | `play-download(key)` | `UiCommand::PlayDownload` | Reads SQLite progress resume; launches `PlayerActivity` with `file://` video & optional `file://` VTT subtitle |
| `Cancel` / `Delete` button | Tap | `delete-download(key)` | `UiCommand::DeleteDownload` | Sets `AtomicBool` cancel flag, removes SQLite row & deletes `.mp4`/`.vtt`/`.mp4.part` |

### 3.4 `MyListView` (`ui/library_views.slint`) — `active-tab == "mylist"`

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage Call |
| --- | --- | --- | --- | --- |
| Header subtitle (`N saved titles · sync-status`) | Automatic | `sync-status` | `refresh_user_library_ui` | `"Offline Mode"` / `"Pending Sync"` / `"Cloud Synced"` / `"Local Device"` |
| Empty state + `Explore Titles` | `items.length == 0`; Tap | `browse-home()` | `UiCommand::Navigate("home")` | Navigates to Home |
| Poster / Title / `Open` | Tap | `open-details(id, mt)` | `UiCommand::OpenDetails` | Opens `MovieDetailsOverlay` |
| `Remove` button | Tap | `remove-item(id, mt)` | `UiCommand::RemoveWatchlist` | SQLite `toggle_watchlist` + `DELETE /api/user/watchlist/:mt/:id` (queues offline on error) |

### 3.5 `HistoryView` (`ui/library_views.slint`) — `active-tab == "history"`

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage Call |
| --- | --- | --- | --- | --- |
| `Clear All` button | `items.length > 0`; Tap | `clear-all()` | `UiCommand::ClearHistory` | SQLite `clear_history` + `DELETE /api/user/history` |
| Empty state + `Discover Now` | `items.length == 0`; Tap | `browse-home()` | `UiCommand::Navigate("home")` | Navigates to Home |
| Art / Title row | Tap | `play-history(h)` | `UiCommand::PlayHistory` | `launch_media3_for_title` |
| Remove `X` button | Tap | `remove-history(key)` | `UiCommand::RemoveHistory` | SQLite `remove_history_entry` + `DELETE /api/user/history/:mt/:id` |

---

## 4. Overlays, Sheets & Dialogs

### 4.1 `MovieDetailsOverlay` (`ui/details_views.slint`)

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage / Media3 Call |
| --- | --- | --- | --- | --- |
| Back button (top-left) | Tap | `close()` | `UiCommand::CloseDetails` | Clears `active_details` / `active_stream_data` |
| Loading state | `is-loading` | — | `open_details_flow` | Title shows `"Loading..."`, stream status `"Resolving Server 1 direct stream..."` |
| Metadata error state | `get_title_details` fails | — | `open_details_flow` | Shows `"Failed to load title metadata from TMDB."` |
| Primary CTA (`Watch in Media3 Player` / `Resolving...` / `Open Player / Fallback`) | Tap | `play-stream()` | `UiCommand::PlayDetailsStream` | `launch_media3_for_title` (resumes TV episode in active season; launches `PlayerActivity` or falls back to `EmbedPlayerActivity` or trailer) |
| `Watch Trailer` | `has-trailer`; Tap | `play-trailer()` | `UiCommand::PlayDetailsTrailer` | Opens YouTube URL in Chrome Custom Tabs |
| `Download` | Tap | `open-download-picker(active-season, 1)` | `UiCommand::OpenDownloadPicker` | Opens `DownloadPickerOverlay` (note: TV header always passes episode `1`) |
| `+ My List` / `In My List` | Tap | `toggle-list()` | `UiCommand::ToggleDetailsList` | `toggle_watchlist_and_sync` + updates hero `in_list` |
| Stream Engine status card (`DIRECT HD`/`LOADING`/`FALLBACK`) | Automatic | — | `push_stream_status_to_ui` | Shows provider, subtitle count, quality summary |
| Audio Language Dubs chips | `dubs.length > 1`; Horizontal flick, Tap | `select-dub(sid, dp)` | `UiCommand::SelectDetailsDub` | `GET /api/streams/:mt/:id?subjectId=...&detailPath=...` |
| `Play on Embed Servers (In-App)` | `!stream-ready && !stream-loading`; Tap | `open-external-fallback()` | `UiCommand::OpenExternalStreamFallback` | `build_embed_player_payload` → `EmbedPlayerActivity` (Servers 2–6; movie-only `vidprime`) |
| TV Season tabs | Horizontal flick, Tap | `select-season(num)` | `UiCommand::SelectDetailsSeason` | `GET /api/tmdb/tv/:id/season/:s` + merges SQLite progress |
| Episode card | Tap | `play-episode(s, e)` | `UiCommand::PlayDetailsEpisode` | `launch_media3_for_title(Tv, id, s, e, None, None)` |
| Episode Download icon | Tap | `open-download-picker(s, e)` | `UiCommand::OpenDownloadPicker` | Opens `DownloadPickerOverlay` for exact season/episode |
| Top Cast rail | Horizontal flick, Tap avatar | `open-cast-person(pid)` | `UiCommand::OpenPerson` | Opens `PersonDetailsOverlay` |
| Watch Providers (`JustWatch >` + badges) | `watch-providers.length > 0`; Tap link | `open-watch-provider-link(url)` | `UiCommand::OpenExternalUrl` | Opens JustWatch URL in Chrome Custom Tabs (text badges only; `has_logo` always `false`) |
| `More Like This` row | Horizontal flick, Tap poster | `open-related(id, mt)` | `UiCommand::OpenDetails` | Loads new title details |

### 4.2 `DownloadPickerOverlay` (`ui/details_views.slint`)

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage Call |
| --- | --- | --- | --- | --- |
| Backdrop / `X` close | Tap | `close()` | `UiCommand::CloseDownloadPicker` | Closes sheet |
| Loading / Error text | `is-loading` / `error-msg != ""` | — | `OpenDownloadPicker` | Shows loading or unavailable/error message |
| Quality chips | Horizontal flick, Tap | `select-quality(idx)` | `UiCommand::DownloadPickerSelectQuality` | Updates `selected_source_idx` (defaults to 720p) |
| Audio Language dub chips | Horizontal flick, Tap | `select-dub(sid, dp)` | `UiCommand::DownloadPickerSelectDub` | Re-resolves streams for selected dub |
| Subtitles chips (`None` + VTT) | Horizontal flick, Tap | `select-subtitle(idx)` | `UiCommand::DownloadPickerSelectSubtitle` | Updates `selected_subtitle_idx` (`-1` = None) |
| `Start Download` | Disabled if loading or no qualities; Tap | `confirm-download()` | `UiCommand::DownloadPickerConfirm` | Inserts SQLite `downloads` row, switches to `downloads` tab, spawns async downloader + VTT fetch + completion notification |

### 4.3 `PersonDetailsOverlay` (`ui/details_views.slint`)

| Element / State | Gesture / Trigger | Callback | Rust Handler | API Call |
| --- | --- | --- | --- | --- |
| Back button | Tap | `close()` | `UiCommand::ClosePerson` | Clears `active_person_id` |
| `Known For & Credits` row | Horizontal flick, Tap poster | `open-title(id, mt)` | `open-person(0)` (no-op) + `ClosePerson` + `OpenDetails` | Opens `MovieDetailsOverlay` |

### 4.4 `AuthModalOverlay` (`ui/auth_security.slint`)

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Storage / Vault Call |
| --- | --- | --- | --- | --- |
| `Close` | Tap | `close()` | Slint `root.auth-open = false` | Closes modal |
| Mode tabs (`Sign In`, `Create Account`, `Recovery`) | Tap | `root.mode = tab.id` | Slint-local | Switches form fields |
| `Continue with Google` | Tap | `google-signin()` | `UiCommand::AuthGoogle` | Opens `https://cinova.coderxx.workers.dev/?app_google_login=1` in Chrome Custom Tabs; returns via deep link `?app_auth_ticket=<64 hex>` |
| `Unlock Saved Session with Fingerprint` | `biometric-available`; Tap | `biometric-unlock()` | `UiCommand::AuthBiometricUnlock` | Loads `cinova_session_token` from Keystore vault → `BiometricActivity` → `GET /api/auth/me` |
| Inputs (`display-name`, `identifier`, `password`, `recovery-code`, `new-password`) | Text edit | Two-way bindings | — | Validated in Rust before request |
| `Sign In` submit | Disabled when `is-busy`; Tap | `submit-signin(id, pw)` | `UiCommand::AuthSignIn` | Firebase `signInWithPassword` → `POST /api/auth/firebase` (falls back to `POST /api/auth/login`), saves vault, merges guest library (`POST /api/user/sync`), pulls `/api/user/state` |
| `Forgot password? Send reset email` | Tap | `send-password-reset(em)` | `UiCommand::AuthPasswordReset` | Firebase `sendOobCode` (`PASSWORD_RESET`) |
| `Create Account` submit | Disabled when `is-busy`; Tap | `submit-register(id, dn, pw)` | `UiCommand::AuthRegister` | Firebase `signUp` + `update` + `VERIFY_EMAIL` → `/api/auth/firebase` (or legacy `/api/auth/register`) |
| `Reset Password with Recovery Code` | Disabled when `is-busy`; Tap | `submit-recovery-reset(id, rc, npw)` | `UiCommand::AuthRecoveryReset` | `POST /api/auth/recovery/reset` |
| Recovery codes view (`Copy All`, `Share / Save`, `I Saved My Codes`) | Shown after registration if codes returned | `auth-copy-codes()`, `auth-share-codes()`, `done-recovery-codes()` | `UiCommand::AuthCopyCodes` / `AuthShareCodes` / Slint clear+close | Clipboard / Android `ACTION_SEND` chooser |
| Error / Info banners | Conditional | `auth-error`, `auth-info` | `post_ui` | Displays mapped Firebase/API messages |

### 4.5 `AccountSecurityOverlay` (`ui/auth_security.slint`)

| Element / State | Gesture / Trigger | Callback | Rust Handler | API / Vault Call |
| --- | --- | --- | --- | --- |
| `Done` | Tap | `close()` | Slint `root.security-open = false` | Closes overlay |
| Profile card | Automatic | `display-name`, `initials`/`avatar-img`, `auth-provider` (`firebase`→`vertexx`), `email-verified`, `recovery-codes-remaining` | `push_auth_user_ui` | Cached Google avatar loaded via `fetch_and_decode_url` |
| `Update Password` | Disabled when `is-busy`; Tap | `change-password(cp, np)` | `UiCommand::SecChangePassword` | `POST /api/auth/password/change` |
| `Regenerate 8 Recovery Codes` | Tap | `regenerate-codes(cp)` | `UiCommand::SecRegenerateCodes` | `POST /api/auth/recovery-codes/regenerate` |
| Fresh recovery codes (`Copy All`, `Share .txt`) | Shown when `fresh-recovery-codes.length > 0` | `copy-codes()`, `share-codes()` | `UiCommand::SecCopyCodes` / `SecShareCodes` | Clipboard / `ACTION_SEND` |
| `Revoke All Other Devices / Sessions` | Tap | `revoke-sessions()` | `UiCommand::SecRevokeSessions` | `POST /api/auth/sessions/revoke` |
| `Sign Out` | Tap | `sign-out()` | `UiCommand::SecSignOut` | `POST /api/auth/logout`, clears Keystore vault (`cinova_session_token`, `cinova_user_profile_json`), resets to guest |

### 4.6 `SettingsOverlay`, `NotificationsOverlay`, `BiometricLockOverlay`, Inline Modals

| Overlay / Element | Gesture / Trigger | Callback | Rust Handler | API / Storage / Platform Call |
| --- | --- | --- | --- | --- |
| `SettingsOverlay` — `Done` | Tap | `close()` | Slint `settings-open = false` | Closes overlay |
| Region pills (`US`, `IN`, `GB`, `CA`, `AU`) | Tap | `set-region(reg)` | `UiCommand::SetRegion` | SQLite `save_preferences` + `PUT /api/user/preferences` (queues offline) |
| Lawful Watch Providers toggle | Tap | `toggle-watch-providers()` | `UiCommand::ToggleWatchProviders` | Saves & syncs preferences |
| Auto-Play Next Episode toggle | Tap | `toggle-autoplay()` | `UiCommand::ToggleAutoplay` | Saves & syncs preferences |
| Fingerprint Lock toggle | Tap | `toggle-biometric-lock()` | `UiCommand::ToggleBiometricLock` | Disables directly; enables via `BiometricActivity` (`ConfirmEnableLock`) |
| `Enable Release Notifications Permission` | Tap | `request-notif-permission()` | `UiCommand::RequestNotifPermission` | Requests `POST_NOTIFICATIONS` (API 33+) + posts sample notification `1001` |
| `Sync Cloud Library Now` | Tap | `sync-now()` | `UiCommand::SyncNow` | Flushes `pending_sync_ops`, pulls `/api/user/state`, updates `settings-info` |
| `Privacy` / `Terms` | Tap | `open-about-doc("privacy"\|"terms")` | `UiCommand::OpenAboutDoc` | Opens inline `about-open` modal |
| `NotificationsOverlay` — `Close` / Item / Empty | Tap | `close()`, `open-title(id, mt)` | Direct close / `OpenDetails` | Closes notifications, opens title details (items built from top 4 upcoming + top 4 trending) |
| Inline About/Legal Dialog (`app.slint`) | Backdrop tap / `Close` | — | Slint `about-open = false` | Dismisses modal |
| Forced Update Gate (`app.slint`) | Non-dismissible (`TouchArea` swallows taps; Back/Esc ignored) | `open-external-url("https://cinova.coderxx.workers.dev/download")` | `UiCommand::OpenExternalUrl` | Opens `/download` in Chrome |
| `BiometricLockOverlay` — `Verify Fingerprint` | Tap | `retry-biometric()` | `UiCommand::RetryBiometricLock` | Launches `BiometricActivity` (`AppUnlock`) |
| `BiometricLockOverlay` — `Sign Out & Continue as Guest` | Tap | `fallback-signout()` | `UiCommand::BiometricFallbackSignOut` | Clears biometric pref + Keystore vault, switches to guest, unlocks UI |

---

## 5. Separate Android Activities (Outside Slint)

### 5.1 `PlayerActivity.kt` (Jetpack Media3 `ExoPlayer` `1.9.4`)

| Control / Event | Path | Effect / Backend / JNI Call |
| --- | --- | --- |
| Back button (`←`) / system Back | `finish()` | `onPause`/`onDestroy` call `sendProgressToRust(forceSync = true)` → `nativeOnSaveProgress` & `nativeOnPlayerClosed` |
| `PlayerView` transport controls | Media3 `useController = true`, `3000ms` timeout | Play/pause, seek, scrubber; syncs `topOverlay.visibility` via `ControllerVisibilityListener` |
| `HD` / Quality picker | `AlertDialog` | Restarts playback at chosen `SourceItem` preserving position; auto steps down to next source on `onPlayerError` |
| `Screen Fit` picker *(uncommitted)* | `AlertDialog` (`Best Fit`, `Fit Screen`, `Fill`, `None`) | Maps to `RESIZE_MODE_FIT`, `RESIZE_MODE_ZOOM`, `RESIZE_MODE_FILL`, or centered native pixel size (`onVideoSizeChanged`) |
| `Audio` dub picker | Shown when `dubs.size > 1`; `AlertDialog` | `CinovaBridge.nativeOnRequestDubSwitch` → Rust re-resolves `/api/streams/...` → `MainActivity.updateNativePlayerPayload(preservePosition=true)` |
| `CC` subtitle picker | Shown when `subtitles.isNotEmpty()`; `AlertDialog` | `Off` or VTT language track selection via `trackSelectionParameters` |
| Speed pill (`0.75x`–`2.0x`) | Tap cycle | Sets `exoPlayer.playbackParameters` |
| Rotate lock (`⟳`) | Tap toggle | Toggles `SCREEN_ORIENTATION_SENSOR_LANDSCAPE` ↔ `SCREEN_ORIENTATION_UNSPECIFIED` |
| `PiP` button / `onUserLeaveHint` / Android 12+ auto-enter | `enterPictureInPictureMode` (`16:9` `RemoteAction`s) | Play/Pause + Next Episode (TV) broadcasts (`ACTION_PIP_CONTROL`); hides `topOverlay` & controller in PiP |
| Error panel (`Retry Stream`, `Watch Trailer`) | Shown when all sources fail | Retries current source or opens YouTube trailer via `CinovaBridge.openExternalUrl` |
| `Up Next` episode banner (`Play Next`, `Dismiss`) | Shown on `isPreloadedNext` from Rust | 10 s countdown when `autoplayNext` enabled; swaps payload cleanly |
| `CinovaChunkedDataSource` | `CHUNK_BYTES = 2 MB` *(uncommitted)* | Steps bounded HTTP `Range` requests on `/api/streams/media` progressive MP4; `DefaultDataSource` passes `file://` directly to `FileDataSource` |
| Progress / Watch / End events | 15 s ticker, `STATE_READY`, `STATE_ENDED`, `onIsPlayingChanged(false)`, `onPause`, `onDestroy` | `nativeOnWatchStart`, `nativeOnSaveProgress` (18 s remote sync throttle unless `forceSync`), `nativeOnPlaybackEnded`, `nativeOnRequestNextEpisode`, `MediaSession` |

### 5.2 `EmbedPlayerActivity.kt` (Sandboxed HTTPS `WebView`)

| Control / Event | Path | Effect / Security |
| --- | --- | --- |
| `Back` pill / system Back | `OnBackPressedCallback` | Exits custom fullscreen → `webView.goBack()` → `finish()` |
| Tap anywhere (`dispatchTouchEvent`) | Auto-hide handler | Shows top bar immediately (160 ms fade), hides 3 s after load finishes (240 ms fade) |
| Server chips strip | HorizontalScrollView pills | Switches between HTTPS `providers[]` (`Servers 2–6`; `vidprime` movie-only) |
| Loading bar / Error text | `onProgressChanged`, empty providers | Red horizontal progress bar (0–100%) / error message |
| HTML5 fullscreen | `onShowCustomView` / `onHideCustomView` | Full-viewport `fullscreenContainer`, hides top bar & system bars |
| Ad / redirect isolation | `WebViewClient` + `WebChromeClient` | Blocks non-`https://`, blocks main-frame cross-host redirects, `onCreateWindow -> false`, `javaScriptCanOpenWindowsAutomatically = false`, `allowFileAccess = false`, `MIXED_CONTENT_NEVER_ALLOW` |

### 5.3 `BiometricActivity.kt`

Translucent `FragmentActivity` running `BiometricPrompt` (`BIOMETRIC_STRONG | BIOMETRIC_WEAK` + `DEVICE_CREDENTIAL` on API 30+). Always delivers exactly one `nativeOnBiometricResult(success, error)` and exits with zero transition animation.

---

## 6. Key Cross-Cutting Flows

- **Boot & Update Flow:** `MainActivity.onCreate` keeps SplashScreen until `CinovaBridge.markUiReady()` (1800 ms failsafe). `UiCommand::Boot` checks biometric lock pref, pushes cached user/library, calls `mark_ui_ready()`, runs **uncached** `GET /api/app/version` (`check_app_version_uncached`), and on `426` or `isBlocked` / `versionCode < minVersionCode` persists `app_update_gate_v1` in SQLite `app_meta` and displays the non-dismissible gate. `onResume` re-runs the uncached check. Offline restarts stay blocked if persisted; upgrading past `min_version_code` or receiving `200` allowed clears the gate. `tmdb.rs` never swallows `ApiError::UpdateRequired` into stale cache.
- **Deep Links:** `AndroidManifest.xml` registers `https://cinova.coderxx.workers.dev` `VIEW`/`BROWSABLE`. `MainActivity.handleDeepLinkIntent` extracts ONLY `?app_auth_ticket=<64 hex>` → `nativeOnAuthTicket` → `PlatformEvent::DeepLinkAuthTicket` → `POST /api/auth/app-ticket/redeem`. *(No `/movie/:id` or `/tv/:id` deep links exist yet.)*
- **Offline & Sync Queue:** `tmdb.rs` caches JSON in SQLite `tmdb_cache` (capped at `220` rows, SWR fallback on non-426 errors). Signed-in writes (`watchlist_add`, `watchlist_remove`, `progress_put`, `history_post`, `preferences_put`) enqueue into `pending_sync_ops` on failure and flush in FIFO order on `Boot`, `ConnectivityChanged(true)`, and `SyncNow`.
- **Encrypted Vault:** `CinovaBridge.vaultSave/Load/Clear` seals `cinova_session_token` & `cinova_user_profile_json` in `SharedPreferences("cinova_secure_vault")` with `AES/GCM/NoPadding` (256-bit non-exportable `AndroidKeyStore` key `cinova_vault_aes256_v1`).
- **Release Signing & Version:** Single source of truth `app-version.properties` read by `cinova-core/build.rs`, `android/app/build.gradle.kts`, and `scripts/build-apks.ps1`. Kotlin reads runtime version from `PackageManager`. Signing uses `keystore.properties` + optional v3/v3.1 key rotation (strictly untouched in redesign).

---

## 7. Complete Slint `MainWindow` Callback Index (72 Callbacks)

`navigate`, `retry-catalog`, `open-auth-or-security`, `open-notifications`, `open-settings`, `open-about`, `handle-back-key`, `hero-play`, `hero-info`, `hero-toggle-list`, `hero-next`, `hero-prev`, `hero-select`, `change-popular-segment`, `change-top-rated-segment`, `change-genre-explorer`, `resume-continue`, `dismiss-continue`, `open-details`, `close-details`, `play-details-stream`, `play-details-episode`, `play-details-trailer`, `toggle-details-list`, `select-details-dub`, `select-details-season`, `open-external-stream-fallback`, `open-external-url`, `open-person`, `close-person`, `search-edited`, `search-submitted`, `apply-recent-search`, `remove-recent-search`, `clear-recent-searches`, `select-search-genre`, `remove-watchlist`, `play-history`, `remove-history`, `clear-history`, `open-download-picker`, `close-download-picker`, `dl-picker-select-quality`, `dl-picker-select-dub`, `dl-picker-select-subtitle`, `dl-picker-confirm`, `play-download`, `delete-download`, `delete-watched-downloads`, `auth-signin`, `auth-register`, `auth-recovery-reset`, `auth-google`, `auth-password-reset`, `auth-biometric-unlock`, `auth-copy-codes`, `auth-share-codes`, `sec-change-password`, `sec-regenerate-codes`, `sec-revoke-sessions`, `sec-sign-out`, `sec-copy-codes`, `sec-share-codes`, `set-region`, `set-glass-style`, `toggle-watch-providers`, `toggle-autoplay`, `toggle-biometric-lock`, `sync-now`, `request-notif-permission`, `retry-biometric-lock`, `biometric-fallback-signout`. *(72 callbacks total — 70 Phase 0 baseline + approved `set-glass-style` in Phase 2 + `hero-select` in Phase 4; machine-verified against `app.slint`.)*

---

## 8. Existing `PlatformEvent` & JNI Index (11 Events + `nativeSetEnvPaths`)

`SafeInsets`, `ConnectivityChanged`, `AppResumed`, `DeepLinkAuthTicket`, `BiometricResult`, `PlayerSaveProgress`, `PlayerWatchStart`, `PlayerPlaybackEnded`, `PlayerClosed`, `RequestDubSwitch`, `RequestNextEpisode`. *(11 variants in `PlatformEvent`; `nativeSetEnvPaths` stores `ENV_PATHS` directly without emitting an event.)*

---

## 9. Existing Bugs, Gaps & Outdated Docs Observed (NOT Fixed in Phase 0)

1. **`app_controller.rs:3566` (`HandleBackKey`)**: Going back from a non-home tab calls `ui.set_active_tab("home")` directly without updating `state.active_tab` (drift until next `Navigate`).
2. **`app_controller.rs:3535` (`OpenAboutDoc`)**: Hardcodes `"About CINOVA v1.4.2"` instead of using `APP_VERSION_NAME` (`1.4.3`).
3. **`library_views.slint:253, 376`**: `MyListView` and `HistoryView` lack `padding-bottom: 108px;` (unlike `DownloadsView`), so last items can sit behind `MobileBottomBar`.
4. **`details_views.slint:185`**: Title header `Download` button passes `(root.active-season, 1)` (always Episode 1 for TV).
5. **`details_views.slint:395` / `app_controller.rs:1770`**: `WatchProviderBadge` `has_logo` is always `false` (text-only badges).
6. **`details_views.slint:440`**: `PersonDetailsOverlay.open-title` calls no-op `root.open-person(0)` before `close-person()`.
7. **`app_controller.rs:2495`**: `OpenExternalStreamFallback` passes empty subtitle `""` to `build_embed_player_payload`.
8. **`app_controller.rs:2658`**: `RemoveWatchlist` calls `toggle_watchlist` with an empty default `MediaItem` (works on first tap, fragile on rapid double-tap).
9. **`home_view.slint`**: `HeroBannerCard` has `Prev`/`Next` buttons only (no swipe gesture or page dots yet); `PosterTile` and Top 10/Continue/History/Cast/Search images show blank/title boxes when missing or loading (no dedicated failed-image state).
10. **`streams.rs`**: `download_stream_to_file` still uses `CHUNK_SIZE = 1 MB` while Worker/PlayerActivity use `2 MB` (works fine, minor optimization gap).
11. **`ARCHITECTURE.md` / `README.md` / `proguard-rules.pro`**: Outdated references (`v1.4.0`, "zero-WebView", leftover `CinovaPlaybackService` keep rule). `PlayerActivity.kt` doc comment says `1MB` while code uses `2 MB`.
12. **Deep links**: Only `?app_auth_ticket=` is handled; no `/movie/:id` or `/tv/:id` routes exist in `MainActivity.kt`.
13. **Header / Search / Settings**: Note `app.slint` has uncommitted Saved/My List bookmark beside Settings; `MainWindow` currently has **no** "Reduce transparency" or "Reduce motion" preference yet (planned in Phase 2/7 if approved as presentation preference).
14. **Callback count check**: `app.slint` declares **72 callbacks** (70 Phase 0 baseline + `set-glass-style` + `hero-select`, machine-verified via `Select-String`).
