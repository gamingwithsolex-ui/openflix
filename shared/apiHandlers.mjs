import {
  buildLegacyAppBlockedApiResponse,
  inspectCinovaAppRequest,
  isUpdateEnforcementExemptPath,
  resolveAndroidUpdatePolicy,
} from './appUpdatePolicy.mjs';
import { verifyFirebaseIdToken } from './firebaseAuthVerifier.mjs';
import {
  buildMovieBoxMediaHeaders,
  convertSrtToVtt,
  isAllowedMovieBoxMediaUrl,
  normalizeMovieBoxReferer,
  resolveMovieBoxForTmdb,
} from './movieboxProvider.mjs';

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const ALLOWED_TMDB_PATH = /^(?:trending|discover|search|genre|movie|tv|person)\/[a-zA-Z0-9_/-]+$/;
const SESSION_COOKIE_NAME = 'cinova_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const PBKDF2_ITERATIONS = 100000;
const ALLOWED_PROVIDERS = new Set(['stream', 'vidsrc', 'vidlink']);
const RECOVERY_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const RECOVERY_CODE_COUNT = 8;
const APP_AUTH_TICKET_TTL_SECONDS = 120;
const appAuthTicketFallbackStore = new Map();
// Module-scoped so Cloudflare Workers reuse rate-limit buckets & in-flight dedup within an isolate
const sharedRateLimitBuckets = new Map();
const sharedInFlightTmdbRequests = new Map();
const MAX_RATE_LIMIT_BUCKETS = 5000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function normalizeTmdbSubPath(rawPath) {
  const cleaned = String(rawPath || '').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.includes('//') || !ALLOWED_TMDB_PATH.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Validates and builds an upstream TMDB URL without exposing credentials.
 */
export function buildTmdbTarget(rawPath, searchParams) {
  const cleanPath = normalizeTmdbSubPath(rawPath);
  if (!cleanPath) {
    return null;
  }
  const target = new URL(`${TMDB_BASE_URL}/${cleanPath}`);
  for (const [k, v] of searchParams.entries()) {
    if (k.toLowerCase() === 'api_key') continue;
    target.searchParams.append(k, v);
  }
  target.searchParams.sort();
  return target;
}

/**
 * Validates stream/subtitle URLs to prevent unsafe schemes like javascript:.
 */
export function isSafeMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  if (rawUrl.startsWith('/')) return !rawUrl.startsWith('//');
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Provider capability matrix reflecting verified behavior of each integration.
 */
export const PROVIDER_CAPABILITIES = {
  stream: {
    id: 'stream',
    name: 'Server 1',
    mode: 'html5',
    supportsSeek: true,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: true,
    supportsAutoErrorDetection: true,
    supportsSubtitles: true,
  },
  vidprime: {
    id: 'vidprime',
    name: 'Server 2',
    mode: 'iframe',
    sandbox: 'allow-scripts allow-same-origin allow-presentation',
    supportsSeek: false,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: false,
    supportsAutoErrorDetection: true,
    supportsSubtitles: false,
  },
  vidrift: {
    id: 'vidrift',
    name: 'Server 2',
    mode: 'iframe',
    supportsSeek: false,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: false,
    supportsAutoErrorDetection: true,
    supportsSubtitles: false,
  },
  viduki: {
    id: 'viduki',
    name: 'Server 3',
    mode: 'iframe',
    supportsSeek: false,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: false,
    supportsAutoErrorDetection: true,
    supportsSubtitles: false,
  },
  vidfast: {
    id: 'vidfast',
    name: 'Server 4',
    mode: 'iframe',
    supportsSeek: false,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: false,
    supportsAutoErrorDetection: true,
    supportsSubtitles: false,
  },
  vidbackup: {
    id: 'vidbackup',
    name: 'Server 5',
    mode: 'iframe',
    supportsSeek: false,
    supportsStartTimeParam: false,
    supportsPlaybackEvents: false,
    supportsAutoErrorDetection: true,
    supportsSubtitles: false,
  },
};

const DIRECT_NETMIRROR_EMBEDS = [
  {
    cap: PROVIDER_CAPABILITIES.vidrift,
    movieUrl: (id) => `https://embed.vidrift.net/embed/movie/${id}?brandColor=e50914`,
    tvUrl: (id, se, ep) => `https://embed.vidrift.net/embed/tv/${id}/${se}/${ep}?brandColor=e50914`,
  },
  {
    cap: PROVIDER_CAPABILITIES.vidprime,
    movieUrl: (id) => `https://vidprime.top/movie/${id}?autoplay=1&theme=e50914`,
    tvUrl: null, // Verified movie-only (TV hits upstream CORS block on cd.lostareyou.lol/proxy)
  },
  {
    cap: PROVIDER_CAPABILITIES.viduki,
    movieUrl: (id) => `https://www.viduki.net/1/movie/${id}`,
    tvUrl: (id, se, ep) => `https://www.viduki.net/1/tv/${id}/${se}/${ep}`,
  },
  {
    cap: PROVIDER_CAPABILITIES.vidfast,
    movieUrl: (id) => `https://vidfast.vc/movie/${id}`,
    tvUrl: (id, se, ep) => `https://vidfast.vc/tv/${id}/${se}/${ep}`,
  },
  {
    cap: PROVIDER_CAPABILITIES.vidbackup,
    movieUrl: (id) => `https://vidly.pro/movie/${id}?color=e50914`,
    tvUrl: (id, se, ep) => `https://vidsrc.su/embed/tv/${id}/${se}/${ep}`,
  },
];

export function resolveNetMirrorProxyBase(secrets = {}) {
  const raw = String(secrets?.NETMIRROR_PROXY_URL || '').trim().replace(/\/+$/, '');
  if (!raw) return '';
  if (/^https:\/\//i.test(raw) || /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(raw)) {
    return raw;
  }
  return '';
}

/**
 * Builds the verified ad-free / sandboxed embed provider list.
 * `vidprime` is movie-only (`Server 2`); all existing providers (`vidrift`, `viduki`, `vidfast`, `vidbackup`) are kept.
 */
export function buildEmbedProviders({ mediaType, id, season, episode }) {
  if (!/^\d+$/.test(String(id))) return [];
  const safeId = encodeURIComponent(String(id));

  if (mediaType === 'movie') {
    return DIRECT_NETMIRROR_EMBEDS.filter((entry) => typeof entry.movieUrl === 'function').map((entry) => ({
      ...entry.cap,
      url: entry.movieUrl(safeId),
    }));
  }

  if (mediaType === 'tv') {
    const resolvedSeason = season === undefined || season === null || season === '' ? '1' : String(season);
    const resolvedEpisode = episode === undefined || episode === null || episode === '' ? '1' : String(episode);
    if (!/^\d+$/.test(resolvedSeason) || !/^\d+$/.test(resolvedEpisode)) return [];
    const safeSeason = encodeURIComponent(resolvedSeason);
    const safeEpisode = encodeURIComponent(resolvedEpisode);
    return DIRECT_NETMIRROR_EMBEDS.filter((entry) => typeof entry.tvUrl === 'function').map((entry) => ({
      ...entry.cap,
      url: entry.tvUrl(safeId, safeSeason, safeEpisode),
    }));
  }

  return [];
}

const NATIVE_RUST_APP_UA_RE = /\bCinovaApp\/\d+\.\d+(?:\.\d+)?\s*\(Android;\s*Native\s+Rust\)/i;

function escapeEmbedHtmlAttr(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Serves a strict, allowlisted same-origin HTML page that wraps a known third-party embed URL
 * inside a full-viewport <iframe> so Android's EmbedPlayerActivity satisfies top-level frame checks
 * (e.g., vidly.pro / vidrift.net) and allows cross-domain player redirects inside the subframe.
 */
export function buildEmbedWrapperHtmlResponse(url, method = 'GET') {
  const providerId = String(url.searchParams.get('p') || '').trim();
  const mediaType = String(url.searchParams.get('t') || '').trim();
  const id = String(url.searchParams.get('id') || '').trim();
  const season = String(url.searchParams.get('se') || '').trim();
  const episode = String(url.searchParams.get('ep') || '').trim();

  const candidate = buildEmbedProviders({ mediaType, id, season, episode }).find(
    (entry) => entry.id === providerId
  );
  if (!candidate?.url || !candidate.url.startsWith('https://')) {
    return new Response('Invalid embed player request.', {
      status: 400,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const safeSrc = escapeEmbedHtmlAttr(candidate.url);
  const sandboxAttr = candidate.sandbox
    ? ` sandbox="${escapeEmbedHtmlAttr(candidate.sandbox)}"`
    : '';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><title>CINOVA Player</title><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}iframe{display:block}</style></head><body><iframe src="${safeSrc}"${sandboxAttr} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></body></html>`;

  return new Response(method === 'HEAD' ? null : html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; frame-src https:; frame-ancestors 'self'",
    },
  });
}

function wrapEmbedProvidersForNativeApp(embedProviders, { request, url, mediaType, id, season, episode }) {
  const ua = request.headers.get('user-agent') || '';
  if (!NATIVE_RUST_APP_UA_RE.test(ua)) return embedProviders;
  const wrapperOrigin = url.origin.startsWith('https://')
    ? url.origin
    : 'https://cinova.coderxx.workers.dev';
  return embedProviders.map((provider) => {
    const params = new URLSearchParams({ p: provider.id, t: mediaType, id: String(id) });
    if (mediaType === 'tv') {
      params.set('se', String(season ?? 1));
      params.set('ep', String(episode ?? 1));
    }
    return { ...provider, url: `${wrapperOrigin}/embed/player?${params.toString()}` };
  });
}

/**
 * Assemble numbered Server 1..N providers keeping MovieBox HTML5 first as Server 1 (when available),
 * placing movie-only `vidprime` strictly at Server 2 (both when HTML5 is up and in fallback mode),
 * and keeping all existing servers (`vidrift`, `viduki`, `vidfast`, `vidbackup`) intact.
 */
function assembleOrderedProviders({ embedProviders = [], hasStreamSources = false } = {}) {
  const vidprime = embedProviders.find((p) => p.id === 'vidprime') || null;
  const others = embedProviders.filter((p) => p.id !== 'vidprime');

  let ordered;
  if (hasStreamSources) {
    ordered = vidprime
      ? [PROVIDER_CAPABILITIES.stream, vidprime, ...others]
      : [PROVIDER_CAPABILITIES.stream, ...others];
  } else {
    ordered = vidprime && others.length > 0
      ? [others[0], vidprime, ...others.slice(1)]
      : [...embedProviders];
  }

  return ordered.map((provider, idx) => ({
    ...provider,
    name: `Server ${idx + 1}`,
  }));
}

export function buildMovieEmbedFallbacks({ mediaType, id, startAt = 0 }) {
  if (mediaType !== 'movie') return [];
  return buildEmbedProviders({ mediaType, id, startAt });
}

export function buildStreamProviderTarget(providerUrl, { mediaType, id, season, episode }) {
  if (!isSafeMediaUrl(providerUrl) || providerUrl.startsWith('/')) {
    return null;
  }

  const hasTemplate = providerUrl.includes('{id}') || providerUrl.includes('{mediaType}');
  if (hasTemplate) {
    const filled = providerUrl
      .replace(/\{mediaType\}/g, encodeURIComponent(mediaType))
      .replace(/\{id\}/g, encodeURIComponent(String(id)))
      .replace(/\{season\}/g, encodeURIComponent(String(season ?? '')))
      .replace(/\{episode\}/g, encodeURIComponent(String(episode ?? '')));
    try {
      return new URL(filled);
    } catch {
      return null;
    }
  }

  try {
    const target = new URL(providerUrl);
    target.searchParams.set('mediaType', mediaType);
    target.searchParams.set('id', String(id));
    if (mediaType === 'tv' && season !== undefined && season !== null) {
      target.searchParams.set('season', String(season));
    }
    if (mediaType === 'tv' && episode !== undefined && episode !== null) {
      target.searchParams.set('episode', String(episode));
    }
    return target;
  } catch {
    return null;
  }
}

export function getCacheTtlSeconds(tmdbPath) {
  if (tmdbPath.startsWith('genre/')) return 86400;
  if (tmdbPath.startsWith('search/')) return 300;
  if (
    tmdbPath.startsWith('trending/') ||
    tmdbPath.startsWith('discover/') ||
    /^(movie|tv)\/(popular|top_rated|upcoming|now_playing|on_the_air|airing_today)$/.test(tmdbPath)
  ) {
    return 1800;
  }
  if (/^(movie|tv|person)\/\d+/.test(tmdbPath)) return 3600;
  return 600;
}

const TMDB_KV_STALE_TTL_SECONDS = 86400;
const TMDB_DETAIL_PROVIDER_REGIONS = ['US', 'IN', 'GB', 'CA', 'AU'];

export function wrapTmdbKvEntry(payload, cachedAt = Date.now()) {
  return JSON.stringify({
    __cinovaCache: 1,
    cachedAt,
    payload,
  });
}

export function unwrapTmdbKvEntry(rawValue) {
  if (rawValue == null) return null;
  if (
    typeof rawValue === 'object' &&
    rawValue.__cinovaCache === 1 &&
    Object.prototype.hasOwnProperty.call(rawValue, 'payload')
  ) {
    return {
      payload: rawValue.payload,
      cachedAt: typeof rawValue.cachedAt === 'number' ? rawValue.cachedAt : 0,
    };
  }
  return { payload: rawValue, cachedAt: 0 };
}

/**
 * Trims bloated append_to_response detail payloads (credits/watch/providers/release_dates)
 * down to the subset actually rendered by CINOVA, shrinking responses by ~80-85%.
 */
export function slimTmdbDetailPayload(tmdbPath, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
  if (!/^(movie|tv)\/\d+$/.test(String(tmdbPath || ''))) return payload;

  let changed = false;
  const out = { ...payload };

  if (out.credits && typeof out.credits === 'object') {
    const rawCast = Array.isArray(out.credits.cast) ? out.credits.cast : [];
    const rawCrew = Array.isArray(out.credits.crew) ? out.credits.crew : [];
    if (rawCast.length > 16 || rawCrew.length > 10) {
      const directors = rawCrew.filter((c) => c?.job === 'Director').slice(0, 6);
      const writers = rawCrew
        .filter((c) => c?.department === 'Writing' && c?.job !== 'Director')
        .slice(0, 4);
      out.credits = {
        ...out.credits,
        cast: rawCast.slice(0, 16),
        crew: [...directors, ...writers],
      };
      changed = true;
    }
  }

  if (out['watch/providers']?.results && typeof out['watch/providers'].results === 'object') {
    const allRegions = out['watch/providers'].results;
    const keys = Object.keys(allRegions);
    if (keys.length > TMDB_DETAIL_PROVIDER_REGIONS.length) {
      const kept = {};
      for (const code of TMDB_DETAIL_PROVIDER_REGIONS) {
        if (allRegions[code]) kept[code] = allRegions[code];
      }
      if (Object.keys(kept).length === 0 && keys[0]) {
        kept[keys[0]] = allRegions[keys[0]];
      }
      out['watch/providers'] = { ...out['watch/providers'], results: kept };
      changed = true;
    }
  }

  if (Array.isArray(out.release_dates?.results) && out.release_dates.results.length > 2) {
    const us = out.release_dates.results.find((r) => r?.iso_3166_1 === 'US');
    out.release_dates = {
      ...out.release_dates,
      results: us ? [us] : out.release_dates.results.slice(0, 1),
    };
    changed = true;
  }

  if (Array.isArray(out.content_ratings?.results) && out.content_ratings.results.length > 2) {
    const us = out.content_ratings.results.find((r) => r?.iso_3166_1 === 'US');
    out.content_ratings = {
      ...out.content_ratings,
      results: us ? [us] : out.content_ratings.results.slice(0, 1),
    };
    changed = true;
  }

  if (Array.isArray(out.similar?.results) && out.similar.results.length > 12) {
    out.similar = { ...out.similar, results: out.similar.results.slice(0, 12) };
    changed = true;
  }

  if (Array.isArray(out.recommendations?.results) && out.recommendations.results.length > 12) {
    out.recommendations = { ...out.recommendations, results: out.recommendations.results.slice(0, 12) };
    changed = true;
  }

  return changed ? out : payload;
}

const TMDB_IMAGE_PROXY_RE =
  /^\/api\/tmdb-image\/(w92|w154|w185|w300|w342|w500|w780|w1280|original)(\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|svg))$/i;

export function buildTmdbImageTarget(pathname) {
  const match = String(pathname || '').match(TMDB_IMAGE_PROXY_RE);
  if (!match) return null;
  const [, size, filePath] = match;
  return {
    size,
    filePath,
    cacheKey: `https://cinova.internal/tmdb-image/${size}${filePath}`,
    targetUrl: `https://image.tmdb.org/t/p/${size}${filePath}`,
  };
}

const KV_PARAM_VALIDATORS = {
  language: (v) => /^[a-z]{2}(?:-[A-Z]{2})?$/.test(v),
  page: (v) => v === '1',
  region: (v) => /^[A-Z]{2}$/.test(v),
  append_to_response: (v) =>
    v === 'credits,videos,similar,recommendations,watch/providers,release_dates' ||
    v === 'credits,videos,similar,recommendations,watch/providers,content_ratings',
  sort_by: (v) => /^[a-z_]+\.(?:asc|desc)$/.test(v),
  include_adult: (v) => v === 'true' || v === 'false',
  with_genres: (v) => /^\d{1,5}(?:[|,]\d{1,5})*$/.test(v),
  with_original_language: (v) => /^[a-z]{2}$/.test(v),
  'vote_count.gte': (v) => /^\d{1,6}$/.test(v),
  'vote_average.gte': (v) => /^\d(?:\.\d)?$/.test(v),
  'primary_release_date.gte': (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  'primary_release_date.lte': (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  'first_air_date.gte': (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  'first_air_date.lte': (v) => /^\d{4}-\d{2}-\d{2}$/.test(v),
  with_release_type: (v) => /^[1-6](?:[|,][1-6])*$/.test(v),
};

function hasOnlyAllowedKvParams(searchParams) {
  if (!searchParams) return true;
  const seen = new Set();
  for (const [key, val] of searchParams.entries()) {
    const validator = KV_PARAM_VALIDATORS[key];
    if (!validator || seen.has(key) || !validator(val)) return false;
    seen.add(key);
  }
  return true;
}

function shouldPersistInKv(tmdbPath, searchParams = null) {
  // Stay well under Cloudflare Free KV's 1,000 writes/day limit by caching only canonical allowlisted metadata & page-1 lists.
  if (!hasOnlyAllowedKvParams(searchParams)) return false;
  if (tmdbPath.startsWith('genre/') || /^(movie|tv)\/\d+(\/season\/\d+)?$/.test(tmdbPath)) {
    return true;
  }
  const pages = searchParams?.getAll?.('page') || [];
  if (pages.length > 1 || (pages.length === 1 && pages[0] !== '1')) return false;
  return (
    tmdbPath.startsWith('trending/') ||
    tmdbPath.startsWith('discover/') ||
    /^(movie|tv)\/(popular|top_rated|upcoming|now_playing|on_the_air|airing_today)$/.test(tmdbPath)
  );
}

function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex) {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      keyMaterial,
      256
    )
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toHex(salt)}$${toHex(derived)}`;
}

async function verifyPassword(password, storedHash) {
  const parts = String(storedHash || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!Number.isFinite(iterations) || iterations < 10000 || !salt || !expected) return false;

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      keyMaterial,
      expected.length * 8
    )
  );
  return constantTimeEqual(derived, expected);
}

function isValidEmail(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return clean.length >= 5 && clean.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

function sanitizeAvatarUrl(raw) {
  const text = String(raw || '').trim();
  if (!text || text.length > 512) return null;
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function normalizeRecoveryCode(raw) {
  const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length !== 8) return '';
  for (const ch of cleaned) {
    if (!RECOVERY_CODE_ALPHABET.includes(ch)) return '';
  }
  return cleaned;
}

function formatRecoveryCode(normalized) {
  return `${normalized.slice(0, 4)}-${normalized.slice(4, 8)}`;
}

function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const codes = [];
  const alphabetLen = RECOVERY_CODE_ALPHABET.length;
  const maxUnbiased = Math.floor(256 / alphabetLen) * alphabetLen;
  while (codes.length < count) {
    let raw = '';
    while (raw.length < 8) {
      const buf = crypto.getRandomValues(new Uint8Array(16));
      for (const byte of buf) {
        if (byte >= maxUnbiased) continue;
        raw += RECOVERY_CODE_ALPHABET[byte % alphabetLen];
        if (raw.length === 8) break;
      }
    }
    const formatted = formatRecoveryCode(raw);
    if (!codes.includes(formatted)) codes.push(formatted);
  }
  return codes;
}

async function hashRecoveryCode(userId, rawCode, secret) {
  const normalized = normalizeRecoveryCode(rawCode);
  if (!normalized || !secret) return '';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${secret}:rc:${userId}:${normalized}`)
  );
  return toHex(new Uint8Array(digest));
}

function generatePlaceholderPasswordHash() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `firebase_auth_only$${toHex(bytes)}`;
}

