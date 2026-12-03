import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildEmbedProviders,
  buildMovieEmbedFallbacks,
  buildStreamProviderTarget,
  buildTmdbTarget,
  clearDnsFallbackCache,
  createServer,
  fetchTmdbWithDnsFallback,
  isSafeMediaUrl,
} from '../server/index.mjs';
import {
  addRecentSearch,
  clearPlaybackProgress,
  clearRecentSearches,
  getMyList,
  getPlaybackProgress,
  getPreferences,
  savePlaybackProgress,
  savePreferences,
  toggleLikedId,
  toggleMyList,
} from '../src/services/storageService.js';
import {
  findClosestMatches,
  normalizeMediaItem,
  pickOfficialTrailer,
  scoreTitleSimilarity,
} from '../src/services/tmdbService.js';
import { clearStreamingCache, resolveStreamingSources } from '../src/services/streamingService.js';

test('buildTmdbTarget validates paths and strips client api_key overrides', () => {
  const valid = buildTmdbTarget('movie/popular', new URLSearchParams('page=2&api_key=evil'));
  assert.ok(valid);
  assert.equal(valid.pathname, '/3/movie/popular');
  assert.equal(valid.searchParams.get('page'), '2');
  assert.equal(valid.searchParams.get('api_key'), null);

  assert.equal(buildTmdbTarget('../secret', new URLSearchParams()), null);
  assert.equal(buildTmdbTarget('movie/123?bad=1', new URLSearchParams()), null);
});

