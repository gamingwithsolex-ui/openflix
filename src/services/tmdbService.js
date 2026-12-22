import {
  initTitleSimilarityWasm,
  normalizeSearchText,
  scoreTitlesBatch,
  scoreTitleSimilarity,
} from '../utils/titleSimilarityBridge.js';

const TMDB_IMAGE_BASE = '/api/tmdb-image';
const DEFAULT_TIMEOUT_MS = 25000;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

const clientCache = new Map();
const inFlightRequests = new Map();
const MAX_CLIENT_CACHE = 200;
const LS_CACHE_PREFIX = 'cinova_tmdb_v1:';
const LS_MAX_ENTRIES = 30;
const LS_STALE_MAX_MS = 24 * 60 * 60 * 1000;

function isPersistableEndpoint(cleanEndpoint, query) {
  const page = query?.get?.('page');
  if (page && page !== '1') return false;
  return (
    cleanEndpoint.startsWith('genre/') ||
    cleanEndpoint.startsWith('trending/') ||
    cleanEndpoint === 'movie/popular' ||
    cleanEndpoint === 'tv/popular' ||
    cleanEndpoint === 'movie/top_rated' ||
    cleanEndpoint === 'tv/top_rated' ||
    cleanEndpoint === 'movie/now_playing' ||
    cleanEndpoint === 'movie/upcoming' ||
    cleanEndpoint.startsWith('discover/')
  );
}

