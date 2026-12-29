use cinova_core::MediaType;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone)]
pub enum PlatformEvent {
    SafeInsets {
        top_dp: f32,
        bottom_dp: f32,
    },
    ConnectivityChanged {
        online: bool,
    },
    AppResumed,
    BackPressed,
    ReduceMotionChanged {
        enabled: bool,
    },
    DeepLinkAuthTicket {
        ticket: String,
    },
    BiometricResult {
        success: bool,
        error: String,
    },
    PlayerSaveProgress {
        media_type: MediaType,
        tmdb_id: i64,
        season: i32,
        episode: i32,
        current_time_sec: f64,
        duration_sec: f64,
        title: String,
        episode_title: String,
        poster_path: Option<String>,
        backdrop_path: Option<String>,
        still_path: Option<String>,
        release_date: String,
        vote_average: f64,
        force_sync: bool,
    },
    PlayerWatchStart {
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
    },
    PlayerPlaybackEnded {
        media_type: MediaType,
        tmdb_id: i64,
        season: i32,
        episode: i32,
    },
    PlayerClosed,
    RequestDubSwitch {
        tmdb_id: i64,
        media_type: MediaType,
        season: i32,
        episode: i32,
        subject_id: String,
        detail_path: String,
    },
    RequestNextEpisode {
        tv_id: i64,
        current_season: i32,
        current_episode: i32,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePlayerPayload {
    pub media_type: String,
    pub tmdb_id: i64,
    pub season: i32,
    pub episode: i32,
    pub title: String,
    pub episode_title: String,
    pub episode_heading: String,
    pub poster_path: String,
    pub backdrop_path: String,
    pub still_path: String,
    pub release_date: String,
    pub vote_average: f64,
    pub resume_seconds: f64,
    pub autoplay_next_episode: bool,
    pub subject_id: String,
    pub trailer_url: String,
    pub session_cookie: String,
    pub preserve_position: bool,
    pub is_preloaded_next: bool,
    pub error: String,
    pub sources: Vec<cinova_core::StreamSource>,
    pub subtitles: Vec<cinova_core::SubtitleTrack>,
    pub dubs: Vec<cinova_core::AudioDub>,
}

#[derive(Debug, Clone)]
pub struct EnvPaths {
    pub files_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub initial_online: bool,
}

#[cfg(target_os = "android")]
pub use crate::android_bridge::*;

#[cfg(not(target_os = "android"))]
mod desktop_stub {
    use super::*;
    use std::sync::{Mutex, OnceLock};
    use tokio::sync::mpsc::UnboundedSender;

    static EVENT_TX: OnceLock<Mutex<Option<UnboundedSender<PlatformEvent>>>> = OnceLock::new();

    pub fn register_event_sender(tx: UnboundedSender<PlatformEvent>) {
        let lock = EVENT_TX.get_or_init(|| Mutex::new(None));
        if let Ok(mut g) = lock.lock() {
            *g = Some(tx);
        }
    }

    pub fn get_env_paths() -> EnvPaths {
        let base = std::env::temp_dir().join("cinova_native_desktop");
        EnvPaths {
            files_dir: base.join("files"),
            cache_dir: base.join("cache"),
            initial_online: true,
        }
    }

    pub fn mark_ui_ready() {}
    pub fn launch_native_player(_payload_json: &str) {}
    pub fn update_native_player_payload(_payload_json: &str) {}
    pub fn launch_embed_player(_payload_json: &str) {}
    pub fn is_biometric_available() -> bool {
        false
    }
    pub fn launch_biometric_prompt(_title: &str, _subtitle: &str) {}
    pub fn open_browser_url(_url: &str) -> bool {
        false
    }
    pub fn copy_to_clipboard(_label: &str, _text: &str) {}
    pub fn share_text_payload(_title: &str, _text: &str) {}
    pub fn post_notification(_id: i32, _title: &str, _body: &str) {}
    pub fn request_notifications_permission() {}
    pub fn vault_save(_key: &str, _value: &str) -> bool {
        true
    }
    pub fn vault_load(_key: &str) -> Option<String> {
        None
    }
    pub fn vault_clear(_key: &str) {}
    pub fn current_safe_insets() -> (f32, f32) {
        (0.0, 0.0)
    }
    pub fn exit_app() {}
}

#[cfg(not(target_os = "android"))]
pub use desktop_stub::*;
