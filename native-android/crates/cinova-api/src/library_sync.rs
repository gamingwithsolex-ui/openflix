use crate::client::{ApiResult, CinovaClient};
use cinova_core::{
    MediaItem, MediaType, PlaybackProgressEntry, UserPreferences, UserProfile, WatchHistoryEntry,
    progress_entry_key,
};
use cinova_storage::StorageRepo;
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawRemoteProgress {
    pub id: i64,
    pub media_type: String,
    #[serde(default)]
    pub season: Option<i32>,
    #[serde(default)]
    pub episode: Option<i32>,
    #[serde(default)]
    pub current_time: f64,
    #[serde(default)]
    pub duration: f64,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub episode_title: String,
    #[serde(default)]
    pub poster_path: Option<String>,
    #[serde(default)]
    pub backdrop_path: Option<String>,
    #[serde(default)]
    pub still_path: Option<String>,
    #[serde(default)]
    pub release_date: String,
    #[serde(default)]
    pub year: String,
    #[serde(default)]
    pub vote_average: f64,
    #[serde(default)]
    pub updated_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawRemoteHistory {
    pub id: i64,
    pub media_type: String,
    #[serde(default)]
    pub season: Option<i32>,
    #[serde(default)]
    pub episode: Option<i32>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub episode_title: String,
    #[serde(default)]
    pub poster_path: Option<String>,
    #[serde(default)]
    pub backdrop_path: Option<String>,
    #[serde(default)]
    pub still_path: Option<String>,
    #[serde(default)]
    pub release_date: String,
    #[serde(default)]
    pub year: String,
    #[serde(default)]
    pub vote_average: f64,
    #[serde(default)]
    pub last_watched_at: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUserStateResponse {
    #[serde(default)]
    pub user: Option<UserProfile>,
    #[serde(default)]
    pub watchlist: Vec<MediaItem>,
    #[serde(default)]
    pub continue_watching: Vec<RawRemoteProgress>,
    #[serde(default)]
    pub recently_watched: Vec<RawRemoteHistory>,
    #[serde(default)]
    pub progress_map: std::collections::HashMap<String, RawRemoteProgress>,
    #[serde(default)]
    pub preferences: Option<RemotePreferences>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemotePreferences {
    #[serde(default = "default_region")]
    pub region: String,
    #[serde(default = "default_true")]
    pub show_watch_providers: bool,
    #[serde(default = "default_provider")]
    pub preferred_provider: String,
    #[serde(default = "default_true")]
    pub autoplay_next_episode: bool,
}

fn default_region() -> String {
    "US".into()
}
fn default_true() -> bool {
    true
}
fn default_provider() -> String {
    "stream".into()
}

fn map_remote_progress(p: RawRemoteProgress) -> PlaybackProgressEntry {
    let media_type = MediaType::from_raw(Some(&p.media_type));
    let key = progress_entry_key(media_type, p.id, p.season, p.episode);
    let pct = if p.duration > 0.0 {
        ((p.current_time / p.duration) * 100.0).round().clamp(4.0, 99.0) as i32
    } else {
        12
    };
    PlaybackProgressEntry {
        key,
        id: p.id,
        media_type,
        title: p.title,
        poster_path: p.poster_path,
        backdrop_path: p.backdrop_path,
        still_path: p.still_path,
        release_date: p.release_date,
        year: p.year,
        vote_average: p.vote_average,
        season: p.season,
        episode: p.episode,
        episode_title: p.episode_title,
        current_time: p.current_time,
        duration: p.duration,
        percent: pct,
        completed: p.completed,
        updated_at: p.updated_at,
    }
}

fn map_remote_history(h: RawRemoteHistory) -> WatchHistoryEntry {
    let media_type = MediaType::from_raw(Some(&h.media_type));
    let key = progress_entry_key(media_type, h.id, h.season, h.episode);
    WatchHistoryEntry {
        key,
        id: h.id,
        media_type,
        title: h.title,
        poster_path: h.poster_path,
        backdrop_path: h.backdrop_path,
        still_path: h.still_path,
        release_date: h.release_date,
        year: h.year,
        vote_average: h.vote_average,
        season: h.season,
        episode: h.episode,
        episode_title: h.episode_title,
        last_watched_at: h.last_watched_at,
    }
}

pub async fn pull_remote_state_into_storage(
    client: &CinovaClient,
    storage: &StorageRepo,
    owner_key: &str,
) -> ApiResult<RemoteUserStateResponse> {
    let state: RemoteUserStateResponse = client.get_json("/api/user/state").await?;
    storage.replace_watchlist(owner_key, &state.watchlist)?;

    let mapped_history: Vec<WatchHistoryEntry> = state
        .recently_watched
        .iter()
        .cloned()
        .map(map_remote_history)
        .collect();
    storage.replace_history(owner_key, &mapped_history)?;

    let mapped_progress: Vec<PlaybackProgressEntry> = state
        .progress_map
        .values()
        .cloned()
        .map(map_remote_progress)
        .collect();
    storage.replace_progress(owner_key, &mapped_progress)?;

    if let Some(ref remote_pref) = state.preferences {
        let local_bio = storage
            .get_preferences(owner_key)
            .map(|p| p.biometric_lock_enabled)
            .unwrap_or(false);
        let merged = UserPreferences {
            region: remote_pref.region.clone(),
            show_watch_providers: remote_pref.show_watch_providers,
            preferred_provider: remote_pref.preferred_provider.clone(),
            autoplay_next_episode: remote_pref.autoplay_next_episode,
            biometric_lock_enabled: local_bio,
        };
        storage.save_preferences(owner_key, &merged)?;
    }

    Ok(state)
}

pub async fn push_watchlist_add(client: &CinovaClient, item: &MediaItem) -> ApiResult<()> {
    let _: serde_json::Value = client
        .request_json(reqwest::Method::POST, "/api/user/watchlist", Some(&item))
        .await?;
    Ok(())
}

pub async fn push_watchlist_remove(
    client: &CinovaClient,
    media_type: MediaType,
    id: i64,
) -> ApiResult<()> {
    let path = format!("/api/user/watchlist/{}/{}", media_type.as_str(), id);
    let _: serde_json::Value = client
        .request_json(reqwest::Method::DELETE, &path, None::<&serde_json::Value>)
        .await?;
    Ok(())
}

pub async fn push_progress(
    client: &CinovaClient,
    entry: &PlaybackProgressEntry,
) -> ApiResult<()> {
    let body = json!({
        "id": entry.id,
        "mediaType": entry.media_type.as_str(),
        "season": entry.season,
        "episode": entry.episode,
        "currentTime": entry.current_time,
        "duration": entry.duration,
        "completed": entry.completed,
        "title": entry.title,
        "episodeTitle": entry.episode_title,
        "posterPath": entry.poster_path,
        "backdropPath": entry.backdrop_path,
        "stillPath": entry.still_path,
        "releaseDate": entry.release_date,
        "voteAverage": entry.vote_average,
        "updatedAt": entry.updated_at,
    });
    let _: serde_json::Value = client
        .request_json(reqwest::Method::PUT, "/api/user/progress", Some(&body))
        .await?;
    Ok(())
}

pub async fn push_dismiss_continue_watching(
    client: &CinovaClient,
    media_type: MediaType,
    id: i64,
    season: Option<i32>,
    episode: Option<i32>,
) -> ApiResult<()> {
    let qs = match (media_type, season, episode) {
        (MediaType::Tv, Some(s), Some(e)) => format!("?season={s}&episode={e}"),
        _ => String::new(),
    };
    let path = format!(
        "/api/user/progress/continue/{}/{}{}",
        media_type.as_str(),
        id,
        qs
    );
    let _: serde_json::Value = client
        .request_json(reqwest::Method::DELETE, &path, None::<&serde_json::Value>)
        .await?;
    Ok(())
}

pub async fn push_record_history(
    client: &CinovaClient,
    entry: &WatchHistoryEntry,
) -> ApiResult<()> {
    let body = json!({
        "id": entry.id,
        "mediaType": entry.media_type.as_str(),
        "season": entry.season,
        "episode": entry.episode,
        "title": entry.title,
        "episodeTitle": entry.episode_title,
        "posterPath": entry.poster_path,
        "backdropPath": entry.backdrop_path,
        "stillPath": entry.still_path,
        "releaseDate": entry.release_date,
        "voteAverage": entry.vote_average,
        "watchedAt": entry.last_watched_at,
    });
    let _: serde_json::Value = client
        .request_json(reqwest::Method::POST, "/api/user/history", Some(&body))
        .await?;
    Ok(())
}

pub async fn push_remove_history(
    client: &CinovaClient,
    media_type: MediaType,
    id: i64,
    season: Option<i32>,
    episode: Option<i32>,
) -> ApiResult<()> {
    let qs = match (media_type, season, episode) {
        (MediaType::Tv, Some(s), Some(e)) => format!("?season={s}&episode={e}"),
        _ => String::new(),
    };
    let path = format!("/api/user/history/{}/{}{}", media_type.as_str(), id, qs);
    let _: serde_json::Value = client
        .request_json(reqwest::Method::DELETE, &path, None::<&serde_json::Value>)
        .await?;
    Ok(())
}

pub async fn push_clear_history(client: &CinovaClient) -> ApiResult<()> {
    let _: serde_json::Value = client
        .request_json(
            reqwest::Method::DELETE,
            "/api/user/history",
            None::<&serde_json::Value>,
        )
        .await?;
    Ok(())
}

pub async fn push_sync_batch(
    client: &CinovaClient,
    watchlist: &[MediaItem],
    progress: &[PlaybackProgressEntry],
    history: &[WatchHistoryEntry],
    prefs: &UserPreferences,
) -> ApiResult<RemoteUserStateResponse> {
    let prog_json: Vec<serde_json::Value> = progress
        .iter()
        .map(|entry| {
            json!({
                "id": entry.id,
                "mediaType": entry.media_type.as_str(),
                "season": entry.season,
                "episode": entry.episode,
                "currentTime": entry.current_time,
                "duration": entry.duration,
                "completed": entry.completed,
                "title": entry.title,
                "episodeTitle": entry.episode_title,
                "posterPath": entry.poster_path,
                "backdropPath": entry.backdrop_path,
                "stillPath": entry.still_path,
                "releaseDate": entry.release_date,
                "voteAverage": entry.vote_average,
                "updatedAt": entry.updated_at,
            })
        })
        .collect();

    let hist_json: Vec<serde_json::Value> = history
        .iter()
        .map(|entry| {
            json!({
                "id": entry.id,
                "mediaType": entry.media_type.as_str(),
                "season": entry.season,
                "episode": entry.episode,
                "title": entry.title,
                "episodeTitle": entry.episode_title,
                "posterPath": entry.poster_path,
                "backdropPath": entry.backdrop_path,
                "stillPath": entry.still_path,
                "releaseDate": entry.release_date,
                "voteAverage": entry.vote_average,
                "watchedAt": entry.last_watched_at,
            })
        })
        .collect();

    let body = json!({
        "watchlist": watchlist,
        "progress": prog_json,
        "history": hist_json,
        "preferences": {
            "region": prefs.region,
            "showWatchProviders": prefs.show_watch_providers,
            "preferredProvider": prefs.preferred_provider,
            "autoplayNextEpisode": prefs.autoplay_next_episode,
        }
    });
    client
        .request_json(reqwest::Method::POST, "/api/user/sync", Some(&body))
        .await
}

pub async fn push_preferences(
    client: &CinovaClient,
    prefs: &UserPreferences,
) -> ApiResult<()> {
    let body = json!({
        "region": prefs.region,
        "showWatchProviders": prefs.show_watch_providers,
        "preferredProvider": prefs.preferred_provider,
        "autoplayNextEpisode": prefs.autoplay_next_episode,
    });
    let _: serde_json::Value = client
        .request_json(reqwest::Method::PUT, "/api/user/preferences", Some(&body))
        .await?;
    Ok(())
}

pub async fn flush_pending_sync_ops(
    client: &CinovaClient,
    storage: &StorageRepo,
    owner_key: &str,
) -> ApiResult<usize> {
    let ops = storage.list_sync_ops(owner_key)?;
    let mut synced = 0usize;
    for op in ops {
        let res = match op.op_type.as_str() {
            "watchlist_add" => {
                if let Ok(item) = serde_json::from_str::<MediaItem>(&op.payload_json) {
                    push_watchlist_add(client, &item).await
                } else {
                    Ok(())
                }
            }
            "watchlist_remove" => {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&op.payload_json) {
                    let mt = MediaType::from_raw(v.get("mediaType").and_then(|s| s.as_str()));
                    let id = v.get("id").and_then(|n| n.as_i64()).unwrap_or(0);
                    if id > 0 {
                        push_watchlist_remove(client, mt, id).await
                    } else {
                        Ok(())
                    }
                } else {
                    Ok(())
                }
            }
            "progress_put" => {
                if let Ok(entry) = serde_json::from_str::<PlaybackProgressEntry>(&op.payload_json) {
                    push_progress(client, &entry).await
                } else {
                    Ok(())
                }
            }
            "history_post" => {
                if let Ok(entry) = serde_json::from_str::<WatchHistoryEntry>(&op.payload_json) {
                    push_record_history(client, &entry).await
                } else {
                    Ok(())
                }
            }
            "preferences_put" => {
                if let Ok(prefs) = serde_json::from_str::<UserPreferences>(&op.payload_json) {
                    push_preferences(client, &prefs).await
                } else {
                    Ok(())
                }
            }
            _ => Ok(()),
        };
        if res.is_ok() {
            let _ = storage.delete_sync_op(op.id);
            synced += 1;
        } else {
            break;
        }
    }
    Ok(synced)
}