function getLocalStorageSafe() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readLocalCache(key) {
  const ls = getLocalStorageSafe();
  if (!ls) return null;
  try {
    const raw = ls.getItem(LS_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.value == null) return null;
    const now = Date.now();
    if (now - (parsed.savedAt || 0) > LS_STALE_MAX_MS) {
      ls.removeItem(LS_CACHE_PREFIX + key);
      return null;
    }
    return {
      value: parsed.value,
      isFresh: typeof parsed.expiresAt === 'number' && now <= parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function writeLocalCache(key, value, ttlMs) {
  if (value == null) return;
  const ls = getLocalStorageSafe();
  if (!ls) return;
  try {
    const entry = JSON.stringify({ value, savedAt: Date.now(), expiresAt: Date.now() + ttlMs });
    if (entry.length > 150_000) return;
    const fullKey = LS_CACHE_PREFIX + key;
    const existingEntries = [];
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith(LS_CACHE_PREFIX)) {
        let savedAt = 0;
        try {
          const parsed = JSON.parse(ls.getItem(k) || '');
          if (typeof parsed?.savedAt === 'number') savedAt = parsed.savedAt;
        } catch {
          savedAt = 0;
        }
        existingEntries.push({ k, savedAt });
      }
    }
    if (existingEntries.length >= LS_MAX_ENTRIES && !existingEntries.some((e) => e.k === fullKey)) {
      existingEntries.sort((a, b) => a.savedAt - b.savedAt);
      ls.removeItem(existingEntries[0].k);
    }
    ls.setItem(fullKey, entry);
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export const IMAGE_SIZES = {
  posterSm: 'w342',
  posterMd: 'w500',
  backdropMd: 'w780',
  backdropLg: 'w1280',
  backdropOriginal: 'original',
  profile: 'w185',
  still: 'w500',
  logo: 'w154',
};

export function getImageUrl(path, size = IMAGE_SIZES.posterMd) {
  if (!path || typeof path !== 'string') return null;
  if (/^https?:\/\//i.test(path) || path.startsWith('/api/')) return path;
  const clean = path.startsWith('/') ? path : `/${path}`;
  return `${TMDB_IMAGE_BASE}/${size}${clean}`;
}

export function normalizeMediaItem(raw, fallbackType = null) {
  if (!raw || !raw.id) return null;
  const mediaType =
    raw.media_type === 'movie' || raw.media_type === 'tv'
      ? raw.media_type
      : fallbackType || (raw.first_air_date || raw.name ? 'tv' : 'movie');

  const title = raw.title || raw.name || raw.original_title || raw.original_name || 'Untitled';
  const releaseDate = raw.release_date || raw.first_air_date || '';
  const year = releaseDate ? String(releaseDate).slice(0, 4) : '';

  return {
    id: raw.id,
    mediaType,
    title,
    overview: raw.overview || '',
    posterPath: raw.poster_path || null,
    backdropPath: raw.backdrop_path || null,
    releaseDate,
    year,
    voteAverage: typeof raw.vote_average === 'number' ? raw.vote_average : 0,
    voteCount: typeof raw.vote_count === 'number' ? raw.vote_count : 0,
    popularity: typeof raw.popularity === 'number' ? raw.popularity : 0,
    genreIds: Array.isArray(raw.genre_ids)
      ? raw.genre_ids
      : Array.isArray(raw.genres)
      ? raw.genres.map((g) => g.id)
      : [],
    originalLanguage: raw.original_language || 'en',
  };
}

function setClientCache(key, value, ttlMs) {
  if (!clientCache.has(key) && clientCache.size >= MAX_CLIENT_CACHE) {
    const oldestKey = clientCache.keys().next().value;
    if (oldestKey !== undefined) clientCache.delete(oldestKey);
  }
  clientCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function getClientCache(key) {
  const hit = clientCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    clientCache.delete(key);
    return null;
  }
  return hit.value;
}

async function fetchTmdb(endpoint, params = {}, { signal, ttlMs = 5 * 60 * 1000 } = {}) {
  const cleanEndpoint = endpoint.replace(/^\/+/, '');
  const query = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      query.set(k, String(v));
    }
  });
  if (!query.has('language')) {
    query.set('language', 'en-US');
  }
  query.sort();

  const url = `/api/tmdb/${cleanEndpoint}?${query.toString()}`;
  const cached = getClientCache(url);
  if (cached) return cached;

  const persistable = isPersistableEndpoint(cleanEndpoint, query);

  const startRequest = () => {
    if (inFlightRequests.has(url)) {
      return inFlightRequests.get(url);
    }

    const run = async () => {
      const timeoutController = new AbortController();
      const timeoutId = setTimeout(() => timeoutController.abort(), DEFAULT_TIMEOUT_MS);

      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          const response = await fetch(url, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: timeoutController.signal,
          });

          const data = await response.json().catch(() => null);
          if (response.ok) {
            if (data == null) {
              throw new Error('Invalid JSON response from server.');
            }
            setClientCache(url, data, ttlMs);
            if (persistable) writeLocalCache(url, data, ttlMs);
            return data;
          }

          if (attempt === 0 && RETRYABLE_STATUSES.has(response.status)) {
            if (timeoutController.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            const retryAfterSec = Number(response.headers?.get?.('retry-after') || 0);
            const delayMs = retryAfterSec > 0 ? Math.min(retryAfterSec * 1000, 2000) : 350;
            await new Promise((resolve) => {
              const onAbort = () => {
                clearTimeout(retryTimer);
                resolve();
              };
              const retryTimer = setTimeout(() => {
                timeoutController.signal.removeEventListener('abort', onAbort);
                resolve();
              }, delayMs);
              timeoutController.signal.addEventListener('abort', onAbort, { once: true });
            });
            if (timeoutController.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            continue;
          }

          const message = data?.error || `Request failed (${response.status})`;
          const error = new Error(message);
          error.status = response.status;
          throw error;
        }
      } finally {
        clearTimeout(timeoutId);
        inFlightRequests.delete(url);
      }
    };

    const sharedPromise = run();
    inFlightRequests.set(url, sharedPromise);
    return sharedPromise;
  };

  if (persistable) {
    const lsHit = readLocalCache(url);
    if (lsHit) {
      setClientCache(url, lsHit.value, lsHit.isFresh ? ttlMs : 30 * 1000);
      if (!lsHit.isFresh) {
        startRequest().catch(() => {});
      }
      return lsHit.value;
    }
  }

  return raceWithAbort(startRequest(), signal);
}

