use crate::schema::apply_migrations;
use cinova_core::{
    MediaItem, MediaType, PlaybackProgressEntry, UserPreferences, WatchHistoryEntry,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("SQLite error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Storage lock poisoned")]
    LockPoisoned,
}

pub const GLASS_STYLE_META_KEY: &str = "ui_glass_style";
pub const DEFAULT_GLASS_STYLE: &str = "4px";
pub const GLASS_STYLES: [&str; 5] = ["0px", "4px", "8px", "14px", "solid"];

pub fn normalize_glass_style(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "0px" | "0" | "none" => "0px",
        "4px" | "4" | "default" => "4px",
        "8px" | "8" => "8px",
        "14px" | "14" => "14px",
        "solid" | "opaque" | "reduce" => "solid",
        _ => DEFAULT_GLASS_STYLE,
    }
}

pub fn glass_style_to_index(raw: &str) -> i32 {
    match normalize_glass_style(raw) {
        "0px" => 0,
        "4px" => 1,
        "8px" => 2,
        "14px" => 3,
        "solid" => 4,
        _ => 1,
    }
}

pub fn glass_style_from_index(index: i32) -> &'static str {
    match index {
        0 => "0px",
        1 => "4px",
        2 => "8px",
        3 => "14px",
        4 => "solid",
        _ => DEFAULT_GLASS_STYLE,
    }
}

pub type StorageResult<T> = Result<T, StorageError>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingSyncOp {
    pub id: i64,
    pub op_type: String,
    pub payload_json: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEntry {
    pub download_key: String,
    pub tmdb_id: i64,
    pub media_type: MediaType,
    pub title: String,
    pub episode_title: String,
    pub season: i32,
    pub episode: i32,
    pub poster_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub still_path: Option<String>,
    pub release_date: String,
    pub vote_average: f64,
    pub quality_label: String,
    pub audio_label: String,
    pub subtitle_lang: String,
    pub subtitle_label: String,
    pub video_path: String,
    pub subtitle_path: String,
    pub bytes_downloaded: i64,
    pub total_bytes: i64,
    pub status: String,
    pub error_message: String,
    pub watched: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone)]
pub struct StorageRepo {
    conn: Arc<Mutex<Connection>>,
}

