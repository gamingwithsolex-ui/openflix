const KEYS = {
  MY_LIST: 'cinova_my_list',
  LIKED_IDS: 'cinova_liked_ids',
  RECENT_SEARCHES: 'cinova_recent_searches',
  PREFERENCES: 'cinova_preferences',
  READ_NOTIFICATIONS: 'cinova_read_notifications',
  PLAYBACK_PROGRESS: 'cinova_playback_progress',
};

const DEFAULT_PREFERENCES = {
  region: 'US',
  showWatchProviders: true,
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
    // Ignore quota errors gracefully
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
          year: item.year || '',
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

function progressKey(item, { season, episode } = {}) {
  const base = itemKey(item);
  if (item?.mediaType === 'tv' && season && episode) {
    return `${base}-s${season}e${episode}`;
  }
  return base;
}

export function getPlaybackProgress(item, options = {}) {
  if (!item?.id) return null;
  const map = readJson(KEYS.PLAYBACK_PROGRESS, {});
  const entry = map?.[progressKey(item, options)];
  if (!entry || typeof entry.currentTime !== 'number') return null;
  return entry;
}

export function savePlaybackProgress(item, { currentTime = 0, duration = 0 } = {}, options = {}) {
  if (!item?.id || !Number.isFinite(currentTime) || currentTime < 0) return null;
  const map = readJson(KEYS.PLAYBACK_PROGRESS, {});
  const key = progressKey(item, options);
  const next = { ...map, [key]: { currentTime, duration, updatedAt: Date.now() } };

  // Keep only the 50 most recently updated progress entries
  const keys = Object.keys(next);
  if (keys.length > 50) {
    keys
      .sort((a, b) => (next[a]?.updatedAt || 0) - (next[b]?.updatedAt || 0))
      .slice(0, keys.length - 50)
      .forEach((oldest) => delete next[oldest]);
  }

  writeJson(KEYS.PLAYBACK_PROGRESS, next);
  return next[key];
}

export function clearPlaybackProgress(item, options = {}) {
  if (!item?.id) return;
  const map = readJson(KEYS.PLAYBACK_PROGRESS, {});
  delete map[progressKey(item, options)];
  writeJson(KEYS.PLAYBACK_PROGRESS, map);
}