function normalizeList(data, fallbackType = null) {
  const results = Array.isArray(data?.results) ? data.results : [];
  return results
    .filter((item) => item && item.media_type !== 'person')
    .map((item) => normalizeMediaItem(item, fallbackType))
    .filter(Boolean);
}

export async function getTrendingAll(timeWindow = 'day', options = {}) {
  const data = await fetchTmdb(`trending/all/${timeWindow}`, {}, options);
  return normalizeList(data);
}

export async function getTrendingMovies(timeWindow = 'day', options = {}) {
  const data = await fetchTmdb(`trending/movie/${timeWindow}`, {}, options);
  return normalizeList(data, 'movie');
}

export async function getTrendingTv(timeWindow = 'day', options = {}) {
  const data = await fetchTmdb(`trending/tv/${timeWindow}`, {}, options);
  return normalizeList(data, 'tv');
}

export async function getPopularMovies(page = 1, options = {}) {
  const data = await fetchTmdb('movie/popular', { page }, options);
  return normalizeList(data, 'movie');
}

export async function getPopularTv(page = 1, options = {}) {
  const data = await fetchTmdb('tv/popular', { page }, options);
  return normalizeList(data, 'tv');
}

export async function getTopRatedMovies(page = 1, options = {}) {
  const data = await fetchTmdb('movie/top_rated', { page }, options);
  return normalizeList(data, 'movie');
}

export async function getTopRatedTv(page = 1, options = {}) {
  const data = await fetchTmdb('tv/top_rated', { page }, options);
  return normalizeList(data, 'tv');
}

/**
 * Keeps only normalized items whose primary release date is strictly in the future (`> today`),
 * preventing already-released titles with delayed regional dates from appearing in Coming Soon.
 */
export function filterStrictlyUpcomingMovies(items = [], nowMs = Date.now()) {
  const todayIso = new Date(nowMs).toISOString().slice(0, 10);
  const seen = new Set();
  const filtered = [];

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.id) continue;
    const date = typeof item.releaseDate === 'string' ? item.releaseDate.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= todayIso) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    filtered.push(item);
  }

  return filtered;
}

export async function getUpcomingMovies(page = 1, options = {}) {
  const nowMs = Date.now();
  const tomorrowIso = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [discoverRes, upcomingRes] = await Promise.allSettled([
    discoverTitles(
      'movie',
      {
        page,
        sort_by: 'popularity.desc',
        'primary_release_date.gte': tomorrowIso,
      },
      options
    ),
    fetchTmdb('movie/upcoming', { page, region: 'US' }, options).then((data) =>
      normalizeList(data, 'movie')
    ),
  ]);

  if (discoverRes.status === 'rejected' && upcomingRes.status === 'rejected') {
    throw discoverRes.reason || upcomingRes.reason;
  }

  const combined = [
    ...(discoverRes.status === 'fulfilled' ? discoverRes.value : []),
    ...(upcomingRes.status === 'fulfilled' ? upcomingRes.value : []),
  ];

  return filterStrictlyUpcomingMovies(combined, nowMs)
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 20);
}

export async function getNowPlayingMovies(page = 1, options = {}) {
  const data = await fetchTmdb('movie/now_playing', { page }, options);
  return normalizeList(data, 'movie');
}

export async function getGenreMaps(options = {}) {
  const [movieGenres, tvGenres] = await Promise.all([
    fetchTmdb('genre/movie/list', {}, { ...options, ttlMs: 60 * 60 * 1000 }),
    fetchTmdb('genre/tv/list', {}, { ...options, ttlMs: 60 * 60 * 1000 }),
  ]);

  const map = {};
  for (const g of movieGenres?.genres || []) {
    map[g.id] = g.name;
  }
  for (const g of tvGenres?.genres || []) {
    map[g.id] = g.name;
  }
  return {
    byId: map,
    movie: movieGenres?.genres || [],
    tv: tvGenres?.genres || [],
  };
}

