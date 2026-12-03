import http from 'node:http';
import https from 'node:https';
import { Resolver } from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Give IPv6 connections sufficient time before Happy Eyeballs falls back to IPv4
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

/**
 * Load environment variables from .env without overriding existing process.env values.
 */
export function loadEnvFile(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile();

const PORT = Number(process.env.PORT || 3001);
const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const CACHE_MAX_ENTRIES = 250;
const responseCache = new Map();

const PUBLIC_DNS_SERVERS = ['1.1.1.1', '8.8.8.8'];
const DNS_FALLBACK_TTL_MS = 5 * 60 * 1000;
const TMDB_CONNECT_TIMEOUT_MS = 1500;
const TMDB_REQUEST_TIMEOUT_MS = 15000;
const dnsFallbackCache = new Map();
const inFlightDnsLookups = new Map();
let tmdbAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

const ALLOWED_TMDB_PATH = /^[a-zA-Z0-9_/-]+$/;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function getCacheTtlMs(tmdbPath) {
  if (tmdbPath.startsWith('genre/')) return 60 * 60 * 1000;
  if (tmdbPath.startsWith('search/')) return 2 * 60 * 1000;
  if (tmdbPath.startsWith('trending/') || tmdbPath.startsWith('discover/')) return 5 * 60 * 1000;
  return 10 * 60 * 1000;
}

function getCached(key) {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry;
}

function setCached(key, data, ttlMs) {
  if (responseCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * Validates and builds an upstream TMDB URL without exposing credentials.
 */
export function buildTmdbTarget(rawPath, searchParams) {
  const cleanPath = rawPath.replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..') || !ALLOWED_TMDB_PATH.test(cleanPath)) {
    return null;
  }
  const target = new URL(`${TMDB_BASE_URL}/${cleanPath}`);
  for (const [k, v] of searchParams.entries()) {
    if (k.toLowerCase() === 'api_key') continue;
    target.searchParams.append(k, v);
  }
  return target;
}

function getCachedDnsAddresses(hostname) {
  const entry = dnsFallbackCache.get(hostname);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    dnsFallbackCache.delete(hostname);
    return null;
  }
  return entry.addresses;
}

export function clearDnsFallbackCache(hostname) {
  if (hostname) {
    dnsFallbackCache.delete(hostname);
  } else {
    dnsFallbackCache.clear();
  }
  tmdbAgent.destroy();
  tmdbAgent = new https.Agent({ keepAlive: true, maxSockets: 20 });
}

async function resolveViaDoH(hostname) {
  const dohEndpoints = [
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
    `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`,
  ];

  for (const endpoint of dohEndpoints) {
    try {
      const res = await fetch(endpoint, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const addresses = (Array.isArray(data?.Answer) ? data.Answer : [])
        .filter((ans) => ans?.type === 1 && net.isIPv4(String(ans?.data || '')))
        .map((ans) => String(ans.data));
      if (addresses.length > 0) {
        return [...new Set(addresses)];
      }
    } catch {
      // Try next DoH provider
    }
  }
  return [];
}

/**
 * Resolves a hostname using public DNS (1.1.1.1 / 8.8.8.8) and DoH fallback
 * when system DNS returns unreachable or poisoned addresses.
 */
export async function resolveHostnameFallback(hostname, { bypassCache = false } = {}) {
  if (!bypassCache) {
    const cached = getCachedDnsAddresses(hostname);
    if (cached?.length) return cached;
  }

  if (inFlightDnsLookups.has(hostname)) {
    return inFlightDnsLookups.get(hostname);
  }

  const lookupPromise = (async () => {
    let addresses = [];
    try {
      const resolver = new Resolver({ timeout: 1500, tries: 1 });
      resolver.setServers(PUBLIC_DNS_SERVERS);
      const resolved = await resolver.resolve4(hostname);
      addresses = (Array.isArray(resolved) ? resolved : []).filter((ip) => net.isIPv4(ip));
    } catch {
      addresses = [];
    }

    if (addresses.length === 0) {
      addresses = await resolveViaDoH(hostname);
    }

    const unique = [...new Set(addresses)];
    if (unique.length > 0) {
      dnsFallbackCache.set(hostname, {
        addresses: unique,
        expiresAt: Date.now() + DNS_FALLBACK_TTL_MS,
      });
    }
    return unique;
  })().finally(() => {
    inFlightDnsLookups.delete(hostname);
  });

  inFlightDnsLookups.set(hostname, lookupPromise);
  return lookupPromise;
}

function buildAddressLookup(addresses) {
  let cursor = 0;
  return (_hostname, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = {};
    }
    const start = cursor++ % addresses.length;
    const rotated = [...addresses.slice(start), ...addresses.slice(0, start)];
    if (options?.all) {
      return callback(
        null,
        rotated.map((address) => ({ address, family: 4 }))
      );
    }
    return callback(null, rotated[0], 4);
  };
}

function requestHttpsText(
  target,
  headers,
  { lookup, connectTimeoutMs = TMDB_CONNECT_TIMEOUT_MS, requestTimeoutMs = TMDB_REQUEST_TIMEOUT_MS } = {}
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let connectTimer = null;
    let requestTimer = null;

    const finishError = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(connectTimer);
      clearTimeout(requestTimer);
      reject(err);
    };

    const req = https.request(
      target,
      {
        method: 'GET',
        headers,
        agent: tmdbAgent,
        ...(lookup ? { lookup } : {}),
      },
      (res) => {
        clearTimeout(connectTimer);
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          clearTimeout(requestTimer);
          resolve({
            status: res.statusCode || 502,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', finishError);
      }
    );

    requestTimer = setTimeout(() => {
      const err = new Error('TMDB request timed out.');
      err.name = 'AbortError';
      req.destroy(err);
    }, requestTimeoutMs);

    req.on('socket', (socket) => {
      if (!socket.connecting) return;
      connectTimer = setTimeout(() => {
        const err = new Error('TMDB connection timed out.');
        err.name = 'ConnectTimeoutError';
        err.code = 'CONNECT_TIMEOUT';
        req.destroy(err);
      }, connectTimeoutMs);

      const clearConnect = () => clearTimeout(connectTimer);
      socket.once('connect', clearConnect);
      socket.once('secureConnect', clearConnect);
      socket.once('error', clearConnect);
    });

    req.on('error', finishError);
    req.end();
  });
}

