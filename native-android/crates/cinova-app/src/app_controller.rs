use crate::image_loader::{DecodedRgba, ImageLoader, to_slint_image};
use crate::platform::{self, NativePlayerPayload, PlatformEvent};
use crate::{
    CastCard, ContinueWatchingCard, DownloadItem, DownloadQualityOption, DownloadSubtitleOption,
    EpisodeCard, GenreTag, HeroSlideItem, HistoryCard, MainWindow, MediaCardItem,
    NotificationEntry, PersonCard, SeasonTab, StreamDubBadge, TopTenItem, WatchProviderBadge,
};
use cinova_api::{ApiResult, CinovaClient, app_update, auth, library_sync, streams, tmdb};
use cinova_core::{
    APP_VERSION_CODE, APP_VERSION_NAME, EpisodeInfo, Genre, IMAGE_SIZE_BACKDROP_LG,
    IMAGE_SIZE_BACKDROP_MD, IMAGE_SIZE_POSTER_MD, IMAGE_SIZE_POSTER_SM, IMAGE_SIZE_PROFILE,
    IMAGE_SIZE_STILL, MediaItem, MediaType, NotificationItem, PlaybackProgressEntry,
    ResolvedStreamData, SITE_URL, TitleDetails, UserPreferences, UserProfile,
    VERTEXX_SPONSORED_SLIDE, WatchHistoryEntry, candidate_next_seasons, format_relative_time_ms,
    format_runtime_seconds, match_genres_from_query, progress_entry_key,
    resolve_next_episode_in_season,
};
use cinova_storage::{DownloadEntry, StorageRepo};
use serde_json::json;
use slint::{ComponentHandle, Model, ModelRc, SharedString, VecModel, Weak};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::{Arc, OnceLock};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

const VAULT_SESSION_KEY: &str = "cinova_session_token";
const VAULT_USER_KEY: &str = "cinova_user_profile_json";

#[derive(Debug, Clone)]
pub enum UiCommand {
    Boot,
    Navigate(String),
    RetryCatalog,
    HeroPlay(i64, String, bool, String),
    HeroToggleList(i64, String),
    HeroNext,
    HeroPrev,
    HeroSelect(usize),
    ChangePopularSegment(String),
    ChangeTopRatedSegment(String),
    ChangeGenreExplorer(String),
    OpenDetails { media_type: MediaType, id: i64, token: u64 },
    CloseDetails,
    PlayDetailsStream,
    PlayDetailsEpisode { season: i32, episode: i32 },
    PlayDetailsTrailer,
    ToggleDetailsList,
    SelectDetailsDub { subject_id: String, detail_path: String },
    SelectDetailsSeason(i32),
    OpenExternalStreamFallback,
    OpenExternalUrl(String),
    OpenPerson { person_id: i64, token: u64 },
    ClosePerson,
    ResumeContinue { tmdb_id: i64, media_type: MediaType, season: i32, episode: i32 },
    DismissContinue(String),
    SearchEdited(String),
    SearchSubmitted,
    ApplyRecentSearch(String),
    RemoveRecentSearch(String),
    ClearRecentSearches,
    SelectSearchGenre { genre_id: i64, genre_name: String },
    RemoveWatchlist { media_type: MediaType, id: i64 },
    PlayHistory { tmdb_id: i64, media_type: MediaType, season: i32, episode: i32 },
    RemoveHistory(String),
    ClearHistory,
    OpenDownloadPicker { season: i32, episode: i32, token: u64 },
    CloseDownloadPicker,
    DownloadPickerSelectQuality(i32),
    DownloadPickerSelectDub { subject_id: String, detail_path: String },
    DownloadPickerSelectSubtitle(i32),
    DownloadPickerConfirm,
    PlayDownload(String),
    DeleteDownload(String),
    DeleteWatchedDownloads,
    RefreshDownloads,
    OpenAuthOrSecurity,
    AuthSignIn { identifier: String, password: String },
    AuthRegister { identifier: String, display_name: String, password: String },
    AuthRecoveryReset { identifier: String, recovery_code: String, new_password: String },
    AuthGoogle,
    AuthPasswordReset(String),
    AuthBiometricUnlock,
    AuthCopyCodes,
    AuthShareCodes,
    SecChangePassword { current_password: String, new_password: String },
    SecRegenerateCodes(String),
    SecRevokeSessions,
    SecSignOut,
    SecCopyCodes,
    SecShareCodes,
    OpenNotifications,
    SetRegion(String),
    SetGlassStyle(i32),
    ToggleWatchProviders,
    ToggleAutoplay,
    ToggleBiometricLock,
    SyncNow,
    RequestNotifPermission,
    RetryBiometricLock,
    BiometricFallbackSignOut,
    OpenAboutDoc(String),
    HandleBackKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BiometricPurpose {
    None,
    AppUnlock,
    ConfirmEnableLock,
    VaultSignIn,
}

// --- Thread-safe (Send) UI DTOs converted to Slint structs ONLY inside invoke_from_event_loop ---

struct SendMediaCard {
    tmdb_id: i32,
    media_type: String,
    title: String,
    year: String,
    rating: String,
    badge: String,
    poster: Option<DecodedRgba>,
    poster_failed: bool,
    overview: String,
    in_list: bool,
}

impl SendMediaCard {
    fn into_slint(self) -> MediaCardItem {
        let has_poster = self.poster.is_some();
        MediaCardItem {
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            title: SharedString::from(self.title),
            year: SharedString::from(self.year),
            rating: SharedString::from(self.rating),
            badge: SharedString::from(self.badge),
            poster_img: self.poster.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_poster,
            poster_failed: !has_poster && self.poster_failed,
            overview: SharedString::from(self.overview),
            in_list: self.in_list,
        }
    }
}

struct SendTopTenCard {
    rank: i32,
    tmdb_id: i32,
    media_type: String,
    title: String,
    year: String,
    rating: String,
    badge: String,
    poster: Option<DecodedRgba>,
    poster_failed: bool,
}

impl SendTopTenCard {
    fn into_slint(self) -> TopTenItem {
        let has_poster = self.poster.is_some();
        TopTenItem {
            rank: self.rank,
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            title: SharedString::from(self.title),
            year: SharedString::from(self.year),
            rating: SharedString::from(self.rating),
            badge: SharedString::from(self.badge),
            poster_img: self.poster.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_poster,
            poster_failed: !has_poster && self.poster_failed,
        }
    }
}

struct SendContinueCard {
    key: String,
    tmdb_id: i32,
    media_type: String,
    title: String,
    subtitle: String,
    time_label: String,
    progress_pct: f32,
    season: i32,
    episode: i32,
    art: Option<DecodedRgba>,
}

impl SendContinueCard {
    fn into_slint(self) -> ContinueWatchingCard {
        let has_art = self.art.is_some();
        ContinueWatchingCard {
            key: SharedString::from(self.key),
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            title: SharedString::from(self.title),
            subtitle: SharedString::from(self.subtitle),
            time_label: SharedString::from(self.time_label),
            progress_pct: self.progress_pct,
            season: self.season,
            episode: self.episode,
            art_img: self.art.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_art,
        }
    }
}

struct SendHistoryCard {
    key: String,
    tmdb_id: i32,
    media_type: String,
    title: String,
    subtitle: String,
    when_label: String,
    season: i32,
    episode: i32,
    art: Option<DecodedRgba>,
}

impl SendHistoryCard {
    fn into_slint(self) -> HistoryCard {
        let has_art = self.art.is_some();
        HistoryCard {
            key: SharedString::from(self.key),
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            title: SharedString::from(self.title),
            subtitle: SharedString::from(self.subtitle),
            when_label: SharedString::from(self.when_label),
            season: self.season,
            episode: self.episode,
            art_img: self.art.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_art,
        }
    }
}

struct SendPersonCard {
    person_id: i32,
    name: String,
    department: String,
    profile: Option<DecodedRgba>,
}

impl SendPersonCard {
    fn into_slint(self) -> PersonCard {
        let has_profile = self.profile.is_some();
        PersonCard {
            person_id: self.person_id,
            name: SharedString::from(self.name),
            department: SharedString::from(self.department),
            profile_img: self.profile.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_profile,
        }
    }
}

struct SendCastCard {
    person_id: i32,
    name: String,
    character: String,
    profile: Option<DecodedRgba>,
}

impl SendCastCard {
    fn into_slint(self) -> CastCard {
        let has_profile = self.profile.is_some();
        CastCard {
            person_id: self.person_id,
            name: SharedString::from(self.name),
            character: SharedString::from(self.character),
            profile_img: self.profile.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_profile,
        }
    }
}

struct SendEpisodeCard {
    season: i32,
    episode: i32,
    name: String,
    overview: String,
    air_date: String,
    runtime_label: String,
    progress_pct: f32,
    watched: bool,
    still: Option<DecodedRgba>,
}

impl SendEpisodeCard {
    fn into_slint(self) -> EpisodeCard {
        let has_still = self.still.is_some();
        EpisodeCard {
            season: self.season,
            episode: self.episode,
            name: SharedString::from(self.name),
            overview: SharedString::from(self.overview),
            air_date: SharedString::from(self.air_date),
            runtime_label: SharedString::from(self.runtime_label),
            progress_pct: self.progress_pct,
            watched: self.watched,
            still_img: self.still.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_still,
        }
    }
}

struct SendNotificationCard {
    id: String,
    title: String,
    subtitle: String,
    tmdb_id: i32,
    media_type: String,
    is_unread: bool,
    poster: Option<DecodedRgba>,
}

impl SendNotificationCard {
    fn into_slint(self) -> NotificationEntry {
        let has_poster = self.poster.is_some();
        NotificationEntry {
            id: SharedString::from(self.id),
            title: SharedString::from(self.title),
            subtitle: SharedString::from(self.subtitle),
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            is_unread: self.is_unread,
            poster_img: self.poster.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_poster,
        }
    }
}

fn vec_to_model<S, T>(items: Vec<S>, f: impl Fn(S) -> T) -> ModelRc<T>
where
    T: Clone + 'static,
{
    let converted: Vec<T> = items.into_iter().map(f).collect();
    ModelRc::from(Rc::new(VecModel::from(converted)))
}

#[derive(Clone)]
struct HeroSlideData {
    id: String,
    tmdb_id: i64,
    media_type: MediaType,
    eyebrow: String,
    title: String,
    tagline: String,
    badge: String,
    rating: String,
    year: String,
    is_sponsored: bool,
    cta_label: String,
    cta_url: String,
    backdrop_path: Option<String>,
}

#[derive(Default)]
struct CatalogCache {
    trending_all: Vec<MediaItem>,
    trending_movies: Vec<MediaItem>,
    trending_tv: Vec<MediaItem>,
    popular_movies: Vec<MediaItem>,
    popular_tv: Vec<MediaItem>,
    top_rated_movies: Vec<MediaItem>,
    top_rated_tv: Vec<MediaItem>,
    upcoming: Vec<MediaItem>,
    action: Vec<MediaItem>,
    sci_fi: Vec<MediaItem>,
    thriller: Vec<MediaItem>,
    comedy: Vec<MediaItem>,
    kdrama: Vec<MediaItem>,
    anime: Vec<MediaItem>,
    movie_genres: Vec<Genre>,
    tv_genres: Vec<Genre>,
}

impl CatalogCache {
    fn all_known_items(&self) -> Vec<MediaItem> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for item in self
            .trending_all
            .iter()
            .chain(&self.popular_movies)
            .chain(&self.popular_tv)
            .chain(&self.top_rated_movies)
            .chain(&self.top_rated_tv)
            .chain(&self.upcoming)
            .chain(&self.kdrama)
            .chain(&self.anime)
        {
            if seen.insert(item.item_key()) {
                out.push(item.clone());
            }
        }
        out
    }

    fn find_item(&self, media_type: MediaType, id: i64) -> Option<MediaItem> {
        self.all_known_items()
            .into_iter()
            .find(|item| item.id == id && item.media_type == media_type)
    }
}

struct SendDownloadCard {
    download_key: String,
    tmdb_id: i32,
    media_type: String,
    title: String,
    subtitle: String,
    meta_line: String,
    size_label: String,
    progress_pct: f32,
    status: String,
    error_message: String,
    watched: bool,
    season: i32,
    episode: i32,
    poster: Option<DecodedRgba>,
}

impl SendDownloadCard {
    fn into_slint(self) -> DownloadItem {
        let has_poster = self.poster.is_some();
        DownloadItem {
            download_key: SharedString::from(self.download_key),
            tmdb_id: self.tmdb_id,
            media_type: SharedString::from(self.media_type),
            title: SharedString::from(self.title),
            subtitle: SharedString::from(self.subtitle),
            meta_line: SharedString::from(self.meta_line),
            size_label: SharedString::from(self.size_label),
            progress_pct: self.progress_pct,
            status: SharedString::from(self.status),
            error_message: SharedString::from(self.error_message),
            watched: self.watched,
            season: self.season,
            episode: self.episode,
            poster_img: self.poster.map(|d| to_slint_image(&d)).unwrap_or_default(),
            has_poster,
        }
    }
}

#[derive(Default)]
struct DownloadPickerState {
    open: bool,
    media_type: MediaType,
    tmdb_id: i64,
    season: i32,
    episode: i32,
    title: String,
    episode_title: String,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    still_path: Option<String>,
    release_date: String,
    vote_average: f64,
    stream_data: Option<ResolvedStreamData>,
    selected_source_idx: usize,
    selected_subtitle_idx: i32, // -1 = None
    selected_audio_label: String,
}

fn format_bytes_label(bytes: i64) -> String {
    if bytes <= 0 {
        return "0 MB".to_string();
    }
    let mb = bytes as f64 / (1024.0 * 1024.0);
    if mb >= 1024.0 {
        format!("{:.2} GB", mb / 1024.0)
    } else {
        format!("{mb:.1} MB")
    }
}

fn download_key_for(media_type: MediaType, tmdb_id: i64, season: i32, episode: i32) -> String {
    if media_type == MediaType::Tv {
        format!("tv:{tmdb_id}:s{season}:e{episode}")
    } else {
        format!("movie:{tmdb_id}")
    }
}

fn safe_download_filename(download_key: &str) -> String {
    download_key
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' })
        .collect()
}

fn remove_local_file_if_present(path: &str) {
    let trimmed = path.trim();
    if !trimmed.is_empty() {
        let _ = std::fs::remove_file(trimmed);
    }
}

#[derive(Debug, Clone)]
enum ImageSlotTarget {
    Poster(String),
    ContinueArt(String),
    HistoryArt(String),
    TopTen(i64, MediaType),
    HeroBackdrop(String),
    DetailsBackdrop(i64, MediaType),
    EpisodeStill(i32, i32),
    CastProfile(i64),
    SearchPersonProfile(i64),
    PersonMain,
    NotificationPoster(String),
    DownloadPoster(String),
    UserAvatar(String),
}

#[derive(Debug, Default)]
pub struct OverlayGuard {
    open: AtomicBool,
    token: AtomicU64,
}

impl OverlayGuard {
    pub fn begin_open(&self) -> u64 {
        let token = self.token.fetch_add(1, Ordering::SeqCst) + 1;
        self.open.store(true, Ordering::SeqCst);
        token
    }

    pub fn close(&self) -> u64 {
        self.open.store(false, Ordering::SeqCst);
        self.token.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn current_if_open(&self) -> Option<u64> {
        if self.open.load(Ordering::SeqCst) {
            Some(self.token.load(Ordering::SeqCst))
        } else {
            None
        }
    }

    pub fn is_current(&self, token: u64) -> bool {
        self.open.load(Ordering::SeqCst) && self.token.load(Ordering::SeqCst) == token
    }
}

#[derive(Default)]
struct DetailsTaskSlots {
    metadata: Option<tokio::task::AbortHandle>,
    episodes: Option<tokio::task::AbortHandle>,
    stream: Option<tokio::task::AbortHandle>,
}

impl DetailsTaskSlots {
    fn replace_metadata(&mut self, handle: tokio::task::AbortHandle) {
        self.cancel_all();
        self.metadata = Some(handle);
    }

    fn replace_episodes(&mut self, handle: tokio::task::AbortHandle) {
        if let Some(prev) = self.episodes.replace(handle) {
            prev.abort();
        }
    }

    fn replace_stream(&mut self, handle: tokio::task::AbortHandle) {
        if let Some(prev) = self.stream.replace(handle) {
            prev.abort();
        }
    }

    fn cancel_all(&mut self) {
        if let Some(h) = self.metadata.take() {
            h.abort();
        }
        if let Some(h) = self.episodes.take() {
            h.abort();
        }
        if let Some(h) = self.stream.take() {
            h.abort();
        }
    }
}

enum DetailsAsyncEvent {
    Metadata {
        token: u64,
        owner: String,
        media_type: MediaType,
        id: i64,
        result: Box<ApiResult<Option<TitleDetails>>>,
    },
    Episodes {
        token: u64,
        episodes: Vec<EpisodeInfo>,
    },
    Stream {
        token: u64,
        clear_loading_on_err: bool,
        result: Box<ApiResult<ResolvedStreamData>>,
    },
}

struct MediaLaunchRequest {
    media_type: MediaType,
    id: i64,
    season: i32,
    episode: i32,
    subject_id: Option<String>,
    detail_path: Option<String>,
    required_details_token: Option<u64>,
}

fn should_apply_details_event(guards: &OverlayGuards, token: u64) -> bool {
    guards.details.is_current(token)
}

#[derive(Clone, Debug, Default)]
pub struct OverlayGuards {
    pub details: Arc<OverlayGuard>,
    pub person: Arc<OverlayGuard>,
    pub dl_picker: Arc<OverlayGuard>,
    last_back_ms: Arc<AtomicU64>,
    epoch: Arc<OnceLock<Instant>>,
}

impl OverlayGuards {
    fn now_ms(&self) -> u64 {
        let start = *self.epoch.get_or_init(Instant::now);
        start.elapsed().as_millis() as u64 + 1
    }

    /// Returns `true` if this Back press should be accepted (not within `window_ms` of the last one).
    pub fn try_claim_back(&self, window_ms: u64) -> bool {
        let now = self.now_ms();
        loop {
            let prev = self.last_back_ms.load(Ordering::SeqCst);
            if prev != 0 && now.saturating_sub(prev) < window_ms {
                return false;
            }
            if self
                .last_back_ms
                .compare_exchange(prev, now, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
            {
                return true;
            }
        }
    }
}

pub fn spawn_app_controller(
    ui_weak: Weak<MainWindow>,
    platform_rx: UnboundedReceiver<PlatformEvent>,
    overlay_guards: OverlayGuards,
) -> UnboundedSender<UiCommand> {
    let (cmd_tx, cmd_rx) = unbounded_channel::<UiCommand>();
    let cmd_tx_clone = cmd_tx.clone();

    std::thread::Builder::new()
        .name("cinova-tokio-core".to_string())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(4)
                .enable_all()
                .build()
                .expect("Failed to start Tokio runtime");
            rt.block_on(controller_loop(
                ui_weak,
                cmd_tx_clone,
                cmd_rx,
                platform_rx,
                overlay_guards,
            ));
        })
        .expect("Failed to spawn controller thread");

    let _ = cmd_tx.send(UiCommand::Boot);
    cmd_tx
}

#[derive(Debug, Default, PartialEq, Eq)]
struct TabRefreshPlan {
    rebuild_home: bool,
    rebuild_tab_grid: bool,
    rebuild_hero: bool,
}

#[derive(Debug, Default)]
struct TabRefreshTracker {
    rendered_home_rev: Option<u64>,
    rendered_tab_name: Option<String>,
    rendered_tab_rev: Option<u64>,
    rendered_hero_is_home: Option<bool>,
    rendered_hero_rev: Option<u64>,
}

impl TabRefreshTracker {
    fn is_secondary_catalog_tab(tab: &str) -> bool {
        matches!(tab, "movies" | "tv" | "kdrama" | "anime" | "trending")
    }

    fn plan_for_tab(&self, tab: &str, catalog_rev: u64) -> TabRefreshPlan {
        let is_home = tab == "home";
        let is_secondary = Self::is_secondary_catalog_tab(tab);
        if !is_home && !is_secondary {
            return TabRefreshPlan::default();
        }
        TabRefreshPlan {
            rebuild_home: is_home && self.rendered_home_rev != Some(catalog_rev),
            rebuild_tab_grid: is_secondary
                && (self.rendered_tab_name.as_deref() != Some(tab)
                    || self.rendered_tab_rev != Some(catalog_rev)),
            rebuild_hero: self.rendered_hero_is_home != Some(is_home)
                || self.rendered_hero_rev != Some(catalog_rev),
        }
    }

    fn mark_home_rendered(&mut self, catalog_rev: u64) {
        self.rendered_home_rev = Some(catalog_rev);
    }

    fn mark_tab_grid_rendered(&mut self, tab: &str, catalog_rev: u64) {
        if Self::is_secondary_catalog_tab(tab) {
            self.rendered_tab_name = Some(tab.to_string());
            self.rendered_tab_rev = Some(catalog_rev);
        }
    }

    fn mark_hero_rendered(&mut self, tab: &str, catalog_rev: u64) {
        self.rendered_hero_is_home = Some(tab == "home");
        self.rendered_hero_rev = Some(catalog_rev);
    }
}

