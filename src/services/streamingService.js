const streamCache = new Map();
const STREAM_CACHE_TTL_MS = 60 * 1000;
const MAX_STREAM_CACHE = 80;

let cachedStatus = null;

function buildStreamCacheKey(mediaType, id, season, episode, subjectId = '', detailPath = '') {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const base =
    type === 'tv' && season !== undefined && episode !== undefined
      ? `${type}-${id}-s${season}e${episode}`
      : `${type}-${id}`;
  return subjectId ? `${base}-dub-${subjectId}-${detailPath || 'x'}` : base;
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
      provider: data.provider || 'Server 1',
      configured: Boolean(data.configured),
      streamProviderConfigured: Boolean(data.streamProviderConfigured),
      movieFallbacksAvailable: Boolean(data.movieFallbacksAvailable),
      playbackAuthorized: Boolean(data.playbackAuthorized),
      capabilities: data.capabilities || {},
      reason:
        data.reason ||
        'Server 1 is active as the primary server, with Server 2 available as the secondary server.',
    };
    return cachedStatus;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      provider: 'Server 1',
      configured: false,
      streamProviderConfigured: false,
      playbackAuthorized: false,
      capabilities: {},
      reason:
        'Playback falls back to official TMDB trailers and licensed watch providers.',
    };
  }
}

/**
 * Dynamically retrieves playable sources and embed providers for a TMDB movie or TV episode
 * via the server-side /api/streams/:mediaType/:id proxy.
 */
export async function resolveStreamingSources({
  mediaType,
  id,
  season,
  episode,
  subjectId = '',
  detailPath = '',
  startAt = 0,
  signal,
  forceRefresh = false,
} = {}) {
  if (!id) {
    return {
      authorized: false,
      sources: [],
      subtitles: [],
      dubs: [],
      providers: [],
      error: null,
      reason: 'Missing title identifier.',
    };
  }

  const type = mediaType === 'tv' ? 'tv' : 'movie';
  const safeStart = Number.isFinite(Number(startAt)) && Number(startAt) > 5 ? Math.floor(Number(startAt)) : 0;
  const safeSubjectId = /^\d{1,32}$/.test(String(subjectId || '')) ? String(subjectId) : '';
  const safeDetailPath = /^[a-zA-Z0-9._-]{1,160}$/.test(String(detailPath || '')) ? String(detailPath) : '';
  const cacheKey = buildStreamCacheKey(type, id, season, episode, safeSubjectId, safeDetailPath);

  if (!forceRefresh && safeStart === 0) {
    const cached = getCachedStream(cacheKey);
    if (cached) return cached;
  }

  const params = new URLSearchParams();
  if (type === 'tv' && season !== undefined && season !== null) params.set('season', String(season));
  if (type === 'tv' && episode !== undefined && episode !== null) params.set('episode', String(episode));
  if (safeSubjectId) params.set('subjectId', safeSubjectId);
  if (safeDetailPath) params.set('detailPath', safeDetailPath);
  if (safeStart > 0) params.set('startAt', String(safeStart));
  if (forceRefresh) params.set('refresh', '1');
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
        providers: [],
        error: data?.error || `Stream lookup failed (${response.status})`,
        reason: data?.reason || '',
      };
    }

    const result = {
      authorized:
        Boolean(data.authorized) &&
        (Boolean(data.embedUrl) ||
          (Array.isArray(data.sources) && data.sources.length > 0)),
      provider: data.provider || 'Server 1',
      capabilities: data.capabilities || null,
      embedUrl: typeof data.embedUrl === 'string' ? data.embedUrl : '',
      providers: Array.isArray(data.providers)
        ? data.providers.filter(
            (provider) =>
              provider &&
              typeof provider.id === 'string' &&
              typeof provider.name === 'string' &&
              ((provider.id === 'stream' && Array.isArray(data.sources) && data.sources.length > 0) ||
                (typeof provider.url === 'string' &&
                  /^(?:https:\/\/|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/|\/api\/)/i.test(
                    provider.url
                  )))
          )
        : [],
      sources: Array.isArray(data.sources) ? data.sources : [],
      subtitles: Array.isArray(data.subtitles) ? data.subtitles : [],
      subjectId: typeof data.subjectId === 'string' ? data.subjectId : '',
      detailPath: typeof data.detailPath === 'string' ? data.detailPath : '',
      dubs: Array.isArray(data.dubs) ? data.dubs : [],
      error: data.error || null,
      reason: data.reason || '',
    };

    if (result.authorized && safeStart === 0) {
      setCachedStream(cacheKey, result);
    }
    return result;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      authorized: false,
      sources: [],
      subtitles: [],
      providers: [],
      error: 'Unable to reach streaming source resolver.',
      reason: 'Network error while checking stream availability.',
    };
  }
}

export const SERVER1_BOOT_TIMEOUT_MS = 8500;
export const SERVER1_PLAYBACK_TIMEOUT_MS = 11000;
export const SERVER1_BUFFERING_TIMEOUT_MS = 12000;