/**
 * Fetches an upstream TMDB URL, automatically falling back to public DNS / DoH
 * if the system DNS path fails or times out during TCP connect.
 */
export async function fetchTmdbWithDnsFallback(
  target,
  headers,
  {
    requester = requestHttpsText,
    resolveFallback = resolveHostnameFallback,
  } = {}
) {
  const hostname = target.hostname;
  const cachedIps = getCachedDnsAddresses(hostname);
  let hadCachedIps = false;

  if (cachedIps?.length) {
    hadCachedIps = true;
    try {
      return await requester(target, headers, {
        lookup: buildAddressLookup(cachedIps),
      });
    } catch {
      clearDnsFallbackCache(hostname);
    }
  } else {
    try {
      return await requester(target, headers, {});
    } catch (err) {
      // Fall through to public DNS / DoH resolution on network or connect failures
      if (!err) throw err;
    }
  }

  const fallbackIps = await resolveFallback(hostname, { bypassCache: hadCachedIps });
  if (fallbackIps.length > 0) {
    try {
      return await requester(target, headers, {
        lookup: buildAddressLookup(fallbackIps),
      });
    } catch (err) {
      if (fallbackIps.length > 1) {
        const rotated = [...fallbackIps.slice(1), fallbackIps[0]];
        return requester(target, headers, {
          lookup: buildAddressLookup(rotated),
        });
      }
      throw err;
    }
  }

  return requester(target, headers, {});
}

async function resolveTmdbUpstreamPayload(
  subPath,
  target,
  headers,
  cacheKey,
  { tmdbFetch, inFlightTmdbRequests }
) {
  if (inFlightTmdbRequests?.has(cacheKey)) {
    return inFlightTmdbRequests.get(cacheKey);
  }

  const run = (async () => {
    const upstream = await tmdbFetch(target, headers);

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

    setCached(cacheKey, parsed, getCacheTtlMs(subPath));
    return { status: 200, payload: parsed, extraHeaders: { 'X-Cache': 'MISS' } };
  })().finally(() => {
    inFlightTmdbRequests?.delete(cacheKey);
  });

  inFlightTmdbRequests?.set(cacheKey, run);
  return run;
}