struct AppState {
    ui_weak: Weak<MainWindow>,
    client: CinovaClient,
    storage: StorageRepo,
    image_loader: ImageLoader,
    firebase_cfg: auth::FirebaseConfig,
    user: Option<UserProfile>,
    is_online: bool,
    biometric_purpose: BiometricPurpose,
    biometric_available: bool,
    catalog: CatalogCache,
    catalog_rev: AtomicU64,
    tab_tracker: TabRefreshTracker,
    active_tab: String,
    popular_segment: String,
    top_rated_segment: String,
    active_genre_key: String,
    hero_slides: Vec<HeroSlideData>,
    hero_index: usize,
    active_details: Option<TitleDetails>,
    active_stream_data: Option<ResolvedStreamData>,
    active_season: i32,
    active_episodes: Vec<EpisodeInfo>,
    active_person_id: Option<i64>,
    search_query: String,
    search_results: Vec<MediaItem>,
    search_people: Vec<cinova_core::PersonSummary>,
    last_auth_codes: Vec<String>,
    last_sec_codes: Vec<String>,
    last_notifications: Vec<NotificationItem>,
    last_progress_remote_sync: HashMap<String, Instant>,
    overlay_guards: OverlayGuards,
    details_tasks: DetailsTaskSlots,
    details_tx: UnboundedSender<DetailsAsyncEvent>,
    downloads_dir: PathBuf,
    dl_picker: DownloadPickerState,
    active_downloads_cancel: HashMap<String, Arc<AtomicBool>>,
    update_required: bool,
    cmd_tx: UnboundedSender<UiCommand>,
    img_tx: UnboundedSender<(ImageSlotTarget, String, String, u32)>,
}

impl AppState {
    fn owner_key(&self) -> String {
        match &self.user {
            Some(u) => format!("user:{}", u.id),
            None => "guest".to_string(),
        }
    }

    fn trigger_update_required(&mut self, msg: &str) {
        self.update_required = true;
        let text = if msg.trim().is_empty() {
            "A newer version of CINOVA is required to continue. Please update via Chrome."
                .to_string()
        } else {
            msg.trim().to_string()
        };
        app_update::persist_update_blocked(&self.storage, &text, APP_VERSION_CODE.saturating_add(1));
        self.post_ui(move |ui| {
            ui.set_update_required_message(SharedString::from(text));
            ui.set_update_required(true);
        });
    }

    async fn check_update_gate_uncached(&mut self) -> bool {
        match app_update::check_app_version_uncached(&self.client, &self.storage, APP_VERSION_CODE)
            .await
        {
            app_update::UpdateCheckOutcome::Blocked(msg) => {
                self.update_required = true;
                self.post_ui(move |ui| {
                    ui.set_update_required_message(SharedString::from(msg));
                    ui.set_update_required(true);
                });
                true
            }
            app_update::UpdateCheckOutcome::Allowed => {
                if self.update_required {
                    self.update_required = false;
                    self.post_ui(|ui| ui.set_update_required(false));
                }
                false
            }
        }
    }

    fn handle_if_update_required(&mut self, err: &cinova_api::ApiError) -> bool {
        if let cinova_api::ApiError::UpdateRequired(msg) = err {
            self.trigger_update_required(msg);
            true
        } else {
            false
        }
    }

    fn post_ui(&self, f: impl FnOnce(MainWindow) + Send + 'static) {
        let weak = self.ui_weak.clone();
        let _ = slint::invoke_from_event_loop(move || {
            if let Some(ui) = weak.upgrade() {
                f(ui);
            }
        });
    }

    fn queue_image(&self, target: ImageSlotTarget, path: Option<&str>, size: &str, max_dim: u32) {
        let Some(p) = path.filter(|s| !s.trim().is_empty()) else {
            return;
        };
        if let Some(decoded) = self.image_loader.get_cached_decoded(p, size) {
            apply_decoded_images_batch_to_ui(&self.ui_weak, vec![(target, decoded)]);
            return;
        }
        let _ = self
            .img_tx
            .send((target, p.to_string(), size.to_string(), max_dim));
    }