test('proxy server uses VidSrc as primary and VidLink as secondary for movies and TV', async () => {
  const previousKey = process.env.NEXSTREAM_API_KEY;
  const previousBase = process.env.NEXSTREAM_BASE_URL;
  const previousProviderUrl = process.env.STREAM_PROVIDER_URL;
  process.env.NEXSTREAM_API_KEY = 'ignored-legacy-key';
  process.env.NEXSTREAM_BASE_URL = 'https://api.codespecters.com';
  delete process.env.STREAM_PROVIDER_URL;

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.playbackAuthorized, true);

    const statusRes = await fetch(`${baseUrl}/api/streams/status`);
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.provider, 'VidSrc');
    assert.equal(statusJson.playbackAuthorized, true);
    assert.deepEqual(statusJson.providers, ['VidSrc', 'VidLink']);

    const badPath = await fetch(`${baseUrl}/api/tmdb/..%2Fetc`);
    assert.equal(badPath.status, 400);

    const movieRes = await fetch(`${baseUrl}/api/streams/movie/597`);
    assert.equal(movieRes.status, 200);
    const movie = await movieRes.json();
    assert.equal(movie.authorized, true);
    assert.equal(movie.provider, 'VidSrc');
    assert.equal(movie.embedUrl, 'https://vidsrc.sh/embed/movie/597');
    assert.deepEqual(movie.providers, [
      { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/movie/597' },
      { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/movie/597' },
    ]);

    const tvRes = await fetch(`${baseUrl}/api/streams/tv/1399?season=1&episode=2`);
    assert.equal(tvRes.status, 200);
    const tv = await tvRes.json();
    assert.equal(tv.authorized, true);
    assert.equal(tv.provider, 'VidSrc');
    assert.equal(tv.embedUrl, 'https://vidsrc.sh/embed/tv/1399/1/2');
    assert.deepEqual(tv.providers, [
      { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/tv/1399/1/2' },
      { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/tv/1399/1/2' },
    ]);

    const badStream = await fetch(`${baseUrl}/api/streams/invalid/abc`);
    assert.equal(badStream.status, 400);
  } finally {
    if (previousKey === undefined) delete process.env.NEXSTREAM_API_KEY;
    else process.env.NEXSTREAM_API_KEY = previousKey;
    if (previousBase === undefined) delete process.env.NEXSTREAM_BASE_URL;
    else process.env.NEXSTREAM_BASE_URL = previousBase;
    if (previousProviderUrl === undefined) delete process.env.STREAM_PROVIDER_URL;
    else process.env.STREAM_PROVIDER_URL = previousProviderUrl;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('buildEmbedProviders builds VidSrc then VidLink URLs for valid movie and TV IDs', () => {
  assert.deepEqual(buildEmbedProviders({ mediaType: 'movie', id: 927085 }), [
    { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/movie/927085' },
    { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/movie/927085' },
  ]);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'tv', id: 1399, season: 2, episode: 4 }), [
    { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/tv/1399/2/4' },
    { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/tv/1399/2/4' },
  ]);
  assert.deepEqual(buildMovieEmbedFallbacks({ mediaType: 'movie', id: 927085 }), [
    { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/movie/927085' },
    { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/movie/927085' },
  ]);
  assert.deepEqual(buildMovieEmbedFallbacks({ mediaType: 'tv', id: 1399 }), []);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'movie', id: '../bad' }), []);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'tv', id: 1399, season: 'bad', episode: 1 }), []);
});

test('streamingService preserves ordered VidSrc/VidLink embed providers returned by the backend', async () => {
  const previousFetch = globalThis.fetch;
  clearStreamingCache();
  globalThis.fetch = async () => new Response(JSON.stringify({
    authorized: true,
    provider: 'VidSrc',
    embedUrl: 'https://vidsrc.sh/embed/movie/597',
    providers: [
      { id: 'vidsrc', name: 'VidSrc', url: 'https://vidsrc.sh/embed/movie/597' },
      { id: 'vidlink', name: 'VidLink', url: 'https://vidlink.pro/movie/597' },
      { id: 'bad', name: 'Bad', url: 'javascript:alert(1)' },
    ],
    sources: [],
    subtitles: [],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  try {
    const result = await resolveStreamingSources({ mediaType: 'movie', id: 597, forceRefresh: true });
    assert.equal(result.authorized, true);
    assert.deepEqual(result.providers.map((provider) => provider.id), ['vidsrc', 'vidlink']);
  } finally {
    globalThis.fetch = previousFetch;
    clearStreamingCache();
  }
});

test('TrailerPlayer embeds without sandbox so providers play and avoids clipboard-write or NexStream', () => {
  const trailerPlayerPath = path.resolve(process.cwd(), 'src', 'components', 'TrailerPlayer.jsx');
  const content = fs.readFileSync(trailerPlayerPath, 'utf8');
  assert.ok(!/\bsandbox=/.test(content), 'TrailerPlayer must not set iframe sandbox');
  assert.match(
    content,
    /src=\{activeEmbedProvider\.url\}[\s\S]*?allow="autoplay; fullscreen; encrypted-media; picture-in-picture"/,
    'Stream embed iframe must use minimal allow permissions without clipboard-write'
  );
  assert.ok(!/nexstream/i.test(content), 'TrailerPlayer must not reference NexStream');
});

test('buildStreamProviderTarget supports query params and path templates', () => {
  const queryTarget = buildStreamProviderTarget('https://stream.example.com/resolve', {
    mediaType: 'tv',
    id: 1399,
    season: 2,
    episode: 4,
  });
  assert.equal(
    queryTarget.toString(),
    'https://stream.example.com/resolve?mediaType=tv&id=1399&season=2&episode=4'
  );

  const templateTarget = buildStreamProviderTarget(
    'https://stream.example.com/v1/{mediaType}/{id}/{season}/{episode}',
    { mediaType: 'tv', id: 1399, season: 2, episode: 4 }
  );
  assert.equal(
    templateTarget.toString(),
    'https://stream.example.com/v1/tv/1399/2/4'
  );

  assert.equal(
    buildStreamProviderTarget('javascript:alert(1)', { mediaType: 'movie', id: 597 }),
    null
  );
});

test('proxy server forwards configured STREAM_PROVIDER_URL and filters unsafe URLs', async () => {
  const mockUpstream = (await import('node:http')).default.createServer((req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        authorized: true,
        sources: [
          { label: 'Auto HLS', url: `https://cdn.example.com/${reqUrl.searchParams.get('id')}.m3u8`, type: 'application/x-mpegURL' },
          { label: 'Unsafe', url: 'javascript:alert(1)', type: 'video/mp4' },
        ],
        subtitles: [
          { lang: 'en', label: 'English', src: 'https://cdn.example.com/en.vtt' },
        ],
      })
    );
  });

  await new Promise((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const upstreamPort = mockUpstream.address().port;
  const prevUrl = process.env.STREAM_PROVIDER_URL;
  const prevNexstreamKey = process.env.NEXSTREAM_API_KEY;
  const prevNexstreamBase = process.env.NEXSTREAM_BASE_URL;
  delete process.env.NEXSTREAM_API_KEY;
  delete process.env.NEXSTREAM_BASE_URL;
  process.env.STREAM_PROVIDER_URL = `http://127.0.0.1:${upstreamPort}/resolve`;

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const proxyPort = server.address().port;

  try {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/api/streams/tv/1399?season=1&episode=2`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.authorized, true);
    assert.equal(data.sources.length, 1);
    assert.equal(data.sources[0].url, 'https://cdn.example.com/1399.m3u8');
    assert.equal(data.subtitles.length, 1);
  } finally {
    if (prevUrl === undefined) delete process.env.STREAM_PROVIDER_URL;
    else process.env.STREAM_PROVIDER_URL = prevUrl;
    if (prevNexstreamKey === undefined) delete process.env.NEXSTREAM_API_KEY;
    else process.env.NEXSTREAM_API_KEY = prevNexstreamKey;
    if (prevNexstreamBase === undefined) delete process.env.NEXSTREAM_BASE_URL;
    else process.env.NEXSTREAM_BASE_URL = prevNexstreamBase;
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => mockUpstream.close(resolve));
  }
});

test('isSafeMediaUrl allows https/http/relative paths and rejects javascript schemes', () => {
  assert.equal(isSafeMediaUrl('https://cdn.example.com/video.mp4'), true);
  assert.equal(isSafeMediaUrl('/media/sample.mp4'), true);
  assert.equal(isSafeMediaUrl('//evil.example.com/a.mp4'), false);
  assert.equal(isSafeMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMediaUrl(''), false);
});

test('storageService persists My List, likes, searches, and preferences with LocalStorage mock', () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };

  const sample = { id: 597, mediaType: 'movie', title: 'Titanic', year: '1997', voteAverage: 7.9 };
  toggleMyList(sample);
  assert.equal(getMyList().length, 1);
  assert.equal(getMyList()[0].title, 'Titanic');

  toggleMyList(sample);
  assert.equal(getMyList().length, 0);

  const likes = toggleLikedId(sample);
  assert.deepEqual(likes, ['movie-597']);

  addRecentSearch('Dune');
  const searches = addRecentSearch('Inception');
  assert.deepEqual(searches, ['Inception', 'Dune']);
  assert.deepEqual(clearRecentSearches(), []);

  savePreferences({ region: 'IN' });
  assert.equal(getPreferences().region, 'IN');

  savePlaybackProgress(sample, { currentTime: 142.5, duration: 600 });
  const movieProg = getPlaybackProgress(sample);
  assert.equal(movieProg.currentTime, 142.5);
  clearPlaybackProgress(sample);
  assert.equal(getPlaybackProgress(sample), null);

  const show = { id: 1399, mediaType: 'tv', title: 'Game of Thrones' };
  savePlaybackProgress(show, { currentTime: 85, duration: 3000 }, { season: 2, episode: 4 });
  assert.equal(getPlaybackProgress(show, { season: 2, episode: 4 }).currentTime, 85);
  assert.equal(getPlaybackProgress(show, { season: 2, episode: 5 }), null);
});

test('tmdbService normalizes items and prioritizes official YouTube trailers', () => {
  const normalized = normalizeMediaItem({
    id: 1399,
    name: 'Game of Thrones',
    first_air_date: '2011-04-17',
    vote_average: 8.4,
    media_type: 'tv',
  });
  assert.equal(normalized.mediaType, 'tv');
  assert.equal(normalized.year, '2011');

  const best = pickOfficialTrailer([
    { key: 'clip1', site: 'YouTube', type: 'Clip', official: true, name: 'Behind Scenes' },
    { key: 'trl1', site: 'YouTube', type: 'Trailer', official: true, name: 'Official Trailer' },
    { key: 'tsr1', site: 'YouTube', type: 'Teaser', official: false, name: 'Teaser' },
  ]);
  assert.equal(best.key, 'trl1');
});

test('fetchTmdbWithDnsFallback falls back to resolved IP when primary connection times out', async () => {
  clearDnsFallbackCache('api.themoviedb.org');
  let calls = 0;
  let resolvedCount = 0;

  const result = await fetchTmdbWithDnsFallback(
    new URL('https://api.themoviedb.org/3/movie/popular?page=1'),
    { Accept: 'application/json' },
    {
      requester: async (_target, _headers, { lookup }) => {
        calls += 1;
        if (!lookup) {
          const err = new Error('TMDB connection timed out.');
          err.name = 'ConnectTimeoutError';
          throw err;
        }
        const resolved = await new Promise((resolve, reject) => {
          lookup('api.themoviedb.org', { all: true }, (e, addrs) => (e ? reject(e) : resolve(addrs)));
        });
        assert.equal(resolved[0].address, '13.224.245.63');
        return { status: 200, headers: {}, text: '{"results":[]}' };
      },
      resolveFallback: async () => {
        resolvedCount += 1;
        return ['13.224.245.63'];
      },
    }
  );

  assert.equal(result.status, 200);
  assert.equal(calls, 2);
  assert.equal(resolvedCount, 1);
  clearDnsFallbackCache('api.themoviedb.org');
});

test('TMDB proxy route serves upstream JSON, caches hits, and returns 504 on timeout', async () => {
  const prevToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = 'test-token';

  let upstreamCalls = 0;
  const server = createServer({
    tmdbFetch: async (target) => {
      upstreamCalls += 1;
      if (target.pathname.endsWith('/movie/timeout-test')) {
        const err = new Error('TMDB connection timed out.');
        err.name = 'ConnectTimeoutError';
        throw err;
      }
      return {
        status: 200,
        headers: {},
        text: JSON.stringify({ page: 1, results: [{ id: 597, title: 'Titanic' }] }),
      };
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const missRes = await fetch(`${baseUrl}/api/tmdb/movie/popular?page=999`);
    assert.equal(missRes.status, 200);
    assert.equal(missRes.headers.get('x-cache'), 'MISS');
    const missBody = await missRes.json();
    assert.equal(missBody.results[0].id, 597);

    const hitRes = await fetch(`${baseUrl}/api/tmdb/movie/popular?page=999`);
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers.get('x-cache'), 'HIT');
    assert.equal(upstreamCalls, 1);

    const timeoutRes = await fetch(`${baseUrl}/api/tmdb/movie/timeout-test`);
    assert.equal(timeoutRes.status, 504);
    const timeoutBody = await timeoutRes.json();
    assert.match(timeoutBody.error, /timed out/i);

    let dedupCalls = 0;
    const dedupServer = createServer({
      tmdbFetch: async () => {
        dedupCalls += 1;
        await new Promise((r) => setTimeout(r, 35));
        return {
          status: 200,
          headers: {},
          text: JSON.stringify({ page: 1, results: [{ id: 1, title: 'Dedup' }] }),
        };
      },
    });
    await new Promise((resolve) => dedupServer.listen(0, '127.0.0.1', resolve));
    const dedupBase = `http://127.0.0.1:${dedupServer.address().port}`;
    try {
      const [a, b] = await Promise.all([
        fetch(`${dedupBase}/api/tmdb/movie/popular?page=888`),
        fetch(`${dedupBase}/api/tmdb/movie/popular?page=888`),
      ]);
      assert.equal(a.status, 200);
      assert.equal(b.status, 200);
      assert.equal(dedupCalls, 1);
    } finally {
      await new Promise((resolve) => dedupServer.close(resolve));
    }
  } finally {
    if (prevToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = prevToken;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('findClosestMatches ranks closest fuzzy matches when exact search has typos', async () => {
  assert.ok(scoreTitleSimilarity('incepion', 'Inception') > 0.8);
  assert.ok(scoreTitleSimilarity('strnger thngs', 'Stranger Things') > 0.75);

  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const q = new URL(String(url), 'http://127.0.0.1').searchParams.get('query');
    const items =
      q === 'incep' || q === 'ince'
        ? [{ id: 27205, title: 'Inception', media_type: 'movie', popularity: 120 }]
        : [];
    return new Response(JSON.stringify({ results: items, total_pages: 1, total_results: items.length }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const res = await findClosestMatches('incepion', {
      localPool: [{ id: 597, mediaType: 'movie', title: 'Titanic', popularity: 90 }],
    });
    assert.equal(res.suggestedTitle, 'Inception');
    assert.equal(res.matches[0].id, 27205);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('Navbar includes K-Drama, Anime tabs and uses uploaded cinova-logo.png without overlapping controls', () => {
  const navbarPath = path.resolve(process.cwd(), 'src', 'components', 'Navbar.jsx');
  const appPath = path.resolve(process.cwd(), 'src', 'App.jsx');
  const logoPath = path.resolve(process.cwd(), 'public', 'cinova-logo.png');

  assert.ok(fs.existsSync(logoPath), 'public/cinova-logo.png must exist');
  const navbar = fs.readFileSync(navbarPath, 'utf8');
  assert.match(navbar, /id:\s*'kdrama'[\s\S]*?label:\s*'K-Drama'/);
  assert.match(navbar, /id:\s*'anime'[\s\S]*?label:\s*'Anime'/);
  assert.ok(navbar.includes('src="/cinova-logo.png"'), 'CinovaWordmark must render /cinova-logo.png');
  assert.ok(navbar.includes('overflow-x-auto no-scrollbar'), 'Desktop nav must isolate scrolling so search bar never overlaps My List');
  assert.ok(navbar.includes('shrink-0'), 'Right navbar controls must use shrink-0');

  const app = fs.readFileSync(appPath, 'utf8');
  assert.ok(app.includes("activeTab === 'kdrama'"), 'App must render dedicated kdrama tab');
  assert.ok(app.includes("activeTab === 'anime'"), 'App must render dedicated anime tab');
});

test('no private credentials appear in client src/ files', () => {
  const srcDir = path.resolve(process.cwd(), 'src');
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  }
  walk(srcDir);

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(!content.includes('TMDB_ACCESS_TOKEN'), `${file} must not reference TMDB_ACCESS_TOKEN`);
    assert.ok(!content.includes('NEXSTREAM_API_KEY'), `${file} must not reference NEXSTREAM_API_KEY`);
  }
});