export async function discoverTitles(mediaType = 'movie', params = {}, options = {}) {
  const endpoint = mediaType === 'tv' ? 'discover/tv' : 'discover/movie';
  const data = await fetchTmdb(
    endpoint,
    {
      include_adult: false,
      sort_by: 'popularity.desc',
      ...params,
    },
    options
  );
  return normalizeList(data, mediaType);
}

export async function getKoreanDramas(options = {}) {
  return discoverTitles(
    'tv',
    {
      with_original_language: 'ko',
      with_genres: '18',
      'vote_count.gte': 15,
    },
    options
  );
}

export async function getAnimeSeries(options = {}) {
  return discoverTitles(
    'tv',
    {
      with_original_language: 'ja',
      with_genres: '16',
      'vote_count.gte': 30,
    },
    options
  );
}

export async function searchMulti(query, page = 1, options = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) return { results: [], people: [], totalPages: 0, totalResults: 0 };

  const data = await fetchTmdb(
    'search/multi',
    {
      query: trimmed,
      page,
      include_adult: false,
    },
    { ...options, ttlMs: 2 * 60 * 1000 }
  );

  const rawResults = Array.isArray(data?.results) ? data.results : [];
  const people = rawResults
    .filter((item) => item && item.media_type === 'person')
    .map(normalizePersonItem)
    .filter(Boolean);

  return {
    results: normalizeList(data),
    people,
    totalPages: data?.total_pages || 1,
    totalResults: data?.total_results || 0,
  };
}

export function normalizePersonItem(raw) {
  if (!raw || !raw.id) return null;
  const knownFor = Array.isArray(raw.known_for)
    ? raw.known_for
        .filter((k) => k && k.media_type !== 'person')
        .map((k) => normalizeMediaItem(k))
        .filter(Boolean)
    : [];

  return {
    id: raw.id,
    mediaType: 'person',
    name: raw.name || 'Unknown Person',
    profilePath: raw.profile_path || null,
    knownForDepartment: raw.known_for_department || 'Acting',
    popularity: typeof raw.popularity === 'number' ? raw.popularity : 0,
    knownFor,
  };
}

export async function searchPeople(query, page = 1, options = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];
  const data = await fetchTmdb(
    'search/person',
    { query: trimmed, page, include_adult: false },
    { ...options, ttlMs: 2 * 60 * 1000 }
  );
  return (Array.isArray(data?.results) ? data.results : [])
    .map(normalizePersonItem)
    .filter(Boolean);
}

export async function searchMoviesOnly(query, page = 1, options = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];
  const data = await fetchTmdb(
    'search/movie',
    { query: trimmed, page, include_adult: false },
    { ...options, ttlMs: 2 * 60 * 1000 }
  );
  return normalizeList(data, 'movie');
}

export async function searchTvOnly(query, page = 1, options = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];
  const data = await fetchTmdb(
    'search/tv',
    { query: trimmed, page, include_adult: false },
    { ...options, ttlMs: 2 * 60 * 1000 }
  );
  return normalizeList(data, 'tv');
}

