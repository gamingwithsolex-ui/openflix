import http from 'node:http';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  buildMovieBoxMediaHeaders,
  isAllowedMovieBoxMediaUrl,
  probeMovieBoxGateways,
  resolveMovieBoxDirect,
} from '../shared/movieboxProvider.mjs';
import { handleNetMirrorProxy, NETMIRROR_MOUNT_PREFIX } from './netmirrorProxy.mjs';

const tokenCacheStore = new Map();
const memoryCache = {
  get(key) {
    const entry = tokenCacheStore.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      tokenCacheStore.delete(key);
      return null;
    }
    return entry.value;
  },
  set(key, value, ttlMs) {
    tokenCacheStore.set(key, { value, expiresAt: Date.now() + ttlMs });
  },
};

function json(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export function createRelayServer({
  fetchImpl = fetch,
  relaySecret = process.env.MOVIEBOX_RELAY_SECRET || '',
  region = process.env.RENDER_REGION || process.env.FLY_REGION || 'local',
} = {}) {
  return http.createServer(async (req, res) => {
    const host = req.headers.host || '127.0.0.1';
    let url;
    try {
      url = new URL(req.url || '/', `http://${host}`);
    } catch {
      return json(res, 400, { ok: false, error: 'Invalid request URL' });
    }

    if (
      url.pathname === NETMIRROR_MOUNT_PREFIX ||
      url.pathname.startsWith(`${NETMIRROR_MOUNT_PREFIX}/`)
    ) {
      return handleNetMirrorProxy(req, res, url, { fetchImpl });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { ok: false, error: 'Method not allowed' });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return json(res, 200, {
        ok: true,
        service: 'cinova-moviebox-relay',
        region,
        keepAlive: {
          tag: RENDER_KEEP_ALIVE_TAG,
          intervalMinutes: resolveKeepAliveMinutes(),
          enabled: Boolean(process.env.RENDER_EXTERNAL_URL),
        },
        time: new Date().toISOString(),
      });
    }

    if (url.pathname === '/probe') {
      const probe = await probeMovieBoxGateways({ fetchImpl });
      const deep = url.searchParams.get('deep') === '1';
      if (!deep) {
        return json(res, probe.ok ? 200 : 502, {
          ok: probe.ok,
          service: 'cinova-moviebox-relay',
          region,
          ...probe,
        });
      }

      const canaryTitle = (url.searchParams.get('title') || 'The Matrix').trim().slice(0, 120);
      const canaryYear = (url.searchParams.get('year') || '1999').trim().slice(0, 4);
      const startedAt = Date.now();
      const playback = {
        ok: false,
        title: canaryTitle,
        year: canaryYear,
        sourcesCount: 0,
        subtitlesCount: 0,
        gateway: '',
        mediaStatus: 0,
        contentType: '',
        contentRange: '',
        hasValidHeader: false,
        elapsedMs: 0,
      };

      try {
        const resolved = await resolveMovieBoxDirect({
          titles: [canaryTitle],
          year: canaryYear,
          mediaType: 'movie',
          memoryCache,
          fetchImpl,
          proxyUrls: false,
        });
        playback.sourcesCount = Array.isArray(resolved?.sources) ? resolved.sources.length : 0;
        playback.subtitlesCount = Array.isArray(resolved?.subtitles) ? resolved.subtitles.length : 0;
        playback.gateway = resolved?.gateway || '';

        const first = resolved?.sources?.[0];
        if (first?.url && isAllowedMovieBoxMediaUrl(first.url)) {
          const mediaHeaders = buildMovieBoxMediaHeaders({
            referer: first.referer || resolved?.referer || '',
            cookie: first.signCookie || '',
            range: 'bytes=0-15',
          });
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 10_000);
          try {
            const mediaRes = await fetchImpl(first.url, {
              method: 'GET',
              headers: mediaHeaders,
              signal: controller.signal,
            });
            playback.mediaStatus = mediaRes.status;
            playback.contentType = mediaRes.headers.get('content-type') || '';
            playback.contentRange = mediaRes.headers.get('content-range') || '';
            if (mediaRes.status === 206 || mediaRes.status === 200) {
              const buf = new Uint8Array(await mediaRes.arrayBuffer());
              const box = buf.length >= 8 ? String.fromCharCode(buf[4], buf[5], buf[6], buf[7]) : '';
              const textHead = buf.length >= 7 ? String.fromCharCode(...buf.slice(0, 7)) : '';
              playback.hasValidHeader = box === 'ftyp' || textHead === '#EXTM3U';
              playback.ok = playback.hasValidHeader;
            }
          } finally {
            clearTimeout(timer);
          }
        }
      } catch (err) {
        playback.error = err?.name === 'AbortError' ? 'timeout' : 'probe_error';
      }
      playback.elapsedMs = Date.now() - startedAt;

      const allOk = Boolean(probe.ok && playback.ok);
      return json(res, allOk ? 200 : 502, {
        ...probe,
        ok: allOk,
        service: 'cinova-moviebox-relay',
        region,
        playback,
      });
    }

    if (url.pathname === '/resolve') {
      if (relaySecret) {
        const authHeader = req.headers.authorization || '';
        if (authHeader !== `Bearer ${relaySecret}`) {
          return json(res, 401, { ok: false, error: 'Unauthorized' });
        }
      }

      const title = (url.searchParams.get('title') || '').trim();
      const altTitles = (url.searchParams.get('altTitles') || '')
        .split('|')
        .map((t) => t.trim())
        .filter(Boolean);
      const titles = Array.from(new Set([title, ...altTitles].filter(Boolean)));
      const subjectId = (url.searchParams.get('subjectId') || '').trim();
      const rawDetailPath = (url.searchParams.get('detailPath') || '').trim();
      const detailPath = /^[a-zA-Z0-9._-]{1,160}$/.test(rawDetailPath) ? rawDetailPath : '';
      const year = (url.searchParams.get('year') || '').trim();
      const mediaType = url.searchParams.get('mediaType') === 'tv' ? 'tv' : 'movie';
      const season = Math.max(1, Number(url.searchParams.get('season') || 1) || 1);
      const episode = Math.max(1, Number(url.searchParams.get('episode') || 1) || 1);

      if (!subjectId && titles.length === 0) {
        return json(res, 400, { ok: false, error: 'Missing title or subjectId query parameter.' });
      }

      const forceRefresh = url.searchParams.get('refresh') === '1';
      const resolveCacheKey = `relay:resolve:v7:${mediaType}:${subjectId || titles.join('|')}:${detailPath}:${year}:${season}:${episode}`;
      const cachedResolve = forceRefresh ? null : memoryCache.get(resolveCacheKey);
      if (cachedResolve) {
        return json(res, 200, cachedResolve);
      }

      try {
        const result = await resolveMovieBoxDirect({
          titles,
          year,
          mediaType,
          season,
          episode,
          subjectId,
          detailPath,
          memoryCache,
          fetchImpl,
          proxyUrls: false,
        });
        const payload = {
          ok: Boolean(result?.sources?.length),
          ...result,
        };
        if (payload.ok) {
          memoryCache.set(resolveCacheKey, payload, 3 * 60 * 1000);
        }
        return json(res, 200, payload);
      } catch {
        return json(res, 502, { ok: false, sources: [], subtitles: [] });
      }
    }

    if (url.pathname === '/media') {
      if (relaySecret) {
        const authHeader = req.headers.authorization || '';
        if (authHeader !== `Bearer ${relaySecret}`) {
          return json(res, 401, { ok: false, error: 'Unauthorized' });
        }
      }

      const rawUrl = url.searchParams.get('u') || '';
      if (!isAllowedMovieBoxMediaUrl(rawUrl)) {
        return json(res, 403, { ok: false, error: 'Media host is not allowed.' });
      }

      const upstreamHeaders = buildMovieBoxMediaHeaders({
        referer: url.searchParams.get('rf') || '',
        cookie: url.searchParams.get('ck') || '',
        range: req.headers.range || '',
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        let currentUrl = rawUrl;
        let upstream = null;
        for (let hop = 0; hop <= 3; hop++) {
          if (!isAllowedMovieBoxMediaUrl(currentUrl)) {
            clearTimeout(timer);
            return json(res, 403, { ok: false, error: 'Blocked redirect target.' });
          }
          upstream = await fetchImpl(currentUrl, {
            method: req.method === 'HEAD' ? 'HEAD' : 'GET',
            headers: upstreamHeaders,
            redirect: 'manual',
            signal: controller.signal,
          });
          if (upstream.status >= 300 && upstream.status < 400) {
            const loc = upstream.headers.get('location');
            await upstream.body?.cancel?.().catch(() => {});
            if (!loc || hop === 3) {
              clearTimeout(timer);
              return json(res, 502, { ok: false, error: 'Invalid media redirect.' });
            }
            currentUrl = new URL(loc, currentUrl).toString();
            continue;
          }
          break;
        }
        clearTimeout(timer);

        const outHeaders = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
          'X-Content-Type-Options': 'nosniff',
          'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
          'Cache-Control': 'private, max-age=300',
        };
        for (const hName of ['content-type', 'content-length', 'content-range']) {
          const val = upstream.headers.get(hName);
          if (val) outHeaders[hName] = val;
        }
        if (!outHeaders['content-type'] || outHeaders['content-type'] === 'application/octet-stream') {
          outHeaders['content-type'] = rawUrl.toLowerCase().includes('.m3u8')
            ? 'application/vnd.apple.mpegurl'
            : 'video/mp4';
        }

        res.writeHead(upstream.status, outHeaders);
        if (req.method === 'HEAD' || !upstream.body) {
          res.end();
          return;
        }
        const nodeStream = Readable.fromWeb(upstream.body);
        nodeStream.on('error', () => {
          if (!res.headersSent) res.writeHead(502);
          res.end();
        });
        req.on('close', () => nodeStream.destroy());
        nodeStream.pipe(res);
        return;
      } catch {
        clearTimeout(timer);
        if (!res.headersSent) {
          return json(res, 502, { ok: false, error: 'Unable to stream upstream media.' });
        }
        res.end();
        return;
      }
    }

    return json(res, 404, { ok: false, error: 'Not found' });
  });
}

