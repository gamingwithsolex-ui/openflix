const KEYS = {
  MY_LIST: 'cinova_my_list',
  LIKED_IDS: 'cinova_liked_ids',
  RECENT_SEARCHES: 'cinova_recent_searches',
  PREFERENCES: 'cinova_preferences',
  READ_NOTIFICATIONS: 'cinova_read_notifications',
  PLAYBACK_PROGRESS: 'cinova_playback_progress',
  WATCH_HISTORY: 'cinova_watch_history',
  PENDING_SYNC: 'cinova_pending_sync',
  STORAGE_OWNER: 'cinova_storage_owner',
};

const DEFAULT_PREFERENCES = {
  region: 'US',
  showWatchProviders: true,
  preferredProvider: 'vidsrc',
  autoplayNextEpisode: true,
};

function getStorage() {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  return window.localStorage;
}

function readJson(key, fallback) {
  const storage = getStorage();
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function itemKey(item) {
  const type = item?.mediaType === 'tv' ? 'tv' : 'movie';
  return `${type}-${item?.id}`;
}

export function getMyList() {
  const items = readJson(KEYS.MY_LIST, []);
  return Array.isArray(items) ? items : [];
}

export function isInMyList(item) {
  if (!item?.id) return false;
  const target = itemKey(item);
  return getMyList().some((entry) => itemKey(entry) === target);
}

export function toggleMyList(item) {
  if (!item?.id) return getMyList();
  const list = getMyList();
  const target = itemKey(item);
  const exists = list.some((entry) => itemKey(entry) === target);

  const next = exists
    ? list.filter((entry) => itemKey(entry) !== target)
    : [
        {
          id: item.id,
          mediaType: item.mediaType === 'tv' ? 'tv' : 'movie',
          title: item.title,
          overview: item.overview || '',
          posterPath: item.posterPath || null,
          backdropPath: item.backdropPath || null,
          releaseDate: item.releaseDate || '',
          year: item.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : ''),
          voteAverage: item.voteAverage || 0,
          genreIds: item.genreIds || [],
          addedAt: Date.now(),
        },
        ...list,
      ];

  writeJson(KEYS.MY_LIST, next);
  return next;
}

export function removeFromMyList(item) {
  const target = itemKey(item);
  const next = getMyList().filter((entry) => itemKey(entry) !== target);
  writeJson(KEYS.MY_LIST, next);
  return next;
}

export function setMyList(items) {
  const safe = Array.isArray(items) ? items : [];
  writeJson(KEYS.MY_LIST, safe);
  return safe;
}

export function getLikedIds() {
  const list = readJson(KEYS.LIKED_IDS, []);
  return Array.isArray(list) ? list : [];
}

export function toggleLikedId(item) {
  if (!item?.id) return getLikedIds();
  const key = itemKey(item);
  const list = getLikedIds();
  const next = list.includes(key) ? list.filter((k) => k !== key) : [key, ...list];
  writeJson(KEYS.LIKED_IDS, next);
  return next;
}

export function getRecentSearches() {
  const list = readJson(KEYS.RECENT_SEARCHES, []);
  return Array.isArray(list) ? list : [];
}

export function addRecentSearch(query) {
  const clean = (query || '').trim();
  if (!clean) return getRecentSearches();
  const current = getRecentSearches().filter((q) => q.toLowerCase() !== clean.toLowerCase());
  const next = [clean, ...current].slice(0, 8);
  writeJson(KEYS.RECENT_SEARCHES, next);
  return next;
}

export function removeRecentSearch(query) {
  const next = getRecentSearches().filter((q) => q !== query);
  writeJson(KEYS.RECENT_SEARCHES, next);
  return next;
}

export function clearRecentSearches() {
  writeJson(KEYS.RECENT_SEARCHES, []);
  return [];
}

export function getPreferences() {
  const prefs = readJson(KEYS.PREFERENCES, DEFAULT_PREFERENCES);
  return { ...DEFAULT_PREFERENCES, ...(prefs || {}) };
}

export function savePreferences(partial) {
  const next = { ...getPreferences(), ...partial };
  writeJson(KEYS.PREFERENCES, next);
  return next;
}

export function getReadNotifications() {
  const list = readJson(KEYS.READ_NOTIFICATIONS, []);
  return Array.isArray(list) ? list : [];
}

export function markNotificationsRead(ids = []) {
  const merged = Array.from(new Set([...getReadNotifications(), ...ids])).slice(-50);
  writeJson(KEYS.READ_NOTIFICATIONS, merged);
  return merged;
}

export function progressKey(item, { season, episode } = {}) {
  const base = itemKey(item);
  if (item?.mediaType === 'tv' && season !== undefined && season !== null && episode !== undefined && episode !== null) {
    return `${base}-s${season}e${episode}`;
  }
  return base;
}