export function matchGenresFromQuery(query, genreCollections = { movie: [], tv: [] }) {
  const q = normalizeSearchText(query);
  if (!q || q.length < 2) return [];
  const entries = [];
  for (const g of genreCollections.movie || []) {
    if (g?.id && g?.name) entries.push({ g, mediaType: 'movie' });
  }
  for (const g of genreCollections.tv || []) {
    if (g?.id && g?.name) entries.push({ g, mediaType: 'tv' });
  }
  if (entries.length === 0) return [];
  const sims = scoreTitlesBatch(q, entries.map((e) => e.g.name));
  const byId = new Map();
  for (let i = 0; i < entries.length; i++) {
    const { g, mediaType } = entries[i];
    const normName = normalizeSearchText(g.name);
    const isSubstring = normName.includes(q) || q.includes(normName);
    const sim = sims[i];
    if (!isSubstring && sim < 0.78) continue;
    const score = normName === q ? 2 : isSubstring ? 1.5 + q.length / normName.length : sim;
    const existing = byId.get(g.id);
    if (existing) {
      if (!existing.mediaTypes.includes(mediaType)) existing.mediaTypes.push(mediaType);
      if (score > existing._score) existing._score = score;
    } else {
      byId.set(g.id, { id: g.id, name: g.name, mediaTypes: [mediaType], _score: score });
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => b._score - a._score)
    .map(({ _score, ...rest }) => rest);
}

export async function discoverByGenre(genre, options = {}) {
  if (!genre?.id) return [];
  const types = genre.mediaTypes?.length ? genre.mediaTypes : ['movie', 'tv'];
  const calls = types.map((t) =>
    discoverTitles(t, { with_genres: String(genre.id) }, options).catch(() => [])
  );
  const lists = await Promise.all(calls);
  const seen = new Set();
  const merged = [];
  for (const list of lists) {
    for (const item of list) {
      const k = `${item.mediaType}-${item.id}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(item);
      }
    }
  }
  return merged.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
}

export async function searchSmart(query, { genres = { movie: [], tv: [] }, filter = 'all', signal } = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) {
    return { results: [], people: [], matchedGenres: [], totalResults: 0 };
  }

  const matchedGenres = matchGenresFromQuery(trimmed, genres);

  if (filter === 'person') {
    const people = await searchPeople(trimmed, 1, { signal });
    return { results: [], people, matchedGenres, totalResults: people.length };
  }
  if (filter === 'movie') {
    const results = await searchMoviesOnly(trimmed, 1, { signal });
    return { results, people: [], matchedGenres, totalResults: results.length };
  }
  if (filter === 'tv') {
    const results = await searchTvOnly(trimmed, 1, { signal });
    return { results, people: [], matchedGenres, totalResults: results.length };
  }

  const multi = await searchMulti(trimmed, 1, { signal });
  return {
    results: multi.results,
    people: multi.people,
    matchedGenres,
    totalResults: multi.totalResults,
  };
}

export async function getPersonDetails(personId, options = {}) {
  if (!personId) return null;
  const data = await fetchTmdb(
    `person/${personId}`,
    { append_to_response: 'combined_credits' },
    { ...options, ttlMs: 10 * 60 * 1000 }
  );

  const dedupeCredits = (arr) => {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(arr) ? arr : []) {
      if (!raw || raw.media_type === 'person') continue;
      const item = normalizeMediaItem(raw);
      if (!item) continue;
      const k = `${item.mediaType}-${item.id}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        ...item,
        character: raw.character || '',
        job: raw.job || '',
        department: raw.department || '',
      });
    }
    return out.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  };

  const actingCredits = dedupeCredits(data?.combined_credits?.cast);
  const directingCredits = dedupeCredits(
    (data?.combined_credits?.crew || []).filter(
      (c) => c.job === 'Director' || c.department === 'Directing'
    )
  );
  const otherCrewCredits = dedupeCredits(
    (data?.combined_credits?.crew || []).filter((c) => c.job !== 'Director')
  );

  return {
    id: data?.id,
    name: data?.name || 'Unknown Person',
    biography: data?.biography || '',
    birthday: data?.birthday || '',
    deathday: data?.deathday || '',
    placeOfBirth: data?.place_of_birth || '',
    profilePath: data?.profile_path || null,
    knownForDepartment: data?.known_for_department || 'Acting',
    actingCredits,
    directingCredits,
    otherCrewCredits,
  };
}

export { scoreTitleSimilarity };