    fn to_media_card(&self, item: &MediaItem, watchlist_keys: &HashSet<String>) -> SendMediaCard {
        let poster = item
            .poster_path
            .as_deref()
            .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_POSTER_MD));
        if poster.is_none() {
            self.queue_image(
                ImageSlotTarget::Poster(item.item_key()),
                item.poster_path.as_deref(),
                IMAGE_SIZE_POSTER_MD,
                360,
            );
        }
        let rating = if item.vote_average > 0.1 {
            format!("{:.1}", item.vote_average)
        } else {
            String::new()
        };
        let poster_missing = item
            .poster_path
            .as_deref()
            .is_none_or(|p| p.trim().is_empty());
        SendMediaCard {
            tmdb_id: item.id as i32,
            media_type: item.media_type.as_str().to_string(),
            title: item.title.clone(),
            year: item.derived_year(),
            rating,
            badge: if item.media_type == MediaType::Tv {
                "Series".to_string()
            } else {
                "Movie".to_string()
            },
            poster,
            poster_failed: poster_missing,
            overview: item.overview.clone(),
            in_list: watchlist_keys.contains(&item.item_key()),
        }
    }

    fn rebuild_hero_slides(&mut self) {
        let mut slides: Vec<HeroSlideData> = self
            .catalog
            .trending_all
            .iter()
            .filter(|m| m.backdrop_path.is_some())
            .take(5)
            .map(|m| HeroSlideData {
                id: m.item_key(),
                tmdb_id: m.id,
                media_type: m.media_type,
                eyebrow: if m.media_type == MediaType::Tv {
                    "Trending Series".into()
                } else {
                    "Trending Film".into()
                },
                title: m.title.clone(),
                tagline: if m.overview.is_empty() {
                    "Stream in HD on CINOVA".into()
                } else {
                    m.overview.clone()
                },
                badge: m.media_type.as_str().to_uppercase(),
                rating: if m.vote_average > 0.1 {
                    format!("{:.1}", m.vote_average)
                } else {
                    String::new()
                },
                year: m.derived_year(),
                is_sponsored: false,
                cta_label: "Watch Now".into(),
                cta_url: String::new(),
                backdrop_path: m.backdrop_path.clone(),
            })
            .collect();

        if self.active_tab == "home" {
            let sponsor = HeroSlideData {
                id: VERTEXX_SPONSORED_SLIDE.id.into(),
                tmdb_id: 0,
                media_type: MediaType::Movie,
                eyebrow: VERTEXX_SPONSORED_SLIDE.eyebrow.into(),
                title: VERTEXX_SPONSORED_SLIDE.title.into(),
                tagline: VERTEXX_SPONSORED_SLIDE.tagline.into(),
                badge: "SPONSOR".into(),
                rating: String::new(),
                year: String::new(),
                is_sponsored: true,
                cta_label: VERTEXX_SPONSORED_SLIDE.cta_label.into(),
                cta_url: VERTEXX_SPONSORED_SLIDE.cta_url.into(),
                backdrop_path: None,
            };
            let pos = VERTEXX_SPONSORED_SLIDE.slot_index.min(slides.len());
            slides.insert(pos, sponsor);
        }
        self.hero_slides = slides;
        if self.hero_index >= self.hero_slides.len() {
            self.hero_index = 0;
        }
        self.push_hero_to_ui();
    }

    fn push_hero_to_ui(&self) {
        let wl = self.watchlist_key_set();
        let count = self.hero_slides.len() as i32;
        let idx = self.hero_index as i32;
        let current = self.hero_slides.get(self.hero_index).cloned();

        let backdrop_dec = if let Some(ref s) = current
            && !s.is_sponsored
        {
            let cached = s
                .backdrop_path
                .as_deref()
                .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_BACKDROP_LG));
            if cached.is_none() {
                self.queue_image(
                    ImageSlotTarget::HeroBackdrop(s.id.clone()),
                    s.backdrop_path.as_deref(),
                    IMAGE_SIZE_BACKDROP_LG,
                    960,
                );
            }
            cached
        } else {
            None
        };

        let in_list = current
            .as_ref()
            .is_some_and(|s| !s.is_sponsored && wl.contains(&s.id));

        self.post_ui(move |ui| {
            ui.set_hero_count(count.max(1));
            ui.set_hero_index(idx);
            if let Some(s) = current {
                let has_backdrop = backdrop_dec.is_some();
                let h = HeroSlideItem {
                    id: SharedString::from(s.id),
                    tmdb_id: s.tmdb_id as i32,
                    media_type: SharedString::from(s.media_type.as_str()),
                    eyebrow: SharedString::from(s.eyebrow),
                    title: SharedString::from(s.title),
                    tagline: SharedString::from(s.tagline),
                    badge: SharedString::from(s.badge),
                    rating: SharedString::from(s.rating),
                    year: SharedString::from(s.year),
                    is_sponsored: s.is_sponsored,
                    cta_label: SharedString::from(s.cta_label),
                    cta_url: SharedString::from(s.cta_url),
                    in_list,
                    backdrop_img: backdrop_dec.map(|d| to_slint_image(&d)).unwrap_or_default(),
                    has_backdrop,
                };
                ui.set_current_hero(h);
            }
        });
    }

    fn watchlist_key_set(&self) -> HashSet<String> {
        self.storage
            .get_watchlist(&self.owner_key())
            .unwrap_or_default()
            .into_iter()
            .map(|m| m.item_key())
            .collect()
    }

    fn mark_catalog_dirty(&self) {
        self.catalog_rev.fetch_add(1, Ordering::Relaxed);
    }

    fn current_catalog_rev(&self) -> u64 {
        self.catalog_rev.load(Ordering::Relaxed)
    }

    fn refresh_user_library_ui(&self) {
        self.mark_catalog_dirty();
        let owner = self.owner_key();
        let wl = self.storage.get_watchlist(&owner).unwrap_or_default();
        let wl_keys: HashSet<String> = wl.iter().map(MediaItem::item_key).collect();
        let wl_cards: Vec<SendMediaCard> = wl.iter().map(|m| self.to_media_card(m, &wl_keys)).collect();

        let cw_entries = self.storage.get_continue_watching(&owner, 24).unwrap_or_default();
        let cw_cards: Vec<SendContinueCard> = cw_entries
            .iter()
            .map(|entry| {
                let art_path = entry
                    .still_path
                    .as_deref()
                    .or(entry.backdrop_path.as_deref())
                    .or(entry.poster_path.as_deref());
                let size = if entry.still_path.is_some() {
                    IMAGE_SIZE_STILL
                } else {
                    IMAGE_SIZE_BACKDROP_MD
                };
                let art = art_path.and_then(|p| self.image_loader.get_cached_decoded(p, size));
                if art.is_none() {
                    self.queue_image(
                        ImageSlotTarget::ContinueArt(entry.key.clone()),
                        art_path,
                        size,
                        480,
                    );
                }
                let subtitle = if entry.media_type == MediaType::Tv {
                    format!(
                        "S{} E{}{}",
                        entry.season.unwrap_or(1),
                        entry.episode.unwrap_or(1),
                        if entry.episode_title.is_empty() {
                            String::new()
                        } else {
                            format!(" · {}", entry.episode_title)
                        }
                    )
                } else {
                    entry.year.clone()
                };
                SendContinueCard {
                    key: entry.key.clone(),
                    tmdb_id: entry.id as i32,
                    media_type: entry.media_type.as_str().to_string(),
                    title: entry.title.clone(),
                    subtitle,
                    time_label: format_runtime_seconds(entry.current_time),
                    progress_pct: (entry.percent as f32 / 100.0).clamp(0.04, 0.99),
                    season: entry.season.unwrap_or(1),
                    episode: entry.episode.unwrap_or(1),
                    art,
                }
            })
            .collect();

        let now_ms = StorageRepo::now_ms();
        let hist_entries = self.storage.get_history(&owner, 40).unwrap_or_default();
        let hist_cards: Vec<SendHistoryCard> = hist_entries
            .iter()
            .map(|h| {
                let art_path = h
                    .still_path
                    .as_deref()
                    .or(h.backdrop_path.as_deref())
                    .or(h.poster_path.as_deref());
                let size = IMAGE_SIZE_BACKDROP_MD;
                let art = art_path.and_then(|p| self.image_loader.get_cached_decoded(p, size));
                if art.is_none() {
                    self.queue_image(
                        ImageSlotTarget::HistoryArt(h.key.clone()),
                        art_path,
                        size,
                        420,
                    );
                }
                let subtitle = if h.media_type == MediaType::Tv {
                    format!(
                        "S{} E{} {}",
                        h.season.unwrap_or(1),
                        h.episode.unwrap_or(1),
                        h.episode_title
                    )
                } else {
                    format!("Movie · {}", h.year)
                };
                SendHistoryCard {
                    key: h.key.clone(),
                    tmdb_id: h.id as i32,
                    media_type: h.media_type.as_str().to_string(),
                    title: h.title.clone(),
                    subtitle: subtitle.trim().to_string(),
                    when_label: format_relative_time_ms(h.last_watched_at, now_ms),
                    season: h.season.unwrap_or(1),
                    episode: h.episode.unwrap_or(1),
                    art,
                }
            })
            .collect();

        let rw_preview: Vec<SendMediaCard> = hist_entries
            .iter()
            .take(12)
            .map(|h| {
                let m = MediaItem {
                    id: h.id,
                    media_type: h.media_type,
                    title: h.title.clone(),
                    poster_path: h.poster_path.clone(),
                    backdrop_path: h.backdrop_path.clone(),
                    release_date: h.release_date.clone(),
                    year: h.year.clone(),
                    vote_average: h.vote_average,
                    ..MediaItem::default()
                };
                self.to_media_card(&m, &wl_keys)
            })
            .collect();

        let pending_count = self.storage.list_sync_ops(&owner).map(|v| v.len()).unwrap_or(0);
        let prefs = self.storage.get_preferences(&owner).unwrap_or_default();
        let sync_label = if !self.is_online {
            "Offline Mode"
        } else if pending_count > 0 {
            "Pending Sync"
        } else if self.user.is_some() {
            "Cloud Synced"
        } else {
            "Local Device"
        };

        let recent_searches = self.storage.get_recent_searches(&owner, 10).unwrap_or_default();
        let wl_len = wl_cards.len() as i32;

        self.post_ui(move |ui| {
            ui.set_watchlist_items(vec_to_model(wl_cards, SendMediaCard::into_slint));
            ui.set_watchlist_count(wl_len);
            ui.set_continue_watching_items(vec_to_model(cw_cards, SendContinueCard::into_slint));
            ui.set_history_items(vec_to_model(hist_cards, SendHistoryCard::into_slint));
            ui.set_recently_watched_preview(vec_to_model(rw_preview, SendMediaCard::into_slint));
            ui.set_pending_sync_count(pending_count as i32);
            ui.set_sync_status(SharedString::from(sync_label));
            ui.set_pref_region(SharedString::from(prefs.region));
            ui.set_pref_show_watch_providers(prefs.show_watch_providers);
            ui.set_pref_autoplay_next(prefs.autoplay_next_episode);
            ui.set_pref_biometric_lock(prefs.biometric_lock_enabled);
            let rs_slint: Vec<SharedString> = recent_searches.into_iter().map(SharedString::from).collect();
            ui.set_recent_searches(ModelRc::from(Rc::new(VecModel::from(rs_slint))));
        });
        self.refresh_downloads_ui();
    }

    fn refresh_downloads_ui(&self) {
        let owner = self.owner_key();
        let rows = self.storage.list_downloads(&owner).unwrap_or_default();
        let total_bytes: i64 = rows
            .iter()
            .filter(|r| r.status == "completed" || r.status == "downloading")
            .map(|r| r.bytes_downloaded.max(0))
            .sum();
        let watched_count = rows.iter().filter(|r| r.watched).count() as i32;
        let count = rows.len() as i32;
        let storage_label = format_bytes_label(total_bytes);

        let cards: Vec<SendDownloadCard> = rows
            .into_iter()
            .map(|d| {
                let poster = d
                    .poster_path
                    .as_deref()
                    .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_POSTER_SM));
                if poster.is_none() {
                    self.queue_image(
                        ImageSlotTarget::DownloadPoster(d.download_key.clone()),
                        d.poster_path.as_deref(),
                        IMAGE_SIZE_POSTER_SM,
                        200,
                    );
                }
                let subtitle = if d.media_type == MediaType::Tv {
                    if d.episode_title.is_empty() {
                        format!("S{} E{}", d.season, d.episode)
                    } else {
                        format!("S{} E{} - {}", d.season, d.episode, d.episode_title)
                    }
                } else {
                    String::new()
                };
                let sub_part = if d.subtitle_label.is_empty() {
                    "No subs".to_string()
                } else {
                    format!("Sub: {}", d.subtitle_label)
                };
                let meta_line = format!("{} - {} - {}", d.quality_label, d.audio_label, sub_part);
                let progress_pct = if d.total_bytes > 0 {
                    (d.bytes_downloaded as f32 / d.total_bytes as f32).clamp(0.0, 1.0)
                } else if d.status == "completed" {
                    1.0
                } else {
                    0.0
                };
                let size_label = if d.status == "downloading" && d.total_bytes > 0 {
                    format!(
                        "{} / {} ({}%)",
                        format_bytes_label(d.bytes_downloaded),
                        format_bytes_label(d.total_bytes),
                        (progress_pct * 100.0).round() as i32
                    )
                } else {
                    format_bytes_label(d.bytes_downloaded)
                };
                SendDownloadCard {
                    download_key: d.download_key,
                    tmdb_id: d.tmdb_id as i32,
                    media_type: d.media_type.as_str().to_string(),
                    title: d.title,
                    subtitle,
                    meta_line,
                    size_label,
                    progress_pct,
                    status: d.status,
                    error_message: d.error_message,
                    watched: d.watched,
                    season: d.season,
                    episode: d.episode,
                    poster,
                }
            })
            .collect();

        self.post_ui(move |ui| {
            ui.set_downloads_items(vec_to_model(cards, SendDownloadCard::into_slint));
            ui.set_downloads_count(count);
            ui.set_downloads_storage_label(SharedString::from(storage_label));
            ui.set_downloads_watched_count(watched_count);
        });
    }

    fn push_download_picker_ui(&self, loading: bool, error: &str, expected_token: u64) {
        if !self.overlay_guards.dl_picker.is_current(expected_token) {
            return;
        }
        let p = &self.dl_picker;
        let title = p.title.clone();
        let subtitle = if p.media_type == MediaType::Tv {
            if p.episode_title.is_empty() {
                format!("Season {} Episode {}", p.season, p.episode)
            } else {
                format!("S{} E{} - {}", p.season, p.episode, p.episode_title)
            }
        } else {
            String::new()
        };
        let err = error.to_string();

        let (qualities, dubs, subs) = if let Some(sd) = &p.stream_data {
            let qs: Vec<DownloadQualityOption> = sd
                .sources
                .iter()
                .enumerate()
                .map(|(i, s)| DownloadQualityOption {
                    index: i as i32,
                    label: SharedString::from(s.label.clone()),
                    selected: i == p.selected_source_idx,
                })
                .collect();
            let ds: Vec<StreamDubBadge> = sd
                .dubs
                .iter()
                .map(|d| StreamDubBadge {
                    subject_id: SharedString::from(d.subject_id.clone()),
                    detail_path: SharedString::from(d.detail_path.clone()),
                    label: SharedString::from(d.label.clone()),
                    selected: d.subject_id == sd.subject_id || (sd.subject_id.is_empty() && d.original),
                })
                .collect();
            let mut ss = vec![DownloadSubtitleOption {
                index: -1,
                label: SharedString::from("None"),
                selected: p.selected_subtitle_idx == -1,
            }];
            for (i, sub) in sd.subtitles.iter().enumerate() {
                ss.push(DownloadSubtitleOption {
                    index: i as i32,
                    label: SharedString::from(sub.label.clone()),
                    selected: p.selected_subtitle_idx == i as i32,
                });
            }
            (qs, ds, ss)
        } else {
            (Vec::new(), Vec::new(), Vec::new())
        };

        let open = p.open;
        let guards = self.overlay_guards.clone();
        self.post_ui(move |ui| {
            if !guards.dl_picker.is_current(expected_token) {
                return;
            }
            ui.set_download_picker_open(open);
            ui.set_download_picker_loading(loading);
            ui.set_download_picker_title(SharedString::from(title));
            ui.set_download_picker_subtitle(SharedString::from(subtitle));
            ui.set_download_picker_error(SharedString::from(err));
            ui.set_download_picker_qualities(ModelRc::from(Rc::new(VecModel::from(qualities))));
            ui.set_download_picker_dubs(ModelRc::from(Rc::new(VecModel::from(dubs))));
            ui.set_download_picker_subtitles(ModelRc::from(Rc::new(VecModel::from(subs))));
        });
    }

    fn push_auth_user_ui(&self) {
        let user_opt = self.user.clone();
        let bio_avail = self.biometric_available;
        let avatar_url = user_opt
            .as_ref()
            .and_then(|u| u.avatar_url.as_deref())
            .filter(|url| url.starts_with("https://"))
            .map(|url| url.to_string());
        let cached_avatar = avatar_url
            .as_deref()
            .and_then(|u| self.image_loader.get_cached_decoded_url(u));
        if let Some(ref url) = avatar_url
            && cached_avatar.is_none()
        {
            let _ = self.img_tx.send((
                ImageSlotTarget::UserAvatar(url.clone()),
                url.clone(),
                "__url__".to_string(),
                256,
            ));
        }
        self.post_ui(move |ui| {
            ui.set_biometric_hardware_supported(bio_avail);
            if let Some(u) = user_opt {
                let initials: String = u
                    .display_name
                    .split_whitespace()
                    .filter_map(|w| w.chars().next())
                    .take(2)
                    .collect::<String>()
                    .to_uppercase();
                let final_initials = if initials.is_empty() {
                    "CN".to_string()
                } else {
                    initials
                };
                ui.set_user_signed_in(true);
                ui.set_user_initials(SharedString::from(final_initials));
                ui.set_user_avatar_url(SharedString::from(avatar_url.unwrap_or_default()));
                if let Some(ref dec) = cached_avatar {
                    ui.set_user_avatar_img(to_slint_image(dec));
                    ui.set_user_has_avatar(true);
                } else {
                    ui.set_user_has_avatar(false);
                }
                ui.set_user_display_name(SharedString::from(u.display_name));
                ui.set_user_identifier(SharedString::from(
                    u.email.unwrap_or(u.identifier),
                ));
                ui.set_user_auth_provider(SharedString::from(u.auth_provider));
                ui.set_user_email_verified(u.email_verified);
                ui.set_user_recovery_codes_remaining(u.recovery_codes_remaining as i32);
            } else {
                ui.set_user_signed_in(false);
                ui.set_user_initials(SharedString::from("CN"));
                ui.set_user_avatar_url(SharedString::from(""));
                ui.set_user_has_avatar(false);
                ui.set_user_display_name(SharedString::from("Guest"));
                ui.set_user_identifier(SharedString::from(""));
                ui.set_user_auth_provider(SharedString::from("local"));
                ui.set_user_email_verified(false);
                ui.set_user_recovery_codes_remaining(0);
            }
        });
    }

    fn refresh_catalog_ui(&mut self) {
        let rev = self.current_catalog_rev();
        self.refresh_home_catalog_ui();
        self.refresh_tab_grid_ui(&self.active_tab.clone());
        self.tab_tracker.mark_home_rendered(rev);
        self.tab_tracker.mark_tab_grid_rendered(&self.active_tab, rev);
        self.tab_tracker.mark_hero_rendered(&self.active_tab, rev);
    }

    fn refresh_home_catalog_ui(&self) {
        let wl = self.watchlist_key_set();
        let to_cards = |list: &[MediaItem]| -> Vec<SendMediaCard> {
            list.iter().take(20).map(|m| self.to_media_card(m, &wl)).collect()
        };

        let top_ten: Vec<SendTopTenCard> = self
            .catalog
            .trending_all
            .iter()
            .take(10)
            .enumerate()
            .map(|(i, m)| {
                let poster = m
                    .poster_path
                    .as_deref()
                    .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_POSTER_SM));
                if poster.is_none() {
                    self.queue_image(
                        ImageSlotTarget::TopTen(m.id, m.media_type),
                        m.poster_path.as_deref(),
                        IMAGE_SIZE_POSTER_SM,
                        240,
                    );
                }
                let poster_missing = m
                    .poster_path
                    .as_deref()
                    .is_none_or(|p| p.trim().is_empty());
                SendTopTenCard {
                    rank: (i + 1) as i32,
                    tmdb_id: m.id as i32,
                    media_type: m.media_type.as_str().to_string(),
                    title: m.title.clone(),
                    year: m.derived_year(),
                    rating: format!("{:.1}", m.vote_average),
                    badge: m.media_type.as_str().to_string(),
                    poster,
                    poster_failed: poster_missing,
                }
            })
            .collect();

        let popular = if self.popular_segment == "tv" {
            to_cards(&self.catalog.popular_tv)
        } else {
            to_cards(&self.catalog.popular_movies)
        };
        let top_rated = if self.top_rated_segment == "tv" {
            to_cards(&self.catalog.top_rated_tv)
        } else {
            to_cards(&self.catalog.top_rated_movies)
        };
        let upcoming = to_cards(&self.catalog.upcoming);
        let genre_items = match self.active_genre_key.as_str() {
            "sciFiMovies" => to_cards(&self.catalog.sci_fi),
            "thrillerMovies" => to_cards(&self.catalog.thriller),
            "comedyMovies" => to_cards(&self.catalog.comedy),
            _ => to_cards(&self.catalog.action),
        };
        let tr_movies = to_cards(&self.catalog.trending_movies);
        let tr_tv = to_cards(&self.catalog.trending_tv);
        let search_trending: Vec<SendMediaCard> = self
            .catalog
            .trending_all
            .iter()
            .take(16)
            .map(|m| self.to_media_card(m, &wl))
            .collect();

        let pop_seg = self.popular_segment.clone();
        let top_seg = self.top_rated_segment.clone();
        let g_key = self.active_genre_key.clone();

        self.post_ui(move |ui| {
            ui.set_top_ten_items(vec_to_model(top_ten, SendTopTenCard::into_slint));
            ui.set_popular_segment(SharedString::from(pop_seg));
            ui.set_popular_items(vec_to_model(popular, SendMediaCard::into_slint));
            ui.set_top_rated_segment(SharedString::from(top_seg));
            ui.set_top_rated_items(vec_to_model(top_rated, SendMediaCard::into_slint));
            ui.set_upcoming_items(vec_to_model(upcoming, SendMediaCard::into_slint));
            ui.set_active_genre_key(SharedString::from(g_key));
            ui.set_genre_explorer_items(vec_to_model(genre_items, SendMediaCard::into_slint));
            ui.set_trending_movies_items(vec_to_model(tr_movies, SendMediaCard::into_slint));
            ui.set_trending_tv_items(vec_to_model(tr_tv, SendMediaCard::into_slint));
            ui.set_search_trending_suggestions(vec_to_model(search_trending, SendMediaCard::into_slint));
        });
    }

    fn refresh_tab_grid_ui(&self, tab: &str) {
        let wl = self.watchlist_key_set();
        let to_cards = |list: &[MediaItem]| -> Vec<SendMediaCard> {
            list.iter().take(20).map(|m| self.to_media_card(m, &wl)).collect()
        };
        let (tab_heading, tab_p, tab_s) = match tab {
            "movies" => (
                "Popular Movies",
                to_cards(&self.catalog.popular_movies),
                to_cards(&self.catalog.top_rated_movies),
            ),
            "tv" => (
                "Popular TV Shows",
                to_cards(&self.catalog.popular_tv),
                to_cards(&self.catalog.top_rated_tv),
            ),
            "kdrama" => (
                "Korean Dramas",
                to_cards(&self.catalog.kdrama),
                to_cards(&self.catalog.trending_tv),
            ),
            "anime" => (
                "Anime Series",
                to_cards(&self.catalog.anime),
                to_cards(&self.catalog.top_rated_tv),
            ),
            "trending" => (
                "Trending Now",
                to_cards(&self.catalog.trending_all),
                to_cards(&self.catalog.upcoming),
            ),
            _ => return,
        };

        self.post_ui(move |ui| {
            ui.set_tab_heading(SharedString::from(tab_heading));
            ui.set_tab_primary_items(vec_to_model(tab_p, SendMediaCard::into_slint));
            ui.set_tab_secondary_items(vec_to_model(tab_s, SendMediaCard::into_slint));
        });
    }

    fn push_notifications_ui(&mut self) {
        let owner = self.owner_key();
        let read_ids: HashSet<String> = self
            .storage
            .get_read_notifications(&owner)
            .unwrap_or_default()
            .into_iter()
            .collect();

        let mut list = Vec::new();
        for item in self.catalog.upcoming.iter().take(4) {
            let id = format!("upcoming-{}", item.id);
            let unread = !read_ids.contains(&id);
            list.push(NotificationItem {
                id,
                title: format!("Coming Soon: {}", item.title),
                subtitle: if item.release_date.is_empty() {
                    "Upcoming release".into()
                } else {
                    format!("Releasing {}", item.release_date)
                },
                media_type: item.media_type,
                tmdb_id: item.id,
                poster_path: item.poster_path.clone(),
                is_unread: unread,
            });
        }
        for item in self.catalog.trending_all.iter().take(4) {
            let id = format!("trending-{}-{}", item.media_type.as_str(), item.id);
            let unread = !read_ids.contains(&id);
            list.push(NotificationItem {
                id,
                title: format!("Trending: {}", item.title),
                subtitle: "Popular on CINOVA today".into(),
                media_type: item.media_type,
                tmdb_id: item.id,
                poster_path: item.poster_path.clone(),
                is_unread: unread,
            });
        }
        self.last_notifications = list.clone();
        let unread_count = list.iter().filter(|n| n.is_unread).count() as i32;

        let ui_list: Vec<SendNotificationCard> = list
            .into_iter()
            .map(|n| {
                let poster = n
                    .poster_path
                    .as_deref()
                    .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_POSTER_SM));
                if poster.is_none() {
                    self.queue_image(
                        ImageSlotTarget::NotificationPoster(n.id.clone()),
                        n.poster_path.as_deref(),
                        IMAGE_SIZE_POSTER_SM,
                        160,
                    );
                }
                SendNotificationCard {
                    id: n.id,
                    title: n.title,
                    subtitle: n.subtitle,
                    tmdb_id: n.tmdb_id as i32,
                    media_type: n.media_type.as_str().to_string(),
                    is_unread: n.is_unread,
                    poster,
                }
            })
            .collect();

        self.post_ui(move |ui| {
            ui.set_unread_notif_count(unread_count);
            ui.set_notifications_items(vec_to_model(ui_list, SendNotificationCard::into_slint));
        });
    }

    async fn load_initial_data(&mut self) {
        self.post_ui(|ui| {
            ui.set_catalog_loading(true);
            ui.set_catalog_error(SharedString::from(""));
        });

        self.firebase_cfg = auth::fetch_auth_config(&self.client).await;

        if self.client.get_session_cookie().is_some()
            && let Ok(me) = auth::fetch_auth_me(&self.client).await
            && me.authenticated
            && let Some(u) = me.user
        {
            self.user = Some(u.clone());
            if let Ok(raw) = serde_json::to_string(&u) {
                platform::vault_save(VAULT_USER_KEY, &raw);
            }
            let owner = self.owner_key();
            let _ = library_sync::flush_pending_sync_ops(&self.client, &self.storage, &owner).await;
            let _ = library_sync::pull_remote_state_into_storage(&self.client, &self.storage, &owner).await;
        }
        self.push_auth_user_ui();
        self.refresh_user_library_ui();

        let repo = Some(&self.storage);
        let (tr_all, tr_m, tr_tv, pop_m, pop_tv, top_m, top_tv, upc, act, gmaps) = tokio::join!(
            tmdb::get_trending_all(&self.client, repo),
            tmdb::get_trending_movies(&self.client, repo),
            tmdb::get_trending_tv(&self.client, repo),
            tmdb::get_popular_movies(&self.client, repo),
            tmdb::get_popular_tv(&self.client, repo),
            tmdb::get_top_rated_movies(&self.client, repo),
            tmdb::get_top_rated_tv(&self.client, repo),
            tmdb::get_upcoming_movies(&self.client, repo),
            tmdb::discover_titles(&self.client, repo, MediaType::Movie, &[("with_genres", "28")]),
            tmdb::get_genre_maps(&self.client, repo),
        );

        let mut had_error = None;
        match tr_all {
            Ok(v) => self.catalog.trending_all = v,
            Err(e) => {
                if self.handle_if_update_required(&e) {
                    self.post_ui(|ui| ui.set_catalog_loading(false));
                    return;
                }
                had_error = Some(e.to_string());
            }
        }
        match tr_m {
            Ok(v) => self.catalog.trending_movies = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match tr_tv {
            Ok(v) => self.catalog.trending_tv = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match pop_m {
            Ok(v) => self.catalog.popular_movies = v,
            Err(e) => {
                if self.handle_if_update_required(&e) {
                    self.post_ui(|ui| ui.set_catalog_loading(false));
                    return;
                }
                if had_error.is_none() {
                    had_error = Some(e.to_string());
                }
            }
        }
        match pop_tv {
            Ok(v) => self.catalog.popular_tv = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match top_m {
            Ok(v) => self.catalog.top_rated_movies = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match top_tv {
            Ok(v) => self.catalog.top_rated_tv = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match upc {
            Ok(v) => self.catalog.upcoming = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        match act {
            Ok(v) => self.catalog.action = v,
            Err(e) if self.handle_if_update_required(&e) => {
                self.post_ui(|ui| ui.set_catalog_loading(false));
                return;
            }
            Err(_) => {}
        }
        if let Ok(gm) = gmaps {
            self.catalog.movie_genres = gm.movie;
            self.catalog.tv_genres = gm.tv;
        }

        self.mark_catalog_dirty();
        self.rebuild_hero_slides();
        self.refresh_catalog_ui();
        self.push_notifications_ui();

        let err_str = if self.catalog.trending_all.is_empty() && self.catalog.popular_movies.is_empty() {
            had_error.unwrap_or_else(|| "Unable to load catalog. Check connection and retry.".into())
        } else {
            String::new()
        };

        self.post_ui(move |ui| {
            ui.set_catalog_loading(false);
            ui.set_catalog_error(SharedString::from(err_str));
        });
    }

    async fn load_tab_if_needed(&mut self, tab: &str) {
        let mut fetched_new = false;
        let repo = Some(&self.storage);
        match tab {
            "kdrama" if self.catalog.kdrama.is_empty() => {
                if let Ok(v) = tmdb::get_korean_dramas(&self.client, repo).await {
                    self.catalog.kdrama = v;
                    fetched_new = true;
                }
            }
            "anime" if self.catalog.anime.is_empty() => {
                if let Ok(v) = tmdb::get_anime_series(&self.client, repo).await {
                    self.catalog.anime = v;
                    fetched_new = true;
                }
            }
            _ => {}
        }
        if fetched_new {
            self.mark_catalog_dirty();
        }
        let rev = self.current_catalog_rev();
        let plan = self.tab_tracker.plan_for_tab(tab, rev);
        if plan.rebuild_hero {
            self.rebuild_hero_slides();
            self.tab_tracker.mark_hero_rendered(tab, rev);
        }
        if plan.rebuild_home {
            self.refresh_home_catalog_ui();
            self.tab_tracker.mark_home_rendered(rev);
        }
        if plan.rebuild_tab_grid {
            self.refresh_tab_grid_ui(tab);
            self.tab_tracker.mark_tab_grid_rendered(tab, rev);
        }
    }

    fn details_has_saved_resume(&self, owner: &str, media_type: MediaType, id: i64, season: i32) -> bool {
        let target_ep = if media_type == MediaType::Tv {
            self.storage
                .get_continue_watching(owner, 24)
                .unwrap_or_default()
                .into_iter()
                .find(|cw| cw.id == id && cw.media_type == MediaType::Tv)
                .filter(|cw| cw.season.unwrap_or(1) == season)
                .and_then(|cw| cw.episode)
                .unwrap_or(1)
        } else {
            1
        };
        let prog_key = progress_entry_key(media_type, id, Some(season), Some(target_ep));
        self.storage
            .get_progress_for_key(owner, &prog_key)
            .ok()
            .flatten()
            .is_some_and(|p| !p.completed && p.current_time > 5.0)
    }

    fn open_details_flow(&mut self, media_type: MediaType, id: i64, details_token: u64) {
        if !self.overlay_guards.details.is_current(details_token) {
            return;
        }
        // Cancel any in-flight TMDB/season/stream lookups immediately so B never waits for A.
        self.details_tasks.cancel_all();

        let owner = self.owner_key();
        let wl = self.watchlist_key_set();
        let key_str = format!("{}-{id}", media_type.as_str());
        let seed_item = self.catalog.find_item(media_type, id);
        let init_title = seed_item.as_ref().map(|m| m.title.clone()).unwrap_or_else(|| "Loading...".into());
        let init_overview = seed_item.as_ref().map(|m| m.overview.clone()).unwrap_or_default();

        self.active_details = None;
        self.active_stream_data = None;
        self.active_season = 1;
        self.active_episodes.clear();
        if self.overlay_guards.dl_picker.current_if_open().is_none() {
            self.dl_picker.open = false;
            self.dl_picker.stream_data = None;
        }

        let in_list_init = wl.contains(&key_str);
        let has_resume_init = self.details_has_saved_resume(&owner, media_type, id, 1);
        let guards_open = self.overlay_guards.clone();
        self.post_ui(move |ui| {
            if !guards_open.details.is_current(details_token) {
                return;
            }
            ui.set_download_picker_open(false);
            ui.set_person_open(false);
            ui.set_details_open(true);
            ui.set_details_loading(true);
            ui.set_details_tmdb_id(id as i32);
            ui.set_details_media_type(SharedString::from(media_type.as_str()));
            ui.set_details_title(SharedString::from(init_title));
            ui.set_details_overview(SharedString::from(init_overview));
            ui.set_details_in_list(in_list_init);
            ui.set_details_has_resume(has_resume_init);
            ui.set_details_stream_loading(true);
            ui.set_details_stream_ready(false);
            ui.set_details_stream_status(SharedString::from("Resolving Server 1 direct stream..."));
            ui.set_details_stream_qualities(SharedString::from(""));
            ui.set_details_dubs(ModelRc::from(Rc::new(VecModel::<StreamDubBadge>::default())));
            ui.set_details_seasons(ModelRc::from(Rc::new(VecModel::<SeasonTab>::default())));
            ui.set_details_episodes(ModelRc::from(Rc::new(VecModel::<EpisodeCard>::default())));
            ui.set_details_cast(ModelRc::from(Rc::new(VecModel::<CastCard>::default())));
            ui.set_details_watch_providers(ModelRc::from(Rc::new(VecModel::<WatchProviderBadge>::default())));
            ui.set_details_similar(ModelRc::from(Rc::new(VecModel::<MediaCardItem>::default())));
        });

        let client = self.client.clone();
        let storage = self.storage.clone();
        let guards = self.overlay_guards.clone();
        let tx = self.details_tx.clone();
        let handle = tokio::spawn(async move {
            let result = tmdb::get_title_details(&client, Some(&storage), media_type, id).await;
            if guards.details.is_current(details_token) {
                let _ = tx.send(DetailsAsyncEvent::Metadata {
                    token: details_token,
                    owner,
                    media_type,
                    id,
                    result: Box::new(result),
                });
            }
        });
        self.details_tasks.replace_metadata(handle.abort_handle());
    }

    fn spawn_details_episodes_load(&mut self, details_token: u64, tv_id: i64, season_number: i32) {
        let client = self.client.clone();
        let storage = self.storage.clone();
        let guards = self.overlay_guards.clone();
        let tx = self.details_tx.clone();
        let handle = tokio::spawn(async move {
            if let Ok(episodes) =
                tmdb::get_season_details(&client, Some(&storage), tv_id, season_number).await
                && guards.details.is_current(details_token)
            {
                let _ = tx.send(DetailsAsyncEvent::Episodes {
                    token: details_token,
                    episodes,
                });
            }
        });
        self.details_tasks.replace_episodes(handle.abort_handle());
    }

    fn spawn_details_stream_load(
        &mut self,
        details_token: u64,
        query: streams::StreamResolveQuery,
        clear_loading_on_err: bool,
    ) {
        let client = self.client.clone();
        let guards = self.overlay_guards.clone();
        let tx = self.details_tx.clone();
        let handle = tokio::spawn(async move {
            let result = streams::resolve_streaming_sources(&client, &query).await;
            if guards.details.is_current(details_token) {
                let _ = tx.send(DetailsAsyncEvent::Stream {
                    token: details_token,
                    clear_loading_on_err,
                    result: Box::new(result),
                });
            }
        });
        self.details_tasks.replace_stream(handle.abort_handle());
    }

    fn push_details_to_ui(&self, details: &TitleDetails, details_token: u64) {
        if !self.overlay_guards.details.is_current(details_token) {
            return;
        }
        let wl = self.watchlist_key_set();
        let prefs = self.storage.get_preferences(&self.owner_key()).unwrap_or_default();
        let bd_path = details.item.backdrop_path.as_deref().or(details.item.poster_path.as_deref());
        let bd_dec = bd_path.and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_BACKDROP_LG));
        if bd_dec.is_none() {
            self.queue_image(
                ImageSlotTarget::DetailsBackdrop(details.item.id, details.item.media_type),
                bd_path,
                IMAGE_SIZE_BACKDROP_LG,
                960,
            );
        }

        let runtime_label = details
            .runtime
            .map(|m| {
                if m >= 60 {
                    format!("{}h {}m", m / 60, m % 60)
                } else {
                    format!("{m}m")
                }
            })
            .unwrap_or_default();

        let genres_label = details
            .genres
            .iter()
            .map(|g| g.name.as_str())
            .collect::<Vec<_>>()
            .join(" · ");

        let cast_cards: Vec<SendCastCard> = details
            .cast
            .iter()
            .map(|c| {
                let profile = c
                    .profile_path
                    .as_deref()
                    .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_PROFILE));
                if profile.is_none() {
                    self.queue_image(
                        ImageSlotTarget::CastProfile(c.id),
                        c.profile_path.as_deref(),
                        IMAGE_SIZE_PROFILE,
                        200,
                    );
                }
                SendCastCard {
                    person_id: c.id as i32,
                    name: c.name.clone(),
                    character: c.character.clone(),
                    profile,
                }
            })
            .collect();

        let seasons_tabs: Vec<(i32, String)> = details
            .seasons
            .iter()
            .filter(|s| s.season_number > 0)
            .map(|s| {
                (
                    s.season_number,
                    if s.name.is_empty() {
                        format!("Season {}", s.season_number)
                    } else {
                        s.name.clone()
                    },
                )
            })
            .collect();

        let mut wp_badges: Vec<(String, String)> = Vec::new();
        let mut wp_link = String::new();
        let region = prefs.region.clone();
        if prefs.show_watch_providers
            && let Some(reg_data) = details
                .watch_providers_by_region
                .get(&region)
                .or_else(|| details.watch_providers_by_region.get("US"))
                .or_else(|| details.watch_providers_by_region.values().next())
        {
            wp_link = reg_data.link.clone().unwrap_or_default();
            for p in &reg_data.flatrate {
                wp_badges.push((p.provider_name.clone(), "Stream".to_string()));
            }
            for p in &reg_data.free {
                wp_badges.push((p.provider_name.clone(), "Free".to_string()));
            }
            for p in reg_data.rent.iter().take(3) {
                wp_badges.push((p.provider_name.clone(), "Rent".to_string()));
            }
        }

        let similar_cards: Vec<SendMediaCard> = details
            .recommendations
            .iter()
            .chain(details.similar.iter())
            .take(14)
            .map(|m| self.to_media_card(m, &wl))
            .collect();

        let trailer_url = details
            .official_trailer
            .as_ref()
            .filter(|v| v.site == "YouTube" && !v.key.is_empty())
            .map(|v| format!("https://www.youtube.com/watch?v={}", v.key))
            .unwrap_or_default();

        let rating = if details.item.vote_average > 0.1 {
            format!("{:.1}", details.item.vote_average)
        } else {
            String::new()
        };
        let year = details.item.derived_year();
        let cert = details.certification.clone().unwrap_or_default();
        let tagline = details.tagline.clone();
        let title = details.item.title.clone();
        let overview = details.item.overview.clone();
        let in_list = wl.contains(&details.item.item_key());
        let act_s = self.active_season;
        let guards_det = self.overlay_guards.clone();

        self.post_ui(move |ui| {
            if !guards_det.details.is_current(details_token) {
                return;
            }
            ui.set_details_loading(false);
            ui.set_details_title(SharedString::from(title));
            ui.set_details_tagline(SharedString::from(tagline));
            ui.set_details_year(SharedString::from(year));
            ui.set_details_runtime(SharedString::from(runtime_label));
            ui.set_details_certification(SharedString::from(cert));
            ui.set_details_rating(SharedString::from(rating));
            ui.set_details_genres(SharedString::from(genres_label));
            ui.set_details_overview(SharedString::from(overview));
            ui.set_details_in_list(in_list);
            let has_backdrop = bd_dec.is_some();
            ui.set_details_has_backdrop(has_backdrop);
            if let Some(d) = bd_dec {
                ui.set_details_backdrop_img(to_slint_image(&d));
            }
            ui.set_details_has_trailer(!trailer_url.is_empty());
            ui.set_details_trailer_url(SharedString::from(trailer_url));
            ui.set_details_active_season(act_s);
            let st_model = seasons_tabs
                .into_iter()
                .map(|(num, name)| SeasonTab {
                    season_number: num,
                    name: SharedString::from(name),
                })
                .collect::<Vec<_>>();
            ui.set_details_seasons(ModelRc::from(Rc::new(VecModel::from(st_model))));
            ui.set_details_cast(vec_to_model(cast_cards, SendCastCard::into_slint));
            ui.set_details_watch_region(SharedString::from(region));
            ui.set_details_watch_link(SharedString::from(wp_link));
            let wp_model = wp_badges
                .into_iter()
                .map(|(name, kind)| WatchProviderBadge {
                    name: SharedString::from(name),
                    kind: SharedString::from(kind),
                    logo_img: Default::default(),
                    has_logo: false,
                })
                .collect::<Vec<_>>();
            ui.set_details_watch_providers(ModelRc::from(Rc::new(VecModel::from(wp_model))));
            ui.set_details_similar(vec_to_model(similar_cards, SendMediaCard::into_slint));
        });
    }

    fn push_episodes_to_ui(&self, details_token: u64) {
        if !self.overlay_guards.details.is_current(details_token) {
            return;
        }
        let Some(ref details) = self.active_details else {
            return;
        };
        let owner = self.owner_key();
        let all_progress = self.storage.get_all_progress(&owner).unwrap_or_default();
        let prog_map: HashMap<String, PlaybackProgressEntry> =
            all_progress.into_iter().map(|p| (p.key.clone(), p)).collect();

        let season_num = self.active_season;
        let ep_cards: Vec<SendEpisodeCard> = self
            .active_episodes
            .iter()
            .map(|ep| {
                let k = progress_entry_key(
                    MediaType::Tv,
                    details.item.id,
                    Some(season_num),
                    Some(ep.episode_number),
                );
                let saved = prog_map.get(&k);
                let pct = saved.map(|s| s.percent as f32 / 100.0).unwrap_or(0.0);
                let watched = saved.map(|s| s.completed).unwrap_or(false);
                let still = ep
                    .still_path
                    .as_deref()
                    .and_then(|p| self.image_loader.get_cached_decoded(p, IMAGE_SIZE_STILL));
                if still.is_none() {
                    self.queue_image(
                        ImageSlotTarget::EpisodeStill(season_num, ep.episode_number),
                        ep.still_path.as_deref(),
                        IMAGE_SIZE_STILL,
                        320,
                    );
                }
                SendEpisodeCard {
                    season: season_num,
                    episode: ep.episode_number,
                    name: if ep.name.is_empty() {
                        format!("Episode {}", ep.episode_number)
                    } else {
                        ep.name.clone()
                    },
                    overview: ep.overview.clone(),
                    air_date: ep.air_date.clone().unwrap_or_default(),
                    runtime_label: ep.runtime.map(|m| format!("{m}m")).unwrap_or_default(),
                    progress_pct: pct,
                    watched,
                    still,
                }
            })
            .collect();

        let has_resume = self.details_has_saved_resume(&owner, MediaType::Tv, details.item.id, season_num);
        let guards_ep = self.overlay_guards.clone();
        self.post_ui(move |ui| {
            if !guards_ep.details.is_current(details_token) {
                return;
            }
            ui.set_details_active_season(season_num);
            ui.set_details_has_resume(has_resume);
            ui.set_details_episodes(vec_to_model(ep_cards, SendEpisodeCard::into_slint));
        });
    }

    fn push_stream_status_to_ui(&self, sd: &ResolvedStreamData, details_token: u64) {
        if !self.overlay_guards.details.is_current(details_token) {
            return;
        }
        let ready = sd.authorized && !sd.sources.is_empty();
        let status_txt = if ready {
            format!(
                "Server 1 ({}) direct native MP4/HLS ready · {} subtitles.",
                sd.provider,
                sd.subtitles.len()
            )
        } else {
            sd.error.clone().or_else(|| sd.reason.clone()).unwrap_or_else(|| {
                "Server 1 direct stream unavailable for this selection. Use in-app embed servers (Servers 2–6) or official trailer below.".into()
            })
        };
        let qualities = sd
            .sources
            .iter()
            .map(|s| s.label.as_str())
            .collect::<Vec<_>>()
            .join(" · ");
        let dubs: Vec<(String, String, String, bool)> = sd
            .dubs
            .iter()
            .map(|d| {
                (
                    d.subject_id.clone(),
                    d.detail_path.clone(),
                    d.label.clone(),
                    d.subject_id == sd.subject_id || (sd.subject_id.is_empty() && d.original),
                )
            })
            .collect();

        let guards_st = self.overlay_guards.clone();
        self.post_ui(move |ui| {
            if !guards_st.details.is_current(details_token) {
                return;
            }
            ui.set_details_stream_loading(false);
            ui.set_details_stream_ready(ready);
            ui.set_details_stream_status(SharedString::from(status_txt));
            ui.set_details_stream_qualities(SharedString::from(qualities));
            let dub_models = dubs
                .into_iter()
                .map(|(sid, dp, label, selected)| StreamDubBadge {
                    subject_id: SharedString::from(sid),
                    detail_path: SharedString::from(dp),
                    label: SharedString::from(label),
                    selected,
                })
                .collect::<Vec<_>>();
            ui.set_details_dubs(ModelRc::from(Rc::new(VecModel::from(dub_models))));
        });
    }

    fn build_embed_player_payload(
        title: &str,
        subtitle: &str,
        providers: &[cinova_core::StreamProviderInfo],
    ) -> Option<String> {
        let embed_providers: Vec<serde_json::Value> = providers
            .iter()
            .filter_map(|p| {
                let url = p.url.as_deref()?.trim();
                if !url.starts_with("https://") {
                    return None;
                }
                Some(json!({
                    "name": p.name,
                    "url": url,
                }))
            })
            .collect();
        if embed_providers.is_empty() {
            return None;
        }
        Some(
            json!({
                "title": title,
                "subtitle": subtitle,
                "initialIndex": 0,
                "providers": embed_providers,
            })
            .to_string(),
        )
    }

    async fn launch_media3_for_title(&mut self, req: MediaLaunchRequest) {
        let MediaLaunchRequest {
            media_type,
            id,
            season,
            episode,
            subject_id,
            detail_path,
            required_details_token,
        } = req;
        if let Some(t) = required_details_token
            && !self.overlay_guards.details.is_current(t)
        {
            return;
        }
        let owner = self.owner_key();
        let prefs = self.storage.get_preferences(&owner).unwrap_or_default();
        let details = if let Some(ref d) = self.active_details
            && d.item.id == id
            && d.item.media_type == media_type
        {
            Some(d.clone())
        } else {
            tmdb::get_title_details(&self.client, Some(&self.storage), media_type, id)
                .await
                .ok()
                .flatten()
        };
        if let Some(t) = required_details_token
            && !self.overlay_guards.details.is_current(t)
        {
            return;
        }

        let mut episode_title = String::new();
        let mut still_path = String::new();
        if media_type == MediaType::Tv {
            let eps = if !self.active_episodes.is_empty() && self.active_season == season {
                self.active_episodes.clone()
            } else {
                tmdb::get_season_details(&self.client, Some(&self.storage), id, season)
                    .await
                    .unwrap_or_default()
            };
            if let Some(t) = required_details_token
                && !self.overlay_guards.details.is_current(t)
            {
                return;
            }
            if let Some(ep) = eps.iter().find(|e| e.episode_number == episode) {
                episode_title = ep.name.clone();
                still_path = ep.still_path.clone().unwrap_or_default();
            }
        }

        let stream_data = match &self.active_stream_data {
            Some(sd)
                if sd.id == id
                    && sd.authorized
                    && !sd.sources.is_empty()
                    && subject_id.is_none()
                    && (media_type == MediaType::Movie || (self.active_season == season && episode == 1)) =>
            {
                sd.clone()
            }
            _ => {
                streams::resolve_streaming_sources(
                    &self.client,
                    &streams::StreamResolveQuery {
                        media_type,
                        id,
                        season: if media_type == MediaType::Tv { Some(season) } else { None },
                        episode: if media_type == MediaType::Tv { Some(episode) } else { None },
                        subject_id,
                        detail_path,
                        start_at: None,
                        force_refresh: false,
                    },
                )
                .await
                .unwrap_or_default()
            }
        };

        if let Some(t) = required_details_token
            && !self.overlay_guards.details.is_current(t)
        {
            return;
        }

        let prog_key = progress_entry_key(media_type, id, Some(season), Some(episode));
        let saved_resume = self
            .storage
            .get_progress_for_key(&owner, &prog_key)
            .ok()
            .flatten()
            .filter(|p| !p.completed && p.current_time > 5.0)
            .map(|p| p.current_time)
            .unwrap_or(0.0);

        let item_meta = details.as_ref().map(|d| d.item.clone()).or_else(|| self.catalog.find_item(media_type, id));
        let trailer_url = details
            .as_ref()
            .and_then(|d| d.official_trailer.as_ref())
            .filter(|v| v.site == "YouTube" && !v.key.is_empty())
            .map(|v| format!("https://www.youtube.com/watch?v={}", v.key))
            .unwrap_or_default();

        if stream_data.sources.is_empty() {
            let title_str = item_meta
                .as_ref()
                .map(|m| m.title.clone())
                .unwrap_or_else(|| "CINOVA".into());
            let subtitle_str = if media_type == MediaType::Tv {
                if episode_title.is_empty() {
                    format!("S{} E{}", season, episode)
                } else {
                    format!("S{} E{} - {}", season, episode, episode_title)
                }
            } else {
                String::new()
            };
            if let Some(payload) = Self::build_embed_player_payload(
                &title_str,
                &subtitle_str,
                &stream_data.providers,
            ) {
                platform::launch_embed_player(&payload);
                return;
            }
            if !trailer_url.is_empty() {
                platform::open_browser_url(&trailer_url);
                return;
            }
        }

        let payload = NativePlayerPayload {
            media_type: media_type.as_str().to_string(),
            tmdb_id: id,
            season,
            episode,
            title: item_meta.as_ref().map(|m| m.title.clone()).unwrap_or_else(|| "CINOVA".into()),
            episode_title,
            episode_heading: format!("S{season} E{episode}"),
            poster_path: item_meta.as_ref().and_then(|m| m.poster_path.clone()).unwrap_or_default(),
            backdrop_path: item_meta.as_ref().and_then(|m| m.backdrop_path.clone()).unwrap_or_default(),
            still_path,
            release_date: item_meta.as_ref().map(|m| m.release_date.clone()).unwrap_or_default(),
            vote_average: item_meta.as_ref().map(|m| m.vote_average).unwrap_or(0.0),
            resume_seconds: saved_resume,
            autoplay_next_episode: prefs.autoplay_next_episode,
            subject_id: stream_data.subject_id,
            trailer_url,
            session_cookie: self.client.get_session_cookie().unwrap_or_default(),
            preserve_position: false,
            is_preloaded_next: false,
            error: stream_data.error.unwrap_or_default(),
            sources: stream_data.sources,
            subtitles: stream_data.subtitles,
            dubs: stream_data.dubs,
        };

        if let Ok(json_str) = serde_json::to_string(&payload) {
            platform::launch_native_player(&json_str);
        }
    }

    async fn after_authenticated(&mut self, user: UserProfile, recovery_codes: Vec<String>) {
        let guest_wl = self.storage.get_watchlist("guest").unwrap_or_default();
        let guest_prog = self.storage.get_all_progress("guest").unwrap_or_default();
        let guest_hist = self.storage.get_history("guest", 30).unwrap_or_default();
        let guest_prefs = self.storage.get_preferences("guest").unwrap_or_default();

        if let Some(tok) = self.client.get_session_cookie() {
            platform::vault_save(VAULT_SESSION_KEY, &tok);
        }
        if let Ok(raw_user) = serde_json::to_string(&user) {
            platform::vault_save(VAULT_USER_KEY, &raw_user);
        }

        self.user = Some(user);
        let owner = self.owner_key();
        if !guest_wl.is_empty() || !guest_prog.is_empty() || !guest_hist.is_empty() {
            let _ = library_sync::push_sync_batch(
                &self.client,
                &guest_wl,
                &guest_prog,
                &guest_hist,
                &guest_prefs,
            )
            .await;
        }
        let _ = library_sync::pull_remote_state_into_storage(&self.client, &self.storage, &owner).await;
        self.push_auth_user_ui();
        self.refresh_user_library_ui();
        self.refresh_catalog_ui();

        let has_codes = !recovery_codes.is_empty();
        self.last_auth_codes = recovery_codes.clone();
        let slint_codes: Vec<SharedString> = recovery_codes.into_iter().map(SharedString::from).collect();
        self.post_ui(move |ui| {
            ui.set_auth_busy(false);
            ui.set_auth_error(SharedString::from(""));
            if has_codes {
                ui.set_auth_recovery_codes(ModelRc::from(Rc::new(VecModel::from(slint_codes))));
            } else {
                ui.set_auth_open(false);
            }
        });
    }
}

async fn controller_loop(
    ui_weak: Weak<MainWindow>,
    cmd_tx: UnboundedSender<UiCommand>,
    mut cmd_rx: UnboundedReceiver<UiCommand>,
    mut platform_rx: UnboundedReceiver<PlatformEvent>,
    overlay_guards: OverlayGuards,
) {
    let env_paths = platform::get_env_paths();
    let db_path = env_paths.files_dir.join("cinova_native.db");
    let img_dir = env_paths.cache_dir.join("images");
    let downloads_dir = env_paths.files_dir.join("downloads");

    let storage = StorageRepo::open_path(&db_path)
        .unwrap_or_else(|_| StorageRepo::open_in_memory().expect("SQLite in-memory fallback"));
    let client = CinovaClient::new(None).expect("Failed to create HTTP client");
    if let Some(saved_cookie) = platform::vault_load(VAULT_SESSION_KEY) {
        client.set_session_cookie(Some(saved_cookie));
    }
    let cached_user = platform::vault_load(VAULT_USER_KEY)
        .and_then(|raw| serde_json::from_str::<UserProfile>(&raw).ok());

    let image_loader = ImageLoader::new(client.clone(), Some(img_dir));
    let (img_tx, mut img_rx) = unbounded_channel::<(ImageSlotTarget, String, String, u32)>();
    let (details_tx, mut details_rx) = unbounded_channel::<DetailsAsyncEvent>();

    let img_loader_bg = image_loader.clone();
    let ui_weak_img = ui_weak.clone();
    tokio::spawn(async move {
        // Deduplicate concurrent image requests by (size, path) while delivering to all waiting UI slots
        type PendingImageSubs =
            std::sync::Arc<tokio::sync::Mutex<HashMap<(String, String), Vec<ImageSlotTarget>>>>;
        let pending_subs: PendingImageSubs =
            std::sync::Arc::new(tokio::sync::Mutex::new(HashMap::new()));

        while let Some((target, path, size, max_dim)) = img_rx.recv().await {
            let key = (size.clone(), path.clone());
            let should_spawn = {
                let mut map = pending_subs.lock().await;
                let entry = map.entry(key.clone()).or_default();
                let first = entry.is_empty();
                entry.push(target);
                first
            };
            if should_spawn {
                let loader = img_loader_bg.clone();
                let weak = ui_weak_img.clone();
                let subs_ref = pending_subs.clone();
                tokio::spawn(async move {
                    let decoded_opt = if size == "__url__" {
                        loader.fetch_and_decode_url(&path, max_dim).await
                    } else {
                        loader.fetch_and_decode(&path, &size, max_dim).await
                    };
                    let targets = {
                        let mut map = subs_ref.lock().await;
                        map.remove(&key).unwrap_or_default()
                    };
                    if let Some(decoded) = decoded_opt
                        && !targets.is_empty()
                    {
                        let batch = targets.into_iter().map(|t| (t, decoded.clone())).collect();
                        apply_decoded_images_batch_to_ui(&weak, batch);
                    } else if !targets.is_empty() {
                        apply_failed_images_batch_to_ui(&weak, targets);
                    }
                });
            }
        }
    });

    let bio_avail = platform::is_biometric_available();
    let mut state = AppState {
        ui_weak: ui_weak.clone(),
        client,
        storage,
        image_loader,
        firebase_cfg: Default::default(),
        user: cached_user,
        is_online: env_paths.initial_online,
        biometric_purpose: BiometricPurpose::None,
        biometric_available: bio_avail,
        catalog: CatalogCache::default(),
        catalog_rev: AtomicU64::new(0),
        tab_tracker: TabRefreshTracker::default(),
        active_tab: "home".into(),
        popular_segment: "movies".into(),
        top_rated_segment: "movies".into(),
        active_genre_key: "actionMovies".into(),
        hero_slides: Vec::new(),
        hero_index: 0,
        active_details: None,
        active_stream_data: None,
        active_season: 1,
        active_episodes: Vec::new(),
        active_person_id: None,
        search_query: String::new(),
        search_results: Vec::new(),
        search_people: Vec::new(),
        last_auth_codes: Vec::new(),
        last_sec_codes: Vec::new(),
        last_notifications: Vec::new(),
        last_progress_remote_sync: HashMap::new(),
        overlay_guards,
        details_tasks: DetailsTaskSlots::default(),
        details_tx,
        downloads_dir,
        dl_picker: DownloadPickerState::default(),
        active_downloads_cancel: HashMap::new(),
        update_required: false,
        cmd_tx,
        img_tx,
    };

    let (top_dp, bot_dp) = platform::current_safe_insets();
    state.post_ui(move |ui| {
        ui.set_safe_top(top_dp);
        ui.set_safe_bottom(bot_dp);
        ui.set_app_version_name(SharedString::from(APP_VERSION_NAME));
        ui.set_app_version_code(APP_VERSION_CODE as i32);
    });
    if let Some(gate) = app_update::load_persisted_update_gate(&state.storage, APP_VERSION_CODE) {
        state.update_required = true;
        let msg = gate.message;
        state.post_ui(move |ui| {
            ui.set_update_required_message(SharedString::from(msg));
            ui.set_update_required(true);
        });
    }

    let mut search_debounce_deadline: Option<Instant> = None;

    loop {
        tokio::select! {
            Some(cmd) = cmd_rx.recv() => {
                handle_ui_command(&mut state, cmd, &mut search_debounce_deadline).await;
            }
            Some(dev) = details_rx.recv() => {
                handle_details_async_event(&mut state, dev);
            }
            Some(pev) = platform_rx.recv() => {
                handle_platform_event(&mut state, pev).await;
            }
            _ = async {
                if let Some(dl) = search_debounce_deadline {
                    tokio::time::sleep_until(tokio::time::Instant::from_std(dl)).await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {
                search_debounce_deadline = None;
                execute_search(&mut state, false).await;
            }
        }
    }
}

fn handle_details_async_event(state: &mut AppState, event: DetailsAsyncEvent) {
    match event {
        DetailsAsyncEvent::Metadata {
            token,
            owner,
            media_type,
            id,
            result,
        } => {
            if !should_apply_details_event(&state.overlay_guards, token) {
                return;
            }
            state.details_tasks.metadata = None;
            match *result {
                Ok(Some(details)) => {
                    let initial_season = if media_type == MediaType::Tv {
                        state
                            .storage
                            .get_continue_watching(&owner, 24)
                            .unwrap_or_default()
                            .into_iter()
                            .find(|cw| cw.id == id && cw.media_type == MediaType::Tv)
                            .and_then(|cw| cw.season)
                            .unwrap_or_else(|| {
                                details
                                    .seasons
                                    .iter()
                                    .find(|s| s.season_number > 0)
                                    .map(|s| s.season_number)
                                    .unwrap_or(1)
                            })
                    } else {
                        1
                    };
                    state.active_details = Some(details.clone());
                    state.active_season = initial_season;
                    state.push_details_to_ui(&details, token);

                    if media_type == MediaType::Tv {
                        state.spawn_details_episodes_load(token, id, initial_season);
                    }
                    let stream_q = streams::StreamResolveQuery {
                        media_type,
                        id,
                        season: if media_type == MediaType::Tv {
                            Some(initial_season)
                        } else {
                            None
                        },
                        episode: if media_type == MediaType::Tv {
                            Some(1)
                        } else {
                            None
                        },
                        subject_id: None,
                        detail_path: None,
                        start_at: None,
                        force_refresh: false,
                    };
                    state.spawn_details_stream_load(token, stream_q, false);
                }
                _ => {
                    let guards_err = state.overlay_guards.clone();
                    state.post_ui(move |ui| {
                        if !guards_err.details.is_current(token) {
                            return;
                        }
                        ui.set_details_loading(false);
                        ui.set_details_stream_loading(false);
                        ui.set_details_stream_status(SharedString::from(
                            "Failed to load title metadata from TMDB.",
                        ));
                    });
                }
            }
        }
        DetailsAsyncEvent::Episodes { token, episodes } => {
            if !should_apply_details_event(&state.overlay_guards, token) {
                return;
            }
            state.details_tasks.episodes = None;
            state.active_episodes = episodes;
            state.push_episodes_to_ui(token);
        }
        DetailsAsyncEvent::Stream {
            token,
            clear_loading_on_err,
            result,
        } => {
            if !should_apply_details_event(&state.overlay_guards, token) {
                return;
            }
            state.details_tasks.stream = None;
            match *result {
                Ok(sd) => {
                    state.active_stream_data = Some(sd.clone());
                    state.push_stream_status_to_ui(&sd, token);
                }
                Err(e) => {
                    state.handle_if_update_required(&e);
                    if clear_loading_on_err {
                        let guards = state.overlay_guards.clone();
                        state.post_ui(move |ui| {
                            if guards.details.is_current(token) {
                                ui.set_details_stream_loading(false);
                            }
                        });
                    }
                }
            }
        }
    }
}

async fn handle_ui_command(
    state: &mut AppState,
    cmd: UiCommand,
    search_debounce_deadline: &mut Option<Instant>,
) {
    match cmd {
        UiCommand::Boot => {
            let owner = state.owner_key();
            let prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            let saved_glass = state
                .storage
                .get_glass_style()
                .unwrap_or(cinova_storage::DEFAULT_GLASS_STYLE);
            let glass_idx = cinova_storage::glass_style_to_index(saved_glass);
            state.post_ui(move |ui| {
                ui.set_pref_glass_style(glass_idx);
                ui.global::<crate::CinovaTheme>().set_glass_style(glass_idx);
            });
            if prefs.biometric_lock_enabled && state.biometric_available {
                state.biometric_purpose = BiometricPurpose::AppUnlock;
                state.post_ui(|ui| ui.set_biometric_locked(true));
                platform::launch_biometric_prompt(
                    "Unlock CINOVA",
                    "Confirm your fingerprint or device lock to continue",
                );
            }
            state.push_auth_user_ui();
            state.refresh_user_library_ui();
            platform::mark_ui_ready();
            if state.check_update_gate_uncached().await {
                return;
            }
            state.load_initial_data().await;
        }
        UiCommand::Navigate(tab) => {
            state.active_tab = tab;
            state.load_tab_if_needed(&state.active_tab.clone()).await;
        }
        UiCommand::RetryCatalog => state.load_initial_data().await,
        UiCommand::HeroPlay(tmdb_id, mt_raw, is_sponsored, cta_url) => {
            if is_sponsored {
                platform::open_browser_url(&cta_url);
            } else {
                let mt = MediaType::from_raw(Some(&mt_raw));
                state
                    .launch_media3_for_title(MediaLaunchRequest {
                        media_type: mt,
                        id: tmdb_id,
                        season: 1,
                        episode: 1,
                        subject_id: None,
                        detail_path: None,
                        required_details_token: None,
                    })
                    .await;
            }
        }
        UiCommand::HeroToggleList(tmdb_id, mt_raw) => {
            let mt = MediaType::from_raw(Some(&mt_raw));
            if let Some(item) = state.catalog.find_item(mt, tmdb_id) {
                toggle_watchlist_and_sync(state, &item).await;
                state.push_hero_to_ui();
            }
        }
        UiCommand::HeroNext => {
            if !state.hero_slides.is_empty() {
                state.hero_index = (state.hero_index + 1) % state.hero_slides.len();
                state.push_hero_to_ui();
            }
        }
        UiCommand::HeroPrev => {
            if !state.hero_slides.is_empty() {
                state.hero_index = if state.hero_index == 0 {
                    state.hero_slides.len() - 1
                } else {
                    state.hero_index - 1
                };
                state.push_hero_to_ui();
            }
        }
        UiCommand::HeroSelect(idx) => {
            if idx < state.hero_slides.len() && idx != state.hero_index {
                state.hero_index = idx;
                state.push_hero_to_ui();
            }
        }
        UiCommand::ChangePopularSegment(seg) => {
            state.popular_segment = seg;
            state.refresh_catalog_ui();
        }
        UiCommand::ChangeTopRatedSegment(seg) => {
            state.top_rated_segment = seg;
            state.refresh_catalog_ui();
        }
        UiCommand::ChangeGenreExplorer(key) => {
            state.active_genre_key = key.clone();
            let repo = Some(&state.storage);
            let gid = match key.as_str() {
                "sciFiMovies" if state.catalog.sci_fi.is_empty() => Some("878"),
                "thrillerMovies" if state.catalog.thriller.is_empty() => Some("53"),
                "comedyMovies" if state.catalog.comedy.is_empty() => Some("35"),
                "actionMovies" if state.catalog.action.is_empty() => Some("28"),
                _ => None,
            };
            if let Some(genre_param) = gid
                && let Ok(list) = tmdb::discover_titles(
                    &state.client,
                    repo,
                    MediaType::Movie,
                    &[("with_genres", genre_param)],
                )
                .await
            {
                match key.as_str() {
                    "sciFiMovies" => state.catalog.sci_fi = list,
                    "thrillerMovies" => state.catalog.thriller = list,
                    "comedyMovies" => state.catalog.comedy = list,
                    _ => state.catalog.action = list,
                }
            }
            state.refresh_catalog_ui();
        }
        UiCommand::OpenDetails { media_type, id, token } => {
            state.open_details_flow(media_type, id, token);
        }
        UiCommand::CloseDetails => {
            if state.overlay_guards.details.current_if_open().is_none() {
                state.details_tasks.cancel_all();
                state.active_details = None;
                state.active_stream_data = None;
                state.active_episodes.clear();
                if state.overlay_guards.dl_picker.current_if_open().is_none() {
                    state.dl_picker.open = false;
                    state.dl_picker.stream_data = None;
                }
                state.post_ui(|ui| {
                    ui.set_download_picker_open(false);
                    ui.set_details_open(false);
                });
            }
        }
        UiCommand::PlayDetailsStream => {
            let Some(details_token) = state.overlay_guards.details.current_if_open() else {
                return;
            };
            if let Some(ref details) = state.active_details {
                let id = details.item.id;
                let mt = details.item.media_type;
                let season = state.active_season;
                let ep = if mt == MediaType::Tv {
                    state
                        .storage
                        .get_continue_watching(&state.owner_key(), 24)
                        .unwrap_or_default()
                        .into_iter()
                        .find(|cw| cw.id == id && cw.media_type == MediaType::Tv)
                        .filter(|cw| cw.season.unwrap_or(1) == season)
                        .and_then(|cw| cw.episode)
                        .unwrap_or(1)
                } else {
                    1
                };
                let sid = state
                    .active_stream_data
                    .as_ref()
                    .map(|s| s.subject_id.clone())
                    .filter(|s| !s.is_empty());
                let dp = state
                    .active_stream_data
                    .as_ref()
                    .map(|s| s.detail_path.clone())
                    .filter(|s| !s.is_empty());
                state
                    .launch_media3_for_title(MediaLaunchRequest {
                        media_type: mt,
                        id,
                        season,
                        episode: ep,
                        subject_id: sid,
                        detail_path: dp,
                        required_details_token: Some(details_token),
                    })
                    .await;
            }
        }
        UiCommand::PlayDetailsEpisode { season, episode } => {
            let Some(details_token) = state.overlay_guards.details.current_if_open() else {
                return;
            };
            if let Some(ref details) = state.active_details {
                let id = details.item.id;
                state
                    .launch_media3_for_title(MediaLaunchRequest {
                        media_type: MediaType::Tv,
                        id,
                        season,
                        episode,
                        subject_id: None,
                        detail_path: None,
                        required_details_token: Some(details_token),
                    })
                    .await;
            }
        }
        UiCommand::PlayDetailsTrailer => {
            if state.overlay_guards.details.current_if_open().is_none() {
                return;
            }
            if let Some(ref details) = state.active_details
                && let Some(ref tr) = details.official_trailer
                && tr.site == "YouTube"
            {
                let url = format!("https://www.youtube.com/watch?v={}", tr.key);
                platform::open_browser_url(&url);
            }
        }
        UiCommand::ToggleDetailsList => {
            let Some(details_token) = state.overlay_guards.details.current_if_open() else {
                return;
            };
            if let Some(item) = state.active_details.as_ref().map(|d| d.item.clone()) {
                let added = toggle_watchlist_and_sync(state, &item).await;
                let guards = state.overlay_guards.clone();
                state.post_ui(move |ui| {
                    if guards.details.is_current(details_token) {
                        ui.set_details_in_list(added);
                    }
                });
                state.push_hero_to_ui();
            }
        }
        UiCommand::SelectDetailsDub {
            subject_id,
            detail_path,
        } => {
            let Some(details_token) = state.overlay_guards.details.current_if_open() else {
                return;
            };
            let q = state.active_details.as_ref().map(|details| streams::StreamResolveQuery {
                media_type: details.item.media_type,
                id: details.item.id,
                season: if details.item.media_type == MediaType::Tv {
                    Some(state.active_season)
                } else {
                    None
                },
                episode: if details.item.media_type == MediaType::Tv {
                    Some(1)
                } else {
                    None
                },
                subject_id: Some(subject_id),
                detail_path: Some(detail_path),
                start_at: None,
                force_refresh: false,
            });
            if let Some(q) = q {
                let guards = state.overlay_guards.clone();
                state.post_ui(move |ui| {
                    if guards.details.is_current(details_token) {
                        ui.set_details_stream_loading(true);
                    }
                });
                state.spawn_details_stream_load(details_token, q, true);
            }
        }
        UiCommand::SelectDetailsSeason(season_num) => {
            let Some(details_token) = state.overlay_guards.details.current_if_open() else {
                return;
            };
            state.active_season = season_num;
            if let Some(tv_id) = state.active_details.as_ref().map(|d| d.item.id) {
                state.spawn_details_episodes_load(details_token, tv_id, season_num);
            }
        }
        UiCommand::OpenExternalStreamFallback => {
            if state.overlay_guards.details.current_if_open().is_none() {
                return;
            }
            if let Some(ref sd) = state.active_stream_data {
                let title_str = state
                    .active_details
                    .as_ref()
                    .map(|d| d.item.title.clone())
                    .unwrap_or_else(|| "CINOVA".into());
                if let Some(payload) =
                    AppState::build_embed_player_payload(&title_str, "", &sd.providers)
                {
                    platform::launch_embed_player(&payload);
                }
            }
        }
        UiCommand::OpenExternalUrl(url) => {
            platform::open_browser_url(&url);
        }
        UiCommand::OpenPerson { person_id, token } => {
            if person_id <= 0 || !state.overlay_guards.person.is_current(token) {
                return;
            }
            state.overlay_guards.details.close();
            state.overlay_guards.dl_picker.close();
            state.details_tasks.cancel_all();
            state.active_details = None;
            state.active_stream_data = None;
            state.dl_picker.open = false;
            state.dl_picker.stream_data = None;
            state.active_person_id = Some(person_id);
            let guards_open = state.overlay_guards.clone();
            state.post_ui(move |ui| {
                if !guards_open.person.is_current(token) {
                    return;
                }
                ui.set_download_picker_open(false);
                ui.set_details_open(false);
                ui.set_person_open(true);
                ui.set_person_name(SharedString::from("Loading..."));
                ui.set_person_credits(ModelRc::from(Rc::new(VecModel::<MediaCardItem>::default())));
            });
            let repo = state.storage.clone();
            if let Ok(p) = tmdb::get_person_details(&state.client, Some(&repo), person_id).await {
                if !state.overlay_guards.person.is_current(token) {
                    return;
                }
                let wl = state.watchlist_key_set();
                let mut combined = p.acting_credits;
                for m in p.directing_credits {
                    if !combined.iter().any(|x| x.item_key() == m.item_key()) {
                        combined.push(m);
                    }
                }
                let cards: Vec<SendMediaCard> = combined.iter().take(20).map(|m| state.to_media_card(m, &wl)).collect();
                let prof = p
                    .profile_path
                    .as_deref()
                    .and_then(|path| state.image_loader.get_cached_decoded(path, IMAGE_SIZE_PROFILE));
                if prof.is_none() {
                    state.queue_image(
                        ImageSlotTarget::PersonMain,
                        p.profile_path.as_deref(),
                        IMAGE_SIZE_PROFILE,
                        280,
                    );
                }
                let guards_loaded = state.overlay_guards.clone();
                state.post_ui(move |ui| {
                    if !guards_loaded.person.is_current(token) {
                        return;
                    }
                    ui.set_person_name(SharedString::from(p.name));
                    ui.set_person_dept(SharedString::from(p.known_for_department));
                    ui.set_person_birthday(SharedString::from(p.birthday));
                    ui.set_person_birthplace(SharedString::from(p.place_of_birth));
                    ui.set_person_bio(SharedString::from(p.biography));
                    let has_prof = prof.is_some();
                    ui.set_person_has_profile(has_prof);
                    if let Some(d) = prof {
                        ui.set_person_profile_img(to_slint_image(&d));
                    }
                    ui.set_person_credits(vec_to_model(cards, SendMediaCard::into_slint));
                });
            }
        }
        UiCommand::ClosePerson => {
            if state.overlay_guards.person.current_if_open().is_none() {
                state.active_person_id = None;
                state.post_ui(|ui| ui.set_person_open(false));
            }
        }
        UiCommand::ResumeContinue {
            tmdb_id,
            media_type,
            season,
            episode,
        } => {
            state
                .launch_media3_for_title(MediaLaunchRequest {
                    media_type,
                    id: tmdb_id,
                    season,
                    episode,
                    subject_id: None,
                    detail_path: None,
                    required_details_token: None,
                })
                .await;
        }
        UiCommand::DismissContinue(key) => {
            let owner = state.owner_key();
            if let Ok(Some(entry)) = state.storage.get_progress_for_key(&owner, &key) {
                let _ = state.storage.remove_progress(&owner, &key);
                state.refresh_user_library_ui();
                if state.user.is_some() {
                    let _ = library_sync::push_dismiss_continue_watching(
                        &state.client,
                        entry.media_type,
                        entry.id,
                        entry.season,
                        entry.episode,
                    )
                    .await;
                }
            }
        }
        UiCommand::SearchEdited(q) => {
            state.search_query = q;
            if state.search_query.trim().is_empty() {
                *search_debounce_deadline = None;
                state.search_results.clear();
                state.search_people.clear();
                state.post_ui(|ui| {
                    ui.set_search_loading(false);
                    ui.set_search_fuzzy_fallback(false);
                    ui.set_search_suggested_title(SharedString::from(""));
                    ui.set_matched_genres(ModelRc::from(Rc::new(VecModel::<GenreTag>::default())));
                    ui.set_search_people(ModelRc::from(Rc::new(VecModel::<PersonCard>::default())));
                    ui.set_search_results(ModelRc::from(Rc::new(VecModel::<MediaCardItem>::default())));
                });
            } else {
                *search_debounce_deadline = Some(Instant::now() + Duration::from_millis(340));
            }
        }
        UiCommand::SearchSubmitted => {
            *search_debounce_deadline = None;
            execute_search(state, true).await;
        }
        UiCommand::ApplyRecentSearch(q) => {
            state.search_query = q.clone();
            state.post_ui(move |ui| ui.set_search_query(SharedString::from(q)));
            *search_debounce_deadline = None;
            execute_search(state, true).await;
        }
        UiCommand::RemoveRecentSearch(q) => {
            let owner = state.owner_key();
            let _ = state.storage.remove_recent_search(&owner, &q);
            state.refresh_user_library_ui();
        }
        UiCommand::ClearRecentSearches => {
            let owner = state.owner_key();
            let _ = state.storage.clear_recent_searches(&owner);
            state.refresh_user_library_ui();
        }
        UiCommand::SelectSearchGenre {
            genre_id,
            genre_name: _,
        } => {
            state.post_ui(move |ui| {
                ui.set_selected_genre_id(genre_id as i32);
                ui.set_search_loading(true);
            });
            let g_str = genre_id.to_string();
            if let Ok(list) = tmdb::discover_titles(
                &state.client,
                Some(&state.storage),
                MediaType::Movie,
                &[("with_genres", &g_str)],
            )
            .await
            {
                state.search_results = list;
                push_search_results_to_ui(state, false, String::new());
            } else {
                state.post_ui(|ui| ui.set_search_loading(false));
            }
        }
        UiCommand::RemoveWatchlist { media_type, id } => {
            let owner = state.owner_key();
            let item = MediaItem {
                id,
                media_type,
                ..MediaItem::default()
            };
            let _ = state.storage.toggle_watchlist(&owner, &item);
            if state.user.is_some()
                && library_sync::push_watchlist_remove(&state.client, media_type, id)
                    .await
                    .is_err()
            {
                let payload = json!({ "mediaType": media_type.as_str(), "id": id }).to_string();
                let _ = state
                    .storage
                    .enqueue_sync_op(&owner, "watchlist_remove", &payload);
            }
            state.refresh_user_library_ui();
            state.push_hero_to_ui();
        }
        UiCommand::PlayHistory {
            tmdb_id,
            media_type,
            season,
            episode,
        } => {
            state
                .launch_media3_for_title(MediaLaunchRequest {
                    media_type,
                    id: tmdb_id,
                    season,
                    episode,
                    subject_id: None,
                    detail_path: None,
                    required_details_token: None,
                })
                .await;
        }
        UiCommand::RemoveHistory(key) => {
            let owner = state.owner_key();
            let existing = state
                .storage
                .get_history(&owner, 60)
                .unwrap_or_default()
                .into_iter()
                .find(|h| h.key == key);
            let _ = state.storage.remove_history_entry(&owner, &key);
            state.refresh_user_library_ui();
            if let Some(h) = existing
                && state.user.is_some()
            {
                let _ = library_sync::push_remove_history(
                    &state.client,
                    h.media_type,
                    h.id,
                    h.season,
                    h.episode,
                )
                .await;
            }
        }
        UiCommand::ClearHistory => {
            let owner = state.owner_key();
            let _ = state.storage.clear_history(&owner);
            state.refresh_user_library_ui();
            if state.user.is_some() {
                let _ = library_sync::push_clear_history(&state.client).await;
            }
        }
        UiCommand::OpenDownloadPicker { season, episode, token } => {
            if !state.overlay_guards.dl_picker.is_current(token) {
                return;
            }
            let Some(details) = state.active_details.clone() else {
                state.overlay_guards.dl_picker.close();
                return;
            };
            let ep_title = if details.item.media_type == MediaType::Tv {
                state
                    .active_episodes
                    .iter()
                    .find(|e| e.season_number == season && e.episode_number == episode)
                    .map(|e| e.name.clone())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let ep_still = if details.item.media_type == MediaType::Tv {
                state
                    .active_episodes
                    .iter()
                    .find(|e| e.season_number == season && e.episode_number == episode)
                    .and_then(|e| e.still_path.clone())
            } else {
                None
            };

            state.dl_picker = DownloadPickerState {
                open: true,
                media_type: details.item.media_type,
                tmdb_id: details.item.id,
                season,
                episode,
                title: details.item.title.clone(),
                episode_title: ep_title,
                poster_path: details.item.poster_path.clone(),
                backdrop_path: details.item.backdrop_path.clone(),
                still_path: ep_still,
                release_date: details.item.release_date.clone(),
                vote_average: details.item.vote_average,
                stream_data: None,
                selected_source_idx: 0,
                selected_subtitle_idx: -1,
                selected_audio_label: "Original".to_string(),
            };
            state.push_download_picker_ui(true, "", token);

            let sd_res = streams::resolve_streaming_sources(
                &state.client,
                &streams::StreamResolveQuery {
                    media_type: details.item.media_type,
                    id: details.item.id,
                    season: if details.item.media_type == MediaType::Tv {
                        Some(season)
                    } else {
                        None
                    },
                    episode: if details.item.media_type == MediaType::Tv {
                        Some(episode)
                    } else {
                        None
                    },
                    subject_id: None,
                    detail_path: None,
                    start_at: None,
                    force_refresh: false,
                },
            )
            .await;

            if !state.overlay_guards.dl_picker.is_current(token) {
                return;
            }
            match sd_res {
                Ok(sd) if !sd.sources.is_empty() => {
                    let pref_idx = sd
                        .sources
                        .iter()
                        .position(|s| s.label.to_ascii_lowercase().contains("720p"))
                        .unwrap_or(0);
                    let audio_label = sd
                        .dubs
                        .iter()
                        .find(|d| d.subject_id == sd.subject_id || d.original)
                        .map(|d| d.label.clone())
                        .unwrap_or_else(|| "Original".to_string());
                    state.dl_picker.selected_source_idx = pref_idx;
                    state.dl_picker.selected_subtitle_idx = -1;
                    state.dl_picker.selected_audio_label = audio_label;
                    state.dl_picker.stream_data = Some(sd);
                    state.push_download_picker_ui(false, "", token);
                }
                Ok(_) => {
                    state.push_download_picker_ui(
                        false,
                        "No direct downloadable stream is available for this title/episode.",
                        token,
                    );
                }
                Err(e) => {
                    if state.handle_if_update_required(&e) {
                        return;
                    }
                    state.push_download_picker_ui(false, &format!("Failed to load options: {e}"), token);
                }
            }
        }
        UiCommand::CloseDownloadPicker => {
            if state.overlay_guards.dl_picker.current_if_open().is_none() {
                state.dl_picker.open = false;
                state.dl_picker.stream_data = None;
                state.post_ui(|ui| ui.set_download_picker_open(false));
            }
        }
        UiCommand::DownloadPickerSelectQuality(idx) => {
            let Some(token) = state.overlay_guards.dl_picker.current_if_open() else {
                return;
            };
            if let Some(sd) = &state.dl_picker.stream_data
                && (idx as usize) < sd.sources.len()
            {
                state.dl_picker.selected_source_idx = idx as usize;
                state.push_download_picker_ui(false, "", token);
            }
        }
        UiCommand::DownloadPickerSelectSubtitle(idx) => {
            let Some(token) = state.overlay_guards.dl_picker.current_if_open() else {
                return;
            };
            state.dl_picker.selected_subtitle_idx = idx;
            state.push_download_picker_ui(false, "", token);
        }
        UiCommand::DownloadPickerSelectDub {
            subject_id,
            detail_path,
        } => {
            let Some(token) = state.overlay_guards.dl_picker.current_if_open() else {
                return;
            };
            let mt = state.dl_picker.media_type;
            let id = state.dl_picker.tmdb_id;
            let s = state.dl_picker.season;
            let e = state.dl_picker.episode;
            state.push_download_picker_ui(true, "", token);
            let sd_res = streams::resolve_streaming_sources(
                &state.client,
                &streams::StreamResolveQuery {
                    media_type: mt,
                    id,
                    season: if mt == MediaType::Tv { Some(s) } else { None },
                    episode: if mt == MediaType::Tv { Some(e) } else { None },
                    subject_id: Some(subject_id.clone()),
                    detail_path: Some(detail_path),
                    start_at: None,
                    force_refresh: false,
                },
            )
            .await;
            if !state.overlay_guards.dl_picker.is_current(token) {
                return;
            }
            match sd_res {
                Ok(sd) if !sd.sources.is_empty() => {
                    let pref_idx = sd
                        .sources
                        .iter()
                        .position(|src| src.label.to_ascii_lowercase().contains("720p"))
                        .unwrap_or(0);
                    let audio_label = sd
                        .dubs
                        .iter()
                        .find(|d| d.subject_id == subject_id)
                        .map(|d| d.label.clone())
                        .unwrap_or_else(|| "Selected Audio".to_string());
                    state.dl_picker.selected_source_idx = pref_idx;
                    state.dl_picker.selected_audio_label = audio_label;
                    state.dl_picker.stream_data = Some(sd);
                    state.push_download_picker_ui(false, "", token);
                }
                _ => {
                    state.push_download_picker_ui(false, "Selected audio track unavailable.", token);
                }
            }
        }
        UiCommand::DownloadPickerConfirm => {
            if !state.dl_picker.open || state.overlay_guards.dl_picker.current_if_open().is_none() {
                return;
            }
            let Some(sd) = state.dl_picker.stream_data.clone() else {
                return;
            };
            let Some(source) = sd.sources.get(state.dl_picker.selected_source_idx).cloned() else {
                return;
            };
            let sub_opt = if state.dl_picker.selected_subtitle_idx >= 0 {
                sd.subtitles
                    .get(state.dl_picker.selected_subtitle_idx as usize)
                    .cloned()
            } else {
                None
            };
            let owner = state.owner_key();
            let dl_key = download_key_for(
                state.dl_picker.media_type,
                state.dl_picker.tmdb_id,
                state.dl_picker.season,
                state.dl_picker.episode,
            );
            let stem = safe_download_filename(&dl_key);
            let video_dest = state.downloads_dir.join(format!("{stem}.mp4"));
            let sub_dest = state.downloads_dir.join(format!("{stem}.vtt"));

            let entry = DownloadEntry {
                download_key: dl_key.clone(),
                tmdb_id: state.dl_picker.tmdb_id,
                media_type: state.dl_picker.media_type,
                title: state.dl_picker.title.clone(),
                episode_title: state.dl_picker.episode_title.clone(),
                season: state.dl_picker.season,
                episode: state.dl_picker.episode,
                poster_path: state.dl_picker.poster_path.clone(),
                backdrop_path: state.dl_picker.backdrop_path.clone(),
                still_path: state.dl_picker.still_path.clone(),
                release_date: state.dl_picker.release_date.clone(),
                vote_average: state.dl_picker.vote_average,
                quality_label: source.label.clone(),
                audio_label: state.dl_picker.selected_audio_label.clone(),
                subtitle_lang: sub_opt.as_ref().map(|s| s.lang.clone()).unwrap_or_default(),
                subtitle_label: sub_opt.as_ref().map(|s| s.label.clone()).unwrap_or_default(),
                video_path: video_dest.to_string_lossy().to_string(),
                subtitle_path: if sub_opt.is_some() {
                    sub_dest.to_string_lossy().to_string()
                } else {
                    String::new()
                },
                bytes_downloaded: 0,
                total_bytes: 0,
                status: "downloading".to_string(),
                error_message: String::new(),
                watched: false,
                created_at: 0,
                updated_at: 0,
            };

            let cancel_flag = Arc::new(AtomicBool::new(false));
            if let Some(prev) = state
                .active_downloads_cancel
                .insert(dl_key.clone(), cancel_flag.clone())
            {
                prev.store(true, Ordering::Relaxed);
            }

            let _ = state.storage.upsert_download(&owner, &entry);
            state.overlay_guards.dl_picker.close();
            state.overlay_guards.details.close();
            state.details_tasks.cancel_all();
            state.dl_picker.open = false;
            state.dl_picker.stream_data = None;
            state.post_ui(|ui| {
                ui.set_download_picker_open(false);
                ui.set_details_open(false);
                ui.set_active_tab(SharedString::from("downloads"));
            });
            state.active_details = None;
            state.active_stream_data = None;
            state.active_episodes.clear();
            state.active_tab = "downloads".to_string();
            state.refresh_downloads_ui();

            let client = state.client.clone();
            let storage = state.storage.clone();
            let tx = state.cmd_tx.clone();
            let dl_key_task = dl_key;
            let owner_task = owner;
            let title_notif = entry.title.clone();
            tokio::spawn(async move {
                if let Some(sub) = sub_opt {
                    let _ = streams::download_subtitle_to_file(&client, &sub.url, &sub_dest).await;
                }
                let mut last_notify = Instant::now();
                let res = streams::download_stream_to_file(&client, &source.url, &video_dest, |got, total| {
                    if cancel_flag.load(Ordering::Relaxed) {
                        return false;
                    }
                    if last_notify.elapsed() >= Duration::from_millis(600) || got == total {
                        last_notify = Instant::now();
                        let _ = storage.update_download_progress(
                            &owner_task,
                            &dl_key_task,
                            got as i64,
                            total as i64,
                            "downloading",
                            "",
                        );
                        let _ = tx.send(UiCommand::RefreshDownloads);
                    }
                    true
                })
                .await;

                match res {
                    Ok((got, total)) => {
                        let _ = storage.update_download_progress(
                            &owner_task,
                            &dl_key_task,
                            got as i64,
                            total as i64,
                            "completed",
                            "",
                        );
                        platform::post_notification(
                            (StorageRepo::now_ms() & 0x7FFF_FFFF) as i32,
                            "Download Complete",
                            &format!("{title_notif} is ready to watch offline."),
                        );
                    }
                    Err(e) => {
                        let msg = e.to_string();
                        if !cancel_flag.load(Ordering::Relaxed) {
                            let _ = storage.update_download_progress(
                                &owner_task,
                                &dl_key_task,
                                0,
                                0,
                                "failed",
                                &msg,
                            );
                        }
                    }
                }
                let _ = tx.send(UiCommand::RefreshDownloads);
            });
        }
        UiCommand::PlayDownload(dl_key) => {
            let owner = state.owner_key();
            if let Ok(Some(dl)) = state.storage.get_download(&owner, &dl_key) {
                let subs = if !dl.subtitle_path.is_empty()
                    && std::path::Path::new(&dl.subtitle_path).exists()
                {
                    vec![cinova_core::SubtitleTrack {
                        lang: dl.subtitle_lang,
                        label: if dl.subtitle_label.is_empty() {
                            "Subtitles".to_string()
                        } else {
                            dl.subtitle_label
                        },
                        url: format!("file://{}", dl.subtitle_path),
                    }]
                } else {
                    Vec::new()
                };
                let pkey = progress_entry_key(
                    dl.media_type,
                    dl.tmdb_id,
                    if dl.media_type == MediaType::Tv {
                        Some(dl.season)
                    } else {
                        None
                    },
                    if dl.media_type == MediaType::Tv {
                        Some(dl.episode)
                    } else {
                        None
                    },
                );
                let resume_sec = state
                    .storage
                    .get_progress(&owner, &pkey)
                    .ok()
                    .flatten()
                    .map(|p| p.current_time)
                    .unwrap_or(0.0);
                let payload = NativePlayerPayload {
                    media_type: dl.media_type.as_str().to_string(),
                    tmdb_id: dl.tmdb_id,
                    season: dl.season,
                    episode: dl.episode,
                    title: dl.title.clone(),
                    episode_title: dl.episode_title.clone(),
                    episode_heading: if dl.media_type == MediaType::Tv {
                        format!("S{} E{}", dl.season, dl.episode)
                    } else {
                        String::new()
                    },
                    poster_path: dl.poster_path.unwrap_or_default(),
                    backdrop_path: dl.backdrop_path.unwrap_or_default(),
                    still_path: dl.still_path.unwrap_or_default(),
                    release_date: dl.release_date,
                    vote_average: dl.vote_average,
                    resume_seconds: resume_sec,
                    autoplay_next_episode: false,
                    subject_id: String::new(),
                    trailer_url: String::new(),
                    session_cookie: String::new(),
                    preserve_position: false,
                    is_preloaded_next: false,
                    error: String::new(),
                    sources: vec![cinova_core::StreamSource {
                        label: format!("Offline {}", dl.quality_label),
                        url: format!("file://{}", dl.video_path),
                        mime_type: "video/mp4".to_string(),
                        codec: String::new(),
                    }],
                    subtitles: subs,
                    dubs: Vec::new(),
                };
                if let Ok(json_str) = serde_json::to_string(&payload) {
                    platform::launch_native_player(&json_str);
                }
            }
        }
        UiCommand::DeleteDownload(dl_key) => {
            if let Some(flag) = state.active_downloads_cancel.remove(&dl_key) {
                flag.store(true, Ordering::Relaxed);
            }
            let owner = state.owner_key();
            if let Ok(Some((vp, sp))) = state.storage.delete_download(&owner, &dl_key) {
                remove_local_file_if_present(&vp);
                remove_local_file_if_present(&sp);
                remove_local_file_if_present(&format!("{vp}.part"));
            }
            state.refresh_downloads_ui();
        }
        UiCommand::DeleteWatchedDownloads => {
            let owner = state.owner_key();
            if let Ok(paths) = state.storage.delete_watched_downloads(&owner) {
                for (vp, sp) in paths {
                    remove_local_file_if_present(&vp);
                    remove_local_file_if_present(&sp);
                }
            }
            state.refresh_downloads_ui();
        }
        UiCommand::RefreshDownloads => {
            state.refresh_downloads_ui();
        }
        UiCommand::OpenAuthOrSecurity => {
            let signed_in = state.user.is_some();
            let bio_avail = state.biometric_available;
            state.post_ui(move |ui| {
                ui.set_biometric_hardware_supported(bio_avail);
                if signed_in {
                    ui.set_security_error(SharedString::from(""));
                    ui.set_security_info(SharedString::from(""));
                    ui.set_security_open(true);
                } else {
                    ui.set_auth_error(SharedString::from(""));
                    ui.set_auth_info(SharedString::from(""));
                    ui.set_auth_open(true);
                }
            });
        }
        UiCommand::AuthSignIn {
            identifier,
            password,
        } => {
            if identifier.trim().is_empty() || password.is_empty() {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from("Enter both your email/username and password."));
                });
                return;
            }
            state.post_ui(|ui| {
                ui.set_auth_busy(true);
                ui.set_auth_error(SharedString::from(""));
                ui.set_auth_info(SharedString::from(""));
            });
            let res = if identifier.contains('@') && state.firebase_cfg.enabled {
                match auth::sign_in_firebase_email(
                    &state.client,
                    &state.firebase_cfg,
                    &identifier,
                    &password,
                )
                .await
                {
                    Ok(ok) => Ok(ok),
                    Err(_) => auth::login_legacy(&state.client, &identifier, &password).await,
                }
            } else {
                auth::login_legacy(&state.client, &identifier, &password).await
            };
            match res {
                Ok(ok) => {
                    if let Some(u) = ok.user {
                        state.after_authenticated(u, ok.recovery_codes).await;
                    } else {
                        state.post_ui(|ui| {
                            ui.set_auth_busy(false);
                            ui.set_auth_error(SharedString::from("Unexpected sign-in response."));
                        });
                    }
                }
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_auth_busy(false);
                        ui.set_auth_error(SharedString::from(msg));
                    });
                }
            }
        }
        UiCommand::AuthRegister {
            identifier,
            display_name,
            password,
        } => {
            if !identifier.contains('@') || password.len() < 6 {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from(
                        "Enter a valid email address and a password with 6+ characters.",
                    ));
                });
                return;
            }
            state.post_ui(|ui| {
                ui.set_auth_busy(true);
                ui.set_auth_error(SharedString::from(""));
            });
            let res = if state.firebase_cfg.enabled {
                auth::register_firebase_email(
                    &state.client,
                    &state.firebase_cfg,
                    &identifier,
                    &display_name,
                    &password,
                )
                .await
            } else {
                auth::register_legacy(&state.client, &identifier, &display_name, &password).await
            };
            match res {
                Ok(ok) => {
                    if let Some(u) = ok.user {
                        state.after_authenticated(u, ok.recovery_codes).await;
                    } else {
                        state.post_ui(|ui| {
                            ui.set_auth_busy(false);
                            ui.set_auth_error(SharedString::from(
                                "Registration completed without user payload.",
                            ));
                        });
                    }
                }
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_auth_busy(false);
                        ui.set_auth_error(SharedString::from(msg));
                    });
                }
            }
        }
        UiCommand::AuthRecoveryReset {
            identifier,
            recovery_code,
            new_password,
        } => {
            if identifier.trim().is_empty()
                || recovery_code.trim().is_empty()
                || new_password.len() < 6
            {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from(
                        "Enter email/username, recovery code, and a 6+ char password.",
                    ));
                });
                return;
            }
            state.post_ui(|ui| ui.set_auth_busy(true));
            match auth::reset_password_with_recovery(
                &state.client,
                &identifier,
                &recovery_code,
                &new_password,
            )
            .await
            {
                Ok(ok) => {
                    if let Some(u) = ok.user {
                        state.after_authenticated(u, Vec::new()).await;
                    } else {
                        state.post_ui(|ui| {
                            ui.set_auth_busy(false);
                            ui.set_auth_info(SharedString::from("Password reset complete."));
                        });
                    }
                }
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_auth_busy(false);
                        ui.set_auth_error(SharedString::from(msg));
                    });
                }
            }
        }
        UiCommand::AuthGoogle => {
            let url = format!("{SITE_URL}/?app_google_login=1");
            if platform::open_browser_url(&url) {
                state.post_ui(|ui| {
                    ui.set_auth_info(SharedString::from(
                        "Complete Google sign-in in browser; CINOVA will return automatically.",
                    ));
                });
            } else {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from(
                        "Unable to launch browser for Google OAuth.",
                    ));
                });
            }
        }
        UiCommand::AuthPasswordReset(email) => {
            if !email.contains('@') {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from("Enter your account email first."));
                });
                return;
            }
            match auth::send_firebase_password_reset(&state.client, &state.firebase_cfg, &email)
                .await
            {
                Ok(_) => state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from(""));
                    ui.set_auth_info(SharedString::from(
                        "Password reset email sent via Firebase.",
                    ));
                }),
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| ui.set_auth_error(SharedString::from(msg)));
                }
            }
        }
        UiCommand::AuthBiometricUnlock => {
            if platform::vault_load(VAULT_SESSION_KEY).is_none() {
                state.post_ui(|ui| {
                    ui.set_auth_error(SharedString::from(
                        "Sign in once first to store an encrypted session in Android Keystore.",
                    ));
                });
                return;
            }
            state.biometric_purpose = BiometricPurpose::VaultSignIn;
            platform::launch_biometric_prompt(
                "Biometric Sign-In",
                "Verify fingerprint to restore your encrypted CINOVA session",
            );
        }
        UiCommand::AuthCopyCodes => {
            platform::copy_to_clipboard("CINOVA Recovery Codes", &state.last_auth_codes.join("\n"));
            state.post_ui(|ui| {
                ui.set_auth_info(SharedString::from("Copied all 8 recovery codes."));
            });
        }
        UiCommand::AuthShareCodes => {
            platform::share_text_payload(
                "CINOVA Backup Recovery Codes",
                &state.last_auth_codes.join("\n"),
            );
        }
        UiCommand::SecChangePassword {
            current_password,
            new_password,
        } => {
            if new_password.len() < 6 {
                state.post_ui(|ui| {
                    ui.set_security_error(SharedString::from(
                        "New password must be at least 6 characters.",
                    ));
                });
                return;
            }
            state.post_ui(|ui| ui.set_security_busy(true));
            match auth::change_account_password(&state.client, &current_password, &new_password)
                .await
            {
                Ok(_) => state.post_ui(|ui| {
                    ui.set_security_busy(false);
                    ui.set_security_error(SharedString::from(""));
                    ui.set_security_info(SharedString::from("Password updated successfully."));
                    ui.set_sec_current_password(SharedString::from(""));
                    ui.set_sec_new_password(SharedString::from(""));
                }),
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_security_busy(false);
                        ui.set_security_error(SharedString::from(msg));
                    });
                }
            }
        }
        UiCommand::SecRegenerateCodes(current_password) => {
            state.post_ui(|ui| ui.set_security_busy(true));
            match auth::regenerate_recovery_codes(&state.client, &current_password).await {
                Ok(res) => {
                    let codes = res.recovery_codes;
                    state.last_sec_codes = codes.clone();
                    let slint_codes: Vec<SharedString> =
                        codes.into_iter().map(SharedString::from).collect();
                    state.post_ui(move |ui| {
                        ui.set_security_busy(false);
                        ui.set_security_fresh_codes(ModelRc::from(Rc::new(VecModel::from(
                            slint_codes,
                        ))));
                        ui.set_security_info(SharedString::from(
                            "Generated 8 new backup recovery codes.",
                        ));
                    });
                }
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_security_busy(false);
                        ui.set_security_error(SharedString::from(msg));
                    });
                }
            }
        }
        UiCommand::SecRevokeSessions => match auth::revoke_other_sessions(&state.client).await {
            Ok(_) => state.post_ui(|ui| {
                ui.set_security_info(SharedString::from(
                    "All other signed-in devices were revoked.",
                ));
            }),
            Err(e) => {
                let msg = e.to_string();
                state.post_ui(move |ui| ui.set_security_error(SharedString::from(msg)));
            }
        },
        UiCommand::SecSignOut => {
            let _ = auth::logout(&state.client).await;
            platform::vault_clear(VAULT_SESSION_KEY);
            platform::vault_clear(VAULT_USER_KEY);
            state.user = None;
            state.push_auth_user_ui();
            state.refresh_user_library_ui();
            state.refresh_catalog_ui();
            state.post_ui(|ui| {
                ui.set_security_open(false);
                ui.set_biometric_locked(false);
            });
        }
        UiCommand::SecCopyCodes => {
            platform::copy_to_clipboard("CINOVA Recovery Codes", &state.last_sec_codes.join("\n"));
            state.post_ui(|ui| ui.set_security_info(SharedString::from("Copied recovery codes.")));
        }
        UiCommand::SecShareCodes => {
            platform::share_text_payload(
                "CINOVA Backup Recovery Codes",
                &state.last_sec_codes.join("\n"),
            );
        }
        UiCommand::OpenNotifications => {
            let owner = state.owner_key();
            let ids: Vec<String> = state.last_notifications.iter().map(|n| n.id.clone()).collect();
            let _ = state.storage.mark_notifications_read(&owner, &ids);
            state.push_notifications_ui();
            state.post_ui(|ui| ui.set_notifications_open(true));
        }
        UiCommand::SetRegion(region) => {
            let owner = state.owner_key();
            let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            prefs.region = region;
            save_prefs_and_sync(state, prefs).await;
        }
        UiCommand::SetGlassStyle(style_idx) => {
            let style_str = cinova_storage::glass_style_from_index(style_idx);
            let saved = state.storage.set_glass_style(style_str).unwrap_or(style_str);
            let normalized_idx = cinova_storage::glass_style_to_index(saved);
            state.post_ui(move |ui| {
                ui.set_pref_glass_style(normalized_idx);
                ui.global::<crate::CinovaTheme>().set_glass_style(normalized_idx);
            });
        }
        UiCommand::ToggleWatchProviders => {
            let owner = state.owner_key();
            let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            prefs.show_watch_providers = !prefs.show_watch_providers;
            save_prefs_and_sync(state, prefs).await;
        }
        UiCommand::ToggleAutoplay => {
            let owner = state.owner_key();
            let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            prefs.autoplay_next_episode = !prefs.autoplay_next_episode;
            save_prefs_and_sync(state, prefs).await;
        }
        UiCommand::ToggleBiometricLock => {
            let owner = state.owner_key();
            let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            if prefs.biometric_lock_enabled {
                prefs.biometric_lock_enabled = false;
                save_prefs_and_sync(state, prefs).await;
            } else if state.biometric_available {
                state.biometric_purpose = BiometricPurpose::ConfirmEnableLock;
                platform::launch_biometric_prompt(
                    "Enable Fingerprint Lock",
                    "Verify your fingerprint to protect CINOVA at launch",
                );
            } else {
                state.post_ui(|ui| {
                    ui.set_settings_info(SharedString::from(
                        "No enrolled biometrics detected in Android settings.",
                    ));
                });
            }
        }
        UiCommand::SyncNow => {
            let owner = state.owner_key();
            let _ =
                library_sync::flush_pending_sync_ops(&state.client, &state.storage, &owner).await;
            if state.user.is_some() {
                let _ = library_sync::pull_remote_state_into_storage(
                    &state.client,
                    &state.storage,
                    &owner,
                )
                .await;
            }
            state.refresh_user_library_ui();
            state.post_ui(|ui| {
                ui.set_settings_info(SharedString::from("Cloud library sync complete."));
            });
        }
        UiCommand::RequestNotifPermission => {
            platform::request_notifications_permission();
            platform::post_notification(
                1001,
                "CINOVA Notifications Active",
                "You'll receive release & episode alerts right on your device.",
            );
        }
        UiCommand::RetryBiometricLock => {
            state.biometric_purpose = BiometricPurpose::AppUnlock;
            platform::launch_biometric_prompt("Unlock CINOVA", "Verify your fingerprint to continue");
        }
        UiCommand::BiometricFallbackSignOut => {
            let owner = state.owner_key();
            let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            prefs.biometric_lock_enabled = false;
            let _ = state.storage.save_preferences(&owner, &prefs);
            platform::vault_clear(VAULT_SESSION_KEY);
            platform::vault_clear(VAULT_USER_KEY);
            state.user = None;
            state.push_auth_user_ui();
            state.refresh_user_library_ui();
            state.post_ui(|ui| ui.set_biometric_locked(false));
        }
        UiCommand::OpenAboutDoc(kind) => {
            let about_title = format!("About CINOVA v{APP_VERSION_NAME}");
            let (t, b) = match kind.as_str() {
                "privacy" => (
                    "Privacy Policy",
                    "CINOVA respects your privacy. Watchlist, playback progress, and preferences stay locally encrypted inside SQLite and Android Keystore AES-256-GCM unless signed into your CINOVA cloud account.",
                ),
                "terms" => (
                    "Terms of Use",
                    "CINOVA is a native discovery platform and player. Film/series metadata and artwork are provided via TMDB, and regional streaming links are attributed to JustWatch.",
                ),
                _ => (
                    about_title.as_str(),
                    "Native Rust + Slint + Android Media3 streaming experience built by Amal Joe (amaljoe.dev@gmail.com).",
                ),
            };
            let t_owned = t.to_string();
            state.post_ui(move |ui| {
                ui.set_about_title(SharedString::from(t_owned));
                ui.set_about_body(SharedString::from(b));
                ui.set_about_open(true);
            });
        }
        UiCommand::HandleBackKey => {
            handle_back_action(state, false).await;
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackAction {
    BlockedByUpdate,
    CloseDownloadPicker,
    ClosePerson,
    CloseDetails,
    CloseOverlay,
    ReturnHome,
    ExitApp,
}

pub fn decide_back_action(
    update_required: bool,
    dl_picker_open: bool,
    person_open: bool,
    details_open: bool,
    other_overlay_open: bool,
    active_tab: &str,
) -> BackAction {
    if update_required {
        BackAction::BlockedByUpdate
    } else if dl_picker_open {
        BackAction::CloseDownloadPicker
    } else if person_open {
        BackAction::ClosePerson
    } else if details_open {
        BackAction::CloseDetails
    } else if other_overlay_open {
        BackAction::CloseOverlay
    } else if active_tab != "home" {
        BackAction::ReturnHome
    } else {
        BackAction::ExitApp
    }
}

async fn handle_back_action(state: &mut AppState, allow_exit_app: bool) {
    if state.update_required || !state.overlay_guards.try_claim_back(150) {
        return;
    }
    let rust_dl_open = state.dl_picker.open;
    let rust_person_open = state.active_person_id.is_some();
    let rust_details_open = state.active_details.is_some();
    let guards = state.overlay_guards.clone();

    let (tx, rx) = tokio::sync::oneshot::channel::<BackAction>();
    let weak = state.ui_weak.clone();
    let dispatched = slint::invoke_from_event_loop(move || {
        let mut action = BackAction::ExitApp;
        if let Some(ui) = weak.upgrade() {
            let other_overlay = ui.get_notifications_open()
                || ui.get_settings_open()
                || ui.get_auth_open()
                || ui.get_security_open()
                || ui.get_about_open();
            action = decide_back_action(
                false,
                ui.get_download_picker_open()
                    || rust_dl_open
                    || guards.dl_picker.current_if_open().is_some(),
                ui.get_person_open()
                    || rust_person_open
                    || guards.person.current_if_open().is_some(),
                ui.get_details_open()
                    || rust_details_open
                    || guards.details.current_if_open().is_some(),
                other_overlay,
                ui.get_active_tab().as_str(),
            );
            match action {
                BackAction::CloseDownloadPicker => {
                    guards.dl_picker.close();
                    ui.set_download_picker_open(false);
                }
                BackAction::ClosePerson => {
                    guards.person.close();
                    ui.set_person_open(false);
                }
                BackAction::CloseDetails => {
                    guards.details.close();
                    guards.dl_picker.close();
                    ui.set_download_picker_open(false);
                    ui.set_details_open(false);
                }
                BackAction::CloseOverlay => {
                    if ui.get_notifications_open() {
                        ui.set_notifications_open(false);
                    } else if ui.get_settings_open() {
                        ui.set_settings_open(false);
                    } else if ui.get_auth_open() {
                        ui.set_auth_open(false);
                    } else if ui.get_security_open() {
                        ui.set_security_open(false);
                    } else if ui.get_about_open() {
                        ui.set_about_open(false);
                    }
                }
                BackAction::ReturnHome => {
                    ui.set_active_tab(SharedString::from("home"));
                    ui.set_chrome_hidden(false);
                    ui.set_current_scroll_y(0.0);
                }
                BackAction::BlockedByUpdate | BackAction::ExitApp => {}
            }
        }
        let _ = tx.send(action);
    });
    if dispatched.is_ok()
        && let Ok(action) = rx.await
    {
        match action {
            BackAction::CloseDownloadPicker => {
                if state.overlay_guards.dl_picker.current_if_open().is_none() {
                    state.dl_picker.open = false;
                    state.dl_picker.stream_data = None;
                }
            }
            BackAction::ClosePerson => {
                if state.overlay_guards.person.current_if_open().is_none() {
                    state.active_person_id = None;
                }
            }
            BackAction::CloseDetails => {
                if state.overlay_guards.details.current_if_open().is_none() {
                    state.details_tasks.cancel_all();
                    state.active_details = None;
                    state.active_stream_data = None;
                    state.active_episodes.clear();
                }
                if state.overlay_guards.dl_picker.current_if_open().is_none() {
                    state.dl_picker.open = false;
                    state.dl_picker.stream_data = None;
                }
            }
            BackAction::ReturnHome => {
                state.active_tab = "home".to_string();
                state.load_tab_if_needed("home").await;
            }
            BackAction::ExitApp if allow_exit_app => {
                platform::exit_app();
            }
            BackAction::BlockedByUpdate | BackAction::CloseOverlay | BackAction::ExitApp => {}
        }
    }
}

async fn handle_platform_event(state: &mut AppState, pev: PlatformEvent) {
    match pev {
        PlatformEvent::SafeInsets { top_dp, bottom_dp } => {
            state.post_ui(move |ui| {
                ui.set_safe_top(top_dp);
                ui.set_safe_bottom(bottom_dp);
            });
        }
        PlatformEvent::ConnectivityChanged { online } => {
            let became_online = !state.is_online && online;
            state.is_online = online;
            state.post_ui(move |ui| ui.set_is_online(online));
            if became_online {
                let owner = state.owner_key();
                let _ =
                    library_sync::flush_pending_sync_ops(&state.client, &state.storage, &owner).await;
                if state.catalog.popular_movies.is_empty() {
                    state.load_initial_data().await;
                }
            }
            state.refresh_user_library_ui();
        }
        PlatformEvent::AppResumed => {
            let _ = state.check_update_gate_uncached().await;
        }
        PlatformEvent::BackPressed => {
            handle_back_action(state, true).await;
        }
        PlatformEvent::ReduceMotionChanged { enabled } => {
            state.post_ui(move |ui| {
                ui.global::<crate::CinovaTheme>().set_reduce_motion(enabled);
            });
        }
        PlatformEvent::DeepLinkAuthTicket { ticket } => {
            state.post_ui(|ui| {
                ui.set_auth_open(true);
                ui.set_auth_busy(true);
                ui.set_auth_error(SharedString::from(""));
            });
            match auth::redeem_app_ticket(&state.client, &ticket).await {
                Ok(ok) => {
                    if let Some(u) = ok.user {
                        state.after_authenticated(u, ok.recovery_codes).await;
                    }
                }
                Err(e) => {
                    let msg = e.to_string();
                    state.post_ui(move |ui| {
                        ui.set_auth_busy(false);
                        ui.set_auth_error(SharedString::from(msg));
                    });
                }
            }
        }
        PlatformEvent::BiometricResult { success, error } => {
            let purpose = state.biometric_purpose;
            state.biometric_purpose = BiometricPurpose::None;
            match purpose {
                BiometricPurpose::AppUnlock => {
                    if success {
                        state.post_ui(|ui| {
                            ui.set_biometric_locked(false);
                            ui.set_biometric_lock_error(SharedString::from(""));
                        });
                    } else {
                        state.post_ui(move |ui| {
                            ui.set_biometric_lock_error(SharedString::from(error));
                        });
                    }
                }
                BiometricPurpose::ConfirmEnableLock => {
                    if success {
                        let owner = state.owner_key();
                        let mut prefs = state.storage.get_preferences(&owner).unwrap_or_default();
                        prefs.biometric_lock_enabled = true;
                        save_prefs_and_sync(state, prefs).await;
                    } else {
                        state.post_ui(move |ui| ui.set_settings_info(SharedString::from(error)));
                    }
                }
                BiometricPurpose::VaultSignIn => {
                    if success {
                        if let Some(cookie) = platform::vault_load(VAULT_SESSION_KEY) {
                            state.client.set_session_cookie(Some(cookie));
                            if let Ok(me) = auth::fetch_auth_me(&state.client).await
                                && me.authenticated
                                && let Some(u) = me.user
                            {
                                state.after_authenticated(u, Vec::new()).await;
                                return;
                            }
                        }
                        state.post_ui(|ui| {
                            ui.set_auth_error(SharedString::from(
                                "Saved session expired. Please sign in with password or Google.",
                            ));
                        });
                    } else {
                        state.post_ui(move |ui| ui.set_auth_error(SharedString::from(error)));
                    }
                }
                BiometricPurpose::None => {}
            }
        }
        PlatformEvent::PlayerSaveProgress {
            media_type,
            tmdb_id,
            season,
            episode,
            current_time_sec,
            duration_sec,
            title,
            episode_title,
            poster_path,
            backdrop_path,
            still_path,
            release_date,
            vote_average,
            force_sync,
        } => {
            let owner = state.owner_key();
            let season_opt = if media_type == MediaType::Tv {
                Some(season)
            } else {
                None
            };
            let ep_opt = if media_type == MediaType::Tv {
                Some(episode)
            } else {
                None
            };
            let key = progress_entry_key(media_type, tmdb_id, season_opt, ep_opt);
            let auto_completed = duration_sec > 60.0 && (current_time_sec / duration_sec) >= 0.92;
            let pct = if duration_sec > 0.0 {
                ((current_time_sec / duration_sec) * 100.0)
                    .round()
                    .clamp(4.0, 99.0) as i32
            } else {
                12
            };
            let entry = PlaybackProgressEntry {
                key: key.clone(),
                id: tmdb_id,
                media_type,
                title,
                poster_path,
                backdrop_path,
                still_path,
                release_date: release_date.clone(),
                year: release_date.chars().take(4).collect(),
                vote_average,
                season: season_opt,
                episode: ep_opt,
                episode_title,
                current_time: current_time_sec,
                duration: duration_sec,
                percent: pct,
                completed: auto_completed,
                updated_at: StorageRepo::now_ms(),
            };
            let _ = state.storage.save_progress(&owner, &entry);
            if auto_completed {
                let dl_key = download_key_for(media_type, tmdb_id, season, episode);
                let _ = state.storage.mark_download_watched(&owner, &dl_key, true);
            }
            state.refresh_user_library_ui();
            if let Some(details_token) = state.overlay_guards.details.current_if_open()
                && state.active_details.as_ref().is_some_and(|d| d.item.id == tmdb_id)
            {
                state.push_episodes_to_ui(details_token);
            }

            let should_sync = force_sync
                || state
                    .last_progress_remote_sync
                    .get(&key)
                    .map(|t| t.elapsed() >= Duration::from_secs(18))
                    .unwrap_or(true);
            if state.user.is_some() && should_sync {
                state.last_progress_remote_sync.insert(key, Instant::now());
                if library_sync::push_progress(&state.client, &entry).await.is_err()
                    && let Ok(payload) = serde_json::to_string(&entry)
                {
                    let _ = state.storage.enqueue_sync_op(&owner, "progress_put", &payload);
                }
            }
        }
        PlatformEvent::PlayerWatchStart {
            media_type,
            tmdb_id,
            season,
            episode,
            title,
            episode_title,
            poster_path,
            backdrop_path,
            still_path,
            release_date,
            vote_average,
        } => {
            let owner = state.owner_key();
            let season_opt = if media_type == MediaType::Tv {
                Some(season)
            } else {
                None
            };
            let ep_opt = if media_type == MediaType::Tv {
                Some(episode)
            } else {
                None
            };
            let entry = WatchHistoryEntry {
                key: progress_entry_key(media_type, tmdb_id, season_opt, ep_opt),
                id: tmdb_id,
                media_type,
                title,
                poster_path,
                backdrop_path,
                still_path,
                release_date: release_date.clone(),
                year: release_date.chars().take(4).collect(),
                vote_average,
                season: season_opt,
                episode: ep_opt,
                episode_title,
                last_watched_at: StorageRepo::now_ms(),
            };
            let _ = state.storage.record_history(&owner, &entry);
            state.refresh_user_library_ui();
            if state.user.is_some()
                && library_sync::push_record_history(&state.client, &entry)
                    .await
                    .is_err()
                && let Ok(payload) = serde_json::to_string(&entry)
            {
                let _ = state.storage.enqueue_sync_op(&owner, "history_post", &payload);
            }
        }
        PlatformEvent::PlayerPlaybackEnded {
            media_type,
            tmdb_id,
            season,
            episode,
        } => {
            let owner = state.owner_key();
            let dl_key = download_key_for(media_type, tmdb_id, season, episode);
            let _ = state.storage.mark_download_watched(&owner, &dl_key, true);
            state.refresh_user_library_ui();
        }
        PlatformEvent::PlayerClosed => {
            state.refresh_user_library_ui();
            if let Some(details_token) = state.overlay_guards.details.current_if_open()
                && let Some(ref details) = state.active_details
            {
                let has_resume = state.details_has_saved_resume(
                    &state.owner_key(),
                    details.item.media_type,
                    details.item.id,
                    state.active_season,
                );
                let guards = state.overlay_guards.clone();
                state.post_ui(move |ui| {
                    if guards.details.is_current(details_token) {
                        ui.set_details_has_resume(has_resume);
                    }
                });
            }
        }
        PlatformEvent::RequestDubSwitch {
            tmdb_id,
            media_type,
            season,
            episode,
            subject_id,
            detail_path,
        } => {
            let sd = streams::resolve_streaming_sources(
                &state.client,
                &streams::StreamResolveQuery {
                    media_type,
                    id: tmdb_id,
                    season: if media_type == MediaType::Tv {
                        Some(season)
                    } else {
                        None
                    },
                    episode: if media_type == MediaType::Tv {
                        Some(episode)
                    } else {
                        None
                    },
                    subject_id: Some(subject_id),
                    detail_path: Some(detail_path),
                    start_at: None,
                    force_refresh: false,
                },
            )
            .await
            .unwrap_or_default();

            let owner = state.owner_key();
            let prefs = state.storage.get_preferences(&owner).unwrap_or_default();
            let payload = NativePlayerPayload {
                media_type: media_type.as_str().to_string(),
                tmdb_id,
                season,
                episode,
                title: state
                    .active_details
                    .as_ref()
                    .map(|d| d.item.title.clone())
                    .unwrap_or_else(|| "CINOVA".into()),
                episode_title: String::new(),
                episode_heading: format!("S{season} E{episode}"),
                poster_path: String::new(),
                backdrop_path: String::new(),
                still_path: String::new(),
                release_date: String::new(),
                vote_average: 0.0,
                resume_seconds: 0.0,
                autoplay_next_episode: prefs.autoplay_next_episode,
                subject_id: sd.subject_id,
                trailer_url: String::new(),
                session_cookie: state.client.get_session_cookie().unwrap_or_default(),
                preserve_position: true,
                is_preloaded_next: false,
                error: sd.error.unwrap_or_default(),
                sources: sd.sources,
                subtitles: sd.subtitles,
                dubs: sd.dubs,
            };
            if let Ok(json_str) = serde_json::to_string(&payload) {
                platform::update_native_player_payload(&json_str);
            }
        }
        PlatformEvent::RequestNextEpisode {
            tv_id,
            current_season,
            current_episode,
        } => {
            let now_ms = StorageRepo::now_ms();
            let curr_eps =
                tmdb::get_season_details(&state.client, Some(&state.storage), tv_id, current_season)
                    .await
                    .unwrap_or_default();
            let mut resolved =
                resolve_next_episode_in_season(current_season, current_episode, &curr_eps, now_ms);
            if resolved.is_none()
                && let Ok(Some(details)) =
                    tmdb::get_title_details(&state.client, Some(&state.storage), MediaType::Tv, tv_id)
                        .await
            {
                for s_num in candidate_next_seasons(current_season, &details.seasons) {
                    if let Ok(next_eps) =
                        tmdb::get_season_details(&state.client, Some(&state.storage), tv_id, s_num)
                            .await
                        && let Some(first_ep) = next_eps
                            .iter()
                            .find(|e| cinova_core::is_episode_available(e, now_ms))
                    {
                        resolved = Some(cinova_core::NextEpisodeResolution {
                            next_episode: Some(first_ep.clone()),
                            next_season: Some(s_num),
                            season_episodes: next_eps,
                            is_season_transition: true,
                            is_series_finale: false,
                        });
                        break;
                    }
                }
            }

            if let Some(res) = resolved
                && let (Some(next_s), Some(next_ep)) = (res.next_season, res.next_episode)
            {
                let sd = streams::resolve_streaming_sources(
                    &state.client,
                    &streams::StreamResolveQuery {
                        media_type: MediaType::Tv,
                        id: tv_id,
                        season: Some(next_s),
                        episode: Some(next_ep.episode_number),
                        subject_id: None,
                        detail_path: None,
                        start_at: None,
                        force_refresh: false,
                    },
                )
                .await
                .unwrap_or_default();
                let owner = state.owner_key();
                let prefs = state.storage.get_preferences(&owner).unwrap_or_default();
                let title_str = state
                    .active_details
                    .as_ref()
                    .map(|d| d.item.title.clone())
                    .unwrap_or_else(|| "CINOVA Series".into());
                let payload = NativePlayerPayload {
                    media_type: "tv".into(),
                    tmdb_id: tv_id,
                    season: next_s,
                    episode: next_ep.episode_number,
                    title: title_str,
                    episode_title: next_ep.name.clone(),
                    episode_heading: format!("S{next_s} E{} · {}", next_ep.episode_number, next_ep.name),
                    poster_path: String::new(),
                    backdrop_path: String::new(),
                    still_path: next_ep.still_path.unwrap_or_default(),
                    release_date: next_ep.air_date.unwrap_or_default(),
                    vote_average: 0.0,
                    resume_seconds: 0.0,
                    autoplay_next_episode: prefs.autoplay_next_episode,
                    subject_id: sd.subject_id,
                    trailer_url: String::new(),
                    session_cookie: state.client.get_session_cookie().unwrap_or_default(),
                    preserve_position: false,
                    is_preloaded_next: true,
                    error: sd.error.unwrap_or_default(),
                    sources: sd.sources,
                    subtitles: sd.subtitles,
                    dubs: sd.dubs,
                };
                if let Ok(json_str) = serde_json::to_string(&payload) {
                    platform::update_native_player_payload(&json_str);
                }
            }
        }
    }
}

async fn toggle_watchlist_and_sync(state: &AppState, item: &MediaItem) -> bool {
    let owner = state.owner_key();
    let added = state.storage.toggle_watchlist(&owner, item).unwrap_or(false);
    state.refresh_user_library_ui();
    if state.user.is_some() {
        let sync_res = if added {
            library_sync::push_watchlist_add(&state.client, item).await
        } else {
            library_sync::push_watchlist_remove(&state.client, item.media_type, item.id).await
        };
        if sync_res.is_err() {
            if added {
                if let Ok(p) = serde_json::to_string(item) {
                    let _ = state.storage.enqueue_sync_op(&owner, "watchlist_add", &p);
                }
            } else {
                let p = json!({ "mediaType": item.media_type.as_str(), "id": item.id }).to_string();
                let _ = state.storage.enqueue_sync_op(&owner, "watchlist_remove", &p);
            }
        }
    }
    added
}

async fn save_prefs_and_sync(state: &AppState, prefs: UserPreferences) {
    let owner = state.owner_key();
    let _ = state.storage.save_preferences(&owner, &prefs);
    state.refresh_user_library_ui();
    if state.user.is_some()
        && library_sync::push_preferences(&state.client, &prefs)
            .await
            .is_err()
        && let Ok(p) = serde_json::to_string(&prefs)
    {
        let _ = state.storage.enqueue_sync_op(&owner, "preferences_put", &p);
    }
}

async fn execute_search(state: &mut AppState, record_recent: bool) {
    let trimmed = state.search_query.trim().to_string();
    if trimmed.is_empty() {
        return;
    }
    state.post_ui(|ui| {
        ui.set_search_loading(true);
        ui.set_search_error(SharedString::from(""));
        ui.set_selected_genre_id(0);
    });
    if record_recent {
        let owner = state.owner_key();
        let _ = state.storage.add_recent_search(&owner, &trimmed);
        state.refresh_user_library_ui();
    }

    let matched_g = match_genres_from_query(
        &trimmed,
        &state.catalog.movie_genres,
        &state.catalog.tv_genres,
    );
    let g_tags: Vec<(i32, String)> = matched_g
        .into_iter()
        .take(5)
        .map(|g| (g.id as i32, g.name))
        .collect();

    state.post_ui(move |ui| {
        let models = g_tags
            .into_iter()
            .map(|(id, name)| GenreTag {
                id,
                name: SharedString::from(name),
            })
            .collect::<Vec<_>>();
        ui.set_matched_genres(ModelRc::from(Rc::new(VecModel::from(models))));
    });

    match tmdb::search_multi(&state.client, Some(&state.storage), &trimmed).await {
        Ok(out) => {
            state.search_people = out.people;
            if !out.results.is_empty() {
                state.search_results = out.results;
                push_search_results_to_ui(state, false, String::new());
            } else {
                let pool = state.catalog.all_known_items();
                let (fuzzy, suggested) = tmdb::find_closest_matches(
                    &state.client,
                    Some(&state.storage),
                    &trimmed,
                    &pool,
                )
                .await;
                let used_fuzzy = !fuzzy.is_empty();
                state.search_results = fuzzy;
                push_search_results_to_ui(state, used_fuzzy, suggested);
            }
        }
        Err(err) => {
            if state.handle_if_update_required(&err) {
                return;
            }
            state.search_people.clear();
            let pool = state.catalog.all_known_items();
            let (fuzzy, suggested) = tmdb::find_closest_matches(
                &state.client,
                Some(&state.storage),
                &trimmed,
                &pool,
            )
            .await;
            let used_fuzzy = !fuzzy.is_empty();
            state.search_results = fuzzy;
            let err_msg = if used_fuzzy {
                String::new()
            } else {
                format!("Search request failed: {err}")
            };
            state.post_ui(move |ui| ui.set_search_error(SharedString::from(err_msg)));
            push_search_results_to_ui(state, used_fuzzy, suggested);
        }
    }
}

fn push_search_results_to_ui(state: &AppState, used_fuzzy: bool, suggested: String) {
    let wl = state.watchlist_key_set();
    let results: Vec<SendMediaCard> = state
        .search_results
        .iter()
        .take(24)
        .map(|m| state.to_media_card(m, &wl))
        .collect();
    let people: Vec<SendPersonCard> = state
        .search_people
        .iter()
        .take(10)
        .map(|p| {
            let profile = p
                .profile_path
                .as_deref()
                .and_then(|path| state.image_loader.get_cached_decoded(path, IMAGE_SIZE_PROFILE));
            if profile.is_none() {
                state.queue_image(
                    ImageSlotTarget::SearchPersonProfile(p.id),
                    p.profile_path.as_deref(),
                    IMAGE_SIZE_PROFILE,
                    180,
                );
            }
            SendPersonCard {
                person_id: p.id as i32,
                name: p.name.clone(),
                department: p.known_for_department.clone(),
                profile,
            }
        })
        .collect();

    state.post_ui(move |ui| {
        ui.set_search_loading(false);
        ui.set_search_fuzzy_fallback(used_fuzzy);
        ui.set_search_suggested_title(SharedString::from(suggested));
        ui.set_search_people(vec_to_model(people, SendPersonCard::into_slint));
        ui.set_search_results(vec_to_model(results, SendMediaCard::into_slint));
    });
}

fn patch_poster_vec(model: &ModelRc<MediaCardItem>, tmdb_id: i64, mt: MediaType, img: &slint::Image) {
    let Some(vm) = model.as_any().downcast_ref::<VecModel<MediaCardItem>>() else {
        return;
    };
    let mt_s = mt.as_str();
    for i in 0..vm.row_count() {
        if let Some(mut row) = vm.row_data(i)
            && row.tmdb_id == tmdb_id as i32
            && row.media_type.as_str() == mt_s
            && !row.has_poster
        {
            row.poster_img = img.clone();
            row.has_poster = true;
            row.poster_failed = false;
            vm.set_row_data(i, row);
        }
    }
}

fn mark_poster_failed_vec(model: &ModelRc<MediaCardItem>, tmdb_id: i64, mt: MediaType) {
    let Some(vm) = model.as_any().downcast_ref::<VecModel<MediaCardItem>>() else {
        return;
    };
    let mt_s = mt.as_str();
    for i in 0..vm.row_count() {
        if let Some(mut row) = vm.row_data(i)
            && row.tmdb_id == tmdb_id as i32
            && row.media_type.as_str() == mt_s
            && !row.has_poster
            && !row.poster_failed
        {
            row.poster_failed = true;
            vm.set_row_data(i, row);
        }
    }
}

fn apply_failed_images_batch_to_ui(weak: &Weak<MainWindow>, targets: Vec<ImageSlotTarget>) {
    let weak = weak.clone();
    let _ = slint::invoke_from_event_loop(move || {
        let Some(ui) = weak.upgrade() else {
            return;
        };
        for target in targets {
            match target {
                ImageSlotTarget::Poster(key) => {
                    if let Some((mt_s, id_s)) = key.split_once('-')
                        && let Ok(id) = id_s.parse::<i64>()
                    {
                        let mt = MediaType::from_raw(Some(mt_s));
                        mark_poster_failed_vec(&ui.get_popular_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_top_rated_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_upcoming_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_genre_explorer_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_trending_movies_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_trending_tv_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_recently_watched_preview(), id, mt);
                        mark_poster_failed_vec(&ui.get_tab_primary_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_tab_secondary_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_watchlist_items(), id, mt);
                        mark_poster_failed_vec(&ui.get_search_results(), id, mt);
                        mark_poster_failed_vec(&ui.get_search_trending_suggestions(), id, mt);
                        mark_poster_failed_vec(&ui.get_details_similar(), id, mt);
                        mark_poster_failed_vec(&ui.get_person_credits(), id, mt);
                    }
                }
                ImageSlotTarget::TopTen(id, mt) => {
                    let model = ui.get_top_ten_items();
                    if let Some(vm) = model.as_any().downcast_ref::<VecModel<TopTenItem>>() {
                        for i in 0..vm.row_count() {
                            if let Some(mut row) = vm.row_data(i)
                                && row.tmdb_id == id as i32
                                && row.media_type.as_str() == mt.as_str()
                                && !row.has_poster
                                && !row.poster_failed
                            {
                                row.poster_failed = true;
                                vm.set_row_data(i, row);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
    });
}

fn apply_decoded_images_batch_to_ui(
    weak: &Weak<MainWindow>,
    batch: Vec<(ImageSlotTarget, DecodedRgba)>,
) {
    let weak = weak.clone();
    let _ = slint::invoke_from_event_loop(move || {
        let Some(ui) = weak.upgrade() else {
            return;
        };
        for (target, decoded) in batch {
            let img = to_slint_image(&decoded);
            apply_single_image(&ui, &target, img);
        }
    });
}

fn apply_single_image(ui: &MainWindow, target: &ImageSlotTarget, img: slint::Image) {
        match target {
            ImageSlotTarget::Poster(key) => {
                if let Some((mt_s, id_s)) = key.split_once('-')
                    && let Ok(id) = id_s.parse::<i64>()
                {
                    let mt = MediaType::from_raw(Some(mt_s));
                    patch_poster_vec(&ui.get_popular_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_top_rated_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_upcoming_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_genre_explorer_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_trending_movies_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_trending_tv_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_recently_watched_preview(), id, mt, &img);
                    patch_poster_vec(&ui.get_tab_primary_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_tab_secondary_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_watchlist_items(), id, mt, &img);
                    patch_poster_vec(&ui.get_search_results(), id, mt, &img);
                    patch_poster_vec(&ui.get_search_trending_suggestions(), id, mt, &img);
                    patch_poster_vec(&ui.get_details_similar(), id, mt, &img);
                    patch_poster_vec(&ui.get_person_credits(), id, mt, &img);
                }
            }
            ImageSlotTarget::TopTen(id, mt) => {
                let model = ui.get_top_ten_items();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<TopTenItem>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.tmdb_id == *id as i32
                            && row.media_type.as_str() == mt.as_str()
                        {
                            row.poster_img = img.clone();
                            row.has_poster = true;
                            row.poster_failed = false;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::ContinueArt(key) => {
                let model = ui.get_continue_watching_items();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<ContinueWatchingCard>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.key.as_str() == key
                        {
                            row.art_img = img.clone();
                            row.has_art = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::HistoryArt(key) => {
                let model = ui.get_history_items();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<HistoryCard>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.key.as_str() == key
                        {
                            row.art_img = img.clone();
                            row.has_art = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::HeroBackdrop(id) => {
                let mut h = ui.get_current_hero();
                if h.id.as_str() == id {
                    h.backdrop_img = img;
                    h.has_backdrop = true;
                    ui.set_current_hero(h);
                }
            }
            ImageSlotTarget::DetailsBackdrop(id, mt) => {
                if ui.get_details_open()
                    && ui.get_details_tmdb_id() == *id as i32
                    && ui.get_details_media_type().as_str() == mt.as_str()
                {
                    ui.set_details_backdrop_img(img);
                    ui.set_details_has_backdrop(true);
                }
            }
            ImageSlotTarget::EpisodeStill(season, episode) => {
                let model = ui.get_details_episodes();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<EpisodeCard>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.season == *season
                            && row.episode == *episode
                        {
                            row.still_img = img.clone();
                            row.has_still = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::CastProfile(pid) => {
                let model = ui.get_details_cast();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<CastCard>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.person_id == *pid as i32
                        {
                            row.profile_img = img.clone();
                            row.has_profile = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::SearchPersonProfile(pid) => {
                let model = ui.get_search_people();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<PersonCard>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.person_id == *pid as i32
                        {
                            row.profile_img = img.clone();
                            row.has_profile = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::PersonMain => {
                if ui.get_person_open() {
                    ui.set_person_profile_img(img);
                    ui.set_person_has_profile(true);
                }
            }
            ImageSlotTarget::NotificationPoster(nid) => {
                let model = ui.get_notifications_items();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<NotificationEntry>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.id.as_str() == nid
                        {
                            row.poster_img = img.clone();
                            row.has_poster = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::DownloadPoster(dkey) => {
                let model = ui.get_downloads_items();
                if let Some(vm) = model.as_any().downcast_ref::<VecModel<DownloadItem>>() {
                    for i in 0..vm.row_count() {
                        if let Some(mut row) = vm.row_data(i)
                            && row.download_key.as_str() == dkey
                        {
                            row.poster_img = img.clone();
                            row.has_poster = true;
                            vm.set_row_data(i, row);
                        }
                    }
                }
            }
            ImageSlotTarget::UserAvatar(url) => {
                if ui.get_user_signed_in() && ui.get_user_avatar_url().as_str() == url {
                    ui.set_user_avatar_img(img);
                    ui.set_user_has_avatar(true);
                }
            }
        }
}

#[cfg(test)]
mod tab_refresh_tests {
    use super::TabRefreshTracker;

    #[test]
    fn non_catalog_tabs_never_rebuild_catalog_or_hero() {
        let mut tracker = TabRefreshTracker::default();
        tracker.mark_home_rendered(1);
        tracker.mark_hero_rendered("home", 1);

        for tab in ["search", "downloads", "mylist", "history"] {
            let plan = tracker.plan_for_tab(tab, 1);
            assert!(!plan.rebuild_home, "{tab} must not rebuild home");
            assert!(!plan.rebuild_tab_grid, "{tab} must not rebuild tab grid");
            assert!(!plan.rebuild_hero, "{tab} must not rebuild hero");
        }

        let back_home = tracker.plan_for_tab("home", 1);
        assert!(!back_home.rebuild_home);
        assert!(!back_home.rebuild_hero);
    }

    #[test]
    fn secondary_tabs_rebuild_only_tab_grid_and_hero_mode_when_needed() {
        let mut tracker = TabRefreshTracker::default();
        tracker.mark_home_rendered(1);
        tracker.mark_hero_rendered("home", 1);

        let movies = tracker.plan_for_tab("movies", 1);
        assert!(!movies.rebuild_home);
        assert!(movies.rebuild_tab_grid);
        assert!(movies.rebuild_hero);
        tracker.mark_tab_grid_rendered("movies", 1);
        tracker.mark_hero_rendered("movies", 1);

        let movies_again = tracker.plan_for_tab("movies", 1);
        assert!(!movies_again.rebuild_home);
        assert!(!movies_again.rebuild_tab_grid);
        assert!(!movies_again.rebuild_hero);

        let tv = tracker.plan_for_tab("tv", 1);
        assert!(!tv.rebuild_home);
        assert!(tv.rebuild_tab_grid);
        assert!(!tv.rebuild_hero, "hero already in non-home mode for rev 1");
    }

    #[test]
    fn catalog_revision_bump_invalidates_stale_tabs() {
        let mut tracker = TabRefreshTracker::default();
        tracker.mark_home_rendered(1);
        tracker.mark_tab_grid_rendered("movies", 1);
        tracker.mark_hero_rendered("movies", 1);

        // Simulate My List / History / Region / Account / Catalog mutation bumping rev 1 -> 2.
        let movies = tracker.plan_for_tab("movies", 2);
        assert!(movies.rebuild_tab_grid);
        assert!(movies.rebuild_hero);
        let home = tracker.plan_for_tab("home", 2);
        assert!(home.rebuild_home);
        assert!(home.rebuild_hero);
    }

    #[test]
    fn back_action_closes_overlay_then_returns_home_then_exits() {
        use super::{BackAction, decide_back_action};

        assert_eq!(decide_back_action(true, false, false, false, false, "home"), BackAction::BlockedByUpdate);
        assert_eq!(decide_back_action(true, true, true, true, true, "movies"), BackAction::BlockedByUpdate);
        // Closes UI-open overlays in z-order even before Rust data has finished loading:
        assert_eq!(decide_back_action(false, true, true, true, false, "home"), BackAction::CloseDownloadPicker);
        assert_eq!(decide_back_action(false, false, true, true, false, "home"), BackAction::ClosePerson);
        assert_eq!(decide_back_action(false, false, false, true, false, "home"), BackAction::CloseDetails);
        assert_eq!(decide_back_action(false, false, false, false, true, "home"), BackAction::CloseOverlay);
        assert_eq!(decide_back_action(false, false, false, false, true, "settings"), BackAction::CloseOverlay);
        assert_eq!(decide_back_action(false, false, false, false, false, "movies"), BackAction::ReturnHome);
        assert_eq!(decide_back_action(false, false, false, false, false, "mylist"), BackAction::ReturnHome);
        assert_eq!(decide_back_action(false, false, false, false, false, "home"), BackAction::ExitApp);
    }

    #[test]
    fn overlay_guards_reject_late_results_after_close_or_reopen() {
        use super::OverlayGuards;

        let guards = OverlayGuards::default();

        // Title A opens, closes before async load finishes -> late result rejected.
        let det_a = guards.details.begin_open();
        assert!(guards.details.is_current(det_a));
        guards.details.close();
        assert!(!guards.details.is_current(det_a));
        assert!(guards.details.current_if_open().is_none());

        // Title B opens while Title A is still pending -> A rejected, B accepted.
        let det_b = guards.details.begin_open();
        assert!(!guards.details.is_current(det_a));
        assert!(guards.details.is_current(det_b));

        // Person & DownloadPicker follow the exact same late-response invalidation.
        let person_a = guards.person.begin_open();
        let dl_a = guards.dl_picker.begin_open();
        guards.person.close();
        guards.dl_picker.close();
        assert!(!guards.person.is_current(person_a));
        assert!(!guards.dl_picker.is_current(dl_a));
        assert!(guards.person.current_if_open().is_none());
        assert!(guards.dl_picker.current_if_open().is_none());
    }

    #[test]
    fn back_debounce_prevents_double_trigger_from_same_press() {
        use super::OverlayGuards;

        let guards = OverlayGuards::default();
        assert!(guards.try_claim_back(150));
        assert!(!guards.try_claim_back(150));
        std::thread::sleep(std::time::Duration::from_millis(165));
        assert!(guards.try_claim_back(150));
    }

    #[test]
    fn details_tasks_cancel_previous_lookup_on_replace_and_close() {
        use super::DetailsTaskSlots;
        use std::sync::Arc;
        use std::sync::atomic::{AtomicBool, Ordering};

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_time()
            .build()
            .expect("runtime");

        rt.block_on(async {
            let mut slots = DetailsTaskSlots::default();
            let a_done = Arc::new(AtomicBool::new(false));
            let a_flag = a_done.clone();
            let a_task = tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                a_flag.store(true, Ordering::SeqCst);
            });
            let a_abort = a_task.abort_handle();
            slots.replace_metadata(a_abort.clone());

            let b_done = Arc::new(AtomicBool::new(false));
            let b_flag = b_done.clone();
            let b_task = tokio::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                b_flag.store(true, Ordering::SeqCst);
            });
            let b_abort = b_task.abort_handle();
            slots.replace_metadata(b_abort.clone());
            tokio::task::yield_now().await;

            assert!(a_abort.is_finished(), "title A task must be aborted when title B replaces it");
            assert!(!b_abort.is_finished(), "title B task must remain active");

            // Closing Details cancels remaining metadata, episodes, and stream lookups.
            let ep_task = tokio::spawn(std::future::pending::<()>());
            let ep_abort = ep_task.abort_handle();
            slots.replace_episodes(ep_abort.clone());

            let st_task = tokio::spawn(std::future::pending::<()>());
            let st_abort = st_task.abort_handle();
            slots.replace_stream(st_abort.clone());

            slots.cancel_all();
            tokio::task::yield_now().await;

            assert!(b_abort.is_finished());
            assert!(ep_abort.is_finished());
            assert!(st_abort.is_finished());
            assert!(!a_done.load(Ordering::SeqCst));
            assert!(!b_done.load(Ordering::SeqCst));
        });
    }

    #[test]
    fn stale_details_result_gate_rejects_after_close_or_switch() {
        use super::{OverlayGuards, should_apply_details_event};

        let guards = OverlayGuards::default();
        let token_a = guards.details.begin_open();
        assert!(should_apply_details_event(&guards, token_a));

        // Open A -> Back -> Open B: A must never apply or trigger actions.
        guards.details.close();
        assert!(!should_apply_details_event(&guards, token_a));
        let token_b = guards.details.begin_open();
        assert!(!should_apply_details_event(&guards, token_a));
        assert!(should_apply_details_event(&guards, token_b));

        // Closing B rejects B as well, and dl_picker guard stays closed.
        guards.details.close();
        assert!(!should_apply_details_event(&guards, token_b));
        assert!(guards.dl_picker.current_if_open().is_none());
    }
}