impl StorageRepo {
    pub fn open_path(path: impl AsRef<Path>) -> StorageResult<Self> {
        if let Some(parent) = path.as_ref().parent()
            && !parent.as_os_str().is_empty()
        {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        apply_migrations(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn open_in_memory() -> StorageResult<Self> {
        let conn = Connection::open_in_memory()?;
        apply_migrations(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> StorageResult<T>) -> StorageResult<T> {
        let guard = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        f(&guard)
    }

    pub fn now_ms() -> i64 {
        chrono::Utc::now().timestamp_millis()
    }

    pub fn get_meta(&self, key: &str) -> StorageResult<Option<String>> {
        self.with_conn(|conn| {
            let val = conn
                .query_row(
                    "SELECT value FROM app_meta WHERE key = ?1",
                    params![key],
                    |row| row.get::<_, String>(0),
                )
                .optional()?;
            Ok(val)
        })
    }

    pub fn set_meta(&self, key: &str, value: &str) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_meta (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![key, value, now],
            )?;
            Ok(())
        })
    }

    pub fn delete_meta(&self, key: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM app_meta WHERE key = ?1", params![key])?;
            Ok(())
        })
    }

    pub fn get_glass_style(&self) -> StorageResult<&'static str> {
        let raw = self.get_meta(GLASS_STYLE_META_KEY)?;
        Ok(raw
            .as_deref()
            .map(normalize_glass_style)
            .unwrap_or(DEFAULT_GLASS_STYLE))
    }

    pub fn set_glass_style(&self, raw: &str) -> StorageResult<&'static str> {
        let normalized = normalize_glass_style(raw);
        self.set_meta(GLASS_STYLE_META_KEY, normalized)?;
        Ok(normalized)
    }

    // --- Watchlist ---

    pub fn get_watchlist(&self, owner_key: &str) -> StorageResult<Vec<MediaItem>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT tmdb_id, media_type, title, overview, poster_path, backdrop_path,
                        release_date, year, vote_average, genre_ids_json
                 FROM watchlist WHERE owner_key = ?1 ORDER BY added_at DESC",
            )?;
            let rows = stmt.query_map(params![owner_key], |row| {
                let genre_json: String = row.get(9)?;
                let genre_ids: Vec<i64> = serde_json::from_str(&genre_json).unwrap_or_default();
                let mt_raw: String = row.get(1)?;
                Ok(MediaItem {
                    id: row.get(0)?,
                    media_type: MediaType::from_raw(Some(&mt_raw)),
                    title: row.get(2)?,
                    overview: row.get(3)?,
                    poster_path: row.get(4)?,
                    backdrop_path: row.get(5)?,
                    release_date: row.get(6)?,
                    year: row.get(7)?,
                    vote_average: row.get(8)?,
                    genre_ids,
                    ..MediaItem::default()
                })
            })?;
            let mut items = Vec::new();
            for item in rows {
                items.push(item?);
            }
            Ok(items)
        })
    }

    pub fn is_in_watchlist(&self, owner_key: &str, item_key: &str) -> StorageResult<bool> {
        self.with_conn(|conn| {
            let exists: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM watchlist WHERE owner_key = ?1 AND item_key = ?2",
                    params![owner_key, item_key],
                    |row| row.get(0),
                )
                .optional()?;
            Ok(exists.is_some())
        })
    }

    pub fn toggle_watchlist(&self, owner_key: &str, item: &MediaItem) -> StorageResult<bool> {
        let key = item.item_key();
        let now = Self::now_ms();
        let genre_json = serde_json::to_string(&item.genre_ids)?;
        self.with_conn(|conn| {
            let deleted = conn.execute(
                "DELETE FROM watchlist WHERE owner_key = ?1 AND item_key = ?2",
                params![owner_key, key],
            )?;
            if deleted > 0 {
                return Ok(false);
            }
            conn.execute(
                "INSERT INTO watchlist (
                    owner_key, item_key, tmdb_id, media_type, title, overview, poster_path,
                    backdrop_path, release_date, year, vote_average, genre_ids_json, added_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    owner_key,
                    key,
                    item.id,
                    item.media_type.as_str(),
                    item.title,
                    item.overview,
                    item.poster_path,
                    item.backdrop_path,
                    item.release_date,
                    item.derived_year(),
                    item.vote_average,
                    genre_json,
                    now,
                ],
            )?;
            Ok(true)
        })
    }

    pub fn replace_watchlist(&self, owner_key: &str, items: &[MediaItem]) -> StorageResult<()> {
        let base_ts = Self::now_ms();
        self.with_conn(|conn| {
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "DELETE FROM watchlist WHERE owner_key = ?1",
                params![owner_key],
            )?;
            for (idx, item) in items.iter().enumerate() {
                let genre_json = serde_json::to_string(&item.genre_ids)?;
                tx.execute(
                    "INSERT INTO watchlist (
                        owner_key, item_key, tmdb_id, media_type, title, overview, poster_path,
                        backdrop_path, release_date, year, vote_average, genre_ids_json, added_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        owner_key,
                        item.item_key(),
                        item.id,
                        item.media_type.as_str(),
                        item.title,
                        item.overview,
                        item.poster_path,
                        item.backdrop_path,
                        item.release_date,
                        item.derived_year(),
                        item.vote_average,
                        genre_json,
                        base_ts - idx as i64,
                    ],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
    }

    // --- Watch History ---

    pub fn get_history(&self, owner_key: &str, limit: usize) -> StorageResult<Vec<WatchHistoryEntry>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT history_key, tmdb_id, media_type, title, poster_path, backdrop_path,
                        still_path, release_date, year, vote_average, season, episode,
                        episode_title, last_watched_at
                 FROM watch_history WHERE owner_key = ?1
                 ORDER BY last_watched_at DESC LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![owner_key, limit as i64], |row| {
                let mt_raw: String = row.get(2)?;
                Ok(WatchHistoryEntry {
                    key: row.get(0)?,
                    id: row.get(1)?,
                    media_type: MediaType::from_raw(Some(&mt_raw)),
                    title: row.get(3)?,
                    poster_path: row.get(4)?,
                    backdrop_path: row.get(5)?,
                    still_path: row.get(6)?,
                    release_date: row.get(7)?,
                    year: row.get(8)?,
                    vote_average: row.get(9)?,
                    season: row.get(10)?,
                    episode: row.get(11)?,
                    episode_title: row.get(12)?,
                    last_watched_at: row.get(13)?,
                })
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn record_history(&self, owner_key: &str, entry: &WatchHistoryEntry) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO watch_history (
                    owner_key, history_key, tmdb_id, media_type, title, poster_path,
                    backdrop_path, still_path, release_date, year, vote_average,
                    season, episode, episode_title, last_watched_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
                 ON CONFLICT(owner_key, history_key) DO UPDATE SET
                    title = excluded.title,
                    poster_path = COALESCE(excluded.poster_path, watch_history.poster_path),
                    backdrop_path = COALESCE(excluded.backdrop_path, watch_history.backdrop_path),
                    still_path = COALESCE(excluded.still_path, watch_history.still_path),
                    season = excluded.season,
                    episode = excluded.episode,
                    episode_title = excluded.episode_title,
                    last_watched_at = excluded.last_watched_at",
                params![
                    owner_key,
                    entry.key,
                    entry.id,
                    entry.media_type.as_str(),
                    entry.title,
                    entry.poster_path,
                    entry.backdrop_path,
                    entry.still_path,
                    entry.release_date,
                    entry.year,
                    entry.vote_average,
                    entry.season,
                    entry.episode,
                    entry.episode_title,
                    entry.last_watched_at,
                ],
            )?;
            Ok(())
        })
    }

    pub fn remove_history_entry(&self, owner_key: &str, history_key: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM watch_history WHERE owner_key = ?1 AND history_key = ?2",
                params![owner_key, history_key],
            )?;
            Ok(())
        })
    }

    pub fn clear_history(&self, owner_key: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM watch_history WHERE owner_key = ?1",
                params![owner_key],
            )?;
            Ok(())
        })
    }

    pub fn replace_history(&self, owner_key: &str, items: &[WatchHistoryEntry]) -> StorageResult<()> {
        self.with_conn(|conn| {
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "DELETE FROM watch_history WHERE owner_key = ?1",
                params![owner_key],
            )?;
            for entry in items {
                tx.execute(
                    "INSERT INTO watch_history (
                        owner_key, history_key, tmdb_id, media_type, title, poster_path,
                        backdrop_path, still_path, release_date, year, vote_average,
                        season, episode, episode_title, last_watched_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                    params![
                        owner_key,
                        entry.key,
                        entry.id,
                        entry.media_type.as_str(),
                        entry.title,
                        entry.poster_path,
                        entry.backdrop_path,
                        entry.still_path,
                        entry.release_date,
                        entry.year,
                        entry.vote_average,
                        entry.season,
                        entry.episode,
                        entry.episode_title,
                        entry.last_watched_at,
                    ],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
    }

    // --- Playback Progress & Continue Watching ---

    pub fn save_progress(&self, owner_key: &str, entry: &PlaybackProgressEntry) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO playback_progress (
                    owner_key, progress_key, tmdb_id, media_type, title, poster_path,
                    backdrop_path, still_path, release_date, year, vote_average,
                    season, episode, episode_title, position_seconds, duration_seconds,
                    percent, completed, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
                 ON CONFLICT(owner_key, progress_key) DO UPDATE SET
                    title = excluded.title,
                    poster_path = COALESCE(excluded.poster_path, playback_progress.poster_path),
                    backdrop_path = COALESCE(excluded.backdrop_path, playback_progress.backdrop_path),
                    still_path = COALESCE(excluded.still_path, playback_progress.still_path),
                    season = excluded.season,
                    episode = excluded.episode,
                    episode_title = excluded.episode_title,
                    position_seconds = excluded.position_seconds,
                    duration_seconds = excluded.duration_seconds,
                    percent = excluded.percent,
                    completed = excluded.completed,
                    updated_at = excluded.updated_at",
                params![
                    owner_key,
                    entry.key,
                    entry.id,
                    entry.media_type.as_str(),
                    entry.title,
                    entry.poster_path,
                    entry.backdrop_path,
                    entry.still_path,
                    entry.release_date,
                    entry.year,
                    entry.vote_average,
                    entry.season,
                    entry.episode,
                    entry.episode_title,
                    entry.current_time,
                    entry.duration,
                    entry.percent,
                    i32::from(entry.completed),
                    entry.updated_at,
                ],
            )?;
            Ok(())
        })
    }

    pub fn get_continue_watching(
        &self,
        owner_key: &str,
        limit: usize,
    ) -> StorageResult<Vec<PlaybackProgressEntry>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT progress_key, tmdb_id, media_type, title, poster_path, backdrop_path,
                        still_path, release_date, year, vote_average, season, episode,
                        episode_title, position_seconds, duration_seconds, percent, completed, updated_at
                 FROM playback_progress
                 WHERE owner_key = ?1 AND completed = 0 AND position_seconds > 5.0
                 ORDER BY updated_at DESC LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![owner_key, (limit * 3) as i64], |row| {
                let mt_raw: String = row.get(2)?;
                Ok(PlaybackProgressEntry {
                    key: row.get(0)?,
                    id: row.get(1)?,
                    media_type: MediaType::from_raw(Some(&mt_raw)),
                    title: row.get(3)?,
                    poster_path: row.get(4)?,
                    backdrop_path: row.get(5)?,
                    still_path: row.get(6)?,
                    release_date: row.get(7)?,
                    year: row.get(8)?,
                    vote_average: row.get(9)?,
                    season: row.get(10)?,
                    episode: row.get(11)?,
                    episode_title: row.get(12)?,
                    current_time: row.get(13)?,
                    duration: row.get(14)?,
                    percent: row.get(15)?,
                    completed: row.get::<_, i32>(16)? != 0,
                    updated_at: row.get(17)?,
                })
            })?;
            let mut seen_tv_ids = std::collections::HashSet::new();
            let mut out = Vec::new();
            for row in rows {
                let entry = row?;
                if entry.media_type == MediaType::Tv && !seen_tv_ids.insert(entry.id) {
                    continue;
                }
                out.push(entry);
                if out.len() >= limit {
                    break;
                }
            }
            Ok(out)
        })
    }

    pub fn get_progress_for_key(
        &self,
        owner_key: &str,
        progress_key: &str,
    ) -> StorageResult<Option<PlaybackProgressEntry>> {
        self.with_conn(|conn| {
            let row = conn
                .query_row(
                    "SELECT progress_key, tmdb_id, media_type, title, poster_path, backdrop_path,
                            still_path, release_date, year, vote_average, season, episode,
                            episode_title, position_seconds, duration_seconds, percent, completed, updated_at
                     FROM playback_progress WHERE owner_key = ?1 AND progress_key = ?2",
                    params![owner_key, progress_key],
                    |row| {
                        let mt_raw: String = row.get(2)?;
                        Ok(PlaybackProgressEntry {
                            key: row.get(0)?,
                            id: row.get(1)?,
                            media_type: MediaType::from_raw(Some(&mt_raw)),
                            title: row.get(3)?,
                            poster_path: row.get(4)?,
                            backdrop_path: row.get(5)?,
                            still_path: row.get(6)?,
                            release_date: row.get(7)?,
                            year: row.get(8)?,
                            vote_average: row.get(9)?,
                            season: row.get(10)?,
                            episode: row.get(11)?,
                            episode_title: row.get(12)?,
                            current_time: row.get(13)?,
                            duration: row.get(14)?,
                            percent: row.get(15)?,
                            completed: row.get::<_, i32>(16)? != 0,
                            updated_at: row.get(17)?,
                        })
                    },
                )
                .optional()?;
            Ok(row)
        })
    }

    pub fn remove_progress(&self, owner_key: &str, progress_key: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM playback_progress WHERE owner_key = ?1 AND progress_key = ?2",
                params![owner_key, progress_key],
            )?;
            Ok(())
        })
    }

    pub fn get_progress(
        &self,
        owner_key: &str,
        progress_key: &str,
    ) -> StorageResult<Option<PlaybackProgressEntry>> {
        self.with_conn(|conn| {
            Ok(conn.query_row(
                "SELECT progress_key, tmdb_id, media_type, title, poster_path, backdrop_path,
                        still_path, release_date, year, vote_average, season, episode,
                        episode_title, position_seconds, duration_seconds, percent, completed, updated_at
                 FROM playback_progress
                 WHERE owner_key = ?1 AND progress_key = ?2",
                params![owner_key, progress_key],
                |row| {
                    let mt_raw: String = row.get(2)?;
                    Ok(PlaybackProgressEntry {
                        key: row.get(0)?,
                        id: row.get(1)?,
                        media_type: MediaType::from_raw(Some(&mt_raw)),
                        title: row.get(3)?,
                        poster_path: row.get(4)?,
                        backdrop_path: row.get(5)?,
                        still_path: row.get(6)?,
                        release_date: row.get(7)?,
                        year: row.get(8)?,
                        vote_average: row.get(9)?,
                        season: row.get(10)?,
                        episode: row.get(11)?,
                        episode_title: row.get(12)?,
                        current_time: row.get(13)?,
                        duration: row.get(14)?,
                        percent: row.get(15)?,
                        completed: row.get::<_, i32>(16)? != 0,
                        updated_at: row.get(17)?,
                    })
                },
            )
            .optional()?)
        })
    }

    pub fn get_all_progress(&self, owner_key: &str) -> StorageResult<Vec<PlaybackProgressEntry>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT progress_key, tmdb_id, media_type, title, poster_path, backdrop_path,
                        still_path, release_date, year, vote_average, season, episode,
                        episode_title, position_seconds, duration_seconds, percent, completed, updated_at
                 FROM playback_progress
                 WHERE owner_key = ?1
                 ORDER BY updated_at DESC LIMIT 250",
            )?;
            let rows = stmt.query_map(params![owner_key], |row| {
                let mt_raw: String = row.get(2)?;
                Ok(PlaybackProgressEntry {
                    key: row.get(0)?,
                    id: row.get(1)?,
                    media_type: MediaType::from_raw(Some(&mt_raw)),
                    title: row.get(3)?,
                    poster_path: row.get(4)?,
                    backdrop_path: row.get(5)?,
                    still_path: row.get(6)?,
                    release_date: row.get(7)?,
                    year: row.get(8)?,
                    vote_average: row.get(9)?,
                    season: row.get(10)?,
                    episode: row.get(11)?,
                    episode_title: row.get(12)?,
                    current_time: row.get(13)?,
                    duration: row.get(14)?,
                    percent: row.get(15)?,
                    completed: row.get::<_, i32>(16)? != 0,
                    updated_at: row.get(17)?,
                })
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn replace_progress(
        &self,
        owner_key: &str,
        items: &[PlaybackProgressEntry],
    ) -> StorageResult<()> {
        self.with_conn(|conn| {
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "DELETE FROM playback_progress WHERE owner_key = ?1",
                params![owner_key],
            )?;
            for entry in items {
                tx.execute(
                    "INSERT INTO playback_progress (
                        owner_key, progress_key, tmdb_id, media_type, title, poster_path,
                        backdrop_path, still_path, release_date, year, vote_average,
                        season, episode, episode_title, position_seconds, duration_seconds,
                        percent, completed, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
                    params![
                        owner_key,
                        entry.key,
                        entry.id,
                        entry.media_type.as_str(),
                        entry.title,
                        entry.poster_path,
                        entry.backdrop_path,
                        entry.still_path,
                        entry.release_date,
                        entry.year,
                        entry.vote_average,
                        entry.season,
                        entry.episode,
                        entry.episode_title,
                        entry.current_time,
                        entry.duration,
                        entry.percent,
                        i32::from(entry.completed),
                        entry.updated_at,
                    ],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
    }

    // --- Preferences ---

    pub fn get_preferences(&self, owner_key: &str) -> StorageResult<UserPreferences> {
        self.with_conn(|conn| {
            let pref = conn
                .query_row(
                    "SELECT region, show_watch_providers, preferred_provider, autoplay_next_episode, biometric_lock_enabled
                     FROM user_preferences WHERE owner_key = ?1",
                    params![owner_key],
                    |row| {
                        Ok(UserPreferences {
                            region: row.get(0)?,
                            show_watch_providers: row.get::<_, i32>(1)? != 0,
                            preferred_provider: row.get(2)?,
                            autoplay_next_episode: row.get::<_, i32>(3)? != 0,
                            biometric_lock_enabled: row.get::<_, i32>(4)? != 0,
                        })
                    },
                )
                .optional()?;
            Ok(pref.unwrap_or_default())
        })
    }

    pub fn save_preferences(&self, owner_key: &str, prefs: &UserPreferences) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO user_preferences (
                    owner_key, region, show_watch_providers, preferred_provider,
                    autoplay_next_episode, biometric_lock_enabled, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(owner_key) DO UPDATE SET
                    region = excluded.region,
                    show_watch_providers = excluded.show_watch_providers,
                    preferred_provider = excluded.preferred_provider,
                    autoplay_next_episode = excluded.autoplay_next_episode,
                    biometric_lock_enabled = excluded.biometric_lock_enabled,
                    updated_at = excluded.updated_at",
                params![
                    owner_key,
                    prefs.region,
                    i32::from(prefs.show_watch_providers),
                    prefs.preferred_provider,
                    i32::from(prefs.autoplay_next_episode),
                    i32::from(prefs.biometric_lock_enabled),
                    now,
                ],
            )?;
            Ok(())
        })
    }

    // --- Recent Searches & Read Notifications ---

    pub fn get_recent_searches(&self, owner_key: &str, limit: usize) -> StorageResult<Vec<String>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT query FROM recent_searches WHERE owner_key = ?1
                 ORDER BY searched_at DESC LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![owner_key, limit as i64], |row| row.get(0))?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn add_recent_search(&self, owner_key: &str, query: &str) -> StorageResult<()> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(());
        }
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO recent_searches (owner_key, query, searched_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(owner_key, query) DO UPDATE SET searched_at = excluded.searched_at",
                params![owner_key, trimmed, now],
            )?;
            conn.execute(
                "DELETE FROM recent_searches WHERE owner_key = ?1 AND query NOT IN (
                    SELECT query FROM recent_searches WHERE owner_key = ?1 ORDER BY searched_at DESC LIMIT 12
                )",
                params![owner_key],
            )?;
            Ok(())
        })
    }

    pub fn remove_recent_search(&self, owner_key: &str, query: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM recent_searches WHERE owner_key = ?1 AND query = ?2",
                params![owner_key, query],
            )?;
            Ok(())
        })
    }

    pub fn clear_recent_searches(&self, owner_key: &str) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute(
                "DELETE FROM recent_searches WHERE owner_key = ?1",
                params![owner_key],
            )?;
            Ok(())
        })
    }

    pub fn get_read_notifications(&self, owner_key: &str) -> StorageResult<Vec<String>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT notification_id FROM read_notifications WHERE owner_key = ?1",
            )?;
            let rows = stmt.query_map(params![owner_key], |row| row.get(0))?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn mark_notifications_read(&self, owner_key: &str, ids: &[String]) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            let tx = conn.unchecked_transaction()?;
            for id in ids {
                tx.execute(
                    "INSERT INTO read_notifications (owner_key, notification_id, read_at)
                     VALUES (?1, ?2, ?3)
                     ON CONFLICT(owner_key, notification_id) DO NOTHING",
                    params![owner_key, id, now],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
    }

    // --- Offline Sync Queue ---

    pub fn enqueue_sync_op(&self, owner_key: &str, op_type: &str, payload_json: &str) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO pending_sync_ops (owner_key, op_type, payload_json, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![owner_key, op_type, payload_json, now],
            )?;
            Ok(())
        })
    }

    pub fn list_sync_ops(&self, owner_key: &str) -> StorageResult<Vec<PendingSyncOp>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, op_type, payload_json, created_at
                 FROM pending_sync_ops WHERE owner_key = ?1 ORDER BY id ASC",
            )?;
            let rows = stmt.query_map(params![owner_key], |row| {
                Ok(PendingSyncOp {
                    id: row.get(0)?,
                    op_type: row.get(1)?,
                    payload_json: row.get(2)?,
                    created_at: row.get(3)?,
                })
            })?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn delete_sync_op(&self, id: i64) -> StorageResult<()> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM pending_sync_ops WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    // --- SWR TMDB Cache ---

    pub fn get_cached_json(&self, cache_key: &str, allow_stale: bool) -> StorageResult<Option<String>> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            let row: Option<(String, i64)> = conn
                .query_row(
                    "SELECT payload_json, expires_at FROM tmdb_cache WHERE cache_key = ?1",
                    params![cache_key],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;
            match row {
                Some((json, expires_at)) if allow_stale || expires_at > now => Ok(Some(json)),
                _ => Ok(None),
            }
        })
    }

    pub fn put_cached_json(&self, cache_key: &str, payload_json: &str, ttl_ms: i64) -> StorageResult<()> {
        let now = Self::now_ms();
        let expires_at = now + ttl_ms.max(0);
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO tmdb_cache (cache_key, payload_json, expires_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    expires_at = excluded.expires_at,
                    updated_at = excluded.updated_at",
                params![cache_key, payload_json, expires_at, now],
            )?;
            // Cap cache rows so SQLite stays lean on S21-class phones
            conn.execute(
                "DELETE FROM tmdb_cache WHERE cache_key NOT IN (
                    SELECT cache_key FROM tmdb_cache ORDER BY updated_at DESC LIMIT 220
                )",
                [],
            )?;
            Ok(())
        })
    }

    // --- Offline Downloads ---

    pub fn upsert_download(&self, owner_key: &str, entry: &DownloadEntry) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO downloads (
                    owner_key, download_key, tmdb_id, media_type, title, episode_title,
                    season, episode, poster_path, backdrop_path, still_path, release_date,
                    vote_average, quality_label, audio_label, subtitle_lang, subtitle_label,
                    video_path, subtitle_path, bytes_downloaded, total_bytes, status,
                    error_message, watched, created_at, updated_at
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16, ?17,
                    ?18, ?19, ?20, ?21, ?22,
                    ?23, ?24, ?25, ?26
                )
                ON CONFLICT(owner_key, download_key) DO UPDATE SET
                    title = excluded.title,
                    episode_title = excluded.episode_title,
                    poster_path = excluded.poster_path,
                    backdrop_path = excluded.backdrop_path,
                    still_path = excluded.still_path,
                    quality_label = excluded.quality_label,
                    audio_label = excluded.audio_label,
                    subtitle_lang = excluded.subtitle_lang,
                    subtitle_label = excluded.subtitle_label,
                    video_path = excluded.video_path,
                    subtitle_path = excluded.subtitle_path,
                    bytes_downloaded = excluded.bytes_downloaded,
                    total_bytes = excluded.total_bytes,
                    status = excluded.status,
                    error_message = excluded.error_message,
                    watched = excluded.watched,
                    updated_at = excluded.updated_at",
                params![
                    owner_key,
                    entry.download_key,
                    entry.tmdb_id,
                    entry.media_type.as_str(),
                    entry.title,
                    entry.episode_title,
                    entry.season,
                    entry.episode,
                    entry.poster_path,
                    entry.backdrop_path,
                    entry.still_path,
                    entry.release_date,
                    entry.vote_average,
                    entry.quality_label,
                    entry.audio_label,
                    entry.subtitle_lang,
                    entry.subtitle_label,
                    entry.video_path,
                    entry.subtitle_path,
                    entry.bytes_downloaded,
                    entry.total_bytes,
                    entry.status,
                    entry.error_message,
                    if entry.watched { 1 } else { 0 },
                    if entry.created_at > 0 { entry.created_at } else { now },
                    now,
                ],
            )?;
            Ok(())
        })
    }

    pub fn update_download_progress(
        &self,
        owner_key: &str,
        download_key: &str,
        bytes_downloaded: i64,
        total_bytes: i64,
        status: &str,
        error_message: &str,
    ) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "UPDATE downloads
                 SET bytes_downloaded = ?3, total_bytes = ?4, status = ?5,
                     error_message = ?6, updated_at = ?7
                 WHERE owner_key = ?1 AND download_key = ?2",
                params![
                    owner_key,
                    download_key,
                    bytes_downloaded,
                    total_bytes,
                    status,
                    error_message,
                    now
                ],
            )?;
            Ok(())
        })
    }

    pub fn mark_download_watched(
        &self,
        owner_key: &str,
        download_key: &str,
        watched: bool,
    ) -> StorageResult<()> {
        let now = Self::now_ms();
        self.with_conn(|conn| {
            conn.execute(
                "UPDATE downloads SET watched = ?3, updated_at = ?4
                 WHERE owner_key = ?1 AND download_key = ?2",
                params![owner_key, download_key, if watched { 1 } else { 0 }, now],
            )?;
            Ok(())
        })
    }

    pub fn list_downloads(&self, owner_key: &str) -> StorageResult<Vec<DownloadEntry>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT download_key, tmdb_id, media_type, title, episode_title,
                        season, episode, poster_path, backdrop_path, still_path,
                        release_date, vote_average, quality_label, audio_label,
                        subtitle_lang, subtitle_label, video_path, subtitle_path,
                        bytes_downloaded, total_bytes, status, error_message,
                        watched, created_at, updated_at
                 FROM downloads
                 WHERE owner_key = ?1
                 ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map(params![owner_key], Self::row_to_download)?;
            let mut out = Vec::new();
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    pub fn get_download(
        &self,
        owner_key: &str,
        download_key: &str,
    ) -> StorageResult<Option<DownloadEntry>> {
        self.with_conn(|conn| {
            conn.query_row(
                "SELECT download_key, tmdb_id, media_type, title, episode_title,
                        season, episode, poster_path, backdrop_path, still_path,
                        release_date, vote_average, quality_label, audio_label,
                        subtitle_lang, subtitle_label, video_path, subtitle_path,
                        bytes_downloaded, total_bytes, status, error_message,
                        watched, created_at, updated_at
                 FROM downloads
                 WHERE owner_key = ?1 AND download_key = ?2",
                params![owner_key, download_key],
                Self::row_to_download,
            )
            .optional()
            .map_err(StorageError::from)
        })
    }

    pub fn delete_download(
        &self,
        owner_key: &str,
        download_key: &str,
    ) -> StorageResult<Option<(String, String)>> {
        self.with_conn(|conn| {
            let paths = conn
                .query_row(
                    "SELECT video_path, subtitle_path FROM downloads
                     WHERE owner_key = ?1 AND download_key = ?2",
                    params![owner_key, download_key],
                    |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
                )
                .optional()?;
            conn.execute(
                "DELETE FROM downloads WHERE owner_key = ?1 AND download_key = ?2",
                params![owner_key, download_key],
            )?;
            Ok(paths)
        })
    }

    pub fn delete_watched_downloads(&self, owner_key: &str) -> StorageResult<Vec<(String, String)>> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT video_path, subtitle_path FROM downloads
                 WHERE owner_key = ?1 AND watched = 1",
            )?;
            let rows = stmt.query_map(params![owner_key], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut paths = Vec::new();
            for row in rows {
                paths.push(row?);
            }
            conn.execute(
                "DELETE FROM downloads WHERE owner_key = ?1 AND watched = 1",
                params![owner_key],
            )?;
            Ok(paths)
        })
    }

    fn row_to_download(row: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadEntry> {
        let mt_raw: String = row.get(2)?;
        Ok(DownloadEntry {
            download_key: row.get(0)?,
            tmdb_id: row.get(1)?,
            media_type: MediaType::from_raw(Some(&mt_raw)),
            title: row.get(3)?,
            episode_title: row.get(4)?,
            season: row.get(5)?,
            episode: row.get(6)?,
            poster_path: row.get(7)?,
            backdrop_path: row.get(8)?,
            still_path: row.get(9)?,
            release_date: row.get(10)?,
            vote_average: row.get(11)?,
            quality_label: row.get(12)?,
            audio_label: row.get(13)?,
            subtitle_lang: row.get(14)?,
            subtitle_label: row.get(15)?,
            video_path: row.get(16)?,
            subtitle_path: row.get(17)?,
            bytes_downloaded: row.get(18)?,
            total_bytes: row.get(19)?,
            status: row.get(20)?,
            error_message: row.get(21)?,
            watched: row.get::<_, i64>(22)? != 0,
            created_at: row.get(23)?,
            updated_at: row.get(24)?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watchlist_progress_and_preferences_round_trip() {
        let repo = StorageRepo::open_in_memory().unwrap();
        let item = MediaItem {
            id: 447365,
            media_type: MediaType::Movie,
            title: "Guardians Vol. 3".into(),
            poster_path: Some("/poster.jpg".into()),
            year: "2023".into(),
            vote_average: 8.0,
            genre_ids: vec![28, 878],
            ..MediaItem::default()
        };

        assert!(repo.toggle_watchlist("guest", &item).unwrap());
        assert!(repo.is_in_watchlist("guest", "movie-447365").unwrap());
        assert_eq!(repo.get_watchlist("guest").unwrap().len(), 1);
        assert!(!repo.toggle_watchlist("guest", &item).unwrap());
        assert!(repo.get_watchlist("guest").unwrap().is_empty());

        let progress = PlaybackProgressEntry {
            key: "movie-447365".into(),
            id: 447365,
            media_type: MediaType::Movie,
            title: "Guardians Vol. 3".into(),
            poster_path: Some("/poster.jpg".into()),
            backdrop_path: None,
            still_path: None,
            release_date: "2023-05-03".into(),
            year: "2023".into(),
            vote_average: 8.0,
            season: None,
            episode: None,
            episode_title: String::new(),
            current_time: 420.0,
            duration: 1800.0,
            percent: 23,
            completed: false,
            updated_at: 1_700_000_000_000,
        };
        repo.save_progress("user:1", &progress).unwrap();
        let cw = repo.get_continue_watching("user:1", 10).unwrap();
        assert_eq!(cw.len(), 1);
        assert_eq!(cw[0].percent, 23);

        let prefs = UserPreferences {
            region: "IN".into(),
            show_watch_providers: true,
            preferred_provider: "stream".into(),
            autoplay_next_episode: false,
            biometric_lock_enabled: true,
        };
        repo.save_preferences("user:1", &prefs).unwrap();
        assert_eq!(repo.get_preferences("user:1").unwrap(), prefs);

        let dl = DownloadEntry {
            download_key: "movie:447365".into(),
            tmdb_id: 447365,
            media_type: MediaType::Movie,
            title: "Guardians Vol. 3".into(),
            episode_title: String::new(),
            season: 1,
            episode: 1,
            poster_path: Some("/poster.jpg".into()),
            backdrop_path: None,
            still_path: None,
            release_date: "2023-05-03".into(),
            vote_average: 8.0,
            quality_label: "720p".into(),
            audio_label: "Original".into(),
            subtitle_lang: "en".into(),
            subtitle_label: "English".into(),
            video_path: "/tmp/g3.mp4".into(),
            subtitle_path: "/tmp/g3.vtt".into(),
            bytes_downloaded: 512,
            total_bytes: 1024,
            status: "completed".into(),
            error_message: String::new(),
            watched: false,
            created_at: 0,
            updated_at: 0,
        };
        repo.upsert_download("guest", &dl).unwrap();
        assert_eq!(repo.list_downloads("guest").unwrap().len(), 1);
        repo.mark_download_watched("guest", "movie:447365", true).unwrap();
        assert!(repo.get_download("guest", "movie:447365").unwrap().unwrap().watched);
        let removed = repo.delete_watched_downloads("guest").unwrap();
        assert_eq!(removed, vec![("/tmp/g3.mp4".to_string(), "/tmp/g3.vtt".to_string())]);
        assert!(repo.list_downloads("guest").unwrap().is_empty());
    }

    #[test]
    fn glass_style_is_additive_and_defaults_to_4px() {
        let repo = StorageRepo::open_in_memory().unwrap();

        // Existing installs have no ui_glass_style row -> default 4px, settings untouched.
        assert_eq!(repo.get_glass_style().unwrap(), DEFAULT_GLASS_STYLE);
        assert_eq!(glass_style_to_index(DEFAULT_GLASS_STYLE), 1);

        let prefs = UserPreferences {
            region: "GB".into(),
            show_watch_providers: false,
            preferred_provider: "stream".into(),
            autoplay_next_episode: true,
            biometric_lock_enabled: false,
        };
        repo.save_preferences("user:1", &prefs).unwrap();

        for (idx, expected) in GLASS_STYLES.iter().enumerate() {
            let saved = repo
                .set_glass_style(glass_style_from_index(idx as i32))
                .unwrap();
            assert_eq!(saved, *expected);
            assert_eq!(repo.get_glass_style().unwrap(), *expected);
            assert_eq!(glass_style_to_index(saved), idx as i32);
        }

        // Unknown / corrupted values fall back cleanly to 4px without deleting preferences.
        repo.set_meta(GLASS_STYLE_META_KEY, "invalid-blur").unwrap();
        assert_eq!(repo.get_glass_style().unwrap(), "4px");
        assert_eq!(glass_style_from_index(99), "4px");
        assert_eq!(repo.get_preferences("user:1").unwrap(), prefs);
    }
}
