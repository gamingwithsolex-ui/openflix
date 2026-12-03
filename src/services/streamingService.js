const streamCache = new Map();
const STREAM_CACHE_TTL_MS = 60 * 1000;
const MAX_STREAM_CACHE = 80;

let cachedStatus = null;

function buildStreamCacheKey(mediaType, id, season, episode) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  return type === 'tv' && season && episode
    ? `${type}-${id}-s${season}e${episode}`
    : `${type}-${id}`;
}

function getCachedStream(key) {
  const entry = streamCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    streamCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCachedStream(key, data) {
  if (streamCache.size >= MAX_STREAM_CACHE) {
    const oldestKey = streamCache.keys().next().value;
    if (oldestKey !== undefined) streamCache.delete(oldestKey);
  }
  streamCache.set(key, { data, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
}

/**
 * Inspects server-verified streaming provider availability without exposing secrets.
 */
export async function getStreamingStatus(signal) {
  if (cachedStatus) return cachedStatus;

  try {
    const response = await fetch('/api/streams/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) {
      throw new Error(`Stream capability check failed (${response.status})`);
    }
    const data = await response.json();
    cachedStatus = {
      provider: data.provider || 'VidSrc',
      configured: Boolean(data.configured),
      streamProviderConfigured: Boolean(data.streamProviderConfigured),
      movieFallbacksAvailable: Boolean(data.movieFallbacksAvailable),
      playbackAuthorized: Boolean(data.playbackAuthorized),
      reason:
        data.reason ||
        'VidSrc is active as the primary server, with VidLink available as the secondary server.',
    };
    return cachedStatus;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      provider: 'VidSrc',
      configured: false,
      streamProviderConfigured: false,
      playbackAuthorized: false,
      reason:
        'Playback falls back to official TMDB trailers and licensed watch providers.',
    };
  }
}

/**
 * Dynamically retrieves playable sources and subtitle tracks for a TMDB movie or TV episode
 * via the server-side /api/streams/:mediaType/:id proxy.
 */
export async function resolveStreamingSources({
  mediaType,
  id,
  season,
  episode,
  signal,
  forceRefresh = false,
} = {}) {
  if (!id) {
    return {
      authorized: false,
      sources: [],
      subtitles: [],
      error: null,
      reason: 'Missing title identifier.',
    };
  }

  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const cacheKey = buildStreamCacheKey(type, id, season, episode);

  if (!forceRefresh) {
    const cached = getCachedStream(cacheKey);
    if (cached) return cached;
  }

  const params = new URLSearchParams();
  if (type === 'tv' && season) params.set('season', String(season));
  if (type === 'tv' && episode) params.set('episode', String(episode));
  const qs = params.toString() ? `?${params.toString()}` : '';

  try {
    const response = await fetch(`/api/streams/${type}/${id}${qs}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    const data = await response.json().catch(() => null);

    if (!response.ok || !data) {
      return {
        authorized: false,
        sources: [],
        subtitles: [],
        error: data?.error || `Stream lookup failed (${response.status})`,
        reason: data?.reason || '',
      };
    }

    const result = {
      authorized:
        Boolean(data.authorized) &&
        (Boolean(data.embedUrl) ||
          (Array.isArray(data.sources) && data.sources.length > 0)),
      provider: data.provider || 'VidSrc',
      embedUrl: typeof data.embedUrl === 'string' ? data.embedUrl : '',
      providers: Array.isArray(data.providers)
        ? data.providers.filter((provider) =>
            provider &&
            typeof provider.id === 'string' &&
            typeof provider.name === 'string' &&
            typeof provider.url === 'string' &&
            /^https:\/\//i.test(provider.url)
          )
        : [],
      sources: Array.isArray(data.sources) ? data.sources : [],
      subtitles: Array.isArray(data.subtitles) ? data.subtitles : [],
      error: data.error || null,
      reason: data.reason || '',
    };

    if (result.authorized) {
      setCachedStream(cacheKey, result);
    }
    return result;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      authorized: false,
      sources: [],
      subtitles: [],
      error: 'Unable to reach streaming source resolver.',
      reason: 'Network error while checking stream availability.',
    };
  }
}

export function clearStreamingCache() {
  cachedStatus = null;
  streamCache.clear();
}