export const RENDER_KEEP_ALIVE_MINUTES = 9;
export const RENDER_KEEP_ALIVE_INTERVAL_MS = RENDER_KEEP_ALIVE_MINUTES * 60 * 1000;
export const RENDER_KEEP_ALIVE_TAG = 'render-self-ping-9m';

export function resolveKeepAliveMinutes(rawMinutes = process.env.RENDER_KEEP_ALIVE_MINUTES) {
  const parsed = Number(rawMinutes);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : RENDER_KEEP_ALIVE_MINUTES;
}

export function startRenderKeepAlive({
  externalUrl = process.env.RENDER_EXTERNAL_URL || '',
  intervalMs = resolveKeepAliveMinutes() * 60 * 1000,
  tag = RENDER_KEEP_ALIVE_TAG,
  serviceName = 'cinova-moviebox-relay',
  fetchImpl = fetch,
} = {}) {
  const cleanUrl = String(externalUrl || '').trim().replace(/\/+$/, '');
  if (!cleanUrl) return () => {};

  const timer = setInterval(async () => {
    try {
      await fetchImpl(`${cleanUrl}/health`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Render-Keep-Alive': tag,
          'User-Agent': `${serviceName}/${tag}`,
        },
      });
    } catch {
      // Best-effort keep-alive ping
    }
  }, intervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return () => clearInterval(timer);
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isMain) {
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || '0.0.0.0';
  const server = createRelayServer();
  server.listen(port, host, () => {
    console.log(
      `[cinova-moviebox-relay] listening on http://${host}:${port} (${RENDER_KEEP_ALIVE_TAG}: ${resolveKeepAliveMinutes()}m)`
    );
    startRenderKeepAlive({ serviceName: 'cinova-moviebox-relay' });
  });
}