function buildFallbackSearchQueries(query) {
  const normalized = normalizeSearchText(query);
  if (!normalized) return [];
  const words = normalized.split(' ').filter((w) => w.length >= 2);
  const candidates = [];

  const byLength = [...words].sort((a, b) => b.length - a.length);
  if (byLength[0] && byLength[0].length >= 4 && byLength[0] !== normalized) {
    candidates.push(byLength[0]);
  }

  const primary = words[0] || normalized;
  if (primary.length >= 4) {
    const longPrefix = Math.min(primary.length - 1, Math.max(4, Math.ceil(primary.length * 0.58)));
    const shortPrefix = Math.max(3, Math.floor(primary.length * 0.45));
    candidates.push(primary.slice(0, longPrefix));
    if (shortPrefix < longPrefix) candidates.push(primary.slice(0, shortPrefix));
  } else if (primary.length === 3) {
    candidates.push(primary.slice(0, 2));
  }

  return [...new Set(candidates)].filter((c) => c.length >= 2 && c !== normalized).slice(0, 3);
}

/**
 * Finds the closest matching titles when an exact TMDB search returns no results.
 * Combines local catalog items with progressive TMDB prefix/keyword lookups ranked by similarity.
 */
export async function findClosestMatches(query, { localPool = [], signal } = {}) {
  const trimmed = (query || '').trim();
  if (!trimmed) return { matches: [], suggestedTitle: '' };

  // Warm WASM module in parallel with remote fallback fetches (no extra latency on browser search)
  initTitleSimilarityWasm();
  const fallbackQueries = buildFallbackSearchQueries(trimmed);
  const remoteResponses = await Promise.allSettled(
    fallbackQueries.map((fq) => searchMulti(fq, 1, { signal }))
  );

  for (const res of remoteResponses) {
    if (res.status === 'rejected' && res.reason?.name === 'AbortError') {
      throw res.reason;
    }
  }

  const seen = new Set();
  const candidates = [];
  const addCandidate = (item) => {
    if (!item || !item.id) return;
    const key = `${item.mediaType}-${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(item);
  };

  for (const res of remoteResponses) {
    if (res.status === 'fulfilled') {
      for (const item of res.value.results || []) addCandidate(item);
    }
  }
  for (const item of localPool) addCandidate(item);

  const scores = scoreTitlesBatch(
    trimmed,
    candidates.map((item) => item.title)
  );
  const scored = candidates
    .map((item, idx) => {
      const similarity = scores[idx];
      const popularityBoost = Math.min(Math.log10((item.popularity || 0) + 1) * 0.04, 0.12);
      return { item, similarity, totalScore: similarity + popularityBoost };
    })
    .filter((entry) => entry.similarity >= 0.36)
    .sort((a, b) => b.totalScore - a.totalScore);

  const matches = scored.slice(0, 18).map((entry) => entry.item);
  return {
    matches,
    suggestedTitle: matches[0]?.title || '',
  };
}

export async function getTitleHeroMeta(mediaType, id, options = {}) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const append = type === 'tv' ? 'content_ratings' : 'release_dates';

  const data = await fetchTmdb(
    `${type}/${id}`,
    { append_to_response: append },
    { ...options, ttlMs: 10 * 60 * 1000 }
  );

  const normalized = normalizeMediaItem(data, type);
  if (!normalized) return null;
  return {
    ...normalized,
    runtime: data?.runtime || (Array.isArray(data?.episode_run_time) ? data.episode_run_time[0] : null) || null,
    genres: Array.isArray(data?.genres) ? data.genres : [],
    numberOfSeasons: data?.number_of_seasons || null,
    certification: extractCertification(data, type),
  };
}

export async function getTitleDetails(mediaType, id, options = {}) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const append =
    type === 'tv'
      ? 'credits,videos,similar,recommendations,watch/providers,content_ratings'
      : 'credits,videos,similar,recommendations,watch/providers,release_dates';

  const data = await fetchTmdb(
    `${type}/${id}`,
    { append_to_response: append },
    { ...options, ttlMs: 10 * 60 * 1000 }
  );

  const normalized = normalizeMediaItem(data, type);
  if (!normalized) return null;
  const videos = Array.isArray(data?.videos?.results) ? data.videos.results : [];

  return {
    ...normalized,
    tagline: data?.tagline || '',
    status: data?.status || '',
    runtime: data?.runtime || (Array.isArray(data?.episode_run_time) ? data.episode_run_time[0] : null) || null,
    genres: Array.isArray(data?.genres) ? data.genres : [],
    numberOfSeasons: data?.number_of_seasons || null,
    numberOfEpisodes: data?.number_of_episodes || null,
    seasons: Array.isArray(data?.seasons) ? data.seasons : [],
    cast: Array.isArray(data?.credits?.cast) ? data.credits.cast.slice(0, 16) : [],
    crew: Array.isArray(data?.credits?.crew) ? data.credits.crew : [],
    videos,
    officialTrailer: pickOfficialTrailer(videos),
    similar: normalizeList(data?.similar, type),
    recommendations: normalizeList(data?.recommendations, type),
    watchProvidersByRegion: data?.['watch/providers']?.results || {},
    certification: extractCertification(data, type),
  };
}

export async function getSeasonDetails(tvId, seasonNumber, options = {}) {
  const data = await fetchTmdb(
    `tv/${tvId}/season/${seasonNumber}`,
    {},
    { ...options, ttlMs: 10 * 60 * 1000 }
  );
  return {
    id: data?.id,
    name: data?.name || `Season ${seasonNumber}`,
    overview: data?.overview || '',
    seasonNumber: data?.season_number ?? seasonNumber,
    airDate: data?.air_date || '',
    episodes: Array.isArray(data?.episodes) ? data.episodes : [],
  };
}

export async function getRecommendationsForUser(seedItems = [], options = {}) {
  const seeds = seedItems.slice(0, 2);
  if (seeds.length > 0) {
    try {
      const responses = await Promise.all(
        seeds.map((item) =>
          fetchTmdb(`${item.mediaType === 'tv' ? 'tv' : 'movie'}/${item.id}/recommendations`, {}, options)
        )
      );
      const seen = new Set(seedItems.map((s) => `${s.mediaType}-${s.id}`));
      const merged = [];
      for (let i = 0; i < responses.length; i++) {
        const type = seeds[i].mediaType === 'tv' ? 'tv' : 'movie';
        for (const item of normalizeList(responses[i], type)) {
          const key = `${item.mediaType}-${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(item);
          }
        }
      }
      if (merged.length >= 6) {
        return merged.slice(0, 20);
      }
    } catch {
      // Fall back to curated discovery picks if seed recommendations fail
    }
  }

  return discoverTitles(
    'movie',
    {
      sort_by: 'vote_average.desc',
      'vote_count.gte': 1200,
      'vote_average.gte': 7.5,
    },
    options
  );
}

export function pickOfficialTrailer(videos = []) {
  if (!Array.isArray(videos) || videos.length === 0) return null;
  const ytVideos = videos.filter((v) => v.site === 'YouTube' && v.key);
  if (ytVideos.length === 0) return null;

  const scoreVideo = (v) => {
    let score = 0;
    if (v.official) score += 100;
    if (v.type === 'Trailer') score += 50;
    else if (v.type === 'Teaser') score += 30;
    else if (v.type === 'Clip') score += 10;
    if (/official trailer/i.test(v.name || '')) score += 25;
    return score;
  };

  return [...ytVideos].sort((a, b) => scoreVideo(b) - scoreVideo(a))[0];
}

function extractCertification(data, mediaType) {
  if (mediaType === 'tv') {
    const results = data?.content_ratings?.results || [];
    const us = results.find((r) => r.iso_3166_1 === 'US') || results[0];
    return us?.rating || '';
  }
  const results = data?.release_dates?.results || [];
  const us = results.find((r) => r.iso_3166_1 === 'US') || results[0];
  const match = us?.release_dates?.find((rd) => rd.certification);
  return match?.certification || '';
}

export function formatRuntime(minutes) {
  if (!minutes || typeof minutes !== 'number') return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
