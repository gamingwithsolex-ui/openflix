-- CINOVA v1.0 D1 Schema (SQLite / Cloudflare D1)
-- Safe, idempotent initial migration with strict user-scoped foreign keys and indexes.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  auth_identifier TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  title TEXT NOT NULL,
  overview TEXT NOT NULL DEFAULT '',
  poster_path TEXT,
  backdrop_path TEXT,
  release_date TEXT NOT NULL DEFAULT '',
  vote_average REAL NOT NULL DEFAULT 0,
  genre_ids TEXT NOT NULL DEFAULT '[]',
  added_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (user_id, tmdb_id, media_type)
);

CREATE INDEX IF NOT EXISTS idx_watchlist_user_added
  ON watchlist(user_id, added_at DESC);

CREATE INDEX IF NOT EXISTS idx_watchlist_tmdb
  ON watchlist(tmdb_id, media_type);

CREATE TABLE IF NOT EXISTS watch_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  season_number INTEGER NOT NULL DEFAULT 0,
  episode_number INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  episode_title TEXT NOT NULL DEFAULT '',
  poster_path TEXT,
  backdrop_path TEXT,
  still_path TEXT,
  release_date TEXT NOT NULL DEFAULT '',
  vote_average REAL NOT NULL DEFAULT 0,
  last_watched_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (user_id, tmdb_id, media_type, season_number, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_watch_history_user_recent
  ON watch_history(user_id, last_watched_at DESC);

CREATE INDEX IF NOT EXISTS idx_watch_history_tmdb
  ON watch_history(user_id, tmdb_id, media_type);

CREATE TABLE IF NOT EXISTS playback_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  season_number INTEGER NOT NULL DEFAULT 0,
  episode_number INTEGER NOT NULL DEFAULT 0,
  position_seconds REAL NOT NULL DEFAULT 0,
  duration_seconds REAL NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  dismissed_from_continue INTEGER NOT NULL DEFAULT 0 CHECK (dismissed_from_continue IN (0, 1)),
  title TEXT NOT NULL DEFAULT '',
  episode_title TEXT NOT NULL DEFAULT '',
  poster_path TEXT,
  backdrop_path TEXT,
  still_path TEXT,
  release_date TEXT NOT NULL DEFAULT '',
  vote_average REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (user_id, tmdb_id, media_type, season_number, episode_number)
);

CREATE INDEX IF NOT EXISTS idx_playback_progress_continue
  ON playback_progress(user_id, completed, dismissed_from_continue, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_playback_progress_tmdb
  ON playback_progress(user_id, tmdb_id, media_type);

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id TEXT PRIMARY KEY,
  preferred_provider TEXT NOT NULL DEFAULT 'vidsrc',
  autoplay_next_episode INTEGER NOT NULL DEFAULT 1 CHECK (autoplay_next_episode IN (0, 1)),
  region TEXT NOT NULL DEFAULT 'US',
  show_watch_providers INTEGER NOT NULL DEFAULT 1 CHECK (show_watch_providers IN (0, 1)),
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
