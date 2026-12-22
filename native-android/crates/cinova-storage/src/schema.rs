use rusqlite::Connection;

pub const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist (
    owner_key TEXT NOT NULL,
    item_key TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    media_type TEXT NOT NULL,
    title TEXT NOT NULL,
    overview TEXT NOT NULL DEFAULT '',
    poster_path TEXT,
    backdrop_path TEXT,
    release_date TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT '',
    vote_average REAL NOT NULL DEFAULT 0.0,
    genre_ids_json TEXT NOT NULL DEFAULT '[]',
    added_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, item_key)
);
CREATE INDEX IF NOT EXISTS idx_watchlist_owner_added ON watchlist (owner_key, added_at DESC);

CREATE TABLE IF NOT EXISTS watch_history (
    owner_key TEXT NOT NULL,
    history_key TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    media_type TEXT NOT NULL,
    title TEXT NOT NULL,
    poster_path TEXT,
    backdrop_path TEXT,
    still_path TEXT,
    release_date TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT '',
    vote_average REAL NOT NULL DEFAULT 0.0,
    season INTEGER,
    episode INTEGER,
    episode_title TEXT NOT NULL DEFAULT '',
    last_watched_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, history_key)
);
CREATE INDEX IF NOT EXISTS idx_history_owner_recent ON watch_history (owner_key, last_watched_at DESC);

CREATE TABLE IF NOT EXISTS playback_progress (
    owner_key TEXT NOT NULL,
    progress_key TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    media_type TEXT NOT NULL,
    title TEXT NOT NULL,
    poster_path TEXT,
    backdrop_path TEXT,
    still_path TEXT,
    release_date TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT '',
    vote_average REAL NOT NULL DEFAULT 0.0,
    season INTEGER,
    episode INTEGER,
    episode_title TEXT NOT NULL DEFAULT '',
    position_seconds REAL NOT NULL DEFAULT 0.0,
    duration_seconds REAL NOT NULL DEFAULT 0.0,
    percent INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, progress_key)
);
CREATE INDEX IF NOT EXISTS idx_progress_owner_updated ON playback_progress (owner_key, updated_at DESC);

CREATE TABLE IF NOT EXISTS user_preferences (
    owner_key TEXT PRIMARY KEY,
    region TEXT NOT NULL DEFAULT 'US',
    show_watch_providers INTEGER NOT NULL DEFAULT 1,
    preferred_provider TEXT NOT NULL DEFAULT 'stream',
    autoplay_next_episode INTEGER NOT NULL DEFAULT 1,
    biometric_lock_enabled INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recent_searches (
    owner_key TEXT NOT NULL,
    query TEXT NOT NULL,
    searched_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, query)
);

CREATE TABLE IF NOT EXISTS read_notifications (
    owner_key TEXT NOT NULL,
    notification_id TEXT NOT NULL,
    read_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, notification_id)
);

CREATE TABLE IF NOT EXISTS pending_sync_ops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_key TEXT NOT NULL,
    op_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tmdb_cache (
    cache_key TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS downloads (
    owner_key TEXT NOT NULL,
    download_key TEXT NOT NULL,
    tmdb_id INTEGER NOT NULL,
    media_type TEXT NOT NULL,
    title TEXT NOT NULL,
    episode_title TEXT NOT NULL DEFAULT '',
    season INTEGER NOT NULL DEFAULT 1,
    episode INTEGER NOT NULL DEFAULT 1,
    poster_path TEXT,
    backdrop_path TEXT,
    still_path TEXT,
    release_date TEXT NOT NULL DEFAULT '',
    vote_average REAL NOT NULL DEFAULT 0.0,
    quality_label TEXT NOT NULL DEFAULT '720p',
    audio_label TEXT NOT NULL DEFAULT 'Original',
    subtitle_lang TEXT NOT NULL DEFAULT '',
    subtitle_label TEXT NOT NULL DEFAULT '',
    video_path TEXT NOT NULL DEFAULT '',
    subtitle_path TEXT NOT NULL DEFAULT '',
    bytes_downloaded INTEGER NOT NULL DEFAULT 0,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'downloading',
    error_message TEXT NOT NULL DEFAULT '',
    watched INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_key, download_key)
);
CREATE INDEX IF NOT EXISTS idx_downloads_owner_updated ON downloads (owner_key, updated_at DESC);
"#;

pub fn apply_migrations(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA temp_store = MEMORY;",
    )?;
    conn.execute_batch(SCHEMA_SQL)?;
    Ok(())
}
