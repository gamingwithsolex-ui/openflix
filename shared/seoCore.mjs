/**
 * Pure routing/HTML-escaping helpers extracted from `shared/seoMetadata.mjs`.
 */

const TAB_TO_PATH = {
  home: '/',
  movies: '/movies',
  tv: '/tv',
  kdrama: '/kdrama',
  anime: '/anime',
  trending: '/trending',
  search: '/search',
  mylist: '/watchlist',
  history: '/history',
  download: '/download',
};

const PATH_TO_TAB = {
  '/': 'home',
  '/movies': 'movies',
  '/tv': 'tv',
  '/kdrama': 'kdrama',
  '/anime': 'anime',
  '/trending': 'trending',
  '/search': 'search',
  '/watchlist': 'mylist',
  '/mylist': 'mylist',
  '/history': 'history',
  '/download': 'download',
  '/download-app': 'download',
  '/download app': 'download',
};

/**
 * @param {string} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * @param {string} pathname
 * @returns {{mediaType: string, id: number} | null}
 */
export function parseTitlePath(pathname = '/') {
  const clean = String(pathname || '/').replace(/\/+$/, '') || '/';
  const match = clean.match(/^\/(movie|tv)\/(\d+)(?:-[^/]*)?$/i);
  if (!match) return null;
  return {
    mediaType: match[1].toLowerCase(),
    id: Number(match[2]),
  };
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isKnownRoutePath(pathname = '/') {
  let raw = String(pathname || '/');
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Keep raw pathname if percent-encoding is malformed
  }
  const normalized = raw.replace(/\/+$/, '') || '/';
  return Boolean(PATH_TO_TAB[normalized] || parseTitlePath(normalized));
}

/**
 * @param {string} tab
 * @param {string} query
 * @returns {string}
 */
export function getPathForTab(tab, query = '') {
  const basePath = Object.hasOwn(TAB_TO_PATH, tab) ? TAB_TO_PATH[tab] : '/';
  if (tab === 'search' && query && query.trim()) {
    return `/search?q=${encodeURIComponent(query.trim())}`;
  }
  return basePath;
}

/**
 * @param {string} mediaType
 * @param {number} id
 * @returns {string}
 */
export function getPathForTitle(mediaType, id) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  return `/${type}/${id}`;
}
