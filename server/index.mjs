import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { Resolver } from 'node:dns/promises';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildEmbedProviders,
  buildEmbedWrapperHtmlResponse,
  buildMovieEmbedFallbacks,
  buildStreamProviderTarget,
  buildTmdbTarget,
  createApiHandler,
  isSafeMediaUrl,
} from '../shared/apiHandlers.mjs';
import {
  buildLegacyAppBlockedHtmlResponse,
  inspectCinovaAppRequest,
  isUpdateEnforcementExemptPath,
  LATEST_ANDROID_APP_VERSION,
  resolveAndroidUpdatePolicy,
  shouldRedirectAppDownloadToChromeApk,
} from '../shared/appUpdatePolicy.mjs';
import { createLocalD1Database } from './sqliteD1.mjs';

export {
  buildEmbedProviders,
  buildMovieEmbedFallbacks,
  buildStreamProviderTarget,
  buildTmdbTarget,
  isSafeMediaUrl,
};

// Give IPv6 connections sufficient time before Happy Eyeballs falls back to IPv4
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === 'function') {
  net.setDefaultAutoSelectFamilyAttemptTimeout(1500);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'migrations');
const DEFAULT_DB_PATH = path.join(ROOT_DIR, '.local', 'cinova.sqlite');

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
const HOST = process.env.HOST || '127.0.0.1';
const CACHE_MAX_ENTRIES = 250;
const responseCache = new Map();

const PUBLIC_DNS_SERVERS = ['1.1.1.1', '8.8.8.8'];
const DNS_FALLBACK_TTL_MS = 5 * 60 * 1000;
const TMDB_CONNECT_TIMEOUT_MS = 1500;
const TMDB_REQUEST_TIMEOUT_MS = 15000;
const dnsFallbackCache = new Map();
const inFlightDnsLookups = new Map();
let tmdbAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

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
  '.wasm': 'application/wasm',
  '.apk': 'application/vnd.android.package-archive',
};

const memoryCacheAdapter = {
  get(key) {
    const entry = responseCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      responseCache.delete(key);
      return null;
    }
    return entry.data;
  },
  set(key, data, ttlMs) {
    if (responseCache.size >= CACHE_MAX_ENTRIES) {
      const oldestKey = responseCache.keys().next().value;
      if (oldestKey !== undefined) responseCache.delete(oldestKey);
    }
    responseCache.set(key, { data, expiresAt: Date.now() + ttlMs });
  },
};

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
  tmdbAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });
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

function requestHttpsBuffer(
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
            buffer: Buffer.concat(chunks),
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

async function requestHttpsText(target, headers, opts = {}) {
  const res = await requestHttpsBuffer(target, headers, opts);
  return { status: res.status, headers: res.headers, text: res.buffer.toString('utf8') };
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

function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }
  const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);
  if (
    (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) ||
    !fs.existsSync(filePath) ||
    fs.statSync(filePath).isDirectory()
  ) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' };
  if (ext === '.apk') {
    headers['Content-Disposition'] = `attachment; filename="CINOVA-v${LATEST_ANDROID_APP_VERSION}.apk"`;
    headers['X-Content-Type-Options'] = 'nosniff';
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

async function readNodeRequestBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createServer({
  tmdbFetch = fetchTmdbWithDnsFallback,
  fetchImpl = fetch,
  db = null,
  dbPath = ':memory:',
} = {}) {
  const effectiveFetch =
    fetchImpl === fetch
      ? async (targetUrl, init = {}) => {
          try {
            const parsed = new URL(String(targetUrl));
            if (parsed.hostname === 'image.tmdb.org' && (!init?.method || init.method === 'GET')) {
              const res = await fetchTmdbWithDnsFallback(parsed, init?.headers || {}, {
                requester: requestHttpsBuffer,
              });
              const outHeaders = new Headers();
              if (res.headers?.['content-type']) {
                outHeaders.set('content-type', String(res.headers['content-type']));
              }
              return new Response(res.buffer, { status: res.status, headers: outHeaders });
            }
          } catch {
            // Fall back cleanly to standard fetch if DNS helper fails
          }
          return fetchImpl(targetUrl, init);
        }
      : fetchImpl;

  const database = db || createLocalD1Database(dbPath, MIGRATIONS_DIR);
  const apiHandler = createApiHandler({
    db: database,
    memoryCache: memoryCacheAdapter,
    secrets: { ENVIRONMENT: process.env.ENVIRONMENT || 'development', ...process.env },
    tmdbFetch,
    fetchImpl: effectiveFetch,
  });

  const server = http.createServer(async (req, res) => {
    const host = req.headers.host || 'localhost';
    let url;
    try {
      url = new URL(req.url || '/', `http://${host}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Invalid request URL' }));
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const headers = new Headers();
      for (const [key, val] of Object.entries(req.headers)) {
        if (Array.isArray(val)) {
          val.forEach((v) => headers.append(key, v));
        } else if (val !== undefined) {
          headers.set(key, String(val));
        }
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method || 'GET');
      const body = hasBody ? await readNodeRequestBody(req) : undefined;
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body: hasBody && body.length > 0 ? body : undefined,
      });

      const webRes = await apiHandler(webReq);
      const outHeaders = {};
      webRes.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie') {
          outHeaders[key] = value;
        }
      });
      const setCookies =
        typeof webRes.headers.getSetCookie === 'function'
          ? webRes.headers.getSetCookie()
          : [];
      if (setCookies.length > 0) {
        outHeaders['Set-Cookie'] = setCookies;
      }

      res.writeHead(webRes.status, outHeaders);
      if (webRes.body && typeof Readable.fromWeb === 'function') {
        const nodeStream = Readable.fromWeb(webRes.body);
        res.on('close', () => {
          nodeStream.destroy();
        });
        nodeStream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        nodeStream.pipe(res);
      } else {
        const resBuf = Buffer.from(await webRes.arrayBuffer());
        res.end(resBuf);
      }
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (url.pathname === '/embed/player') {
        const wrapRes = buildEmbedWrapperHtmlResponse(url, req.method);
        const outHeaders = {};
        wrapRes.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        res.writeHead(wrapRes.status, outHeaders);
        res.end(req.method === 'HEAD' ? undefined : await wrapRes.text());
        return;
      }
      const updatePolicy = resolveAndroidUpdatePolicy(process.env);
      if (shouldRedirectAppDownloadToChromeApk(req, url.pathname, updatePolicy.minVersion)) {
        res.writeHead(302, {
          Location: '/cinova.apk',
          'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        });
        res.end();
        return;
      }
      if (!isUpdateEnforcementExemptPath(url.pathname)) {
        const appStatus = inspectCinovaAppRequest(req, updatePolicy);
        if (appStatus.isBlocked) {
          const blockedRes = buildLegacyAppBlockedHtmlResponse({
            appStatus,
            message: updatePolicy.message,
          });
          const outHeaders = {};
          blockedRes.headers.forEach((value, key) => {
            outHeaders[key] = value;
          });
          res.writeHead(blockedRes.status, outHeaders);
          res.end(req.method === 'HEAD' ? undefined : await blockedRes.text());
          return;
        }
      }
      return serveStatic(req, res, url);
    }

    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
  });

  if (!db) {
    server.on('close', () => {
      try {
        database.close();
      } catch {
        // Ignore close errors
      }
    });
  }

  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const server = createServer({ dbPath: process.env.CINOVA_DB_PATH || DEFAULT_DB_PATH });
  server.listen(PORT, HOST, () => {
    console.log(`[cinova-proxy] listening on http://${HOST}:${PORT}`);
  });
}