async function handleTmdbProxy(
  req,
  res,
  url,
  { tmdbFetch = fetchTmdbWithDnsFallback, inFlightTmdbRequests } = {}
) {
  const subPath = url.pathname.replace(/^\/api\/tmdb\/?/, '');
  const target = buildTmdbTarget(subPath, url.searchParams);
  if (!target) {
    return sendJson(res, 400, { error: 'Invalid TMDB endpoint path' });
  }

  const accessToken = process.env.TMDB_ACCESS_TOKEN?.trim();
  const fallbackApiKey = process.env.VITE_TMDB_API_KEY?.trim();
  if (!accessToken && !fallbackApiKey) {
    return sendJson(res, 503, { error: 'TMDB credentials are not configured on the server.' });
  }

  const cacheKey = target.toString();
  const cached = getCached(cacheKey);
  if (cached) {
    return sendJson(res, 200, cached.data, { 'X-Cache': 'HIT' });
  }

  const headers = { Accept: 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else {
    target.searchParams.set('api_key', fallbackApiKey);
  }

  try {
    const result = await resolveTmdbUpstreamPayload(subPath, target, headers, cacheKey, {
      tmdbFetch,
      inFlightTmdbRequests,
    });
    return sendJson(res, result.status, result.payload, result.extraHeaders);
  } catch (err) {
    const isTimeout = err?.name === 'AbortError' || err?.name === 'ConnectTimeoutError';
    return sendJson(res, isTimeout ? 504 : 502, {
      error: isTimeout ? 'TMDB request timed out.' : 'Unable to reach TMDB service.',
    });
  }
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
 * Embed capability endpoint.
 * VidSrc is the primary server and VidLink is the secondary server for both
 * movies and TV episodes.
 */
function handleNexstreamCapability(res) {
  const streamProviderConfigured = Boolean(process.env.STREAM_PROVIDER_URL?.trim());

  return sendJson(res, 200, {
    provider: streamProviderConfigured ? 'Licensed Stream Provider' : 'VidSrc',
    configured: true,
    streamProviderConfigured,
    movieFallbacksAvailable: true,
    playbackAuthorized: true,
    providers: ['VidSrc', 'VidLink'],
    documentedRoutes: [
      '/embed/movie/{tmdbId}',
      '/embed/tv/{tmdbId}/{season}/{episode}',
    ],
    movieFallbacks: ['https://vidsrc.sh/embed/movie/{tmdbId}', 'https://vidlink.pro/movie/{tmdbId}'],
    reason: streamProviderConfigured
      ? 'The configured stream provider is ready.'
      : 'VidSrc is active as the primary server, with VidLink available as the secondary server.',
  });
}

/**
 * Builds the primary (VidSrc) and secondary (VidLink) embed provider list
 * for movies and TV episodes. Uses vidsrc.sh directly to bypass the
 * vidsrc.mov outer ad-wrapper scripts.
 */
export function buildEmbedProviders({ mediaType, id, season, episode }) {
  if (!/^\d+$/.test(String(id))) return [];
  const safeId = encodeURIComponent(String(id));

  if (mediaType === 'movie') {
    return [
      {
        id: 'vidsrc',
        name: 'VidSrc',
        url: `https://vidsrc.sh/embed/movie/${safeId}`,
      },
      {
        id: 'vidlink',
        name: 'VidLink',
        url: `https://vidlink.pro/movie/${safeId}`,
      },
    ];
  }

  if (mediaType === 'tv') {
    const resolvedSeason = season === undefined || season === null || season === '' ? '1' : String(season);
    const resolvedEpisode = episode === undefined || episode === null || episode === '' ? '1' : String(episode);
    if (!/^\d+$/.test(resolvedSeason) || !/^\d+$/.test(resolvedEpisode)) return [];
    const safeSeason = encodeURIComponent(resolvedSeason);
    const safeEpisode = encodeURIComponent(resolvedEpisode);
    return [
      {
        id: 'vidsrc',
        name: 'VidSrc',
        url: `https://vidsrc.sh/embed/tv/${safeId}/${safeSeason}/${safeEpisode}`,
      },
      {
        id: 'vidlink',
        name: 'VidLink',
        url: `https://vidlink.pro/tv/${safeId}/${safeSeason}/${safeEpisode}`,
      },
    ];
  }

  return [];
}

/**
 * Builds the movie embed provider list (VidSrc primary, VidLink secondary).
 */
export function buildMovieEmbedFallbacks({ mediaType, id }) {
  if (mediaType !== 'movie') return [];
  return buildEmbedProviders({ mediaType, id });
}

export function buildStreamProviderTarget(providerUrl, { mediaType, id, season, episode }) {
  if (!isSafeMediaUrl(providerUrl) || providerUrl.startsWith('/')) {
    return null;
  }

  const hasTemplate =
    providerUrl.includes('{id}') || providerUrl.includes('{mediaType}');

  if (hasTemplate) {
    const filled = providerUrl
      .replace(/\{mediaType\}/g, encodeURIComponent(mediaType))
      .replace(/\{id\}/g, encodeURIComponent(String(id)))
      .replace(/\{season\}/g, encodeURIComponent(String(season || '')))
      .replace(/\{episode\}/g, encodeURIComponent(String(episode || '')));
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
    if (mediaType === 'tv' && season) target.searchParams.set('season', String(season));
    if (mediaType === 'tv' && episode) target.searchParams.set('episode', String(episode));
    return target;
  } catch {
    return null;
  }
}

async function handleAuthorizedStreams(req, res, url) {
  const match = url.pathname.match(/^\/api\/streams\/(movie|tv)\/(\d+)$/);
  if (!match) {
    return sendJson(res, 400, { error: 'Invalid stream media type or ID.' });
  }

  const [, mediaType, id] = match;
  const season = url.searchParams.get('season');
  const episode = url.searchParams.get('episode');

  if ((season && !/^\d+$/.test(season)) || (episode && !/^\d+$/.test(episode))) {
    return sendJson(res, 400, { error: 'Invalid season or episode parameter.' });
  }

  const providerUrl = process.env.STREAM_PROVIDER_URL?.trim();
  if (!providerUrl) {
    const embedProviders = buildEmbedProviders({ mediaType, id, season, episode });
    if (embedProviders.length > 0) {
      const resolvedSeason = mediaType === 'tv' ? Number(season || 1) : undefined;
      const resolvedEpisode = mediaType === 'tv' ? Number(episode || 1) : undefined;
      return sendJson(res, 200, {
        authorized: true,
        provider: 'VidSrc',
        mediaType,
        id: Number(id),
        season: resolvedSeason,
        episode: resolvedEpisode,
        embedUrl: embedProviders[0].url,
        providers: embedProviders,
        sources: [],
        subtitles: [],
        reason: 'VidSrc is active as the primary server. Switch to VidLink if playback fails.',
      });
    }

    return sendJson(res, 200, {
      authorized: false,
      mediaType,
      id: Number(id),
      sources: [],
      subtitles: [],
      reason: 'No stream provider is available for this title.',
    });
  }

  const target = buildStreamProviderTarget(providerUrl, {
    mediaType,
    id,
    season,
    episode,
  });
  if (!target) {
    return sendJson(res, 500, {
      authorized: false,
      sources: [],
      subtitles: [],
      error: 'Configured STREAM_PROVIDER_URL is invalid.',
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {

    const headers = { Accept: 'application/json' };
    if (process.env.STREAM_PROVIDER_TOKEN) {
      headers.Authorization = `Bearer ${process.env.STREAM_PROVIDER_TOKEN}`;
    }

    const upstream = await fetch(target, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return sendJson(res, upstream.status === 404 ? 200 : 502, {
        authorized: false,
        mediaType,
        id: Number(id),
        sources: [],
        subtitles: [],
        reason: `Stream provider returned status ${upstream.status}.`,
      });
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

    return sendJson(res, 200, {
      authorized: Boolean(data?.authorized) && sources.length > 0,
      mediaType,
      id: Number(id),
      sources,
      subtitles,
      reason: data?.reason || '',
    });
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return sendJson(res, isTimeout ? 504 : 502, {
      authorized: false,
      sources: [],
      subtitles: [],
      error: isTimeout ? 'Stream provider request timed out.' : 'Unable to reach stream provider.',
    });
  } finally {
    clearTimeout(timeout);
  }
}

function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST_DIR)) {
    return sendJson(res, 404, { error: 'Not found' });
  }
  const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

export function createServer({ tmdbFetch = fetchTmdbWithDnsFallback } = {}) {
  const inFlightTmdbRequests = new Map();
  return http.createServer(async (req, res) => {
    const host = req.headers.host || 'localhost';
    const url = new URL(req.url || '/', `http://${host}`);

    if (req.method === 'GET' && url.pathname === '/api/health') {
      return sendJson(res, 200, {
        status: 'ok',
        tmdbConfigured: Boolean(process.env.TMDB_ACCESS_TOKEN?.trim() || process.env.VITE_TMDB_API_KEY?.trim()),
        playbackAuthorized: true,
      });
    }

    if (req.method === 'GET' && (url.pathname === '/api/nexstream/status' || url.pathname === '/api/streams/status')) {
      return handleNexstreamCapability(res);
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/streams/')) {
      return handleAuthorizedStreams(req, res, url);
    }

    if (req.method === 'GET' && url.pathname.startsWith('/api/tmdb/')) {
      return handleTmdbProxy(req, res, url, { tmdbFetch, inFlightTmdbRequests });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, url);
    }

    return sendJson(res, 405, { error: 'Method not allowed' });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[cinova-proxy] listening on http://127.0.0.1:${PORT}`);
  });
}
