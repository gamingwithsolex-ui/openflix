import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { handleNetMirrorProxy, NETMIRROR_MOUNT_PREFIX } from './netmirrorProxy.mjs';
import {
  RENDER_KEEP_ALIVE_TAG,
  resolveKeepAliveMinutes,
  startRenderKeepAlive,
} from './server.mjs';

function json(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/**
 * Create a standalone HTTP server for the dedicated `cinova-netmirror-proxy` Render service.
 */
export function createNetMirrorServer({
  fetchImpl = fetch,
  region = process.env.RENDER_REGION || process.env.FLY_REGION || 'local',
} = {}) {
  return http.createServer(async (req, res) => {
    const host = req.headers.host || '127.0.0.1';
    const url = new URL(req.url || '/', `http://${host}`);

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
      const effectiveExternalUrl =
        process.env.RENDER_EXTERNAL_URL ||
        (process.env.RENDER ? 'https://cinova-netmirror-proxy.onrender.com' : '');
      return json(res, 200, {
        ok: true,
        service: 'cinova-netmirror-proxy',
        region,
        keepAlive: {
          tag: RENDER_KEEP_ALIVE_TAG,
          intervalMinutes: resolveKeepAliveMinutes(),
          enabled: Boolean(effectiveExternalUrl),
        },
        time: new Date().toISOString(),
      });
    }

    return json(res, 404, { ok: false, error: 'Not found' });
  });
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isMain) {
  const port = Number(process.env.PORT || 8081);
  const host = process.env.HOST || '0.0.0.0';
  const externalUrl =
    process.env.RENDER_EXTERNAL_URL ||
    (process.env.RENDER ? 'https://cinova-netmirror-proxy.onrender.com' : '');
  const server = createNetMirrorServer();
  server.listen(port, host, () => {
    console.log(
      `[cinova-netmirror-proxy] listening on http://${host}:${port} (${RENDER_KEEP_ALIVE_TAG}: ${resolveKeepAliveMinutes()}m)`
    );
    startRenderKeepAlive({ externalUrl, serviceName: 'cinova-netmirror-proxy' });
  });
}