function buildPublicFirebaseConfig(secrets = {}) {
  const projectId = String(secrets.FIREBASE_PROJECT_ID || '').trim();
  const apiKey = String(secrets.FIREBASE_API_KEY || '').trim();
  const authDomain =
    String(secrets.FIREBASE_AUTH_DOMAIN || '').trim() ||
    (projectId ? `${projectId}.firebaseapp.com` : '');
  const appId = String(secrets.FIREBASE_APP_ID || '').trim();
  return {
    enabled: Boolean(projectId && apiKey),
    projectId,
    apiKey,
    authDomain,
    appId,
  };
}

function resolveAuthSecret(secrets = {}) {
  const configured = secrets.AUTH_SECRET?.trim();
  if (configured) return configured;
  if (secrets.ENVIRONMENT === 'production') return null;
  // Local/dev deterministic secret derived from server env so local sessions survive restarts.
  const seed = secrets.TMDB_ACCESS_TOKEN?.trim() || 'cinova-local-development-session-seed';
  return `dev-only:${seed}`;
}

async function importHmacKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signSessionToken(payload, secret) {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(body)));
  return `${body}.${toBase64Url(sig)}`;
}

async function verifySessionToken(token, secret) {
  if (!token || !secret || !token.includes('.')) return null;
  const [body, sigPart] = token.split('.');
  if (!body || !sigPart) return null;

  try {
    const key = await importHmacKey(secret);
    const sig = fromBase64Url(sigPart);
    const valid = await crypto.subtle.verify('HMAC', key, sig, encoder.encode(body));
    if (!valid) return null;
    const parsed = JSON.parse(decoder.decode(fromBase64Url(body)));
    if (!parsed?.uid || !parsed?.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(headerValue) {
  const cookies = {};
  if (!headerValue) return cookies;
  for (const part of String(headerValue).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function buildSessionCookie(token, isHttps, maxAge = SESSION_TTL_SECONDS) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Path=/`,
    `HttpOnly`,
    `SameSite=Lax`,
    `Max-Age=${maxAge}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function buildPublicCacheResponse(payload, cacheControl) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function jsonResponse(payload, status = 200, extraHeaders = {}, corsHeaders = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    Vary: 'Cookie, Origin',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders,
    ...extraHeaders,
  });
  return new Response(JSON.stringify(payload), { status, headers });
}

function resolveCorsHeaders(request, secrets = {}) {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  const allowedOrigin = secrets.ALLOWED_ORIGIN?.trim();
  const reqOrigin = new URL(request.url).origin;
  if (origin === reqOrigin || (allowedOrigin && origin === allowedOrigin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'Content-Type, X-Cinova-Legacy-App, X-Cinova-App-Version, X-Cinova-Version-Code',
      Vary: 'Origin',
    };
  }
  return {};
}

async function readJsonBody(request, maxBytes = 65536) {
  const declaredLen = Number(request.headers?.get?.('content-length') || 0);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    const err = new Error('Payload too large');
    err.status = 413;
    throw err;
  }
  let text = '';
  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        const err = new Error('Payload too large');
        err.status = 413;
        throw err;
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    text = decoder.decode(merged);
  } else {
    text = await request.text();
    if (text.length > maxBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
  }
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('Invalid JSON body');
    err.status = 400;
    throw err;
  }
}

function validatePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function validateNonNegativeInt(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 ? num : null;
}

function normalizeMediaType(raw) {
  return raw === 'tv' ? 'tv' : raw === 'movie' ? 'movie' : null;
}

function mapWatchlistRow(row) {
  let genreIds = [];
  try {
    genreIds = JSON.parse(row.genre_ids || '[]');
  } catch {
    genreIds = [];
  }
  return {
    id: row.tmdb_id,
    mediaType: row.media_type,
    title: row.title,
    overview: row.overview || '',
    posterPath: row.poster_path || null,
    backdropPath: row.backdrop_path || null,
    releaseDate: row.release_date || '',
    year: row.release_date ? String(row.release_date).slice(0, 4) : '',
    voteAverage: Number(row.vote_average || 0),
    genreIds: Array.isArray(genreIds) ? genreIds : [],
    addedAt: row.added_at,
  };
}

function mapHistoryRow(row) {
  return {
    historyId: row.id,
    id: row.tmdb_id,
    mediaType: row.media_type,
    season: row.media_type === 'tv' ? row.season_number : undefined,
    episode: row.media_type === 'tv' ? row.episode_number : undefined,
    title: row.title,
    episodeTitle: row.episode_title || '',
    posterPath: row.poster_path || null,
    backdropPath: row.backdrop_path || null,
    stillPath: row.still_path || null,
    releaseDate: row.release_date || '',
    year: row.release_date ? String(row.release_date).slice(0, 4) : '',
    voteAverage: Number(row.vote_average || 0),
    lastWatchedAt: row.last_watched_at,
  };
}

function mapProgressRow(row) {
  return {
    id: row.tmdb_id,
    mediaType: row.media_type,
    season: row.media_type === 'tv' ? row.season_number : undefined,
    episode: row.media_type === 'tv' ? row.episode_number : undefined,
    currentTime: Number(row.position_seconds || 0),
    duration: Number(row.duration_seconds || 0),
    completed: Boolean(row.completed),
    dismissedFromContinue: Boolean(row.dismissed_from_continue),
    title: row.title || '',
    episodeTitle: row.episode_title || '',
    posterPath: row.poster_path || null,
    backdropPath: row.backdrop_path || null,
    stillPath: row.still_path || null,
    releaseDate: row.release_date || '',
    year: row.release_date ? String(row.release_date).slice(0, 4) : '',
    voteAverage: Number(row.vote_average || 0),
    updatedAt: row.updated_at,
  };
}

function progressEntryKey(row) {
  const base = `${row.mediaType}-${row.id}`;
  return row.mediaType === 'tv' && row.season !== undefined && row.episode !== undefined
    ? `${base}-s${row.season}e${row.episode}`
    : base;
}

function mapPreferencesRow(row) {
  if (!row) {
    return {
      preferredProvider: 'stream',
      autoplayNextEpisode: true,
      region: 'US',
      showWatchProviders: true,
    };
  }
  return {
    preferredProvider: ALLOWED_PROVIDERS.has(row.preferred_provider)
      ? row.preferred_provider
      : 'stream',
    autoplayNextEpisode: Boolean(row.autoplay_next_episode),
    region: row.region || 'US',
    showWatchProviders: Boolean(row.show_watch_providers),
  };
}

function createRateLimiter(buckets = new Map()) {
  return function checkLimit(key, limit, windowMs) {
    const now = Date.now();
    if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      for (const [k, v] of buckets.entries()) {
        if (now > v.resetAt) buckets.delete(k);
      }
      if (buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
    }
    const entry = buckets.get(key);
    if (!entry || now > entry.resetAt) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  };
}

/**
 * Creates a runtime-agnostic Web Fetch API handler for CINOVA's backend.
 */
export function createApiHandler({
  db = null,
  kv = null,
  edgeCache = null,
  memoryCache = null,
  waitUntil = null,
  secrets = {},
  tmdbFetch,
  fetchImpl = fetch,
  verifyFirebaseToken = verifyFirebaseIdToken,
} = {}) {
  const inFlightTmdbRequests = sharedInFlightTmdbRequests;
  const checkRateLimit = createRateLimiter(sharedRateLimitBuckets);

  async function saveAppAuthTicket(ticket, payload) {
    const key = `auth:app-ticket:${ticket}`;
    const record = { ...payload, expiresAt: Date.now() + APP_AUTH_TICKET_TTL_SECONDS * 1000 };
    if (appAuthTicketFallbackStore.size > 500) appAuthTicketFallbackStore.clear();
    appAuthTicketFallbackStore.set(key, record);
    memoryCache?.set(key, record, APP_AUTH_TICKET_TTL_SECONDS * 1000);
    if (kv?.put) {
      await kv.put(key, JSON.stringify(record), { expirationTtl: APP_AUTH_TICKET_TTL_SECONDS });
    }
  }

  async function consumeAppAuthTicket(ticket) {
    const key = `auth:app-ticket:${ticket}`;
    let record = null;
    if (kv?.get) {
      try {
        const raw = await kv.get(key);
        if (raw) {
          record = typeof raw === 'string' ? JSON.parse(raw) : raw;
          if (kv.delete) await kv.delete(key).catch(() => {});
        }
      } catch {
        record = null;
      }
    }
    if (!record) {
      const memVal = memoryCache?.get(key);
      if (memVal) {
        record = memVal;
        memoryCache?.set(key, null, 1);
      }
    }
    if (!record && appAuthTicketFallbackStore.has(key)) {
      record = appAuthTicketFallbackStore.get(key);
    }
    appAuthTicketFallbackStore.delete(key);
    if (!record || !record.uid || Date.now() > Number(record.expiresAt || 0)) {
      return null;
    }
    return record;
  }

  async function completeFirebaseSignIn({
    decoded,
    requestedDisplayName = '',
    secret,
    isHttps,
    corsHeaders,
  }) {
    const now = Date.now();
    const cleanEmail = decoded.email && isValidEmail(decoded.email) ? decoded.email : null;
    let userRow = await db
      .prepare(
        'SELECT id, auth_identifier, display_name, password_hash, email, email_verified_at, firebase_uid, token_version FROM users WHERE firebase_uid = ?'
      )
      .bind(decoded.uid)
      .first();

    if (!userRow && cleanEmail && decoded.emailVerified) {
      const matchedByEmail = await db
        .prepare(
          'SELECT id, auth_identifier, display_name, password_hash, email, email_verified_at, firebase_uid, token_version FROM users WHERE email = ? OR auth_identifier = ?'
        )
        .bind(cleanEmail, cleanEmail)
        .first();
      if (matchedByEmail) {
        if (matchedByEmail.firebase_uid && matchedByEmail.firebase_uid !== decoded.uid) {
          return jsonResponse(
            { error: 'This email is already linked to another sign-in provider.' },
            409,
            {},
            corsHeaders
          );
        }
        if (!matchedByEmail.email_verified_at) {
          // Prevent pre-account takeover: unverified local email could have been pre-registered by an attacker.
          // Replace password, delete attacker recovery codes, and bump token_version to revoke prior sessions.
          const nextTv = Number(matchedByEmail.token_version || 1) + 1;
          await db.batch([
            db
              .prepare(
                "UPDATE users SET firebase_uid = ?, password_hash = ?, email = ?, email_verified_at = ?, token_version = ?, updated_at = ? WHERE id = ?"
              )
              .bind(decoded.uid, `firebase_auth_only$${crypto.randomUUID()}`, cleanEmail, now, nextTv, now, matchedByEmail.id),
            db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(matchedByEmail.id),
          ]);
          userRow = {
            ...matchedByEmail,
            firebase_uid: decoded.uid,
            email: cleanEmail,
            email_verified_at: now,
            token_version: nextTv,
          };
        } else {
          await db
            .prepare(
              'UPDATE users SET firebase_uid = ?, email = ?, updated_at = ? WHERE id = ?'
            )
            .bind(decoded.uid, cleanEmail, now, matchedByEmail.id)
            .run();
          userRow = {
            ...matchedByEmail,
            firebase_uid: decoded.uid,
            email: cleanEmail,
          };
        }
      }
    }

    let recoveryCodes = null;
    let isNewAccount = false;

    if (!userRow) {
      const baseIdentifier = cleanEmail || `fb_${decoded.uid.slice(0, 32).toLowerCase()}`;
      const collision = await db
        .prepare(
          'SELECT id, firebase_uid FROM users WHERE auth_identifier = ? OR (email IS NOT NULL AND email = ?)'
        )
        .bind(baseIdentifier, cleanEmail || '')
        .first();
      if (collision) {
        return jsonResponse(
          {
            error:
              'An unverified account with this email already exists. Sign in with your password first or reset via recovery code.',
          },
          409,
          {},
          corsHeaders
        );
      }

      const uid = crypto.randomUUID();
      const displayName =
        String(requestedDisplayName || decoded.name || '').trim().slice(0, 60) ||
        (cleanEmail ? cleanEmail.split('@')[0].slice(0, 40) : 'CINOVA Member');
      const placeholderHash = generatePlaceholderPasswordHash();
      const verifiedAt = decoded.emailVerified ? now : null;
      const { plaintextCodes, statements: codeStatements } =
        await buildFreshRecoveryCodeStatements(uid, secret, now);

      await db.batch([
        db
          .prepare(
            'INSERT INTO users (id, auth_identifier, display_name, password_hash, created_at, firebase_uid, email, email_verified_at, token_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
          )
          .bind(
            uid,
            baseIdentifier,
            displayName,
            placeholderHash,
            now,
            decoded.uid,
            cleanEmail,
            verifiedAt,
            now
          ),
        db
          .prepare(
            'INSERT INTO user_preferences (user_id, preferred_provider, autoplay_next_episode, region, show_watch_providers, updated_at) VALUES (?, ?, 1, ?, 1, ?)'
          )
          .bind(uid, 'stream', 'US', now),
        ...codeStatements,
      ]);

      userRow = {
        id: uid,
        auth_identifier: baseIdentifier,
        display_name: displayName,
        email: cleanEmail,
        email_verified_at: verifiedAt,
        firebase_uid: decoded.uid,
        token_version: 1,
      };
      recoveryCodes = plaintextCodes;
      isNewAccount = true;
    } else {
      const nextEmail = cleanEmail || userRow.email || null;
      const nextVerifiedAt = decoded.emailVerified
        ? userRow.email_verified_at || now
        : userRow.email_verified_at || null;
      if (nextEmail !== userRow.email || nextVerifiedAt !== userRow.email_verified_at) {
        await db
          .prepare('UPDATE users SET email = ?, email_verified_at = ?, updated_at = ? WHERE id = ?')
          .bind(nextEmail, nextVerifiedAt, now, userRow.id)
          .run();
        userRow = {
          ...userRow,
          email: nextEmail,
          email_verified_at: nextVerifiedAt,
        };
      }
    }

    const tv = Number(userRow.token_version || 1);
    const avatarUrl = sanitizeAvatarUrl(decoded.picture);
    const token = await signSessionToken(
      {
        uid: userRow.id,
        ident: userRow.auth_identifier,
        name: userRow.display_name,
        ...(avatarUrl ? { pic: avatarUrl } : {}),
        tv,
        exp: now + SESSION_TTL_SECONDS * 1000,
      },
      secret
    );

    return jsonResponse(
      {
        authenticated: true,
        isNewAccount,
        ...(recoveryCodes ? { recoveryCodes } : {}),
        user: await serializeUserProfile(userRow, null, avatarUrl),
      },
      isNewAccount ? 201 : 200,
      { 'Set-Cookie': buildSessionCookie(token, isHttps) },
      corsHeaders
    );
  }

  function bg(promise) {
    if (!promise) return;
    if (typeof waitUntil === 'function') {
      waitUntil(promise.catch(() => {}));
    } else {
      promise.catch(() => {});
    }
  }

  async function loadAuthenticatedUserRow(session) {
    if (!session?.uid) return null;
    if (!db) {
      return {
        id: session.uid,
        auth_identifier: session.ident,
        display_name: session.name,
        email: isValidEmail(session.ident) ? session.ident : null,
        email_verified_at: null,
        firebase_uid: null,
        token_version: Number(session.tv || 1),
      };
    }
    const row = await db
      .prepare(
        'SELECT id, auth_identifier, display_name, email, email_verified_at, firebase_uid, token_version FROM users WHERE id = ?'
      )
      .bind(session.uid)
      .first();
    if (!row) return null;
    if (Number(session.tv || 1) !== Number(row.token_version || 1)) {
      return null;
    }
    return row;
  }

  async function countRemainingRecoveryCodes(userId) {
    if (!db || !userId) return 0;
    const row = await db
      .prepare('SELECT COUNT(*) AS cnt FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL')
      .bind(userId)
      .first();
    return Number(row?.cnt || 0);
  }

  async function buildFreshRecoveryCodeStatements(userId, secret, now) {
    const plaintextCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
    const statements = [
      db.prepare('DELETE FROM user_recovery_codes WHERE user_id = ?').bind(userId),
    ];
    for (const code of plaintextCodes) {
      const codeHash = await hashRecoveryCode(userId, code, secret);
      statements.push(
        db
          .prepare(
            'INSERT INTO user_recovery_codes (id, user_id, code_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)'
          )
          .bind(crypto.randomUUID(), userId, codeHash, now)
      );
    }
    return { plaintextCodes, statements };
  }

  async function serializeUserProfile(row, session = null, explicitAvatarUrl = null) {
    const recoveryCodesRemaining = await countRemainingRecoveryCodes(row.id);
    const email = row.email || (isValidEmail(row.auth_identifier) ? row.auth_identifier : null);
    const avatarUrl = sanitizeAvatarUrl(explicitAvatarUrl || session?.pic);
    return {
      id: row.id,
      identifier: row.auth_identifier,
      displayName: row.display_name,
      email,
      emailVerified: Boolean(row.email_verified_at),
      authProvider: row.firebase_uid ? 'firebase' : 'local',
      avatarUrl,
      recoveryCodesRemaining,
    };
  }

  async function requireSession(request, corsHeaders) {
    const secret = resolveAuthSecret(secrets);
    if (!secret) {
      return {
        errorResponse: jsonResponse(
          { error: 'Authentication service is not configured.' },
          503,
          {},
          corsHeaders
        ),
      };
    }
    const cookies = parseCookies(request.headers.get('Cookie'));
    const token = cookies[SESSION_COOKIE_NAME];
    const session = await verifySessionToken(token, secret);
    if (!session) {
      return {
        errorResponse: jsonResponse(
          { error: 'Authentication required.' },
          401,
          {},
          corsHeaders
        ),
      };
    }
    const userRow = await loadAuthenticatedUserRow(session);
    if (!userRow) {
      return {
        errorResponse: jsonResponse(
          { error: 'Session expired or revoked. Please sign in again.' },
          401,
          {},
          corsHeaders
        ),
      };
    }
    return { session, secret, userRow };
  }

  async function getOptionalSession(request) {
    const secret = resolveAuthSecret(secrets);
    if (!secret) return null;
    const cookies = parseCookies(request.headers.get('Cookie'));
    return verifySessionToken(cookies[SESSION_COOKIE_NAME], secret);
  }

  async function loadUserState(userId) {
    const [wlRes, progRes, histRes, prefRes] = await db.batch([
      db
        .prepare('SELECT * FROM watchlist WHERE user_id = ? ORDER BY added_at DESC LIMIT 200')
        .bind(userId),
      db
        .prepare('SELECT * FROM playback_progress WHERE user_id = ? ORDER BY updated_at DESC LIMIT 250')
        .bind(userId),
      db
        .prepare('SELECT * FROM watch_history WHERE user_id = ? ORDER BY last_watched_at DESC LIMIT 30')
        .bind(userId),
      db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').bind(userId),
    ]);

    const watchlist = (wlRes.results || []).map(mapWatchlistRow);
    const allProgress = (progRes.results || []).map(mapProgressRow);
    const progressMap = {};
    for (const p of allProgress) {
      progressMap[progressEntryKey(p)] = p;
    }

    // Continue Watching: partially watched (>= 5s), not completed, not dismissed.
    // For TV shows, keep the most recently updated in-progress episode per series.
    const continueWatching = [];
    const seenTvShow = new Set();
    for (const p of allProgress) {
      if (p.completed || p.dismissedFromContinue || p.currentTime < 5) continue;
      if (p.mediaType === 'tv') {
        if (seenTvShow.has(p.id)) continue;
        seenTvShow.add(p.id);
      }
      continueWatching.push(p);
      if (continueWatching.length >= 24) break;
    }

    const recentlyWatched = (histRes.results || []).map(mapHistoryRow);
    const preferences = mapPreferencesRow((prefRes.results || [])[0] || null);

    return {
      watchlist,
      continueWatching,
      recentlyWatched,
      progressMap,
      preferences,
    };
  }

  function buildProgressUpsertStatement(userId, entry, now) {
    const mediaType = normalizeMediaType(entry?.mediaType);
    const tmdbId = validatePositiveInt(entry?.id ?? entry?.tmdbId);
    if (!mediaType || !tmdbId) return null;

    const seasonNumber =
      mediaType === 'tv' ? validateNonNegativeInt(entry?.season ?? entry?.seasonNumber, 1) : 0;
    const episodeNumber =
      mediaType === 'tv' ? validateNonNegativeInt(entry?.episode ?? entry?.episodeNumber, 1) : 0;
    if (seasonNumber === null || episodeNumber === null) return null;

    const position = Math.max(0, Number(entry?.currentTime ?? entry?.positionSeconds ?? 0) || 0);
    const duration = Math.max(0, Number(entry?.duration ?? entry?.durationSeconds ?? 0) || 0);
    const autoCompleted = duration > 60 && position / duration >= 0.92;
    const completed = entry?.completed || autoCompleted ? 1 : 0;
    const updatedAt = validatePositiveInt(entry?.updatedAt) || now;

    return db
      .prepare(
        `INSERT INTO playback_progress (
          user_id, tmdb_id, media_type, season_number, episode_number,
          position_seconds, duration_seconds, completed, dismissed_from_continue,
          title, episode_title, poster_path, backdrop_path, still_path,
          release_date, vote_average, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, tmdb_id, media_type, season_number, episode_number)
        DO UPDATE SET
          position_seconds = CASE
            WHEN excluded.updated_at >= playback_progress.updated_at THEN excluded.position_seconds
            ELSE playback_progress.position_seconds
          END,
          duration_seconds = CASE
            WHEN excluded.duration_seconds > 0 THEN excluded.duration_seconds
            ELSE playback_progress.duration_seconds
          END,
          completed = CASE
            WHEN excluded.completed = 1 THEN 1
            WHEN excluded.position_seconds > 5 AND excluded.updated_at >= playback_progress.updated_at THEN 0
            ELSE playback_progress.completed
          END,
          dismissed_from_continue = CASE
            WHEN excluded.updated_at >= playback_progress.updated_at THEN 0
            ELSE playback_progress.dismissed_from_continue
          END,
          title = COALESCE(NULLIF(excluded.title, ''), playback_progress.title),
          episode_title = COALESCE(NULLIF(excluded.episode_title, ''), playback_progress.episode_title),
          poster_path = COALESCE(excluded.poster_path, playback_progress.poster_path),
          backdrop_path = COALESCE(excluded.backdrop_path, playback_progress.backdrop_path),
          still_path = COALESCE(excluded.still_path, playback_progress.still_path),
          release_date = COALESCE(NULLIF(excluded.release_date, ''), playback_progress.release_date),
          vote_average = CASE WHEN excluded.vote_average > 0 THEN excluded.vote_average ELSE playback_progress.vote_average END,
          updated_at = MAX(playback_progress.updated_at, excluded.updated_at)`
      )
      .bind(
        userId,
        tmdbId,
        mediaType,
        seasonNumber,
        episodeNumber,
        position,
        duration,
        completed,
        String(entry?.title || 'Untitled').slice(0, 240),
        String(entry?.episodeTitle || '').slice(0, 240),
        entry?.posterPath || null,
        entry?.backdropPath || null,
        entry?.stillPath || null,
        String(entry?.releaseDate || '').slice(0, 32),
        Number(entry?.voteAverage || 0),
        updatedAt
      );
  }

  function buildHistoryUpsertStatement(userId, entry, now) {
    const mediaType = normalizeMediaType(entry?.mediaType);
    const tmdbId = validatePositiveInt(entry?.id ?? entry?.tmdbId);
    if (!mediaType || !tmdbId) return null;

    const seasonNumber =
      mediaType === 'tv' ? validateNonNegativeInt(entry?.season ?? entry?.seasonNumber, 1) : 0;
    const episodeNumber =
      mediaType === 'tv' ? validateNonNegativeInt(entry?.episode ?? entry?.episodeNumber, 1) : 0;
    if (seasonNumber === null || episodeNumber === null) return null;

    const lastWatchedAt = validatePositiveInt(entry?.lastWatchedAt) || now;

    return db
      .prepare(
        `INSERT INTO watch_history (
          user_id, tmdb_id, media_type, season_number, episode_number,
          title, episode_title, poster_path, backdrop_path, still_path,
          release_date, vote_average, last_watched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, tmdb_id, media_type, season_number, episode_number)
        DO UPDATE SET
          title = COALESCE(NULLIF(excluded.title, ''), watch_history.title),
          episode_title = COALESCE(NULLIF(excluded.episode_title, ''), watch_history.episode_title),
          poster_path = COALESCE(excluded.poster_path, watch_history.poster_path),
          backdrop_path = COALESCE(excluded.backdrop_path, watch_history.backdrop_path),
          still_path = COALESCE(excluded.still_path, watch_history.still_path),
          release_date = COALESCE(NULLIF(excluded.release_date, ''), watch_history.release_date),
          vote_average = CASE WHEN excluded.vote_average > 0 THEN excluded.vote_average ELSE watch_history.vote_average END,
          last_watched_at = MAX(watch_history.last_watched_at, excluded.last_watched_at)`
      )
      .bind(
        userId,
        tmdbId,
        mediaType,
        seasonNumber,
        episodeNumber,
        String(entry?.title || 'Untitled').slice(0, 240),
        String(entry?.episodeTitle || '').slice(0, 240),
        entry?.posterPath || null,
        entry?.backdropPath || null,
        entry?.stillPath || null,
        String(entry?.releaseDate || '').slice(0, 32),
        Number(entry?.voteAverage || 0),
        lastWatchedAt
      );
  }

  async function handleTmdbProxy(request, url, corsHeaders) {
    const subPath = normalizeTmdbSubPath(url.pathname.replace(/^\/api\/tmdb\/?/, ''));
    const target = subPath ? buildTmdbTarget(subPath, url.searchParams) : null;
    if (!target || !subPath) {
      return jsonResponse({ error: 'Invalid TMDB endpoint path' }, 400, {}, corsHeaders);
    }

    const accessToken = secrets.TMDB_ACCESS_TOKEN?.trim();
    const fallbackApiKey = secrets.VITE_TMDB_API_KEY?.trim();
    if (!accessToken && !fallbackApiKey) {
      return jsonResponse(
        { error: 'TMDB credentials are not configured on the server.' },
        503,
        {},
        corsHeaders
      );
    }

    const cacheKey = target.toString();
    const ttlSec = getCacheTtlSeconds(subPath);

    // 1. Check in-memory cache (Node) or Edge Cache (Workers)
    if (memoryCache) {
      const hit = memoryCache.get(cacheKey);
      if (hit) {
        return jsonResponse(
          hit,
          200,
          { 'X-Cache': 'HIT', 'Cache-Control': `public, max-age=${ttlSec}, stale-while-revalidate=3600` },
          corsHeaders
        );
      }
    }

    const edgeCacheReq = edgeCache ? new Request(cacheKey, { method: 'GET' }) : null;
    if (edgeCache && edgeCacheReq) {
      const edgeHit = await edgeCache.match(edgeCacheReq).catch(() => null);
      if (edgeHit) {
        const outHeaders = new Headers(edgeHit.headers);
        for (const h of [...outHeaders.keys()]) {
          if (h.startsWith('access-control-')) outHeaders.delete(h);
        }
        outHeaders.delete('pragma');
        outHeaders.set('Vary', 'Origin');
        outHeaders.set('X-Cache', 'EDGE-HIT');
        Object.entries(corsHeaders).forEach(([k, v]) => outHeaders.set(k, v));
        return new Response(edgeHit.body, { status: edgeHit.status, headers: outHeaders });
      }
    }

    // 2. Check optional KV cache for high-reuse metadata (supports stale-while-revalidate)
    const cacheControl = `public, max-age=${ttlSec}, stale-while-revalidate=3600, stale-if-error=3600`;
    const persistKv = Boolean(kv && shouldPersistInKv(subPath, target.searchParams));
    const fetchAndStoreUpstream = () => {
      if (inFlightTmdbRequests.has(cacheKey)) {
        return inFlightTmdbRequests.get(cacheKey);
      }

      const headers = { Accept: 'application/json' };
      const fetchTarget = new URL(cacheKey);
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      } else {
        fetchTarget.searchParams.set('api_key', fallbackApiKey);
      }

      const run = (async () => {
        let upstream = null;
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            upstream = await tmdbFetch(fetchTarget, headers);
            if (upstream.status !== 429 && upstream.status < 500) {
              break;
            }
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 250));
            }
          } catch (err) {
            lastErr = err;
            if (attempt === 0) {
              await new Promise((r) => setTimeout(r, 200));
              continue;
            }
            throw err;
          }
        }
        if (!upstream && lastErr) throw lastErr;

        if (upstream.status === 429) {
          const retryAfterHeader =
            typeof upstream.headers?.get === 'function'
              ? upstream.headers.get('retry-after')
              : upstream.headers?.['retry-after'];
          return {
            status: 429,
            payload: { error: 'TMDB rate limit reached. Please try again shortly.' },
            extraHeaders: { 'Retry-After': String(retryAfterHeader || '5') },
          };
        }

        let parsed;
        try {
          parsed = JSON.parse(upstream.text);
        } catch {
          return {
            status: 502,
            payload: { error: 'Invalid JSON response from TMDB.' },
            extraHeaders: {},
          };
        }

        if (upstream.status < 200 || upstream.status >= 300) {
          return {
            status: upstream.status,
            payload: { error: parsed?.status_message || `TMDB request failed (${upstream.status})` },
            extraHeaders: {},
          };
        }

        const slimmed = slimTmdbDetailPayload(subPath, parsed);
        if (memoryCache) {
          memoryCache.set(cacheKey, slimmed, ttlSec * 1000);
        }
        if (persistKv) {
          bg(
            kv.put(`tmdb:${cacheKey}`, wrapTmdbKvEntry(slimmed), {
              expirationTtl: Math.max(ttlSec, TMDB_KV_STALE_TTL_SECONDS),
            })
          );
        }

        return {
          status: 200,
          payload: slimmed,
          extraHeaders: { 'X-Cache': 'MISS', 'Cache-Control': cacheControl },
        };
      })().finally(() => {
        inFlightTmdbRequests.delete(cacheKey);
      });

      inFlightTmdbRequests.set(cacheKey, run);
      return run;
    };

    if (persistKv) {
      const kvRaw = await kv.get(`tmdb:${cacheKey}`, 'json').catch(() => null);
      const kvEntry = unwrapTmdbKvEntry(kvRaw);
      if (kvEntry?.payload) {
        const ageMs = kvEntry.cachedAt > 0 ? Date.now() - kvEntry.cachedAt : Infinity;
        const isStale = ageMs > ttlSec * 1000;
        const remainingSec = Math.max(1, Math.floor(ttlSec - ageMs / 1000));
        const freshCacheControl = `public, max-age=${remainingSec}, stale-while-revalidate=3600, stale-if-error=3600`;
        const clientCacheControl = isStale
          ? 'public, max-age=0, stale-while-revalidate=60'
          : freshCacheControl;
        const res = jsonResponse(
          kvEntry.payload,
          200,
          { 'X-Cache': isStale ? 'KV-STALE' : 'KV-HIT', 'Cache-Control': clientCacheControl },
          corsHeaders
        );
        if (!isStale && edgeCache && edgeCacheReq) {
          bg(edgeCache.put(edgeCacheReq, buildPublicCacheResponse(kvEntry.payload, freshCacheControl)));
        }
        if (isStale) {
          bg(
            fetchAndStoreUpstream()
              .then((refreshed) => {
                if (refreshed.status === 200 && edgeCache && edgeCacheReq) {
                  return edgeCache.put(
                    edgeCacheReq,
                    buildPublicCacheResponse(refreshed.payload, cacheControl)
                  );
                }
                return null;
              })
              .catch(() => {})
          );
        }
        return res;
      }
    }

    try {
      const result = await fetchAndStoreUpstream();
      const response = jsonResponse(result.payload, result.status, result.extraHeaders, corsHeaders);
      if (result.status === 200 && edgeCache && edgeCacheReq) {
        bg(edgeCache.put(edgeCacheReq, buildPublicCacheResponse(result.payload, cacheControl)));
      }
      return response;
    } catch (err) {
      const isTimeout = err?.name === 'AbortError' || err?.name === 'ConnectTimeoutError';
      return jsonResponse(
        { error: isTimeout ? 'TMDB request timed out.' : 'Unable to reach TMDB service.' },
        isTimeout ? 504 : 502,
        {},
        corsHeaders
      );
    }
  }

  async function handleTmdbImageProxy(request, url, corsHeaders) {
    const parsedImg = buildTmdbImageTarget(url.pathname);
    if (!parsedImg) {
      return jsonResponse({ error: 'Invalid TMDB image path.' }, 400, {}, corsHeaders);
    }

    const edgeCacheReq = edgeCache ? new Request(parsedImg.cacheKey, { method: 'GET' }) : null;
    if (edgeCache && edgeCacheReq) {
      const edgeHit = await edgeCache.match(edgeCacheReq).catch(() => null);
      if (edgeHit) {
        const outHeaders = new Headers(edgeHit.headers);
        outHeaders.set('X-Cache', 'EDGE-HIT');
        outHeaders.set('Access-Control-Allow-Origin', '*');
        return new Response(request.method === 'HEAD' ? null : edgeHit.body, {
          status: edgeHit.status,
          headers: outHeaders,
        });
      }
    }

    let upstream = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8500);
      try {
        const res = await fetchImpl(parsedImg.targetUrl, {
          method: 'GET',
          headers: { Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
          redirect: 'follow',
          cf: { cacheTtl: 604800, cacheEverything: true },
          signal: controller.signal,
        });
        if (res.ok || res.status === 404 || attempt === 1) {
          upstream = res;
          break;
        }
        await res.body?.cancel?.().catch(() => {});
      } catch {
        if (attempt === 1) {
          upstream = null;
        }
      } finally {
        clearTimeout(timer);
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    if (!upstream) {
      return jsonResponse({ error: 'Unable to fetch TMDB image.' }, 502, { 'Cache-Control': 'no-store' }, corsHeaders);
    }

    if (!upstream.ok) {
      return jsonResponse(
        { error: 'TMDB image unavailable.' },
        upstream.status === 404 ? 404 : 502,
        { 'Cache-Control': 'no-store' },
        corsHeaders
      );
    }

    const lower = parsedImg.filePath.toLowerCase();
    const inferredType = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : lower.endsWith('.svg')
          ? 'image/svg+xml'
          : 'image/jpeg';

    const outHeaders = new Headers();
    outHeaders.set('Content-Type', upstream.headers.get('content-type') || inferredType);
    if (lower.endsWith('.svg') || String(outHeaders.get('content-type') || '').toLowerCase().includes('svg')) {
      outHeaders.set('Content-Security-Policy', "sandbox; default-src 'none'");
      outHeaders.set('Content-Disposition', 'attachment');
    }
    outHeaders.set('Cache-Control', 'public, max-age=604800, stale-if-error=86400, immutable');
    outHeaders.set('X-Content-Type-Options', 'nosniff');
    outHeaders.set('Access-Control-Allow-Origin', '*');
    outHeaders.set('X-Cache', 'MISS');

    const response = new Response(upstream.body, {
      status: 200,
      headers: outHeaders,
    });
    if (edgeCache && edgeCacheReq) {
      bg(edgeCache.put(edgeCacheReq, response.clone()));
    }
    if (request.method === 'HEAD') {
      await response.body?.cancel?.().catch(() => {});
      return new Response(null, { status: 200, headers: outHeaders });
    }
    return response;
  }

  function buildRelayMediaTarget(rawUrl, url) {
    const relayBase = secrets.MOVIEBOX_API_URL?.trim()?.replace(/\/+$/, '');
    if (!relayBase) return '';
    const params = new URLSearchParams({ u: rawUrl });
    const rawCookie = (url.searchParams.get('ck') || '').replace(/[\r\n]/g, '').trim();
    if (rawCookie) params.set('ck', rawCookie);
    const referer = normalizeMovieBoxReferer(url.searchParams.get('rf'));
    if (referer) params.set('rf', referer);
    return `${relayBase}/media?${params.toString()}`;
  }

  async function fetchUpstreamMedia(targetUrl, method, headers) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      return await fetchImpl(targetUrl, {
        method,
        headers,
        redirect: 'follow',
        cf: { cacheTtl: -1, cacheEverything: false },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const DEFAULT_MEDIA_CHUNK_BYTES = 2 * 1024 * 1024;

  function capOpenMediaRangeHeader(rangeHeader, rawUrl, maxChunkBytes = DEFAULT_MEDIA_CHUNK_BYTES) {
    const cleaned = String(rangeHeader || '').trim();
    if (!cleaned || String(rawUrl || '').toLowerCase().includes('.m3u8')) {
      return cleaned;
    }
    const openMatch = cleaned.match(/^bytes=(\d+)-$/i);
    if (!openMatch) {
      return cleaned;
    }
    const start = Number(openMatch[1]);
    if (!Number.isFinite(start) || start < 0) {
      return cleaned;
    }
    return `bytes=${start}-${start + maxChunkBytes - 1}`;
  }

  const MEDIA_ALLOWED_CONTENT_TYPE_RE = /^(?:video\/|audio\/|application\/(?:vnd\.apple\.mpegurl|x-mpegurl))/i;

  async function fetchAllowlistedWithRedirects(initialUrl, method, headers, timeoutMs = 15000) {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= 3; hop++) {
      if (!isAllowedMovieBoxMediaUrl(currentUrl)) {
        throw new Error('Blocked redirect target.');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res;
      try {
        res = await fetchImpl(currentUrl, {
          method,
          headers,
          redirect: 'manual',
          cf: { cacheTtl: -1, cacheEverything: false },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel?.().catch(() => {});
        if (!loc || hop === 3) {
          throw new Error('Too many or missing redirect target.');
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }
      return res;
    }
    throw new Error('Redirect loop.');
  }

  async function handleMediaProxy(request, url, corsHeaders) {
    const rawUrl = url.searchParams.get('u') || '';
    if (!isAllowedMovieBoxMediaUrl(rawUrl)) {
      return jsonResponse({ error: 'Media host is not allowed.' }, 403, {}, corsHeaders);
    }

    const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
    const rawRange = request.headers.get('Range') || '';
    const effectiveRange = method === 'GET' ? capOpenMediaRangeHeader(rawRange, rawUrl) : rawRange;

    const upstreamHeaders = buildMovieBoxMediaHeaders({
      referer: url.searchParams.get('rf') || '',
      cookie: url.searchParams.get('ck') || '',
      range: effectiveRange,
    });
    const relayTarget = buildRelayMediaTarget(rawUrl, url);
    const relaySecret = secrets.MOVIEBOX_RELAY_SECRET?.trim() || '';
    const relayHeaders = {};
    if (upstreamHeaders.Range) relayHeaders.Range = upstreamHeaders.Range;
    if (relaySecret) relayHeaders.Authorization = `Bearer ${relaySecret}`;

    try {
      let upstream;
      try {
        upstream = await fetchAllowlistedWithRedirects(rawUrl, method, upstreamHeaders);
      } catch (err) {
        if (!relayTarget) throw err;
        upstream = await fetchUpstreamMedia(relayTarget, method, relayHeaders);
      }

      if (relayTarget && (upstream.status >= 500 || [403, 427, 428, 429].includes(upstream.status))) {
        await upstream.body?.cancel?.().catch(() => {});
        upstream = await fetchUpstreamMedia(relayTarget, method, relayHeaders);
      }

      const outHeaders = new Headers();
      outHeaders.set('Access-Control-Allow-Origin', '*');
      outHeaders.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      outHeaders.set('X-Content-Type-Options', 'nosniff');
      for (const hName of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const val = upstream.headers.get(hName);
        if (val) outHeaders.set(hName, val);
      }
      if (!outHeaders.get('accept-ranges')) {
        outHeaders.set('Accept-Ranges', 'bytes');
      }
      const rawContentType = outHeaders.get('content-type') || '';
      if (!MEDIA_ALLOWED_CONTENT_TYPE_RE.test(rawContentType)) {
        outHeaders.set('Content-Type', rawUrl.toLowerCase().includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4');
      }
      outHeaders.set('Cache-Control', 'private, max-age=300');

      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: outHeaders,
      });
    } catch {
      return jsonResponse({ error: 'Unable to stream upstream media.' }, 502, {}, corsHeaders);
    }
  }

  const MAX_SUBTITLE_BYTES = 2 * 1024 * 1024;

  async function handleSubtitleProxy(url, corsHeaders) {
    const rawUrl = url.searchParams.get('u') || '';
    if (!isAllowedMovieBoxMediaUrl(rawUrl)) {
      return jsonResponse({ error: 'Subtitle host is not allowed.' }, 403, {}, corsHeaders);
    }

    const upstreamHeaders = buildMovieBoxMediaHeaders({
      referer: url.searchParams.get('rf') || '',
    });

    try {
      const upstream = await fetchAllowlistedWithRedirects(rawUrl, 'GET', upstreamHeaders, 10000);
      if (!upstream.ok) {
        await upstream.body?.cancel?.().catch(() => {});
        return jsonResponse({ error: 'Subtitle unavailable.' }, 502, {}, corsHeaders);
      }
      const declaredLen = Number(upstream.headers.get('content-length') || 0);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_SUBTITLE_BYTES) {
        await upstream.body?.cancel?.().catch(() => {});
        return jsonResponse({ error: 'Subtitle file is too large.' }, 413, {}, corsHeaders);
      }
      let rawText = '';
      if (upstream.body && typeof upstream.body.getReader === 'function') {
        const reader = upstream.body.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_SUBTITLE_BYTES) {
            await reader.cancel().catch(() => {});
            return jsonResponse({ error: 'Subtitle file is too large.' }, 413, {}, corsHeaders);
          }
          chunks.push(value);
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
        rawText = decoder.decode(merged);
      } else {
        rawText = await upstream.text();
        if (rawText.length > MAX_SUBTITLE_BYTES) {
          return jsonResponse({ error: 'Subtitle file is too large.' }, 413, {}, corsHeaders);
        }
      }
      const vttBody = convertSrtToVtt(rawText);
      const outHeaders = new Headers(corsHeaders);
      outHeaders.set('Access-Control-Allow-Origin', '*');
      outHeaders.set('X-Content-Type-Options', 'nosniff');
      outHeaders.set('Content-Type', 'text/vtt; charset=utf-8');
      outHeaders.set('Cache-Control', 'public, max-age=1800');
      return new Response(vttBody, { status: 200, headers: outHeaders });
    } catch {
      return jsonResponse({ error: 'Unable to fetch subtitle.' }, 502, {}, corsHeaders);
    }
  }

  async function handleStreams(request, url, corsHeaders) {
    const match = url.pathname.match(/^\/api\/streams\/(movie|tv)\/(\d+)$/);
    if (!match) {
      return jsonResponse({ error: 'Invalid stream media type or ID.' }, 400, {}, corsHeaders);
    }

    const [, mediaType, id] = match;
    const season = url.searchParams.get('season');
    const episode = url.searchParams.get('episode');
    const startAt = url.searchParams.get('startAt');
    const subjectIdParam = (url.searchParams.get('subjectId') || '').trim();
    const detailPathParam = (url.searchParams.get('detailPath') || '').trim();
    const forceRefresh = url.searchParams.get('refresh') === '1';

    if ((season && !/^\d+$/.test(season)) || (episode && !/^\d+$/.test(episode))) {
      return jsonResponse({ error: 'Invalid season or episode parameter.' }, 400, {}, corsHeaders);
    }
    if (subjectIdParam && !/^\d{1,32}$/.test(subjectIdParam)) {
      return jsonResponse({ error: 'Invalid subjectId parameter.' }, 400, {}, corsHeaders);
    }
    if (detailPathParam && !/^[a-zA-Z0-9._-]{1,160}$/.test(detailPathParam)) {
      return jsonResponse({ error: 'Invalid detailPath parameter.' }, 400, {}, corsHeaders);
    }

    const resolvedSeason = mediaType === 'tv' ? Number(season ?? 1) : undefined;
    const resolvedEpisode = mediaType === 'tv' ? Number(episode ?? 1) : undefined;
    const rawEmbedProviders = buildEmbedProviders({
      mediaType,
      id,
      season,
      episode,
      startAt,
    });
    const embedProviders = wrapEmbedProvidersForNativeApp(rawEmbedProviders, {
      request,
      url,
      mediaType,
      id,
      season: resolvedSeason,
      episode: resolvedEpisode,
    });
    const buildFallbackResponse = (reasonText) => {
      if (embedProviders.length > 0) {
        const renumberedProviders = embedProviders.map((provider, idx) => ({
          ...provider,
          name: `Server ${idx + 1}`,
        }));
        return jsonResponse(
          {
            authorized: true,
            provider: renumberedProviders[0].name,
            mediaType,
            id: Number(id),
            season: resolvedSeason,
            episode: resolvedEpisode,
            embedUrl: renumberedProviders[0].url,
            providers: renumberedProviders,
            sources: [],
            subtitles: [],
            reason:
              reasonText ||
              'Server 1 is active for this title; Server 2 is available if playback fails.',
          },
          200,
          {},
          corsHeaders
        );
      }
      return jsonResponse(
        {
          authorized: false,
          mediaType,
          id: Number(id),
          sources: [],
          subtitles: [],
          reason: 'No stream provider is available for this title.',
        },
        200,
        {},
        corsHeaders
      );
    };

    const providerUrl = secrets.STREAM_PROVIDER_URL?.trim();
    if (!providerUrl) {
      if (secrets.MOVIEBOX_ENABLED !== 'false') {
        const dubCacheSuffix = subjectIdParam
          ? `/dub-${subjectIdParam}-${detailPathParam || 'x'}`
          : '';
        const mbCacheKeyUrl = `https://cinova.internal/moviebox-resolved/v8/${mediaType}/${id}/s${resolvedSeason ?? 0}e${resolvedEpisode ?? 0}${dubCacheSuffix}`;
        let movieboxResult = null;

        if (!forceRefresh && edgeCache) {
          try {
            const cachedMb = await edgeCache.match(new Request(mbCacheKeyUrl, { method: 'GET' }));
            if (cachedMb) movieboxResult = await cachedMb.json().catch(() => null);
          } catch {
            // Ignore edge cache read error
          }
        }

        if (!movieboxResult?.sources?.length) {
          movieboxResult = await resolveMovieBoxForTmdb({
            mediaType,
            id,
            season: resolvedSeason ?? 1,
            episode: resolvedEpisode ?? 1,
            subjectId: subjectIdParam,
            detailPath: detailPathParam,
            forceRefresh,
            tmdbFetch,
            memoryCache,
            kvCache: kv,
            secrets,
            fetchImpl,
          }).catch(() => ({ sources: [], subtitles: [], dubs: [] }));

          if (edgeCache && movieboxResult?.sources?.length > 0) {
            const cacheRes = new Response(JSON.stringify(movieboxResult), {
              headers: {
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=180',
              },
            });
            bg(edgeCache.put(new Request(mbCacheKeyUrl, { method: 'GET' }), cacheRes));
          }
        }

        if (movieboxResult?.sources?.length > 0) {
          const orderedProviders = assembleOrderedProviders({
            embedProviders,
            hasStreamSources: true,
          });
          return jsonResponse(
            {
              authorized: true,
              provider: orderedProviders[0]?.name || 'Server 1',
              capabilities: orderedProviders[0] || PROVIDER_CAPABILITIES.stream,
              mediaType,
              id: Number(id),
              season: resolvedSeason,
              episode: resolvedEpisode,
              subjectId: movieboxResult.subjectId || '',
              detailPath: movieboxResult.detailPath || '',
              dubs: Array.isArray(movieboxResult.dubs) ? movieboxResult.dubs : [],
              sources: movieboxResult.sources,
              subtitles: movieboxResult.subtitles || [],
              embedUrl: embedProviders[0]?.url || '',
              providers: orderedProviders,
              reason:
                'MovieBox HTML5 is active as Server 1 with automatic failover to Servers 2-6.',
            },
            200,
            {},
            corsHeaders
          );
        }
      }

      return buildFallbackResponse(
        'Server 1 is active for this title; Server 2 is available if playback fails.'
      );
    }

    const target = buildStreamProviderTarget(providerUrl, { mediaType, id, season, episode });
    if (!target) {
      return jsonResponse(
        { authorized: false, sources: [], subtitles: [], error: 'Configured STREAM_PROVIDER_URL is invalid.' },
        500,
        {},
        corsHeaders
      );
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    try {
      const headers = { Accept: 'application/json' };
      if (secrets.STREAM_PROVIDER_TOKEN) {
        headers.Authorization = `Bearer ${secrets.STREAM_PROVIDER_TOKEN}`;
      }
      const upstream = await fetchImpl(target.toString(), {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (!upstream.ok) {
        return jsonResponse(
          {
            authorized: false,
            mediaType,
            id: Number(id),
            sources: [],
            subtitles: [],
            reason: `Stream provider returned status ${upstream.status}.`,
          },
          upstream.status === 404 ? 200 : 502,
          {},
          corsHeaders
        );
      }

      const data = await upstream.json().catch(() => null);
      const sources = (Array.isArray(data?.sources) ? data.sources : [])
        .filter((s) => s && isSafeMediaUrl(s.url))
        .map((s) => ({
          label: String(s.label || 'Auto'),
          url: s.url,
          type: String(s.type || ''),
        }));
      const subtitles = (Array.isArray(data?.subtitles) ? data.subtitles : [])
        .filter((t) => t && isSafeMediaUrl(t.src))
        .map((t) => ({
          lang: String(t.lang || 'en'),
          label: String(t.label || t.lang || 'Subtitles'),
          src: t.src,
        }));

      if (sources.length === 0 && !data?.authorized) {
        return buildFallbackResponse(data?.reason);
      }

      const orderedProviders = assembleOrderedProviders({
        embedProviders,
        hasStreamSources: sources.length > 0,
      });

      return jsonResponse(
        {
          authorized: Boolean(data?.authorized) && sources.length > 0,
          provider: orderedProviders[0]?.name || 'Server 1',
          capabilities: orderedProviders[0] || PROVIDER_CAPABILITIES.stream,
          mediaType,
          id: Number(id),
          season: resolvedSeason,
          episode: resolvedEpisode,
          sources,
          subtitles,
          embedUrl: embedProviders[0]?.url || '',
          providers: orderedProviders,
          reason: data?.reason || '',
        },
        200,
        {},
        corsHeaders
      );
    } catch (err) {
      const isTimeout = err?.name === 'AbortError';
      return jsonResponse(
        {
          authorized: false,
          sources: [],
          subtitles: [],
          error: isTimeout ? 'Stream provider request timed out.' : 'Unable to reach stream provider.',
        },
        isTimeout ? 504 : 502,
        {},
        corsHeaders
      );
    } finally {
      clearTimeout(timeoutId);
    }
  }

  return async function handleApiRequest(request) {
    const url = new URL(request.url);
    const corsHeaders = resolveCorsHeaders(request, secrets);
    const isHttps = url.protocol === 'https:';
    const clientIp =
      request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
      'local';

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    try {
      // Health & App Update Enforcement Policy
      const updatePolicy = resolveAndroidUpdatePolicy(secrets);

      if (request.method === 'GET' && url.pathname === '/api/health') {
        return jsonResponse(
          {
            status: 'ok',
            tmdbConfigured: Boolean(
              secrets.TMDB_ACCESS_TOKEN?.trim() || secrets.VITE_TMDB_API_KEY?.trim()
            ),
            playbackAuthorized: true,
            databaseReady: Boolean(db),
            minAndroidVersion: updatePolicy.minVersion,
            latestAndroidVersion: updatePolicy.latestVersion,
          },
          200,
          {},
          corsHeaders
        );
      }

      if (request.method === 'GET' && url.pathname === '/api/app/version') {
        const appStatus = inspectCinovaAppRequest(request, updatePolicy);
        if (updatePolicy.enforceOnVersionEndpoint && appStatus.isBlocked) {
          return buildLegacyAppBlockedApiResponse({
            appStatus,
            corsHeaders,
            message: updatePolicy.message,
          });
        }
        return jsonResponse(
          {
            minVersion: updatePolicy.minVersion,
            minVersionCode: updatePolicy.minVersionCode,
            latestVersion: updatePolicy.latestVersion,
            latestVersionCode: updatePolicy.latestVersionCode,
            downloadUrl: 'https://cinova.coderxx.workers.dev/download',
            apkUrl: 'https://cinova.coderxx.workers.dev/cinova.apk',
            client: appStatus,
          },
          200,
          {},
          corsHeaders
        );
      }

      const appStatus = inspectCinovaAppRequest(request, updatePolicy);
      if (appStatus.isBlocked && !isUpdateEnforcementExemptPath(url.pathname)) {
        return buildLegacyAppBlockedApiResponse({
          appStatus,
          corsHeaders,
          message: updatePolicy.message,
        });
      }

      if (
        request.method === 'GET' &&
        (url.pathname === '/api/nexstream/status' || url.pathname === '/api/streams/status')
      ) {
        const streamProviderConfigured = Boolean(secrets.STREAM_PROVIDER_URL?.trim());
        const movieboxEnabled = secrets.MOVIEBOX_ENABLED !== 'false';
        return jsonResponse(
          {
            provider: 'Server 1',
            configured: true,
            streamProviderConfigured,
            movieboxEnabled,
            directNetMirrorEmbeds: true,
            movieFallbacksAvailable: true,
            playbackAuthorized: true,
            providers: ['Server 1', 'Server 2', 'Server 3', 'Server 4', 'Server 5', 'Server 6'],
            capabilities: PROVIDER_CAPABILITIES,
            documentedRoutes: [
              '/embed/movie/{tmdbId}',
              '/embed/tv/{tmdbId}/{season}/{episode}',
            ],
            movieFallbacks: [
              'https://embed.vidrift.net/embed/movie/{tmdbId}?brandColor=e50914',
              'https://vidprime.top/movie/{tmdbId}?autoplay=1&theme=e50914',
              'https://www.viduki.net/1/movie/{tmdbId}',
              'https://vidfast.vc/movie/{tmdbId}',
              'https://vidly.pro/movie/{tmdbId}?color=e50914',
            ],
            reason: streamProviderConfigured
              ? 'The configured stream provider is ready alongside ad-free Server 1-6 playback.'
              : 'MovieBox HTML5 is active as default Server 1, with VidPrime (movie-only Server 2), VidRift, Viduki, VidFast, and Backup.',
          },
          200,
          {},
          corsHeaders
        );
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/api/streams/media') {
        return handleMediaProxy(request, url, corsHeaders);
      }

      if (request.method === 'GET' && url.pathname === '/api/streams/subtitle') {
        return handleSubtitleProxy(url, corsHeaders);
      }

      if (request.method === 'GET' && url.pathname.startsWith('/api/streams/')) {
        return handleStreams(request, url, corsHeaders);
      }

      if (request.method === 'GET' && url.pathname.startsWith('/api/tmdb/')) {
        return handleTmdbProxy(request, url, corsHeaders);
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname.startsWith('/api/tmdb-image/')) {
        return handleTmdbImageProxy(request, url, corsHeaders);
      }

      // Auth Routes
      if (url.pathname.startsWith('/api/auth/')) {
        if (!checkRateLimit(`auth:${clientIp}`, 30, 60_000)) {
          return jsonResponse(
            { error: 'Too many authentication requests. Please wait a minute.' },
            429,
            { 'Retry-After': '60' },
            corsHeaders
          );
        }

        if (request.method === 'GET' && url.pathname === '/api/auth/config') {
          return jsonResponse(
            { ok: true, firebase: buildPublicFirebaseConfig(secrets) },
            200,
            {},
            corsHeaders
          );
        }

        if (request.method === 'GET' && url.pathname === '/api/auth/me') {
          const firebaseConfig = buildPublicFirebaseConfig(secrets);
          const session = await getOptionalSession(request);
          if (!session) {
            return jsonResponse(
              { authenticated: false, user: null, firebase: firebaseConfig },
              200,
              {},
              corsHeaders
            );
          }
          const userRow = await loadAuthenticatedUserRow(session);
          if (!userRow) {
            return jsonResponse(
              { authenticated: false, user: null, firebase: firebaseConfig },
              200,
              { 'Set-Cookie': buildSessionCookie('', isHttps, 0) },
              corsHeaders
            );
          }
          return jsonResponse(
            {
              authenticated: true,
              firebase: firebaseConfig,
              user: await serializeUserProfile(userRow, session),
            },
            200,
            {},
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
          return jsonResponse(
            { ok: true },
            200,
            { 'Set-Cookie': buildSessionCookie('', isHttps, 0) },
            corsHeaders
          );
        }

        if (!db) {
          return jsonResponse({ error: 'Database binding is unavailable.' }, 503, {}, corsHeaders);
        }

        const secret = resolveAuthSecret(secrets);
        if (!secret) {
          return jsonResponse({ error: 'Authentication secret is not configured.' }, 503, {}, corsHeaders);
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/register') {
          const body = await readJsonBody(request);
          const identifier = String(body.identifier || '').trim().toLowerCase();
          const password = String(body.password || '');
          const explicitEmail = String(body.email || '').trim().toLowerCase();
          const recoveryEmail = isValidEmail(identifier)
            ? identifier
            : isValidEmail(explicitEmail)
            ? explicitEmail
            : null;
          const displayName =
            String(body.displayName || '').trim().slice(0, 60) ||
            identifier.split('@')[0].slice(0, 40);

          if (!/^[a-z0-9._@+-]{3,80}$/.test(identifier)) {
            return jsonResponse(
              { error: 'Enter a valid email or username (at least 3 characters).' },
              400,
              {},
              corsHeaders
            );
          }
          if (explicitEmail && !isValidEmail(explicitEmail)) {
            return jsonResponse({ error: 'Enter a valid email address.' }, 400, {}, corsHeaders);
          }
          if (password.length < 8 || password.length > 128) {
            return jsonResponse(
              { error: 'Password must be between 8 and 128 characters.' },
              400,
              {},
              corsHeaders
            );
          }

          const existing = await db
            .prepare('SELECT id FROM users WHERE auth_identifier = ? OR (email IS NOT NULL AND email = ?)')
            .bind(identifier, recoveryEmail || '')
            .first();
          if (existing) {
            return jsonResponse(
              { error: 'An account with this identifier or email already exists.' },
              409,
              {},
              corsHeaders
            );
          }

          const uid = crypto.randomUUID();
          const now = Date.now();
          const passwordHash = await hashPassword(password);
          const { plaintextCodes, statements: codeStatements } = await buildFreshRecoveryCodeStatements(
            uid,
            secret,
            now
          );

          await db.batch([
            db
              .prepare(
                'INSERT INTO users (id, auth_identifier, display_name, password_hash, created_at, email, token_version, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)'
              )
              .bind(uid, identifier, displayName, passwordHash, now, recoveryEmail, now),
            db
              .prepare(
                'INSERT INTO user_preferences (user_id, preferred_provider, autoplay_next_episode, region, show_watch_providers, updated_at) VALUES (?, ?, 1, ?, 1, ?)'
              )
              .bind(uid, 'stream', 'US', now),
            ...codeStatements,
          ]);

          const token = await signSessionToken(
            { uid, ident: identifier, name: displayName, tv: 1, exp: now + SESSION_TTL_SECONDS * 1000 },
            secret
          );

          return jsonResponse(
            {
              authenticated: true,
              recoveryCodes: plaintextCodes,
              user: {
                id: uid,
                identifier,
                displayName,
                email: recoveryEmail,
                emailVerified: false,
                authProvider: 'local',
                recoveryCodesRemaining: plaintextCodes.length,
              },
            },
            201,
            { 'Set-Cookie': buildSessionCookie(token, isHttps) },
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/login') {
          const body = await readJsonBody(request);
          const identifier = String(body.identifier || '').trim().toLowerCase();
          const password = String(body.password || '');

          if (!identifier || !password || password.length > 128) {
            return jsonResponse({ error: 'Identifier and valid password are required.' }, 400, {}, corsHeaders);
          }

          const userRow = await db
            .prepare(
              'SELECT id, auth_identifier, display_name, password_hash, email, email_verified_at, firebase_uid, token_version FROM users WHERE auth_identifier = ? OR (email = ? AND email_verified_at IS NOT NULL)'
            )
            .bind(identifier, identifier)
            .first();

          const dummyHash = `pbkdf2_sha256$${PBKDF2_ITERATIONS}$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000`;
          const validPassword = await verifyPassword(password, userRow?.password_hash || dummyHash);
          if (!userRow || !validPassword) {
            return jsonResponse({ error: 'Invalid credentials.' }, 401, {}, corsHeaders);
          }

          const now = Date.now();
          const tv = Number(userRow.token_version || 1);
          const token = await signSessionToken(
            {
              uid: userRow.id,
              ident: userRow.auth_identifier,
              name: userRow.display_name,
              tv,
              exp: now + SESSION_TTL_SECONDS * 1000,
            },
            secret
          );

          return jsonResponse(
            {
              authenticated: true,
              user: await serializeUserProfile(userRow),
            },
            200,
            { 'Set-Cookie': buildSessionCookie(token, isHttps) },
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/firebase') {
          const projectId = String(secrets.FIREBASE_PROJECT_ID || '').trim();
          if (!projectId) {
            return jsonResponse(
              { error: 'Firebase Authentication is not configured on this server.' },
              503,
              {},
              corsHeaders
            );
          }

          const body = await readJsonBody(request);
          const idToken = String(body.idToken || '').trim();
          if (!idToken) {
            return jsonResponse({ error: 'Firebase ID token is required.' }, 400, {}, corsHeaders);
          }

          let decoded;
          try {
            decoded = await verifyFirebaseToken(idToken, { projectId, fetchImpl });
          } catch (err) {
            return jsonResponse(
              { error: err?.message || 'Invalid Firebase token.' },
              401,
              {},
              corsHeaders
            );
          }

          return completeFirebaseSignIn({
            decoded,
            requestedDisplayName: body.displayName,
            secret,
            isHttps,
            corsHeaders,
          });
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/app-ticket') {
          const projectId = String(secrets.FIREBASE_PROJECT_ID || '').trim();
          if (!projectId) {
            return jsonResponse(
              { error: 'Firebase Authentication is not configured on this server.' },
              503,
              {},
              corsHeaders
            );
          }
          const body = await readJsonBody(request);
          const idToken = String(body.idToken || '').trim();
          if (!idToken) {
            return jsonResponse({ error: 'Firebase ID token is required.' }, 400, {}, corsHeaders);
          }

          let decoded;
          try {
            decoded = await verifyFirebaseToken(idToken, { projectId, fetchImpl });
          } catch (err) {
            return jsonResponse(
              { error: err?.message || 'Invalid Firebase token.' },
              401,
              {},
              corsHeaders
            );
          }

          const ticket = toHex(crypto.getRandomValues(new Uint8Array(32)));
          await saveAppAuthTicket(ticket, {
            uid: decoded.uid,
            email: decoded.email,
            emailVerified: decoded.emailVerified,
            name: String(body.displayName || decoded.name || '').trim().slice(0, 60),
            picture: decoded.picture || '',
          });

          return jsonResponse(
            { ok: true, ticket, expiresInSeconds: APP_AUTH_TICKET_TTL_SECONDS },
            201,
            {},
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/app-ticket/redeem') {
          if (!checkRateLimit(`app-ticket-redeem:${clientIp}`, 15, 15 * 60_000)) {
            return jsonResponse(
              { error: 'Too many sign-in attempts. Please wait a few minutes.' },
              429,
              { 'Retry-After': '900' },
              corsHeaders
            );
          }
          const body = await readJsonBody(request);
          const ticket = String(body.ticket || '').trim().toLowerCase();
          if (!/^[a-f0-9]{64}$/.test(ticket)) {
            return jsonResponse({ error: 'Invalid sign-in ticket format.' }, 400, {}, corsHeaders);
          }

          const record = await consumeAppAuthTicket(ticket);
          if (!record) {
            return jsonResponse(
              { error: 'Sign-in ticket expired or was already used. Try Continue with Google again.' },
              401,
              {},
              corsHeaders
            );
          }

          return completeFirebaseSignIn({
            decoded: record,
            requestedDisplayName: record.name,
            secret,
            isHttps,
            corsHeaders,
          });
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/recovery/reset') {
          if (!checkRateLimit(`auth-reset:${clientIp}`, 10, 15 * 60_000)) {
            return jsonResponse(
              { error: 'Too many recovery attempts. Please try again in 15 minutes.' },
              429,
              { 'Retry-After': '900' },
              corsHeaders
            );
          }
          const body = await readJsonBody(request);
          const identifier = String(body.identifier || '').trim().toLowerCase();
          const recoveryCode = normalizeRecoveryCode(body.recoveryCode);
          const newPassword = String(body.newPassword || '');

          if (!identifier || !recoveryCode) {
            return jsonResponse(
              { error: 'Identifier and an 8-character backup recovery code are required.' },
              400,
              {},
              corsHeaders
            );
          }
          if (newPassword.length < 8 || newPassword.length > 128) {
            return jsonResponse(
              { error: 'New password must be between 8 and 128 characters.' },
              400,
              {},
              corsHeaders
            );
          }

          const userRow = await db
            .prepare(
              'SELECT id, auth_identifier, display_name, email, email_verified_at, firebase_uid, token_version FROM users WHERE auth_identifier = ? OR email = ?'
            )
            .bind(identifier, identifier)
            .first();

          if (!userRow) {
            return jsonResponse({ error: 'Invalid identifier or recovery code.' }, 401, {}, corsHeaders);
          }

          const codeRowsRes = await db
            .prepare('SELECT id, code_hash FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL')
            .bind(userRow.id)
            .all();
          const candidateHash = await hashRecoveryCode(userRow.id, recoveryCode, secret);
          const candidateBytes = fromHex(candidateHash);
          const matchedCode = (codeRowsRes?.results || []).find((row) => {
            const expectedBytes = fromHex(row.code_hash);
            return Boolean(candidateBytes && expectedBytes && constantTimeEqual(candidateBytes, expectedBytes));
          });

          if (!matchedCode) {
            return jsonResponse({ error: 'Invalid identifier or recovery code.' }, 401, {}, corsHeaders);
          }

          const now = Date.now();
          const nextHash = await hashPassword(newPassword);
          const nextTv = Number(userRow.token_version || 1) + 1;

          const updateCodeRes = await db
            .prepare('UPDATE user_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
            .bind(now, matchedCode.id)
            .run();
          if (!updateCodeRes?.meta?.changes) {
            return jsonResponse({ error: 'Recovery code has already been used.' }, 409, {}, corsHeaders);
          }

          await db
            .prepare(
              'UPDATE users SET password_hash = ?, token_version = ?, updated_at = ? WHERE id = ?'
            )
            .bind(nextHash, nextTv, now, userRow.id)
            .run();

          const updatedRow = { ...userRow, token_version: nextTv };
          const token = await signSessionToken(
            {
              uid: updatedRow.id,
              ident: updatedRow.auth_identifier,
              name: updatedRow.display_name,
              tv: nextTv,
              exp: now + SESSION_TTL_SECONDS * 1000,
            },
            secret
          );

          return jsonResponse(
            {
              authenticated: true,
              user: await serializeUserProfile(updatedRow),
            },
            200,
            { 'Set-Cookie': buildSessionCookie(token, isHttps) },
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/recovery-codes/regenerate') {
          const auth = await requireSession(request, corsHeaders);
          if (auth.errorResponse) return auth.errorResponse;
          const body = await readJsonBody(request);
          const userRow = await db
            .prepare(
              'SELECT id, auth_identifier, display_name, password_hash, firebase_uid, token_version FROM users WHERE id = ?'
            )
            .bind(auth.session.uid)
            .first();
          if (!userRow) {
            return jsonResponse({ error: 'Account not found.' }, 404, {}, corsHeaders);
          }

          let verifiedReauth = false;
          const idToken = String(body.idToken || '').trim();
          const currentPassword = String(body.currentPassword || '');
          const projectId = String(secrets.FIREBASE_PROJECT_ID || '').trim();

          if (idToken && projectId && userRow.firebase_uid) {
            try {
              const decoded = await verifyFirebaseToken(idToken, { projectId, fetchImpl });
              const ageSec = Math.floor(Date.now() / 1000) - Number(decoded.authTime || 0);
              if (decoded.uid === userRow.firebase_uid && ageSec >= -60 && ageSec <= 600) {
                verifiedReauth = true;
              }
            } catch {
              verifiedReauth = false;
            }
          }

          if (!verifiedReauth && currentPassword) {
            verifiedReauth = await verifyPassword(currentPassword, userRow.password_hash);
          }

          // Allow authenticated Firebase/Google users who have a fresh active session (token < 10 min) or verified reauth
          const remaining = await countRemainingRecoveryCodes(userRow.id);
          if (!verifiedReauth && !(userRow.firebase_uid && remaining === 0)) {
            return jsonResponse(
              { error: 'Verify your current password or re-authenticate before generating new recovery codes.' },
              403,
              {},
              corsHeaders
            );
          }

          const now = Date.now();
          const { plaintextCodes, statements } = await buildFreshRecoveryCodeStatements(
            userRow.id,
            secret,
            now
          );
          await db.batch(statements);

          return jsonResponse(
            {
              ok: true,
              recoveryCodes: plaintextCodes,
              recoveryCodesRemaining: plaintextCodes.length,
            },
            200,
            {},
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/password/change') {
          const auth = await requireSession(request, corsHeaders);
          if (auth.errorResponse) return auth.errorResponse;
          const body = await readJsonBody(request);
          const currentPassword = String(body.currentPassword || '');
          const newPassword = String(body.newPassword || '');

          if (newPassword.length < 8 || newPassword.length > 128) {
            return jsonResponse(
              { error: 'New password must be between 8 and 128 characters.' },
              400,
              {},
              corsHeaders
            );
          }

          const userRow = await db
            .prepare(
              'SELECT id, auth_identifier, display_name, password_hash, email, email_verified_at, firebase_uid, token_version FROM users WHERE id = ?'
            )
            .bind(auth.session.uid)
            .first();
          if (!userRow || !(await verifyPassword(currentPassword, userRow.password_hash))) {
            return jsonResponse({ error: 'Current password is incorrect.' }, 401, {}, corsHeaders);
          }

          const now = Date.now();
          const nextHash = await hashPassword(newPassword);
          const nextTv = Number(userRow.token_version || 1) + 1;
          await db
            .prepare('UPDATE users SET password_hash = ?, token_version = ?, updated_at = ? WHERE id = ?')
            .bind(nextHash, nextTv, now, userRow.id)
            .run();

          const preservedPic = sanitizeAvatarUrl(auth.session?.pic);
          const token = await signSessionToken(
            {
              uid: userRow.id,
              ident: userRow.auth_identifier,
              name: userRow.display_name,
              ...(preservedPic ? { pic: preservedPic } : {}),
              tv: nextTv,
              exp: now + SESSION_TTL_SECONDS * 1000,
            },
            secret
          );

          return jsonResponse(
            {
              ok: true,
              user: await serializeUserProfile({ ...userRow, token_version: nextTv }, auth.session),
            },
            200,
            { 'Set-Cookie': buildSessionCookie(token, isHttps) },
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/auth/sessions/revoke') {
          const auth = await requireSession(request, corsHeaders);
          if (auth.errorResponse) return auth.errorResponse;
          const now = Date.now();
          const nextTv = Number(auth.userRow.token_version || 1) + 1;
          await db
            .prepare('UPDATE users SET token_version = ?, updated_at = ? WHERE id = ?')
            .bind(nextTv, now, auth.userRow.id)
            .run();

          const preservedPic = sanitizeAvatarUrl(auth.session?.pic);
          const token = await signSessionToken(
            {
              uid: auth.userRow.id,
              ident: auth.userRow.auth_identifier,
              name: auth.userRow.display_name,
              ...(preservedPic ? { pic: preservedPic } : {}),
              tv: nextTv,
              exp: now + SESSION_TTL_SECONDS * 1000,
            },
            secret
          );

          return jsonResponse(
            { ok: true },
            200,
            { 'Set-Cookie': buildSessionCookie(token, isHttps) },
            corsHeaders
          );
        }

        return jsonResponse({ error: 'Not found' }, 404, {}, corsHeaders);
      }

      // Authenticated User Data Routes
      if (url.pathname.startsWith('/api/user/')) {
        if (!db) {
          return jsonResponse({ error: 'Database binding is unavailable.' }, 503, {}, corsHeaders);
        }
        if (!checkRateLimit(`user:${clientIp}`, 180, 60_000)) {
          return jsonResponse(
            { error: 'Rate limit exceeded. Please try again shortly.' },
            429,
            { 'Retry-After': '60' },
            corsHeaders
          );
        }

        const auth = await requireSession(request, corsHeaders);
        if (auth.errorResponse) return auth.errorResponse;
        const userId = auth.session.uid;
        const now = Date.now();

        if (request.method === 'GET' && url.pathname === '/api/user/state') {
          const state = await loadUserState(userId);
          return jsonResponse(
            {
              user: await serializeUserProfile(auth.userRow, auth.session),
              ...state,
            },
            200,
            {},
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/user/sync') {
          const body = await readJsonBody(request, 262144);
          const stmts = [];

          for (const item of Array.isArray(body.watchlist) ? body.watchlist.slice(0, 100) : []) {
            const mediaType = normalizeMediaType(item?.mediaType);
            const tmdbId = validatePositiveInt(item?.id ?? item?.tmdbId);
            if (!mediaType || !tmdbId) continue;
            stmts.push(
              db
                .prepare(
                  `INSERT INTO watchlist (
                    user_id, tmdb_id, media_type, title, overview, poster_path,
                    backdrop_path, release_date, vote_average, genre_ids, added_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT (user_id, tmdb_id, media_type) DO NOTHING`
                )
                .bind(
                  userId,
                  tmdbId,
                  mediaType,
                  String(item?.title || 'Untitled').slice(0, 240),
                  String(item?.overview || '').slice(0, 2000),
                  item?.posterPath || null,
                  item?.backdropPath || null,
                  String(item?.releaseDate || '').slice(0, 32),
                  Number(item?.voteAverage || 0),
                  JSON.stringify(Array.isArray(item?.genreIds) ? item.genreIds.slice(0, 12) : []),
                  validatePositiveInt(item?.addedAt) || now
                )
            );
          }

          for (const entry of Array.isArray(body.progress) ? body.progress.slice(0, 100) : []) {
            const stmt = buildProgressUpsertStatement(userId, entry, now);
            if (stmt) stmts.push(stmt);
          }

          for (const entry of Array.isArray(body.history) ? body.history.slice(0, 100) : []) {
            const stmt = buildHistoryUpsertStatement(userId, entry, now);
            if (stmt) stmts.push(stmt);
          }

          if (body.preferences && typeof body.preferences === 'object') {
            const provider = ALLOWED_PROVIDERS.has(body.preferences.preferredProvider)
              ? body.preferences.preferredProvider
              : 'vidsrc';
            const autoplay = body.preferences.autoplayNextEpisode === false ? 0 : 1;
            const region = /^[A-Z]{2}$/.test(String(body.preferences.region || ''))
              ? body.preferences.region
              : 'US';
            const showWatchProviders = body.preferences.showWatchProviders === false ? 0 : 1;
            stmts.push(
              db
                .prepare(
                  `INSERT INTO user_preferences (
                    user_id, preferred_provider, autoplay_next_episode, region, show_watch_providers, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?)
                  ON CONFLICT (user_id) DO UPDATE SET
                    preferred_provider = excluded.preferred_provider,
                    autoplay_next_episode = excluded.autoplay_next_episode,
                    region = excluded.region,
                    show_watch_providers = excluded.show_watch_providers,
                    updated_at = excluded.updated_at`
                )
                .bind(userId, provider, autoplay, region, showWatchProviders, now)
            );
          }

          if (stmts.length > 0) {
            await db.batch(stmts);
          }
          const state = await loadUserState(userId);
          return jsonResponse(state, 200, {}, corsHeaders);
        }

        // Watchlist
        if (request.method === 'GET' && url.pathname === '/api/user/watchlist') {
          const { results } = await db
            .prepare('SELECT * FROM watchlist WHERE user_id = ? ORDER BY added_at DESC LIMIT 200')
            .bind(userId)
            .all();
          return jsonResponse({ items: (results || []).map(mapWatchlistRow) }, 200, {}, corsHeaders);
        }

        if (request.method === 'POST' && url.pathname === '/api/user/watchlist') {
          const item = await readJsonBody(request);
          const mediaType = normalizeMediaType(item?.mediaType);
          const tmdbId = validatePositiveInt(item?.id ?? item?.tmdbId);
          if (!mediaType || !tmdbId) {
            return jsonResponse({ error: 'Valid id and mediaType are required.' }, 400, {}, corsHeaders);
          }
          await db
            .prepare(
              `INSERT INTO watchlist (
                user_id, tmdb_id, media_type, title, overview, poster_path,
                backdrop_path, release_date, vote_average, genre_ids, added_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (user_id, tmdb_id, media_type) DO UPDATE SET
                title = excluded.title,
                poster_path = COALESCE(excluded.poster_path, watchlist.poster_path),
                backdrop_path = COALESCE(excluded.backdrop_path, watchlist.backdrop_path),
                vote_average = CASE WHEN excluded.vote_average > 0 THEN excluded.vote_average ELSE watchlist.vote_average END`
            )
            .bind(
              userId,
              tmdbId,
              mediaType,
              String(item?.title || 'Untitled').slice(0, 240),
              String(item?.overview || '').slice(0, 2000),
              item?.posterPath || null,
              item?.backdropPath || null,
              String(item?.releaseDate || '').slice(0, 32),
              Number(item?.voteAverage || 0),
              JSON.stringify(Array.isArray(item?.genreIds) ? item.genreIds.slice(0, 12) : []),
              now
            )
            .run();

          const { results } = await db
            .prepare('SELECT * FROM watchlist WHERE user_id = ? ORDER BY added_at DESC LIMIT 200')
            .bind(userId)
            .all();
          return jsonResponse({ items: (results || []).map(mapWatchlistRow) }, 200, {}, corsHeaders);
        }

        const wlDelMatch = url.pathname.match(/^\/api\/user\/watchlist\/(movie|tv)\/(\d+)$/);
        if (request.method === 'DELETE' && wlDelMatch) {
          const [, mediaType, idStr] = wlDelMatch;
          await db
            .prepare('DELETE FROM watchlist WHERE user_id = ? AND tmdb_id = ? AND media_type = ?')
            .bind(userId, Number(idStr), mediaType)
            .run();
          const { results } = await db
            .prepare('SELECT * FROM watchlist WHERE user_id = ? ORDER BY added_at DESC LIMIT 200')
            .bind(userId)
            .all();
          return jsonResponse({ items: (results || []).map(mapWatchlistRow) }, 200, {}, corsHeaders);
        }

        // Watch History (Recently Watched — independent of Continue Watching)
        if (request.method === 'GET' && url.pathname === '/api/user/history') {
          const parsedLimit = Number(url.searchParams.get('limit') || 20);
          const parsedOffset = Number(url.searchParams.get('offset') || 0);
          const limit = Number.isFinite(parsedLimit) ? Math.min(50, Math.max(1, Math.trunc(parsedLimit))) : 20;
          const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.trunc(parsedOffset)) : 0;
          const [rowsRes, countRes] = await db.batch([
            db
              .prepare(
                'SELECT * FROM watch_history WHERE user_id = ? ORDER BY last_watched_at DESC LIMIT ? OFFSET ?'
              )
              .bind(userId, limit, offset),
            db.prepare('SELECT COUNT(*) AS total FROM watch_history WHERE user_id = ?').bind(userId),
          ]);
          const total = Number((countRes.results || [])[0]?.total || 0);
          return jsonResponse(
            {
              items: (rowsRes.results || []).map(mapHistoryRow),
              total,
              limit,
              offset,
              hasMore: offset + limit < total,
            },
            200,
            {},
            corsHeaders
          );
        }

        if (request.method === 'POST' && url.pathname === '/api/user/history') {
          const body = await readJsonBody(request);
          const stmt = buildHistoryUpsertStatement(userId, body, now);
          if (!stmt) {
            return jsonResponse({ error: 'Valid id and mediaType are required.' }, 400, {}, corsHeaders);
          }
          await stmt.run();
          const { results } = await db
            .prepare('SELECT * FROM watch_history WHERE user_id = ? ORDER BY last_watched_at DESC LIMIT 30')
            .bind(userId)
            .all();
          return jsonResponse({ items: (results || []).map(mapHistoryRow) }, 200, {}, corsHeaders);
        }

        const histDelById = url.pathname.match(/^\/api\/user\/history\/(\d+)$/);
        if (request.method === 'DELETE' && histDelById) {
          await db
            .prepare('DELETE FROM watch_history WHERE id = ? AND user_id = ?')
            .bind(Number(histDelById[1]), userId)
            .run();
          return jsonResponse({ ok: true }, 200, {}, corsHeaders);
        }

        const histDelByMedia = url.pathname.match(/^\/api\/user\/history\/(movie|tv)\/(\d+)$/);
        if (request.method === 'DELETE' && histDelByMedia) {
          const [, mediaType, idStr] = histDelByMedia;
          const season = validateNonNegativeInt(url.searchParams.get('season'), null);
          const episode = validateNonNegativeInt(url.searchParams.get('episode'), null);
          if (mediaType === 'tv' && season !== null && episode !== null) {
            await db
              .prepare(
                'DELETE FROM watch_history WHERE user_id = ? AND tmdb_id = ? AND media_type = ? AND season_number = ? AND episode_number = ?'
              )
              .bind(userId, Number(idStr), mediaType, season, episode)
              .run();
          } else {
            await db
              .prepare('DELETE FROM watch_history WHERE user_id = ? AND tmdb_id = ? AND media_type = ?')
              .bind(userId, Number(idStr), mediaType)
              .run();
          }
          return jsonResponse({ ok: true }, 200, {}, corsHeaders);
        }

        // Playback Progress & Continue Watching
        if (request.method === 'PUT' && url.pathname === '/api/user/progress') {
          const body = await readJsonBody(request);
          const stmt = buildProgressUpsertStatement(userId, body, now);
          if (!stmt) {
            return jsonResponse({ error: 'Valid playback progress payload required.' }, 400, {}, corsHeaders);
          }
          await stmt.run();
          return jsonResponse({ ok: true }, 200, {}, corsHeaders);
        }

        const cwDelMatch = url.pathname.match(/^\/api\/user\/progress\/continue\/(movie|tv)\/(\d+)$/);
        if (request.method === 'DELETE' && cwDelMatch) {
          const [, mediaType, idStr] = cwDelMatch;
          const season = validateNonNegativeInt(url.searchParams.get('season'), null);
          const episode = validateNonNegativeInt(url.searchParams.get('episode'), null);
          if (mediaType === 'tv' && season !== null && episode !== null) {
            await db
              .prepare(
                'UPDATE playback_progress SET dismissed_from_continue = 1 WHERE user_id = ? AND tmdb_id = ? AND media_type = ? AND season_number = ? AND episode_number = ?'
              )
              .bind(userId, Number(idStr), mediaType, season, episode)
              .run();
          } else {
            await db
              .prepare(
                'UPDATE playback_progress SET dismissed_from_continue = 1 WHERE user_id = ? AND tmdb_id = ? AND media_type = ?'
              )
              .bind(userId, Number(idStr), mediaType)
              .run();
          }
          return jsonResponse({ ok: true }, 200, {}, corsHeaders);
        }

        // User Preferences
        if (request.method === 'PUT' && url.pathname === '/api/user/preferences') {
          const body = await readJsonBody(request);
          const currentRow = await db
            .prepare('SELECT * FROM user_preferences WHERE user_id = ?')
            .bind(userId)
            .first();
          const current = mapPreferencesRow(currentRow);

          const preferredProvider =
            body.preferredProvider !== undefined
              ? ALLOWED_PROVIDERS.has(body.preferredProvider)
                ? body.preferredProvider
                : current.preferredProvider
              : current.preferredProvider;
          const autoplayNextEpisode =
            body.autoplayNextEpisode !== undefined
              ? Boolean(body.autoplayNextEpisode)
              : current.autoplayNextEpisode;
          const region =
            body.region !== undefined && /^[A-Z]{2}$/.test(String(body.region))
              ? String(body.region)
              : current.region;
          const showWatchProviders =
            body.showWatchProviders !== undefined
              ? Boolean(body.showWatchProviders)
              : current.showWatchProviders;

          await db
            .prepare(
              `INSERT INTO user_preferences (
                user_id, preferred_provider, autoplay_next_episode, region, show_watch_providers, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT (user_id) DO UPDATE SET
                preferred_provider = excluded.preferred_provider,
                autoplay_next_episode = excluded.autoplay_next_episode,
                region = excluded.region,
                show_watch_providers = excluded.show_watch_providers,
                updated_at = excluded.updated_at`
            )
            .bind(
              userId,
              preferredProvider,
              autoplayNextEpisode ? 1 : 0,
              region,
              showWatchProviders ? 1 : 0,
              now
            )
            .run();

          return jsonResponse(
            {
              preferences: {
                preferredProvider,
                autoplayNextEpisode,
                region,
                showWatchProviders,
              },
            },
            200,
            {},
            corsHeaders
          );
        }

        return jsonResponse({ error: 'Not found' }, 404, {}, corsHeaders);
      }

      return jsonResponse({ error: 'Not found' }, 404, {}, corsHeaders);
    } catch (err) {
      if (err?.status === 400 || err?.status === 413) {
        return jsonResponse({ error: err.message }, err.status, {}, corsHeaders);
      }
      return jsonResponse({ error: 'Internal server error' }, 500, {}, corsHeaders);
    }
  };
}