/**
 * Classifies postMessage payloads emitted by iframe embed servers (`vidrift`, `viduki`, `vidfast`, `vidbackup`).
 */
export function classifyVidsrcMessage(payload, serverLabel = 'Server 1') {
  if (!payload || typeof payload !== 'object') return { kind: 'ignore' };
  const type = String(payload.type || '').toUpperCase();

  if (type === 'MEDIA_NOT_FOUND') {
    return { kind: 'fail', reason: `${serverLabel} reported media unavailable.` };
  }
  if (type === 'VS_DEVTOOLS') {
    return { kind: 'fail', reason: `${serverLabel} paused playback.` };
  }
  if (type === 'PLAYER_EVENT') {
    const status = String(payload.data?.player_status || payload.data?.event || '').toLowerCase();
    const currentTime = Number(payload.data?.player_progress ?? payload.data?.currentTime ?? 0);
    const duration = Number(payload.data?.player_duration ?? payload.data?.duration ?? 0);
    if (
      status === 'error' ||
      status === 'failed' ||
      status === 'unavailable' ||
      status === 'blocked'
    ) {
      return { kind: 'fail', reason: `${serverLabel} encountered a playback error.` };
    }
    if (status === 'buffering' || status === 'waiting' || status === 'stalled') {
      return { kind: 'buffering' };
    }
    if (
      status === 'playing' ||
      status === 'play' ||
      status === 'timeupdate' ||
      currentTime > 0 ||
      duration > 0
    ) {
      return {
        kind: 'playing',
        currentTime: Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0,
        duration: Number.isFinite(duration) && duration >= 0 ? duration : 0,
      };
    }
    return { kind: 'booted', triggerPlaybackCheck: true };
  }
  if (
    type === 'PLAYER_TITLE' ||
    type === 'PLAYER_UI' ||
    type === 'TV_INFO' ||
    type === 'TV_STATE' ||
    type === 'PLAYER_READY'
  ) {
    return {
      kind: 'booted',
      triggerPlaybackCheck: type === 'PLAYER_UI' || type === 'PLAYER_READY',
    };
  }
  return { kind: 'ignore' };
}

/**
 * Coordinates automatic failover from an iframe server when the embed never boots,
 * fails to start playback, or remains stalled buffering too long.
 */
export function createServerFailoverWatchdog({
  onFailover,
  serverLabel = 'Server 1',
  bootTimeoutMs = SERVER1_BOOT_TIMEOUT_MS,
  playbackTimeoutMs = SERVER1_PLAYBACK_TIMEOUT_MS,
  bufferingTimeoutMs = SERVER1_BUFFERING_TIMEOUT_MS,
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  let bootTimer = null;
  let playbackTimer = null;
  let bufferingTimer = null;
  let booted = false;
  let playing = false;
  let failedOver = false;
  let disposed = false;

  const clearTimers = () => {
    if (bootTimer !== null) {
      cancel(bootTimer);
      bootTimer = null;
    }
    if (playbackTimer !== null) {
      cancel(playbackTimer);
      playbackTimer = null;
    }
    if (bufferingTimer !== null) {
      cancel(bufferingTimer);
      bufferingTimer = null;
    }
  };

  const trigger = (reason, { allowAfterPlaying = false } = {}) => {
    if (disposed || failedOver || (playing && !allowAfterPlaying)) return false;
    failedOver = true;
    clearTimers();
    onFailover?.(reason);
    return true;
  };

  bootTimer = schedule(() => {
    if (!booted) trigger(`${serverLabel} did not respond in time.`);
  }, bootTimeoutMs);

  const armPlaybackCheck = () => {
    if (disposed || playing || failedOver || playbackTimer !== null) return;
    playbackTimer = schedule(() => {
      if (!playing) trigger(`${serverLabel} could not start video playback.`);
    }, playbackTimeoutMs);
  };

  return {
    markBooted({ triggerPlaybackCheck = false } = {}) {
      if (disposed || failedOver) return;
      booted = true;
      if (bootTimer !== null) {
        cancel(bootTimer);
        bootTimer = null;
      }
      if (triggerPlaybackCheck) armPlaybackCheck();
    },
    markInteraction() {
      armPlaybackCheck();
    },
    markBuffering() {
      if (disposed || failedOver || bufferingTimer !== null) return;
      booted = true;
      bufferingTimer = schedule(() => {
        trigger(`${serverLabel} buffered for too long.`, { allowAfterPlaying: true });
      }, bufferingTimeoutMs);
    },
    markPlaying() {
      if (disposed || failedOver) return;
      booted = true;
      playing = true;
      clearTimers();
    },
    failNow(reason) {
      return trigger(reason || `${serverLabel} reported media unavailable.`, {
        allowAfterPlaying: true,
      });
    },
    dispose() {
      disposed = true;
      clearTimers();
    },
  };
}

export function clearStreamingCache() {
  cachedStatus = null;
  streamCache.clear();
}