export function getAllPlaybackProgress() {
  const map = readJson(KEYS.PLAYBACK_PROGRESS, {});
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

export function setAllPlaybackProgress(map) {
  const safe = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  writeJson(KEYS.PLAYBACK_PROGRESS, safe);
  return safe;
}

export function getPlaybackProgress(item, options = {}) {
  if (!item?.id) return null;
  const map = getAllPlaybackProgress();
  const entry = map?.[progressKey(item, options)];
  if (!entry || typeof entry.currentTime !== 'number') return null;
  return entry;
}

export function isProgressCompleted(currentTime, duration, explicitCompleted = false) {
  if (explicitCompleted) return true;
  if (!Number.isFinite(duration) || duration <= 60) return false;
  return currentTime / duration >= 0.92;
}

export function savePlaybackProgress(
  item,
  { currentTime = 0, duration = 0, completed = false } = {},
  options = {}
) {
  if (!item?.id || !Number.isFinite(currentTime) || currentTime < 0) return null;
  const map = getAllPlaybackProgress();
  const key = progressKey(item, options);
  const existing = map[key] || {};
  const resolvedDuration = duration > 0 ? duration : existing.duration || 0;
  const isCompleted = isProgressCompleted(currentTime, resolvedDuration, completed);
  const mediaType = item.mediaType === 'tv' ? 'tv' : 'movie';

  const entry = {
    id: item.id,
    mediaType,
    season: mediaType === 'tv' ? Number(options.season ?? item.season ?? 1) : undefined,
    episode: mediaType === 'tv' ? Number(options.episode ?? item.episode ?? 1) : undefined,
    title: item.title || existing.title || 'Untitled',
    episodeTitle: options.episodeTitle || item.episodeTitle || existing.episodeTitle || '',
    posterPath: item.posterPath ?? existing.posterPath ?? null,
    backdropPath: item.backdropPath ?? existing.backdropPath ?? null,
    stillPath: options.stillPath ?? item.stillPath ?? existing.stillPath ?? null,
    releaseDate: item.releaseDate || existing.releaseDate || '',
    year: item.year || existing.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : ''),
    voteAverage: Number(item.voteAverage || existing.voteAverage || 0),
    currentTime,
    duration: resolvedDuration,
    completed: isCompleted,
    dismissedFromContinue: false,
    updatedAt: Date.now(),
  };

  const next = { ...map, [key]: entry };

  // Keep only the 120 most recently updated progress entries locally
  const keys = Object.keys(next);
  if (keys.length > 120) {
    keys
      .sort((a, b) => (next[a]?.updatedAt || 0) - (next[b]?.updatedAt || 0))
      .slice(0, keys.length - 120)
      .forEach((oldest) => delete next[oldest]);
  }

  writeJson(KEYS.PLAYBACK_PROGRESS, next);
  return entry;
}

export function dismissFromContinueWatching(item, options = {}) {
  if (!item?.id) return getAllPlaybackProgress();
  const map = getAllPlaybackProgress();
  const mediaType = item.mediaType === 'tv' ? 'tv' : 'movie';
  const next = { ...map };

  if (mediaType === 'tv' && options.season !== undefined && options.episode !== undefined) {
    const key = progressKey(item, options);
    if (next[key]) {
      next[key] = { ...next[key], dismissedFromContinue: true };
    }
  } else {
    const prefix = `${itemKey(item)}`;
    for (const k of Object.keys(next)) {
      if (k === prefix || k.startsWith(`${prefix}-s`)) {
        next[k] = { ...next[k], dismissedFromContinue: true };
      }
    }
  }

  writeJson(KEYS.PLAYBACK_PROGRESS, next);
  return next;
}

export function clearPlaybackProgress(item, options = {}) {
  if (!item?.id) return;
  const map = getAllPlaybackProgress();
  delete map[progressKey(item, options)];
  writeJson(KEYS.PLAYBACK_PROGRESS, map);
}

export function getContinueWatchingItems(progressMap = getAllPlaybackProgress()) {
  const entries = Object.values(progressMap || {})
    .filter(
      (entry) =>
        entry &&
        entry.id &&
        !entry.completed &&
        !entry.dismissedFromContinue &&
        Number(entry.currentTime || 0) >= 5
    )
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const deduped = [];
  const seenTv = new Set();
  for (const entry of entries) {
    if (entry.mediaType === 'tv') {
      if (seenTv.has(entry.id)) continue;
      seenTv.add(entry.id);
    }
    deduped.push(entry);
    if (deduped.length >= 24) break;
  }
  return deduped;
}

export function getRecentlyWatched() {
  const list = readJson(KEYS.WATCH_HISTORY, []);
  return Array.isArray(list) ? list : [];
}

export function setRecentlyWatched(items) {
  const safe = Array.isArray(items) ? items : [];
  writeJson(KEYS.WATCH_HISTORY, safe);
  return safe;
}

function historyIdentity(entry) {
  const type = entry?.mediaType === 'tv' ? 'tv' : 'movie';
  if (type === 'tv') {
    return `${type}-${entry.id}-s${entry.season ?? 1}e${entry.episode ?? 1}`;
  }
  return `${type}-${entry.id}`;
}

