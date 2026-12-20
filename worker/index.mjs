import { createApiHandler } from '../shared/apiHandlers.mjs';
import {
  buildLegacyAppBlockedHtmlResponse,
  inspectCinovaAppRequest,
  isUpdateEnforcementExemptPath,
  LATEST_ANDROID_APP_VERSION,
  shouldRedirectAppDownloadToChromeApk,
} from '../shared/appUpdatePolicy.mjs';
import {
  buildDynamicSitemapXml,
  buildSeoPayload,
  injectSeoIntoHtml,
  isKnownRoutePath,
  parseInitialLocation,
  parseTitlePath,
} from '../shared/seoMetadata.mjs';

const SECURITY_HEADERS = {
  'Accept-CH': 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform',
  'Critical-CH': 'Sec-CH-UA',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Permissions-Policy':
    'accelerometer=(), bluetooth=(), browsing-topics=(), camera=(), clipboard-write=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), interest-cohort=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
};

function applyHtmlSecurityHeaders(headers, robotsDirective = 'index, follow') {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    headers.set(k, v);
  }
  headers.set(
    'Cache-Control',
    String(robotsDirective).startsWith('noindex')
      ? 'no-store'
      : 'public, max-age=0, must-revalidate'
  );
}

async function fetchTmdbSeoJson(tmdbPath, env, edgeCache, ctx, ttlSeconds = 1800) {
  const token = env?.TMDB_ACCESS_TOKEN?.trim();
  const apiKey = env?.VITE_TMDB_API_KEY?.trim();
  if (!token && !apiKey) return null;

  const cacheKeyUrl = `https://cinova.internal/seo-tmdb/${tmdbPath}`;
  const cacheReq = new Request(cacheKeyUrl, { method: 'GET' });
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheReq);
      if (cached) return await cached.json();
    } catch {
      // Ignore cache match failure
    }
  }

  const target = new URL(`https://api.themoviedb.org/3/${tmdbPath}`);
  const headers = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else {
    target.searchParams.set('api_key', apiKey);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(target.toString(), { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data) return null;

    if (edgeCache && ctx?.waitUntil) {
      const cacheRes = new Response(JSON.stringify(data), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${ttlSeconds}`,
        },
      });
      ctx.waitUntil(edgeCache.put(cacheReq, cacheRes).catch(() => {}));
    }
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function handleDynamicSitemap(request, env, edgeCache, ctx) {
  const cacheReq = new Request('https://cinova.internal/seo-sitemap/v1.xml', { method: 'GET' });
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheReq);
      if (cached) return cached;
    } catch {
      // Ignore edge cache error
    }
  }

  const [trendingMovies, trendingTv, kdramas, anime] = await Promise.all([
    fetchTmdbSeoJson('trending/movie/week?language=en-US', env, edgeCache, ctx, 21600),
    fetchTmdbSeoJson('trending/tv/week?language=en-US', env, edgeCache, ctx, 21600),
    fetchTmdbSeoJson(
      'discover/tv?with_origin_country=KR&sort_by=popularity.desc&language=en-US',
      env,
      edgeCache,
      ctx,
      21600
    ),
    fetchTmdbSeoJson(
      'discover/tv?with_genres=16&with_origin_country=JP&sort_by=popularity.desc&language=en-US',
      env,
      edgeCache,
      ctx,
      21600
    ),
  ]);

  const combined = [
    ...(Array.isArray(trendingMovies?.results)
      ? trendingMovies.results.map((r) => ({ ...r, mediaType: 'movie' }))
      : []),
    ...(Array.isArray(trendingTv?.results)
      ? trendingTv.results.map((r) => ({ ...r, mediaType: 'tv' }))
      : []),
    ...(Array.isArray(kdramas?.results)
      ? kdramas.results.map((r) => ({ ...r, mediaType: 'tv' }))
      : []),
    ...(Array.isArray(anime?.results)
      ? anime.results.map((r) => ({ ...r, mediaType: 'tv' }))
      : []),
  ];

  if (combined.length === 0 && env.ASSETS) {
    return env.ASSETS.fetch(request);
  }

  const today = new Date().toISOString().slice(0, 10);
  const xml = buildDynamicSitemapXml(combined, today);
  const response = new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=21600, stale-while-revalidate=86400',
    },
  });

  if (edgeCache && ctx?.waitUntil) {
    ctx.waitUntil(edgeCache.put(cacheReq, response.clone()).catch(() => {}));
  }
  return response;
}

/**
 * Cloudflare Worker entrypoint for CINOVA.
 * Serves API routes (/api/*) with D1 + Edge Cache + optional KV cache,
 * edge-rewrites HTML routes for per-URL canonicals/Schema.org SEO, and builds dynamic /sitemap.xml.
 */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const edgeCache = typeof caches !== 'undefined' ? caches.default : null;

    if (url.pathname.startsWith('/__/auth/') || url.pathname.startsWith('/__/firebase/')) {
      const projectId = env?.FIREBASE_PROJECT_ID?.trim();
      if (!projectId) {
        return new Response('Firebase Hosting auth proxy is not configured.', { status: 404 });
      }
      const targetUrl = `https://${projectId}.firebaseapp.com${url.pathname}${url.search}`;
      const fwdHeaders = new Headers();
      for (const h of ['accept', 'accept-language', 'content-type', 'user-agent']) {
        const val = request.headers.get(h);
        if (val) fwdHeaders.set(h, val);
      }
      const upstream = await fetch(targetUrl, {
        method: request.method,
        headers: fwdHeaders,
        body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        redirect: 'manual',
      });
      const outHeaders = new Headers(upstream.headers);
      outHeaders.delete('x-frame-options');
      outHeaders.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      return new Response(request.method === 'HEAD' ? null : upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: outHeaders,
      });
    }

    if (url.pathname.startsWith('/api/')) {
      const apiHandler = createApiHandler({
        db: env.DB,
        kv: env.TMDB_CACHE || null,
        edgeCache,
        waitUntil: ctx?.waitUntil ? (promise) => ctx.waitUntil(promise) : null,
        secrets: env,
        tmdbFetch: async (target, headers) => {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const upstream = await fetch(target.toString(), {
              method: 'GET',
              headers,
              signal: controller.signal,
            });
            const text = await upstream.text();
            return {
              status: upstream.status,
              headers: upstream.headers,
              text,
            };
          } finally {
            clearTimeout(timeoutId);
          }
        },
      });

      return apiHandler(request);
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/sitemap.xml') {
      return handleDynamicSitemap(request, env, edgeCache, ctx);
    }

    if (shouldRedirectAppDownloadToChromeApk(request, url.pathname)) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: 'https://cinova.coderxx.workers.dev/cinova.apk',
          'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        },
      });
    }

    if (!isUpdateEnforcementExemptPath(url.pathname)) {
      const appStatus = inspectCinovaAppRequest(request);
      if (appStatus.isBlocked) {
        return buildLegacyAppBlockedHtmlResponse({ appStatus });
      }
    }

    if (env.ASSETS) {
      const assetResponse = await env.ASSETS.fetch(request);
      if (url.pathname === '/cinova.apk' && assetResponse.ok) {
        const headers = new Headers(assetResponse.headers);
        headers.set('Content-Type', 'application/vnd.android.package-archive');
        headers.set('Content-Disposition', `attachment; filename="CINOVA-v${LATEST_ANDROID_APP_VERSION}.apk"`);
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Cache-Control', 'public, max-age=3600');
        return new Response(request.method === 'HEAD' ? null : assetResponse.body, {
          status: assetResponse.status,
          statusText: assetResponse.statusText,
          headers,
        });
      }
      const contentType = assetResponse.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) {
        return assetResponse;
      }

      const rawHtml = await assetResponse.text();
      const titleRoute = parseTitlePath(url.pathname);
      const parsedRoute = parseInitialLocation({ pathname: url.pathname, search: url.search });
      const knownRoute = isKnownRoutePath(url.pathname);

      let titleData = null;
      let trendingItems = [];

      if (titleRoute) {
        const fetched = await fetchTmdbSeoJson(
          `${titleRoute.mediaType}/${titleRoute.id}?language=en-US`,
          env,
          edgeCache,
          ctx,
          3600
        );
        if (fetched?.id) {
          titleData = { ...fetched, mediaType: titleRoute.mediaType };
        }
      } else if (
        (knownRoute || parsedRoute.query) &&
        ['home', 'movies', 'tv', 'kdrama', 'anime', 'trending'].includes(parsedRoute.tab)
      ) {
        const listPath =
          parsedRoute.tab === 'movies'
            ? 'trending/movie/week?language=en-US'
            : parsedRoute.tab === 'kdrama'
            ? 'discover/tv?with_origin_country=KR&sort_by=popularity.desc&language=en-US'
            : parsedRoute.tab === 'anime'
            ? 'discover/tv?with_genres=16&with_origin_country=JP&sort_by=popularity.desc&language=en-US'
            : parsedRoute.tab === 'tv'
            ? 'trending/tv/week?language=en-US'
            : 'trending/all/week?language=en-US';
        const listJson = await fetchTmdbSeoJson(listPath, env, edgeCache, ctx, 1800);
        if (Array.isArray(listJson?.results)) {
          trendingItems = listJson.results
            .filter((r) => r?.id && (r.title || r.name))
            .slice(0, 12)
            .map((r) => ({
              id: r.id,
              mediaType:
                parsedRoute.tab === 'movies'
                  ? 'movie'
                  : parsedRoute.tab === 'home' || parsedRoute.tab === 'trending'
                  ? r.media_type === 'tv' || r.first_air_date || r.name
                    ? 'tv'
                    : 'movie'
                  : 'tv',
              title: r.title || r.name,
            }));
        }
      }

      const seoPayload = buildSeoPayload({
        pathname: url.pathname,
        search: url.search,
        titleData,
        trendingItems,
        searchQuery: parsedRoute.query,
      });

      const rewrittenHtml = injectSeoIntoHtml(rawHtml, seoPayload, trendingItems);
      const headers = new Headers(assetResponse.headers);
      headers.delete('content-length');
      applyHtmlSecurityHeaders(headers, seoPayload.robots);

      const responseStatus = seoPayload.notFound ? 404 : assetResponse.status;
      return new Response(rewrittenHtml, {
        status: responseStatus,
        statusText: seoPayload.notFound ? 'Not Found' : assetResponse.statusText,
        headers,
      });
    }

    return new Response('Not found', { status: 404 });
  },

  async scheduled(_controller, env, ctx) {
    const tasks = [];

    const relayUrl = env?.MOVIEBOX_API_URL?.trim();
    if (relayUrl) {
      const pingTarget = `${relayUrl.replace(/\/+$/, '')}/health`;
      tasks.push(
        fetch(pingTarget, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }).catch(() => {})
      );
    }

    const netmirrorUrl = env?.NETMIRROR_PROXY_URL?.trim();
    if (netmirrorUrl) {
      const nmPingTarget = `${netmirrorUrl.replace(/\/+$/, '')}/health`;
      tasks.push(
        fetch(nmPingTarget, {
          method: 'GET',
          headers: { Accept: 'application/json' },
        }).catch(() => {})
      );
    }

    // Keep core homepage TMDB feeds warm in KV + Edge Cache (writes only when missing, <= ~192 KV writes/day)
    const token = env?.TMDB_ACCESS_TOKEN?.trim();
    const apiKey = env?.VITE_TMDB_API_KEY?.trim();
    if (env?.TMDB_CACHE && (token || apiKey)) {
      const edgeCache = typeof caches !== 'undefined' ? caches.default : null;
      const warmPaths = [
        'trending/all/day?language=en-US',
        'trending/movie/day?language=en-US',
        'trending/tv/day?language=en-US',
        'movie/popular?page=1&language=en-US',
        'movie/top_rated?page=1&language=en-US',
        'tv/top_rated?page=1&language=en-US',
        'discover/tv?with_original_language=ko&sort_by=popularity.desc&page=1&language=en-US',
        'discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc&page=1&language=en-US',
      ];
      tasks.push(
        ...warmPaths.map(async (tmdbPath) => {
          try {
            const cacheKey = `https://api.themoviedb.org/3/${tmdbPath}`;
            const kvKey = `tmdb:${cacheKey}`;
            const existing = await env.TMDB_CACHE.get(kvKey).catch(() => null);
            if (existing) return;

            const target = new URL(cacheKey);
            const headers = { Accept: 'application/json' };
            if (token) headers.Authorization = `Bearer ${token}`;
            else target.searchParams.set('api_key', apiKey);

            const res = await fetch(target.toString(), { method: 'GET', headers });
            if (!res.ok) return;
            const jsonText = await res.text();
            JSON.parse(jsonText);
            await env.TMDB_CACHE.put(kvKey, jsonText, { expirationTtl: 3600 });
            if (edgeCache) {
              await edgeCache.put(
                new Request(cacheKey, { method: 'GET' }),
                new Response(jsonText, {
                  status: 200,
                  headers: {
                    'Content-Type': 'application/json; charset=utf-8',
                    'Cache-Control': 'public, max-age=1800, stale-while-revalidate=3600',
                  },
                })
              );
            }
          } catch {
            // Best-effort TMDB warmup
          }
        })
      );
    }

    if (tasks.length === 0) return;
    const all = Promise.all(tasks);
    if (ctx?.waitUntil) {
      ctx.waitUntil(all);
    } else {
      await all;
    }
  },
};
