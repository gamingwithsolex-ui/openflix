import http from 'node:http';
import { fileURLToPath } from 'node:url';
import {
  probeMovieBoxGateways,
  resolveMovieBoxDirect,
} from '../shared/movieboxProvider.mjs';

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
    const url = new URL(req.url || '/', `http://${host}`);

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json(res, 405, { ok: false, error: 'Method not allowed' });
    }

    if (url.pathname === '/' || url.pathname === '/health') {
      return json(res, 200, {
        ok: true,
        service: 'cinova-moviebox-relay',
        region,
        time: new Date().toISOString(),
      });
    }

    if (url.pathname === '/probe') {
      const probe = await probeMovieBoxGateways({ fetchImpl });
      return json(res, probe.ok ? 200 : 502, {
        ok: probe.ok,
        service: 'cinova-moviebox-relay',
        region,
        ...probe,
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
      const year = (url.searchParams.get('year') || '').trim();
      const mediaType = url.searchParams.get('mediaType') === 'tv' ? 'tv' : 'movie';
      const season = Math.max(1, Number(url.searchParams.get('season') || 1) || 1);
      const episode = Math.max(1, Number(url.searchParams.get('episode') || 1) || 1);

      if (!subjectId && titles.length === 0) {
        return json(res, 400, { ok: false, error: 'Missing title or subjectId query parameter.' });
      }

      try {
        const result = await resolveMovieBoxDirect({
          titles,
          year,
          mediaType,
          season,
          episode,
          subjectId,
          memoryCache,
          fetchImpl,
          proxyUrls: false,
        });
        return json(res, 200, {
          ok: Boolean(result?.sources?.length),
          ...result,
        });
      } catch {
        return json(res, 502, { ok: false, sources: [], subtitles: [] });
      }
    }

    return json(res, 404, { ok: false, error: 'Not found' });
  });
}

export function startRenderKeepAlive({
  externalUrl = process.env.RENDER_EXTERNAL_URL || '',
  intervalMs = 14 * 60 * 1000,
  fetchImpl = fetch,
} = {}) {
  const cleanUrl = String(externalUrl || '').trim().replace(/\/+$/, '');
  if (!cleanUrl) return () => {};

  const timer = setInterval(async () => {
    try {
      await fetchImpl(`${cleanUrl}/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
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
    console.log(`[cinova-moviebox-relay] listening on http://${host}:${port}`);
    startRenderKeepAlive();
  });
}