export function recordRecentlyWatched(item, options = {}) {
  if (!item?.id) return getRecentlyWatched();
  const mediaType = item.mediaType === 'tv' ? 'tv' : 'movie';
  const entry = {
    id: item.id,
    mediaType,
    season: mediaType === 'tv' ? Number(options.season ?? item.season ?? 1) : undefined,
    episode: mediaType === 'tv' ? Number(options.episode ?? item.episode ?? 1) : undefined,
    title: item.title || 'Untitled',
    episodeTitle: options.episodeTitle || item.episodeTitle || '',
    posterPath: item.posterPath || null,
    backdropPath: item.backdropPath || null,
    stillPath: options.stillPath || item.stillPath || null,
    releaseDate: item.releaseDate || '',
    year: item.year || (item.releaseDate ? String(item.releaseDate).slice(0, 4) : ''),
    voteAverage: Number(item.voteAverage || 0),
    lastWatchedAt: Date.now(),
  };

  const targetId = historyIdentity(entry);
  const current = getRecentlyWatched().filter((existing) => historyIdentity(existing) !== targetId);
  const next = [entry, ...current].slice(0, 100);
  writeJson(KEYS.WATCH_HISTORY, next);
  return next;
}

export function removeRecentlyWatchedItem(entry) {
  if (!entry?.id) return getRecentlyWatched();
  const targetId = historyIdentity(entry);
  const next = getRecentlyWatched().filter((existing) => historyIdentity(existing) !== targetId);
  writeJson(KEYS.WATCH_HISTORY, next);
  return next;
}

const EMPTY_PENDING_SYNC = { watchlistAdds: [], watchlistRemoves: [], progress: [], history: [], preferences: null };

export function getPendingSync() {
  const raw = readJson(KEYS.PENDING_SYNC, EMPTY_PENDING_SYNC);
  return {
    watchlistAdds: Array.isArray(raw?.watchlistAdds) ? raw.watchlistAdds : [],
    watchlistRemoves: Array.isArray(raw?.watchlistRemoves) ? raw.watchlistRemoves : [],
    progress: Array.isArray(raw?.progress) ? raw.progress : [],
    history: Array.isArray(raw?.history) ? raw.history : [],
    preferences: raw?.preferences || null,
  };
}

export function enqueuePendingSync(patch) {
  const curr = getPendingSync();
  const next = { ...curr };

  if (patch.watchlistAdd) {
    const key = itemKey(patch.watchlistAdd);
    next.watchlistRemoves = curr.watchlistRemoves.filter((r) => itemKey(r) !== key);
    next.watchlistAdds = [patch.watchlistAdd, ...curr.watchlistAdds.filter((a) => itemKey(a) !== key)];
  }
  if (patch.watchlistRemove) {
    const key = itemKey(patch.watchlistRemove);
    next.watchlistAdds = curr.watchlistAdds.filter((a) => itemKey(a) !== key);
    next.watchlistRemoves = [
      patch.watchlistRemove,
      ...curr.watchlistRemoves.filter((r) => itemKey(r) !== key),
    ];
  }
  if (patch.progress) {
    const pKey = progressKey(patch.progress, patch.progress);
    next.progress = [
      patch.progress,
      ...curr.progress.filter((p) => progressKey(p, p) !== pKey),
    ].slice(0, 50);
  }
  if (patch.history) {
    const hKey = historyIdentity(patch.history);
    next.history = [
      patch.history,
      ...curr.history.filter((h) => historyIdentity(h) !== hKey),
    ].slice(0, 50);
  }
  if (patch.preferences) {
    next.preferences = { ...(curr.preferences || {}), ...patch.preferences };
  }

  writeJson(KEYS.PENDING_SYNC, next);
  return next;
}

export function clearPendingSync() {
  writeJson(KEYS.PENDING_SYNC, EMPTY_PENDING_SYNC);
  return EMPTY_PENDING_SYNC;
}

export function getStorageOwner() {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(KEYS.STORAGE_OWNER) || null;
  } catch {
    return null;
  }
}

export function setStorageOwner(userId) {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (userId) {
      storage.setItem(KEYS.STORAGE_OWNER, String(userId));
    } else {
      storage.removeItem(KEYS.STORAGE_OWNER);
    }
  } catch {
    // Ignore storage errors gracefully
  }
}

export function clearUserLibraryStorage() {
  const storage = getStorage();
  if (storage) {
    for (const key of [
      KEYS.MY_LIST,
      KEYS.LIKED_IDS,
      KEYS.PLAYBACK_PROGRESS,
      KEYS.WATCH_HISTORY,
      KEYS.PENDING_SYNC,
      KEYS.PREFERENCES,
      KEYS.STORAGE_OWNER,
    ]) {
      try {
        storage.removeItem(key);
      } catch {
        // Ignore storage errors gracefully
      }
    }
  }
  return {
    myList: [],
    likedIds: [],
    progressMap: {},
    recentlyWatched: [],
    preferences: { ...DEFAULT_PREFERENCES },
  };
}
