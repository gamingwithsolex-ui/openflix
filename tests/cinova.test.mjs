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
import { installPlayerAdGuard } from '../src/utils/adGuard.js';
import {
  enterLandscapeFullscreen,
  exitLandscapeFullscreen,
} from '../src/utils/mobileFullscreen.js';
import {
  getPathForTab,
  getSeoMetaForRoute,
  parseInitialLocation,
} from '../src/utils/seo.js';
import {
  buildDynamicSitemapXml,
  buildSeoPayload,
  injectSeoIntoHtml,
} from '../shared/seoMetadata.mjs';
import {
  dismissFromContinueWatching,
  enqueuePendingSync,
  getContinueWatchingItems,
  getMyList,
  getPendingSync,
  getPlaybackProgress,
  getPreferences,
  getRecentlyWatched,
  addRecentSearch,
  clearPlaybackProgress,
  clearPendingSync,
  clearRecentSearches,
  clearUserLibraryStorage,
  getStorageOwner,
  recordRecentlyWatched,
  removeRecentlyWatchedItem,
  savePlaybackProgress,
  savePreferences,
  setStorageOwner,
  toggleLikedId,
  toggleMyList,
} from '../src/services/storageService.js';
import {
  findClosestMatches,
  getPersonDetails,
  matchGenresFromQuery,
  normalizeMediaItem,
  pickOfficialTrailer,
  scoreTitleSimilarity,
  searchSmart,
} from '../src/services/tmdbService.js';
import {
  classifyVidsrcMessage,
  clearStreamingCache,
  createServerFailoverWatchdog,
  resolveStreamingSources,
} from '../src/services/streamingService.js';
import { resolveNextEpisodeTarget } from '../src/utils/episodeProgression.js';
import {
  convertSrtToVtt,
  extractStreamsFromSubjectData,
  generateMovieBoxClientToken,
  generateMovieBoxSignature,
  hmacMd5Base64,
  isAllowedMovieBoxMediaUrl,
  isPlayableDirectMediaUrl,
  isTrapStreamUrl,
  md5Hex,
  pickBestMovieBoxSubject,
} from '../shared/movieboxProvider.mjs';
import { PROVIDER_CAPABILITIES } from '../shared/apiHandlers.mjs';
import { createRelayServer, startRenderKeepAlive } from '../relay/server.mjs';
import workerModule from '../worker/index.mjs';

test('buildTmdbTarget validates paths and strips client api_key overrides', () => {
  const valid = buildTmdbTarget('movie/popular', new URLSearchParams('page=2&api_key=evil'));
  assert.ok(valid);
  assert.equal(valid.pathname, '/3/movie/popular');
  assert.equal(valid.searchParams.get('page'), '2');
  assert.equal(valid.searchParams.get('api_key'), null);

  assert.equal(buildTmdbTarget('../secret', new URLSearchParams()), null);
  assert.equal(buildTmdbTarget('movie/123?bad=1', new URLSearchParams()), null);
});

test('proxy server falls back cleanly to Server 2 (VidSrc) and Server 3 (VidLink) when MovieBox is disabled/unavailable', async () => {
  const previousKey = process.env.NEXSTREAM_API_KEY;
  const previousBase = process.env.NEXSTREAM_BASE_URL;
  const previousProviderUrl = process.env.STREAM_PROVIDER_URL;
  const previousMovieBox = process.env.MOVIEBOX_ENABLED;
  const previousNetMirror = process.env.NETMIRROR_PROXY_URL;
  process.env.NEXSTREAM_API_KEY = 'ignored-legacy-key';
  process.env.NEXSTREAM_BASE_URL = 'https://api.codespecters.com';
  process.env.MOVIEBOX_ENABLED = 'false';
  delete process.env.STREAM_PROVIDER_URL;
  delete process.env.NETMIRROR_PROXY_URL;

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
    assert.equal(statusJson.provider, 'Server 1');
    assert.equal(statusJson.playbackAuthorized, true);
    assert.deepEqual(statusJson.providers, [
      'Server 1',
      'Server 2',
      'Server 3',
      'Server 4',
      'Server 5',
      'Server 6',
    ]);

    const badPath = await fetch(`${baseUrl}/api/tmdb/..%2Fetc`);
    assert.equal(badPath.status, 400);

    const movieRes = await fetch(`${baseUrl}/api/streams/movie/447365`);
    assert.equal(movieRes.status, 200);
    const movie = await movieRes.json();
    assert.equal(movie.authorized, true);
    assert.equal(movie.provider, 'Server 1');
    assert.equal(movie.embedUrl, 'https://embed.vidrift.net/embed/movie/447365?brandColor=e50914');
    assert.deepEqual(movie.providers, [
      { ...PROVIDER_CAPABILITIES.vidrift, name: 'Server 1', url: 'https://embed.vidrift.net/embed/movie/447365?brandColor=e50914' },
      { ...PROVIDER_CAPABILITIES.vidprime, name: 'Server 2', url: 'https://vidprime.top/movie/447365?autoplay=1&theme=e50914' },
      { ...PROVIDER_CAPABILITIES.viduki, name: 'Server 3', url: 'https://www.viduki.net/1/movie/447365' },
      { ...PROVIDER_CAPABILITIES.vidfast, name: 'Server 4', url: 'https://vidfast.vc/movie/447365' },
      { ...PROVIDER_CAPABILITIES.vidbackup, name: 'Server 5', url: 'https://vidly.pro/movie/447365?color=e50914' },
    ]);

    const tvRes = await fetch(`${baseUrl}/api/streams/tv/114472?season=1&episode=2`);
    assert.equal(tvRes.status, 200);
    const tv = await tvRes.json();
    assert.equal(tv.authorized, true);
    assert.equal(tv.provider, 'Server 1');
    assert.equal(tv.embedUrl, 'https://embed.vidrift.net/embed/tv/114472/1/2?brandColor=e50914');
    assert.deepEqual(tv.providers, [
      { ...PROVIDER_CAPABILITIES.vidrift, name: 'Server 1', url: 'https://embed.vidrift.net/embed/tv/114472/1/2?brandColor=e50914' },
      { ...PROVIDER_CAPABILITIES.viduki, name: 'Server 2', url: 'https://www.viduki.net/1/tv/114472/1/2' },
      { ...PROVIDER_CAPABILITIES.vidfast, name: 'Server 3', url: 'https://vidfast.vc/tv/114472/1/2' },
      { ...PROVIDER_CAPABILITIES.vidbackup, name: 'Server 4', url: 'https://vidsrc.su/embed/tv/114472/1/2' },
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
    if (previousMovieBox === undefined) delete process.env.MOVIEBOX_ENABLED;
    else process.env.MOVIEBOX_ENABLED = previousMovieBox;
    if (previousNetMirror === undefined) delete process.env.NETMIRROR_PROXY_URL;
    else process.env.NETMIRROR_PROXY_URL = previousNetMirror;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('buildEmbedProviders builds ad-free embed URLs cleanly for movies and TV', () => {
  assert.deepEqual(buildEmbedProviders({ mediaType: 'movie', id: 447365 }), [
    { ...PROVIDER_CAPABILITIES.vidrift, url: 'https://embed.vidrift.net/embed/movie/447365?brandColor=e50914' },
    { ...PROVIDER_CAPABILITIES.vidprime, url: 'https://vidprime.top/movie/447365?autoplay=1&theme=e50914' },
    { ...PROVIDER_CAPABILITIES.viduki, url: 'https://www.viduki.net/1/movie/447365' },
    { ...PROVIDER_CAPABILITIES.vidfast, url: 'https://vidfast.vc/movie/447365' },
    { ...PROVIDER_CAPABILITIES.vidbackup, url: 'https://vidly.pro/movie/447365?color=e50914' },
  ]);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'tv', id: 114472, season: 1, episode: 2, startAt: 145 }), [
    { ...PROVIDER_CAPABILITIES.vidrift, url: 'https://embed.vidrift.net/embed/tv/114472/1/2?brandColor=e50914' },
    { ...PROVIDER_CAPABILITIES.viduki, url: 'https://www.viduki.net/1/tv/114472/1/2' },
    { ...PROVIDER_CAPABILITIES.vidfast, url: 'https://vidfast.vc/tv/114472/1/2' },
    { ...PROVIDER_CAPABILITIES.vidbackup, url: 'https://vidsrc.su/embed/tv/114472/1/2' },
  ]);
  assert.deepEqual(buildMovieEmbedFallbacks({ mediaType: 'movie', id: 927085 }), [
    { ...PROVIDER_CAPABILITIES.vidrift, url: 'https://embed.vidrift.net/embed/movie/927085?brandColor=e50914' },
    { ...PROVIDER_CAPABILITIES.vidprime, url: 'https://vidprime.top/movie/927085?autoplay=1&theme=e50914' },
    { ...PROVIDER_CAPABILITIES.viduki, url: 'https://www.viduki.net/1/movie/927085' },
    { ...PROVIDER_CAPABILITIES.vidfast, url: 'https://vidfast.vc/movie/927085' },
    { ...PROVIDER_CAPABILITIES.vidbackup, url: 'https://vidly.pro/movie/927085?color=e50914' },
  ]);
  assert.deepEqual(buildMovieEmbedFallbacks({ mediaType: 'tv', id: 1399 }), []);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'movie', id: '../bad' }), []);
  assert.deepEqual(buildEmbedProviders({ mediaType: 'tv', id: 1399, season: 'bad', episode: 1 }), []);
});

test('streamingService preserves ordered Server 1/2/3 providers returned by the backend', async () => {
  const previousFetch = globalThis.fetch;
  clearStreamingCache();
  globalThis.fetch = async () => new Response(JSON.stringify({
    authorized: true,
    provider: 'Server 1',
    embedUrl: 'https://vidsrc.sh/embed/movie/447365',
    providers: [
      { id: 'stream', name: 'Server 1', mode: 'html5' },
      { id: 'vidsrc', name: 'Server 2', url: 'https://vidsrc.sh/embed/movie/447365' },
      { id: 'vidlink', name: 'Server 3', url: 'https://vidlink.pro/movie/447365' },
      { id: 'bad', name: 'Bad', url: 'javascript:alert(1)' },
    ],
    sources: [{ label: '1080p', url: '/api/streams/media?u=https%3A%2F%2Fmacdn.hakunaymatata.com%2Fresource%2Fabc.mp4', type: 'video/mp4' }],
    subtitles: [],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  try {
    const result = await resolveStreamingSources({ mediaType: 'movie', id: 447365, forceRefresh: true });
    assert.equal(result.authorized, true);
    assert.equal(result.provider, 'Server 1');
    assert.deepEqual(result.providers.map((provider) => provider.id), ['stream', 'vidsrc', 'vidlink']);
    assert.deepEqual(result.providers.map((provider) => provider.name), ['Server 1', 'Server 2', 'Server 3']);
  } finally {
    globalThis.fetch = previousFetch;
    clearStreamingCache();
  }
});

test('classifyVidsrcMessage and createServerFailoverWatchdog automatically switch to Server 2 on stalls or failures', () => {
  assert.equal(classifyVidsrcMessage({ type: 'MEDIA_NOT_FOUND' }).kind, 'fail');
  assert.equal(classifyVidsrcMessage({ type: 'VS_DEVTOOLS' }).kind, 'fail');
  assert.equal(classifyVidsrcMessage({ type: 'PLAYER_TITLE', title: 'Test' }).kind, 'booted');
  assert.deepEqual(classifyVidsrcMessage({ type: 'PLAYER_UI', visible: true }), {
    kind: 'booted',
    triggerPlaybackCheck: true,
  });
  assert.deepEqual(
    classifyVidsrcMessage({
      type: 'PLAYER_EVENT',
      data: { player_status: 'playing', player_progress: 12.5, player_duration: 5000 },
    }),
    { kind: 'playing', currentTime: 12.5, duration: 5000 }
  );

  // Case 1: Boot timeout triggers failover when Server 1 stays blank (no messages)
  const makeScheduler = () => {
    let nextId = 1;
    const timers = new Map();
    return {
      timers,
      schedule: (fn, ms) => {
        const id = nextId++;
        timers.set(id, { fn, ms });
        return id;
      },
      cancel: (id) => timers.delete(id),
      fireAll: () => {
        for (const [id, entry] of [...timers.entries()]) {
          timers.delete(id);
          entry.fn();
        }
      },
    };
  };

  const s1 = makeScheduler();
  const reasons1 = [];
  const wd1 = createServerFailoverWatchdog({
    onFailover: (r) => reasons1.push(r),
    schedule: s1.schedule,
    cancel: s1.cancel,
  });
  assert.equal(s1.timers.size, 1);
  s1.fireAll();
  assert.deepEqual(reasons1, ['Server 1 did not respond in time.']);
  wd1.dispose();

  // Case 2: PLAYER_TITLE arrives, user clicks play, inner frame shows unavailable -> switches after playback check
  const s2 = makeScheduler();
  const reasons2 = [];
  const wd2 = createServerFailoverWatchdog({
    onFailover: (r) => reasons2.push(r),
    schedule: s2.schedule,
    cancel: s2.cancel,
  });
  wd2.markBooted({ triggerPlaybackCheck: false });
  assert.equal(s2.timers.size, 0);
  wd2.markInteraction();
  assert.equal(s2.timers.size, 1);
  s2.fireAll();
  assert.deepEqual(reasons2, ['Server 1 could not start video playback.']);
  wd2.dispose();

  // Case 3: Genuine playback cancels timers cleanly and never switches away
  const s3 = makeScheduler();
  const reasons3 = [];
  const wd3 = createServerFailoverWatchdog({
    onFailover: (r) => reasons3.push(r),
    schedule: s3.schedule,
    cancel: s3.cancel,
  });
  wd3.markBooted({ triggerPlaybackCheck: true });
  wd3.markPlaying();
  s3.fireAll();
  assert.deepEqual(reasons3, []);
  wd3.dispose();

  // Case 4: Sustained mid-playback buffering switches away automatically unless playback resumes
  assert.equal(classifyVidsrcMessage({ type: 'PLAYER_EVENT', data: { player_status: 'buffering' } }).kind, 'buffering');
  const s4 = makeScheduler();
  const reasons4 = [];
  const wd4 = createServerFailoverWatchdog({
    onFailover: (r) => reasons4.push(r),
    schedule: s4.schedule,
    cancel: s4.cancel,
  });
  wd4.markPlaying();
  wd4.markBuffering();
  assert.equal(s4.timers.size, 1);
  wd4.markPlaying(); // resume cancels buffering timer
  s4.fireAll();
  assert.deepEqual(reasons4, []);
  wd4.markBuffering();
  s4.fireAll();
  assert.deepEqual(reasons4, ['Server 1 buffered for too long.']);
  wd4.dispose();
});

test('TrailerPlayer only applies per-provider sandbox safely and avoids brand leaks or NexStream', () => {
  const trailerPlayerPath = path.resolve(process.cwd(), 'src', 'components', 'TrailerPlayer.jsx');
  const content = fs.readFileSync(trailerPlayerPath, 'utf8');
  assert.match(
    content,
    /sandbox=\{activeEmbedProvider\.sandbox \|\| undefined\}/,
    'TrailerPlayer must only set sandbox dynamically from provider capability (MoonFlix ad isolation)'
  );
  assert.match(
    content,
    /src=\{activeEmbedProvider\.url\}[\s\S]*?allow="autoplay; fullscreen; encrypted-media; picture-in-picture"/,
    'Stream embed iframe must use minimal allow permissions without clipboard-write'
  );
  assert.ok(!/nexstream|multiembed/i.test(content), 'TrailerPlayer must not reference NexStream or MultiEmbed');
  assert.ok(
    content.includes('Server 1') && content.includes('Server 2') && content.includes('Server 3'),
    'TrailerPlayer must display Server 1, Server 2, and Server 3 labels'
  );
  assert.ok(
    !/\bVidSrc\b|\bVidLink\b|\bMovieBox\b/.test(content.replace(/\/\/.*$/gm, '')),
    'TrailerPlayer UI must use Server 1 / Server 2 / Server 3 labels without provider brand leaks'
  );
});

test('pure-JS MovieBox MD5, HMAC-MD5, signing, subject scoring, and stream extraction match protocol', async () => {
  const nodeCrypto = await import('node:crypto');
  const expectedMd5 = nodeCrypto.createHash('md5').update('cinova-moviebox-test').digest('hex');
  assert.equal(md5Hex('cinova-moviebox-test'), expectedMd5);

  const keyBytes = Uint8Array.from([1, 2, 3, 4, 5, 6]);
  const expectedHmac = nodeCrypto.createHmac('md5', Buffer.from(keyBytes)).update('GET\n/test').digest('base64');
  assert.equal(hmacMd5Base64(keyBytes, 'GET\n/test'), expectedHmac);

  const clientToken = generateMovieBoxClientToken(1700000000000);
  assert.ok(clientToken.startsWith('1700000000000,'));
  assert.equal(clientToken.split(',')[1].length, 32);

  const sig = generateMovieBoxSignature(
    'POST',
    'https://apig.inmoviebox.com/wefeed-mobile-bff/subject-api/search?host=apig.inmoviebox.com',
    '{"keyword":"Inception"}',
    1700000000000
  );
  assert.match(sig, /^1700000000000\|2\|[A-Za-z0-9+/=]+$/);

  assert.equal(isTrapStreamUrl('https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4'), true);
  assert.equal(isTrapStreamUrl('https://cdn.example.com/notice.mp4'), true);
  assert.equal(isAllowedMovieBoxMediaUrl('https://macdn.hakunaymatata.com/resource/abc.mp4?Expires=123'), true);
  assert.equal(isAllowedMovieBoxMediaUrl('https://evil.example.com/abc.mp4'), false);
  assert.equal(isPlayableDirectMediaUrl('https://macdn.hakunaymatata.com/resource/abc.mp4?Expires=123'), true);

  const best = pickBestMovieBoxSubject(
    [
      { subjectId: '1', title: 'Inception [Hindi]', subjectType: 1, releaseDate: '2010-09-01' },
      { subjectId: '2', title: 'Inception', subjectType: 1, releaseDate: '2010-07-16', hasResource: true },
    ],
    { titles: ['Inception'], year: '2010', mediaType: 'movie' }
  );
  assert.equal(best?.subjectId, '2');

  const extracted = extractStreamsFromSubjectData({
    detectors: [
      {
        resourceId: 'res1',
        resolutionList: [
          { resolution: 1080, codecName: 'hevc', downloadUrl: 'https://macdn.hakunaymatata.com/resource/h265/v1080.mp4?Expires=9' },
          { resolution: 720, codecName: 'h264', downloadUrl: 'https://macdn.hakunaymatata.com/resource/v720.mp4?Expires=9' },
          { resolution: 480, codecName: 'hevc', downloadUrl: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4', duration: 23 },
        ],
      },
    ],
    r2List: [],
    playStreams: [],
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].codec, 'h264');
  assert.ok(extracted[0].url.startsWith('/api/streams/media?'));

  const vtt = convertSrtToVtt('1\r\n00:00:01,500 --> 00:00:03,250\r\nHello MovieBox');
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:01.500 --> 00:00:03.250'));

  // Differential parity: gated Rust moviebox-core-rs matches pure-JS movieboxCore identically
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const mbCore = await import('../shared/movieboxCore.mjs');
  const mbRs = req('../rust/moviebox-core-rs/index.cjs');
  assert.equal(mbRs.md5Hex('cinova-moviebox-test'), mbCore.md5Hex('cinova-moviebox-test'));
  assert.equal(
    mbRs.hmacMd5FromBase64Key('76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O', 'GET\n/test'),
    mbCore.hmacMd5FromBase64Key('76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O', 'GET\n/test')
  );
  assert.equal(
    mbRs.generateMovieBoxClientToken(1700000000000),
    mbCore.generateMovieBoxClientToken(1700000000000)
  );
  assert.equal(
    mbRs.generateMovieBoxSignature(
      'GET',
      'https://apig.inmoviebox.com/wefeed-mobile-bff/search?a=1&B=2',
      '',
      1700000000000
    ),
    mbCore.generateMovieBoxSignature(
      'GET',
      'https://apig.inmoviebox.com/wefeed-mobile-bff/search?a=1&B=2',
      '',
      1700000000000
    )
  );
  assert.equal(
    mbRs.generateMovieBoxSignature(
      'GET',
      'https://apig.inmoviebox.com/wefeed-mobile-bff/search?page=1&host=apig.inmoviebox.com',
      '',
      1700000000000
    ),
    mbCore.generateMovieBoxSignature(
      'GET',
      'https://apig.inmoviebox.com/wefeed-mobile-bff/search?page=1&host=apig.inmoviebox.com',
      '',
      1700000000000
    )
  );
  for (const u of [
    'https://cdn.hakunaymatata.com/resource/123',
    'https://evil-hakunaymatata.com/a.mp4',
    'https://cdn.hakunaymatata.com/notice.mp4',
    'http://cdn.aoneroom.com/v.mp4',
  ]) {
    assert.equal(mbRs.isAllowedMovieBoxMediaUrl(u), mbCore.isAllowedMovieBoxMediaUrl(u));
    assert.equal(mbRs.isTrapStreamUrl(u), mbCore.isTrapStreamUrl(u));
    assert.equal(mbRs.isPlayableDirectMediaUrl(u), mbCore.isPlayableDirectMediaUrl(u));
  }
});

test('MovieBox end-to-end integration resolves HTML5 Server 1, proxies Range media & VTT subtitles, blocks SSRF, and auto-fails over on traps', async () => {
  const prevTmdbToken = process.env.TMDB_ACCESS_TOKEN;
  const prevProviderUrl = process.env.STREAM_PROVIDER_URL;
  const prevMovieBox = process.env.MOVIEBOX_ENABLED;
  process.env.TMDB_ACCESS_TOKEN = 'test-tmdb-token';
  process.env.MOVIEBOX_ENABLED = 'true';
  delete process.env.STREAM_PROVIDER_URL;

  let mode = 'good';
  const mockTmdbFetch = async (target) => {
    if (target.pathname.endsWith('/movie/27205')) {
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: JSON.stringify({ title: 'Inception', original_title: 'Inception', release_date: '2010-07-16' }),
      };
    }
    return { status: 404, headers: new Headers(), text: '{}' };
  };

  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'apig.inmoviebox.com') {
      if (parsed.pathname.endsWith('/visitor-login')) {
        return new Response(JSON.stringify({ code: 0, data: { token: 'guest-jwt-123' } }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject-api/search')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { items: [{ subjectId: 'mb-27205', title: 'Inception', subjectType: 1, releaseDate: '2010-07-16', hasResource: true }] },
        }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject-api/get')) {
        return new Response(JSON.stringify({
          code: 0,
          data: {
            resourceDetectors: mode === 'good' ? [{
              resourceId: 'rid-1',
              signCookie: 'signCookie=abc123',
              resolutionList: [
                { resolution: 720, codecName: 'h264', downloadUrl: 'https://macdn.hakunaymatata.com/resource/inception-720.mp4?Expires=9999999999' },
              ],
            }] : [],
          },
        }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject-api/resource/v2')) {
        return new Response(JSON.stringify({ code: 0, data: { list: [] } }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject-api/play-info/v2')) {
        return new Response(JSON.stringify({
          code: 0,
          data: {
            streams: [
              { url: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4', duration: 23 },
            ],
          },
        }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject-api/get-ext-captions')) {
        return new Response(JSON.stringify({
          code: 0,
          data: { extCaptions: [{ lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/subtitle/en.srt?Signature=xyz' }] },
        }), { status: 200 });
      }
    }
    if (parsed.hostname === 'macdn.hakunaymatata.com') {
      assert.equal(init.headers?.['User-Agent'], 'ExoPlayerLib/2.18.7');
      assert.equal(init.headers?.Cookie, 'signCookie=abc123');
      assert.equal(init.headers?.Range, 'bytes=0-4');
      return new Response('hello', {
        status: 206,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': 'bytes 0-4/100',
          'Content-Length': '5',
        },
      });
    }
    if (parsed.hostname === 'cacdn.hakunaymatata.com') {
      return new Response('1\n00:00:01,000 --> 00:00:02,000\nLine 1', { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };

  const server = createServer({ tmdbFetch: mockTmdbFetch, fetchImpl: mockFetch });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${baseUrl}/api/streams/movie/27205`);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.authorized, true);
    assert.equal(json.provider, 'Server 1');
    assert.equal(json.sources.length, 1);
    assert.ok(json.sources[0].url.startsWith('/api/streams/media?'));
    assert.equal(json.subtitles.length, 1);
    assert.ok(json.subtitles[0].src.startsWith('/api/streams/subtitle?'));
    assert.deepEqual(
      json.providers.map((p) => `${p.id}:${p.name}`),
      [
        'stream:Server 1',
        'vidprime:Server 2',
        'vidrift:Server 3',
        'viduki:Server 4',
        'vidfast:Server 5',
        'vidbackup:Server 6',
      ]
    );

    // Verify Range + Cookie media proxy & CORS headers
    const mediaRes = await fetch(`${baseUrl}${json.sources[0].url}`, { headers: { Range: 'bytes=0-4' } });
    assert.equal(mediaRes.status, 206);
    assert.equal(mediaRes.headers.get('access-control-allow-origin'), '*');
    assert.equal(await mediaRes.text(), 'hello');

    // Verify SRT -> WebVTT subtitle proxy
    const subRes = await fetch(`${baseUrl}${json.subtitles[0].src}`);
    assert.equal(subRes.status, 200);
    assert.match(subRes.headers.get('content-type') || '', /^text\/vtt/);
    const subText = await subRes.text();
    assert.ok(subText.startsWith('WEBVTT\n\n') && subText.includes('00:00:01.000 --> 00:00:02.000'));

    // Verify SSRF host allowlist rejects arbitrary origins
    const ssrfMedia = await fetch(`${baseUrl}/api/streams/media?u=${encodeURIComponent('http://127.0.0.1:8000/secret')}`);
    assert.equal(ssrfMedia.status, 403);
    const ssrfSub = await fetch(`${baseUrl}/api/streams/subtitle?u=${encodeURIComponent('https://evil.example.com/a.srt')}`);
    assert.equal(ssrfSub.status, 403);

    // When MovieBox returns only trap clips, server renumbers embed fallbacks cleanly so Server 1 (VidRift) is active
    mode = 'trap-only';
    const fbRes = await fetch(`${baseUrl}/api/streams/movie/27205`);
    const fbJson = await fbRes.json();
    assert.equal(fbJson.authorized, true);
    assert.equal(fbJson.provider, 'Server 1');
    assert.equal(fbJson.embedUrl, 'https://embed.vidrift.net/embed/movie/27205?brandColor=e50914');
    assert.deepEqual(
      fbJson.providers.map((p) => `${p.id}:${p.name}`),
      [
        'vidrift:Server 1',
        'vidprime:Server 2',
        'viduki:Server 3',
        'vidfast:Server 4',
        'vidbackup:Server 5',
      ]
    );
  } finally {
    if (prevTmdbToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = prevTmdbToken;
    if (prevProviderUrl === undefined) delete process.env.STREAM_PROVIDER_URL;
    else process.env.STREAM_PROVIDER_URL = prevProviderUrl;
    if (prevMovieBox === undefined) delete process.env.MOVIEBOX_ENABLED;
    else process.env.MOVIEBOX_ENABLED = prevMovieBox;
    await new Promise((resolve) => server.close(resolve));
  }
});

test('MovieBox Node relay exposes /health, /probe, /resolve and Worker cron pings MOVIEBOX_API_URL/health', async () => {
  const relayMockFetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith('/visitor-login')) {
      return new Response(JSON.stringify({ code: 0, data: { token: 'relay-jwt' } }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/subject-api/search')) {
      return new Response(JSON.stringify({
        code: 0,
        data: { items: [{ subjectId: 'mb-27205', title: 'Inception', subjectType: 1, releaseDate: '2010-07-16', hasResource: true }] },
      }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/subject-api/get')) {
      return new Response(JSON.stringify({
        code: 0,
        data: {
          resourceDetectors: [{
            resourceId: 'rid-1',
            signCookie: 'signCookie=relay123',
            resolutionList: [
              { resolution: 1080, codecName: 'h264', downloadUrl: 'https://macdn.hakunaymatata.com/resource/inc-1080.mp4?Expires=9999999999' },
            ],
          }],
        },
      }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/subject-api/resource/v2')) {
      return new Response(JSON.stringify({ code: 0, data: { list: [] } }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/subject-api/play-info/v2')) {
      return new Response(JSON.stringify({ code: 0, data: { streams: [] } }), { status: 200 });
    }
    if (parsed.pathname.endsWith('/subject-api/get-ext-captions')) {
      return new Response(JSON.stringify({
        code: 0,
        data: { extCaptions: [{ lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/subtitle/en.srt?Signature=xyz' }] },
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const relayServer = createRelayServer({ fetchImpl: relayMockFetch, region: 'singapore' });
  await new Promise((resolve) => relayServer.listen(0, '127.0.0.1', resolve));
  const relayPort = relayServer.address().port;
  const relayBaseUrl = `http://127.0.0.1:${relayPort}`;

  const prevTmdbToken = process.env.TMDB_ACCESS_TOKEN;
  const prevRelayUrl = process.env.MOVIEBOX_API_URL;
  const prevProviderUrl = process.env.STREAM_PROVIDER_URL;
  const prevMovieBox = process.env.MOVIEBOX_ENABLED;
  process.env.TMDB_ACCESS_TOKEN = 'test-tmdb-token';
  process.env.MOVIEBOX_API_URL = relayBaseUrl;
  process.env.MOVIEBOX_ENABLED = 'true';
  delete process.env.STREAM_PROVIDER_URL;

  const cinovaServer = createServer({
    tmdbFetch: async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: JSON.stringify({ title: 'Inception', release_date: '2010-07-16' }),
    }),
  });
  await new Promise((resolve) => cinovaServer.listen(0, '127.0.0.1', resolve));
  const cinovaPort = cinovaServer.address().port;

  try {
    const probeRes = await fetch(`${relayBaseUrl}/probe`);
    assert.equal(probeRes.status, 200);
    const probeJson = await probeRes.json();
    assert.equal(probeJson.ok, true);
    assert.equal(probeJson.region, 'singapore');
    assert.equal(probeJson.results['apig.inmoviebox.com'].loginStatus, 200);

    const streamRes = await fetch(`http://127.0.0.1:${cinovaPort}/api/streams/movie/27205`);
    assert.equal(streamRes.status, 200);
    const streamJson = await streamRes.json();
    assert.equal(streamJson.authorized, true);
    assert.equal(streamJson.provider, 'Server 1');
    assert.equal(streamJson.sources.length, 1);
    assert.ok(streamJson.sources[0].url.startsWith('/api/streams/media?'));
    assert.equal(streamJson.subtitles.length, 1);
    assert.ok(streamJson.subtitles[0].src.startsWith('/api/streams/subtitle?'));

    // Verify startRenderKeepAlive pings RENDER_EXTERNAL_URL/health with the 9m self-ping tag
    const selfPings = [];
    const selfPingHeaders = [];
    const stopKeepAlive = startRenderKeepAlive({
      externalUrl: `${relayBaseUrl}/`,
      intervalMs: 15,
      fetchImpl: async (u, init = {}) => {
        selfPings.push(String(u));
        selfPingHeaders.push(init.headers || {});
        return new Response('{"ok":true}', { status: 200 });
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 45));
    stopKeepAlive();
    assert.ok(selfPings.length >= 1);
    assert.equal(selfPings[0], `${relayBaseUrl}/health`);
    assert.equal(selfPingHeaders[0]['X-Render-Keep-Alive'], 'render-self-ping-9m');

    // Verify scheduled() handler pings MOVIEBOX_API_URL/health cleanly
    let pingedUrl = '';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (targetUrl) => {
      pingedUrl = String(targetUrl);
      return new Response('{"ok":true}', { status: 200 });
    };
    try {
      const waited = [];
      await workerModule.scheduled(
        {},
        { MOVIEBOX_API_URL: `${relayBaseUrl}/` },
        { waitUntil: (p) => waited.push(p) }
      );
      await Promise.all(waited);
      assert.equal(pingedUrl, `${relayBaseUrl}/health`);
    } finally {
      globalThis.fetch = originalFetch;
    }
  } finally {
    if (prevTmdbToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = prevTmdbToken;
    if (prevRelayUrl === undefined) delete process.env.MOVIEBOX_API_URL;
    else process.env.MOVIEBOX_API_URL = prevRelayUrl;
    if (prevProviderUrl === undefined) delete process.env.STREAM_PROVIDER_URL;
    else process.env.STREAM_PROVIDER_URL = prevProviderUrl;
    if (prevMovieBox === undefined) delete process.env.MOVIEBOX_ENABLED;
    else process.env.MOVIEBOX_ENABLED = prevMovieBox;
    await new Promise((resolve) => cinovaServer.close(resolve));
    await new Promise((resolve) => relayServer.close(resolve));
  }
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

test('Rust/WASM title similarity matches pure-JS output exactly across batch, bridge, index, and Unicode inputs', async () => {
  const { scoreTitleSimilarity: jsScore, normalizeSearchText, levenshteinDistance } = await import(
    '../src/utils/titleSimilarity.js'
  );
  const { scoreTitlesBatch, setTitleSimilarityWasm } = await import('../src/utils/titleSimilarityBridge.js');
  const wasmMod = await import('../src/wasm/title-similarity/title_similarity.js');
  const wasmBytes = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'wasm', 'title-similarity', 'title_similarity_bg.wasm')
  );
  wasmMod.initSync({ module: wasmBytes });

  const titles = [
    'Inception',
    'The Dark Knight',
    'Interstellar',
    'Stranger Things',
    'Avengers: Doomsday',
    'Spider-Man: Brand New Day',
    'İstanbul Kelvin Story',
    '🎬 Action Movie 🔥',
    'ab\ud800',
    '\udc00cd',
    '',
  ];
  const queries = ['incepion', 'istanbul', 'İSTANBUL', 'Kelvin', '🎬'];

  assert.equal(wasmMod.normalizeSearchText('Hello\u0085World\u00a0Test\ufeff'), normalizeSearchText('Hello\u0085World\u00a0Test\ufeff'));
  assert.equal(wasmMod.levenshteinDistance('🎬', '🎞'), levenshteinDistance('🎬', '🎞'));

  try {
    // Exercise the actual WASM bridge path (including packJoined + lone-surrogate sanitization)
    setTitleSimilarityWasm(wasmMod);
    for (const q of queries) {
      const bridgeScores = scoreTitlesBatch(q, titles);
      for (let i = 0; i < titles.length; i++) {
        assert.equal(bridgeScores[i], jsScore(q, titles[i]));
      }
    }

    // Verify stateful index matches and ranks properly
    let text = '';
    const ends = new Uint32Array(titles.length);
    for (let i = 0; i < titles.length; i++) {
      text += titles[i].toWellFormed();
      ends[i] = text.length;
    }
    const idx = wasmMod.ScoreTitleSimilarityBatch.fromJoined(text, ends);
    const idxScores = idx.run('incepion');
    const idxRank = idx.rank('incepion', 0.5);
    idx.free();
    for (let i = 0; i < titles.length; i++) {
      assert.equal(idxScores[i], jsScore('incepion', titles[i]));
    }
    assert.equal(idxRank[0], 0);

    // Verify fallback works cleanly if WASM throws
    setTitleSimilarityWasm({
      scoreTitlesBatchJoined() {
        throw new Error('boom');
      },
    });
    const fallbackScores = scoreTitlesBatch('incepion', titles);
    for (let i = 0; i < titles.length; i++) {
      assert.equal(fallbackScores[i], jsScore('incepion', titles[i]));
    }
  } finally {
    setTitleSimilarityWasm(null);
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
  assert.ok(
    navbar.includes('fixed left-3 right-3 top-16 sm:absolute sm:left-auto sm:right-0'),
    'Mobile notifications dropdown must stay bounded within narrow viewports'
  );

  const app = fs.readFileSync(appPath, 'utf8');
  assert.ok(app.includes("activeTab === 'kdrama'"), 'App must render dedicated kdrama tab');
  assert.ok(app.includes("activeTab === 'anime'"), 'App must render dedicated anime tab');
});

test('D1 migrations, auth, user isolation, watchlist, history, progress, and sync work end-to-end', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Unauthenticated user endpoints must reject with 401
    const unauthState = await fetch(`${baseUrl}/api/user/state`);
    assert.equal(unauthState.status, 401);

    // Register User A
    const regA = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'alice@cinova.test',
        password: 'password123',
        displayName: 'Alice',
      }),
    });
    assert.equal(regA.status, 201);
    const cookieA = regA.headers.get('set-cookie').split(';')[0];

    // Register User B
    const regB = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'bob@cinova.test',
        password: 'password456',
        displayName: 'Bob',
      }),
    });
    assert.equal(regB.status, 201);
    const cookieB = regB.headers.get('set-cookie').split(';')[0];

    // User A adds movie & TV show to watchlist (duplicates prevented by UNIQUE constraint)
    await fetch(`${baseUrl}/api/user/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ id: 597, mediaType: 'movie', title: 'Titanic', voteAverage: 7.9 }),
    });
    await fetch(`${baseUrl}/api/user/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ id: 597, mediaType: 'movie', title: 'Titanic', voteAverage: 7.9 }),
    });
    await fetch(`${baseUrl}/api/user/watchlist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ id: 1399, mediaType: 'tv', title: 'Game of Thrones' }),
    });

    // User A records Recently Watched & Playback Progress (Continue Watching)
    await fetch(`${baseUrl}/api/user/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({ id: 597, mediaType: 'movie', title: 'Titanic' }),
    });
    await fetch(`${baseUrl}/api/user/history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 1399,
        mediaType: 'tv',
        season: 2,
        episode: 4,
        title: 'Game of Thrones',
        episodeTitle: 'Garden of Bones',
      }),
    });
    await fetch(`${baseUrl}/api/user/progress`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        id: 1399,
        mediaType: 'tv',
        season: 2,
        episode: 4,
        currentTime: 420,
        duration: 3000,
        title: 'Game of Thrones',
        episodeTitle: 'Garden of Bones',
      }),
    });

    // User B cannot see User A's watchlist, history, or continue watching
    const stateB = await fetch(`${baseUrl}/api/user/state`, {
      headers: { Cookie: cookieB },
    }).then((r) => r.json());
    assert.equal(stateB.watchlist.length, 0);
    assert.equal(stateB.continueWatching.length, 0);
    assert.equal(stateB.recentlyWatched.length, 0);

    // User A sees 2 watchlist items, 1 Continue Watching, 2 Recently Watched
    const stateA = await fetch(`${baseUrl}/api/user/state`, {
      headers: { Cookie: cookieA },
    }).then((r) => r.json());
    assert.equal(stateA.watchlist.length, 2);
    assert.equal(stateA.continueWatching.length, 1);
    assert.equal(stateA.continueWatching[0].episode, 4);
    assert.equal(stateA.recentlyWatched.length, 2);

    // Dismissing Continue Watching leaves Recently Watched intact
    await fetch(`${baseUrl}/api/user/progress/continue/tv/1399?season=2&episode=4`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });
    const afterDismiss = await fetch(`${baseUrl}/api/user/state`, {
      headers: { Cookie: cookieA },
    }).then((r) => r.json());
    assert.equal(afterDismiss.continueWatching.length, 0);
    assert.equal(afterDismiss.recentlyWatched.length, 2);

    // Removing Recently Watched leaves playback_progress intact (offline sync batch recovery test)
    await fetch(`${baseUrl}/api/user/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieA },
      body: JSON.stringify({
        progress: [
          {
            id: 597,
            mediaType: 'movie',
            title: 'Titanic',
            currentTime: 900,
            duration: 6000,
            updatedAt: Date.now(),
          },
        ],
        preferences: {
          preferredProvider: 'vidlink',
          autoplayNextEpisode: false,
          region: 'IN',
        },
      }),
    });
    await fetch(`${baseUrl}/api/user/history/movie/597`, {
      method: 'DELETE',
      headers: { Cookie: cookieA },
    });

    const finalA = await fetch(`${baseUrl}/api/user/state`, {
      headers: { Cookie: cookieA },
    }).then((r) => r.json());
    assert.equal(finalA.continueWatching.length, 1);
    assert.equal(finalA.continueWatching[0].id, 597);
    assert.equal(finalA.recentlyWatched.length, 1);
    assert.equal(finalA.preferences.preferredProvider, 'vidlink');
    assert.equal(finalA.preferences.autoplayNextEpisode, false);
    assert.equal(finalA.preferences.region, 'IN');

    // Pagination check on history
    const pageRes = await fetch(`${baseUrl}/api/user/history?limit=1&offset=0`, {
      headers: { Cookie: cookieA },
    }).then((r) => r.json());
    assert.equal(pageRes.items.length, 1);
    assert.equal(pageRes.total, 1);
    assert.equal(pageRes.hasMore, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('storageService tracks Continue Watching, Recently Watched independence, and offline queue', () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };

  const movie = { id: 27205, mediaType: 'movie', title: 'Inception' };
  savePlaybackProgress(movie, { currentTime: 300, duration: 8800 });
  recordRecentlyWatched(movie);
  assert.equal(getContinueWatchingItems().length, 1);
  assert.equal(getRecentlyWatched().length, 1);

  // Removing from Continue Watching must not delete Recently Watched
  dismissFromContinueWatching(movie);
  assert.equal(getContinueWatchingItems().length, 0);
  assert.equal(getRecentlyWatched().length, 1);

  // Marking episode completed removes it from Continue Watching while keeping completed flag
  const show = { id: 1399, mediaType: 'tv', title: 'Game of Thrones' };
  savePlaybackProgress(show, { currentTime: 2900, duration: 3000 }, { season: 1, episode: 1 });
  assert.equal(getPlaybackProgress(show, { season: 1, episode: 1 }).completed, true);
  assert.equal(getContinueWatchingItems().length, 0);

  // Removing Recently Watched entry does not affect playback progress
  removeRecentlyWatchedItem(movie);
  assert.equal(getRecentlyWatched().length, 0);
  assert.ok(getPlaybackProgress(movie));

  // Offline queue recovery buffer
  clearPendingSync();
  enqueuePendingSync({ progress: { id: 27205, mediaType: 'movie', currentTime: 500 } });
  assert.equal(getPendingSync().progress.length, 1);
  clearPendingSync();
});

test('resolveNextEpisodeTarget handles in-season, season transitions, specials, and finales', async () => {
  const s1Episodes = [
    { episode_number: 1, name: 'Pilot', air_date: '2020-01-01' },
    { episode_number: 2, name: 'Finale', air_date: '2020-01-08' },
  ];
  const seasons = [
    { season_number: 0, name: 'Specials', episode_count: 1 },
    { season_number: 1, name: 'Season 1', episode_count: 2 },
    { season_number: 2, name: 'Season 2', episode_count: 2 },
  ];

  // In-season next episode
  const nextInSeason = await resolveNextEpisodeTarget({
    tvId: 100,
    currentSeason: 1,
    currentEpisode: 1,
    episodes: s1Episodes,
    seasons,
    fetchSeason: async () => ({ episodes: [] }),
  });
  assert.equal(nextInSeason.nextSeason, 1);
  assert.equal(nextInSeason.nextEpisode.episode_number, 2);
  assert.equal(nextInSeason.isSeasonTransition, false);

  // Transition S1 final episode -> S2 E1
  const nextSeason = await resolveNextEpisodeTarget({
    tvId: 100,
    currentSeason: 1,
    currentEpisode: 2,
    episodes: s1Episodes,
    seasons,
    fetchSeason: async (_id, s) => ({
      episodes: s === 2 ? [{ episode_number: 1, name: 'S2 Premiere', air_date: '2021-01-01' }] : [],
    }),
  });
  assert.equal(nextSeason.nextSeason, 2);
  assert.equal(nextSeason.nextEpisode.episode_number, 1);
  assert.equal(nextSeason.isSeasonTransition, true);

  // Never advance into unaired future episodes or past final episode
  const finale = await resolveNextEpisodeTarget({
    tvId: 100,
    currentSeason: 2,
    currentEpisode: 1,
    episodes: [
      { episode_number: 1, name: 'S2 Premiere', air_date: '2021-01-01' },
      { episode_number: 2, name: 'Future Ep', air_date: '2099-01-01' },
    ],
    seasons,
    fetchSeason: async () => ({ episodes: [] }),
  });
  assert.equal(finale.nextEpisode, null);
  assert.equal(finale.isSeriesFinale, true);
});

test('smart search supports movies, TV, actors, directors, genres, and person details', async () => {
  const genres = {
    movie: [{ id: 878, name: 'Science Fiction' }, { id: 28, name: 'Action' }],
    tv: [{ id: 18, name: 'Drama' }],
  };
  const matched = matchGenresFromQuery('action', genres);
  assert.equal(matched[0].id, 28);

  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/tmdb/search/multi')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              id: 525,
              media_type: 'person',
              name: 'Christopher Nolan',
              known_for_department: 'Directing',
              known_for: [{ id: 27205, media_type: 'movie', title: 'Inception' }],
            },
            { id: 27205, media_type: 'movie', title: 'Inception' },
          ],
          total_pages: 1,
          total_results: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.includes('/api/tmdb/person/525')) {
      return new Response(
        JSON.stringify({
          id: 525,
          name: 'Christopher Nolan',
          known_for_department: 'Directing',
          combined_credits: {
            cast: [],
            crew: [{ id: 27205, media_type: 'movie', title: 'Inception', job: 'Director', popularity: 100 }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };

  try {
    const smart = await searchSmart('Christopher Nolan', { genres });
    assert.equal(smart.people.length, 1);
    assert.equal(smart.people[0].knownForDepartment, 'Directing');

    const person = await getPersonDetails(525);
    assert.equal(person.directingCredits[0].title, 'Inception');
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('Cloudflare Worker entrypoint handles API routes and delegates static assets', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('api.themoviedb.org/3/trending')) {
      return new Response(
        JSON.stringify({ results: [{ id: 597, media_type: 'movie', title: 'Titanic' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (String(url).startsWith('https://cinova-stream-auth.firebaseapp.com/__/auth/')) {
      return new Response('<html><body>Firebase Auth Handler</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  let assetFetched = false;
  const mockEnv = {
    TMDB_ACCESS_TOKEN: 'worker-token',
    ENVIRONMENT: 'production',
    AUTH_SECRET: 'super-secure-32-character-secret-key',
    FIREBASE_PROJECT_ID: 'cinova-stream-auth',
    ASSETS: {
      fetch: async () => {
        assetFetched = true;
        return new Response('<html><head><title>x</title><meta name="robots" content="index, follow" /></head><body><noscript></noscript></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
  };

  try {
    const healthRes = await workerModule.fetch(
      new Request('https://cinova.example/api/health'),
      mockEnv,
      { waitUntil: () => {} }
    );
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.tmdbConfigured, true);

    const pageRes = await workerModule.fetch(
      new Request('https://cinova.example/'),
      mockEnv,
      { waitUntil: () => {} }
    );
    assert.equal(pageRes.status, 200);
    assert.equal(assetFetched, true);
    assert.equal(pageRes.headers.get('Cross-Origin-Opener-Policy'), 'same-origin-allow-popups');
    assert.match(pageRes.headers.get('Permissions-Policy') || '', /browsing-topics=\(\)/);

    const sitemapRes = await workerModule.fetch(
      new Request('https://cinova.example/sitemap.xml'),
      mockEnv,
      { waitUntil: () => {} }
    );
    assert.equal(sitemapRes.status, 200);
    assert.match(await sitemapRes.text(), /https:\/\/cinova\.coderxx\.workers\.dev\/movie\/597/);

    const notFoundRes = await workerModule.fetch(
      new Request('https://cinova.example/nonexistent-route-404'),
      mockEnv,
      { waitUntil: () => {} }
    );
    assert.equal(notFoundRes.status, 404);

    const authProxyRes = await workerModule.fetch(
      new Request('https://cinova.example/__/auth/handler?apiKey=test'),
      mockEnv,
      { waitUntil: () => {} }
    );
    assert.equal(authProxyRes.status, 200);
    assert.equal(authProxyRes.headers.get('Cross-Origin-Opener-Policy'), 'same-origin-allow-popups');
    assert.match(await authProxyRes.text(), /Firebase Auth Handler/);
    const notFoundHtml = await notFoundRes.text();
    assert.match(notFoundHtml, /content="noindex, nofollow"/);
    assert.equal(notFoundRes.headers.get('Cache-Control'), 'no-store');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('mobileFullscreen enters native fullscreen in landscape on mobile and falls back to pseudo mode', async () => {
  const calls = [];
  const fakeWin = {
    innerWidth: 390,
    matchMedia: () => ({ matches: true }),
    navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    screen: {
      orientation: {
        lock: async (mode) => {
          calls.push(`lock:${mode}`);
        },
        unlock: () => {
          calls.push('unlock');
        },
      },
    },
  };
  const fakeDoc = {
    fullscreenElement: null,
    webkitFullscreenElement: null,
    exitFullscreen: async () => {
      calls.push('exitFullscreen');
      fakeDoc.fullscreenElement = null;
    },
  };
  const stage = {
    requestFullscreen: async () => {
      calls.push('requestFullscreen');
      fakeDoc.fullscreenElement = stage;
    },
  };

  const mode = await enterLandscapeFullscreen(stage, { doc: fakeDoc, win: fakeWin });
  assert.equal(mode, 'native');
  assert.deepEqual(calls, ['requestFullscreen', 'lock:landscape']);

  await exitLandscapeFullscreen({ doc: fakeDoc, win: fakeWin });
  assert.deepEqual(calls, ['requestFullscreen', 'lock:landscape', 'exitFullscreen', 'unlock']);

  // Fallback when native requestFullscreen is unavailable (e.g., iPhone Safari div)
  const pseudoMode = await enterLandscapeFullscreen({}, { doc: fakeDoc, win: fakeWin });
  assert.equal(pseudoMode, 'pseudo');
});

test('installPlayerAdGuard blocks popups and cross-origin top redirects without iframe sandbox', () => {
  const listeners = new Map();
  const navListeners = new Map();
  const docListeners = new Map();
  const originalOpen = () => 'orig';
  const blockedEvents = [];
  const iframeObj = { id: 'stream-frame' };

  const fakeWin = {
    open: originalOpen,
    location: { href: 'https://cinova.coderxx.workers.dev/', origin: 'https://cinova.coderxx.workers.dev' },
    navigation: {
      addEventListener: (type, fn) => navListeners.set(type, fn),
      removeEventListener: (type) => navListeners.delete(type),
    },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  };
  const fakeDoc = {
    activeElement: iframeObj,
    visibilityState: 'visible',
    addEventListener: (type, fn) => docListeners.set(type, fn),
    removeEventListener: (type) => docListeners.delete(type),
  };

  const cleanup = installPlayerAdGuard({
    win: fakeWin,
    doc: fakeDoc,
    getIframeElement: () => iframeObj,
    onBlocked: (reason, detail) => blockedEvents.push({ reason, detail }),
  });

  // 1) Host window.open is suppressed while active
  assert.equal(fakeWin.open('https://ads.example/pop'), null);
  assert.equal(blockedEvents[0].reason, 'popup');

  // 2) Cross-origin top navigation is cancelled via Navigation API
  let preventedExternal = false;
  navListeners.get('navigate')({
    cancelable: true,
    navigationType: 'push',
    destination: { url: 'https://ads.example/landing' },
    preventDefault: () => {
      preventedExternal = true;
    },
  });
  assert.equal(preventedExternal, true);
  assert.equal(blockedEvents[1].reason, 'top-redirect');
  assert.equal(blockedEvents[1].detail, 'ads.example');

  // 3) Same-origin navigation passes through untouched
  let preventedSameOrigin = false;
  navListeners.get('navigate')({
    cancelable: true,
    navigationType: 'push',
    destination: { url: 'https://cinova.coderxx.workers.dev/search' },
    preventDefault: () => {
      preventedSameOrigin = true;
    },
  });
  assert.equal(preventedSameOrigin, false);

  // 4) Cleanup restores original window.open
  cleanup();
  assert.equal(fakeWin.open, originalOpen);
});

test('SEO metadata, route mapping, Schema JSON-LD, robots.txt, and sitemap.xml are configured', () => {
  assert.deepEqual(parseInitialLocation({ pathname: '/kdrama', search: '' }), {
    tab: 'kdrama',
    query: '',
    titleRoute: null,
  });
  assert.deepEqual(parseInitialLocation({ pathname: '/search', search: '?q=inception' }), {
    tab: 'search',
    query: 'inception',
    titleRoute: null,
  });
  assert.deepEqual(parseInitialLocation({ pathname: '/movie/597', search: '' }), {
    tab: 'movies',
    query: '',
    titleRoute: { mediaType: 'movie', id: 597 },
  });
  assert.equal(getPathForTab('anime'), '/anime');
  assert.equal(getPathForTab('search', 'dune'), '/search?q=dune');

  const kdramaMeta = getSeoMetaForRoute('kdrama');
  assert.match(kdramaMeta.title, /K-Drama/);
  assert.equal(kdramaMeta.canonicalUrl, 'https://cinova.coderxx.workers.dev/kdrama');

  const watchlistMeta = getSeoMetaForRoute('mylist');
  assert.equal(watchlistMeta.robots, 'noindex, nofollow');

  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.match(html, /rel="canonical" href="https:\/\/cinova\.coderxx\.workers\.dev\/"/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /"SearchAction"/);

  const robots = fs.readFileSync(path.resolve(process.cwd(), 'public', 'robots.txt'), 'utf8');
  assert.match(robots, /Sitemap: https:\/\/cinova\.coderxx\.workers\.dev\/sitemap\.xml/);
  assert.match(robots, /Disallow: \/api\//);

  const sitemap = fs.readFileSync(path.resolve(process.cwd(), 'public', 'sitemap.xml'), 'utf8');
  assert.match(sitemap, /https:\/\/cinova\.coderxx\.workers\.dev\/kdrama/);
  assert.match(sitemap, /https:\/\/cinova\.coderxx\.workers\.dev\/anime/);

  // Edge HTML rewriting gives each route its own canonical, Schema.org graph, and crawlable links
  const kdramaPayload = buildSeoPayload({
    pathname: '/kdrama',
    trendingItems: [{ id: 93405, mediaType: 'tv', title: 'Squid Game' }],
  });
  const rewrittenKdrama = injectSeoIntoHtml(html, kdramaPayload, [
    { id: 93405, mediaType: 'tv', title: 'Squid Game' },
  ]);
  assert.match(rewrittenKdrama, /rel="canonical" href="https:\/\/cinova\.coderxx\.workers\.dev\/kdrama"/);
  assert.match(rewrittenKdrama, /"BreadcrumbList"/);
  assert.match(rewrittenKdrama, /"ItemList"/);
  assert.match(rewrittenKdrama, /href="\/tv\/93405"/);

  const moviePayload = buildSeoPayload({
    pathname: '/movie/597',
    titleData: {
      id: 597,
      mediaType: 'movie',
      title: 'Titanic',
      release_date: '1997-11-18',
      overview: 'A timeless romantic epic.',
      poster_path: '/9xjZS2rlVxm8SFx8kPC3aIGCOYQ.jpg',
      vote_average: 7.9,
      vote_count: 25000,
    },
  });
  const rewrittenMovie = injectSeoIntoHtml(html, moviePayload);
  assert.match(rewrittenMovie, /<title>Titanic \(1997\) — Trailers, Cast &amp; Watch Guide \| CINOVA<\/title>/);
  assert.match(rewrittenMovie, /rel="canonical" href="https:\/\/cinova\.coderxx\.workers\.dev\/movie\/597"/);
  assert.match(rewrittenMovie, /"Movie"/);
  assert.match(rewrittenMovie, /image\.tmdb\.org\/t\/p\/w780\/9xjZS2rlVxm8SFx8kPC3aIGCOYQ\.jpg/);

  const homePayload = buildSeoPayload({ pathname: '/' });
  assert.ok(homePayload.jsonLdGraph.some((n) => n['@type'] === 'FAQPage'));

  const dynamicXml = buildDynamicSitemapXml([
    { id: 597, mediaType: 'movie' },
    { id: 1399, mediaType: 'tv' },
  ]);
  assert.match(dynamicXml, /https:\/\/cinova\.coderxx\.workers\.dev\/movie\/597/);
  assert.match(dynamicXml, /https:\/\/cinova\.coderxx\.workers\.dev\/tv\/1399/);
});

test('Rust netmirror-url-rs and seo-core-rs match pure-JS cores identically', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const nmCore = await import('../relay/netmirrorUrlCore.mjs');
  const nmRs = req('../rust/netmirror-url-rs/index.cjs');
  const seoCore = await import('../shared/seoCore.mjs');
  const seoRs = req('../rust/seo-core-rs/index.cjs');

  for (const u of [
    '/netmirror/movie/123?play=1',
    '/netmirror//evil.com/x',
    '/netmirror/a\\b',
    '/other',
  ]) {
    assert.equal(
      nmRs.resolveNetMirrorTargetUrlString(u, '/netmirror', 'https://netmirror.live'),
      nmCore.resolveNetMirrorTargetUrlString(u, '/netmirror', 'https://netmirror.live')
    );
  }
  for (const u of [
    '/api/data?a=1',
    '//cdn.example.com/a.js',
    'https://www.netmirror.live/tv/2?x=1#top',
    'https://evil.example/movie/1',
  ]) {
    assert.equal(
      nmRs.rewriteNetMirrorUrlValue(u, '/netmirror', 'https://netmirror.live'),
      nmCore.rewriteNetMirrorUrlValue(u, '/netmirror', 'https://netmirror.live')
    );
  }

  assert.equal(seoRs.escapeHtml('<a&"\'>'), seoCore.escapeHtml('<a&"\'>'));
  assert.deepEqual(seoRs.parseTitlePath('/tv/1396-breaking-bad/'), seoCore.parseTitlePath('/tv/1396-breaking-bad/'));
  assert.equal(seoRs.isKnownRoutePath('/download%20app'), seoCore.isKnownRoutePath('/download%20app'));
  assert.equal(seoRs.isKnownRoutePath('/%E0%A4%A'), seoCore.isKnownRoutePath('/%E0%A4%A'));
  assert.equal(seoRs.getPathForTab('search', ' a b '), seoCore.getPathForTab('search', ' a b '));
  assert.equal(seoRs.getPathForTab('toString', ''), seoCore.getPathForTab('toString', ''));
  assert.equal(seoRs.getPathForTitle('tv', 1396), seoCore.getPathForTitle('tv', 1396));
  assert.equal(seoRs.parseTitlePath('/ta\u00e9'), seoCore.parseTitlePath('/ta\u00e9'));
  assert.equal(nmRs.resolveNetMirrorTargetUrlString('/netmirror/movie?', '/netmirror', 'https://netmirror.live'), nmCore.resolveNetMirrorTargetUrlString('/netmirror/movie?', '/netmirror', 'https://netmirror.live'));

  // Regression: SEO injector must NOT expand $` replacement patterns (exponential HTML DoS)
  const { buildSeoPayload, injectSeoIntoHtml } = await import('../shared/seoMetadata.mjs');
  const bombQuery = '$`'.repeat(30);
  const seoPayload = buildSeoPayload({ pathname: '/search', searchQuery: bombQuery });
  const baseHtml = '<!doctype html><html><head><title>X</title><meta name="description" content="" /><meta name="robots" content="" /><link rel="canonical" href="" /><meta property="og:type" content="" /><meta property="og:title" content="" /><meta property="og:description" content="" /><meta property="og:url" content="" /><meta property="og:image" content="" /><meta name="twitter:title" content="" /><meta name="twitter:description" content="" /><meta name="twitter:image" content="" /><script type="application/ld+json">{}</script></head><body><noscript></noscript></body></html>';
  const injected = injectSeoIntoHtml(baseHtml, seoPayload);
  assert.ok(injected.length < 20_000, `Expected bounded HTML, got ${injected.length} bytes`);
  assert.ok(injected.includes('$`'));
});

test('user library storage isolates owners, clears on switch/logout, and login never merges shared history', () => {
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };

  setStorageOwner('user-a');
  recordRecentlyWatched({ id: 597, mediaType: 'movie', title: 'Titanic' });
  assert.equal(getStorageOwner(), 'user-a');
  assert.equal(getRecentlyWatched().length, 1);

  clearUserLibraryStorage();
  assert.equal(getStorageOwner(), null);
  assert.equal(getRecentlyWatched().length, 0);
  assert.equal(getMyList().length, 0);

  const hookCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'hooks', 'useUserLibrary.js'),
    'utf8'
  );
  assert.match(hookCode, /const login = useCallback[\s\S]*?resetLocalAccountState\(\)/);
  assert.match(hookCode, /const logout = useCallback[\s\S]*?resetLocalAccountState\(\)/);
  const loginBlock = hookCode.slice(
    hookCode.indexOf('const login = useCallback'),
    hookCode.indexOf('const register = useCallback')
  );
  assert.ok(
    !loginBlock.includes('mergeGuestStateIntoAccount'),
    'login must not merge prior browser localStorage history into an existing account'
  );
});

test('VideoPlayer and TrailerPlayer auto-hide controls cleanly without iframe sandbox', () => {
  const videoPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'VideoPlayer.jsx'),
    'utf8'
  );
  assert.match(videoPlayerCode, /lastPointerRef\.current\.x/);
  assert.match(videoPlayerCode, /onMouseLeave=\{hideControlsNow\}/);
  assert.match(videoPlayerCode, /onPlaying=\{/);
  assert.match(videoPlayerCode, /pointerTypeRef\.current === 'touch'/);
  assert.match(videoPlayerCode, /!effectiveFullscreen &&[\s\S]*sources\.length > 1/);
  assert.match(videoPlayerCode, /mode === 'pseudo'/);
  assert.match(videoPlayerCode, /preload="auto"/);
  assert.match(videoPlayerCode, /pickPreferredSourceIndex/);
  assert.match(videoPlayerCode, /BUFFER_STALL_STEPDOWN_MS/);

  const trailerPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'TrailerPlayer.jsx'),
    'utf8'
  );
  assert.match(trailerPlayerCode, /embedFsBtnVisible \? 'opacity-100' : 'opacity-0 pointer-events-none'/);
  assert.match(
    trailerPlayerCode,
    /sandbox=\{activeEmbedProvider\.sandbox \|\| undefined\}/,
    'TrailerPlayer must apply per-provider sandbox only when specified by provider capabilities'
  );
});

test('no private credentials or Skip Intro code appear in client src/ files', () => {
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
    assert.ok(!content.includes('AUTH_SECRET'), `${file} must not reference AUTH_SECRET`);
    assert.ok(!/skip\s*intro/i.test(content), `${file} must not contain Skip Intro`);
  }
});

test('App closes active modals on navigation, syncs SearchPage ?q= URL, and checks active D1 user on /api/auth/me', () => {
  const appCode = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.jsx'), 'utf8');
  assert.match(appCode, /handleSearchPageQueryChange/);
  assert.match(appCode, /syncPathToActiveTab/);
  assert.match(appCode, /myListSeedKey/);
  const navBlock = appCode.slice(
    appCode.indexOf('const handleNavigate = useCallback'),
    appCode.indexOf('const handleSearchChange = useCallback')
  );
  assert.match(navBlock, /setDetailsTarget\(null\)/);
  assert.match(navBlock, /setTrailerTarget\(null\)/);

  const apiCode = fs.readFileSync(path.resolve(process.cwd(), 'shared', 'apiHandlers.mjs'), 'utf8');
  assert.match(apiCode, /SELECT id, auth_identifier, display_name[\s\S]*FROM users WHERE id = \?/);
});

test('MovieBox H5 TV resolver handles season-suffixed search titles, player Referer forwarding, and invalid rf sanitization', async () => {
  const { rankMovieBoxSubjects } = await import('../shared/movieboxProvider.mjs');
  const { createRelayServer } = await import('../relay/server.mjs');
  const { createServer } = await import('../server/index.mjs');

  // Verify season suffix stripping + non-dub preference + subjectId dedupe
  const rankedTv = rankMovieBoxSubjects(
    [
      { subjectId: 'bb-hi', title: 'Breaking Bad [Hindi] S1', subjectType: 2, releaseDate: '2008-01-20', hasResource: true },
      { subjectId: 'bb-en', title: 'Breaking Bad S5', subjectType: 2, releaseDate: '2012-07-15', hasResource: true },
      { subjectId: 'bb-en', title: 'Breaking Bad S4', subjectType: 2, releaseDate: '2011-07-17', hasResource: true },
    ],
    { titles: ['Breaking Bad'], year: '2008', mediaType: 'tv', maxResults: 3 }
  );
  assert.equal(rankedTv.length, 2);
  assert.equal(rankedTv[0].subjectId, 'bb-en');

  let seenPlayReferer = '';
  let seenMediaReferer = '';
  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'h5-api.aoneroom.com') {
      if (parsed.pathname.endsWith('/home')) {
        return new Response('{"code":0}', {
          status: 200,
          headers: { 'x-user': JSON.stringify({ token: 'h5-bearer-tok' }) },
        });
      }
      if (parsed.pathname.endsWith('/media-player/get-domain')) {
        return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject/search')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              items: [
                {
                  subjectId: '7845473610491125400',
                  detailPath: 'the-mentalist-oIq4LvQlyl9',
                  title: 'The Mentalist S7',
                  subjectType: 2,
                  releaseDate: '2014-11-30',
                  hasResource: true,
                },
                {
                  subjectId: '7845473610491125400',
                  detailPath: 'the-mentalist-oIq4LvQlyl9',
                  title: 'The Mentalist S1',
                  subjectType: 2,
                  releaseDate: '2008-09-23',
                  hasResource: true,
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (parsed.pathname.endsWith('/subject/play')) {
        seenPlayReferer = init.headers?.Referer || init.headers?.referer || '';
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              hasResource: true,
              streams: [
                {
                  id: 'str-1080',
                  format: 'MP4',
                  resolutions: '1080',
                  codecName: 'h264',
                  url: 'https://bcdnxw.hakunaymatata.com/bt/mentalist-s1e1-1080.mp4?sign=abc&t=123',
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (parsed.pathname.endsWith('/subject/caption')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              captions: [
                { lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/msubt/m-en.srt?Policy=xyz' },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }

    if (parsed.hostname === '127.0.0.1') {
      return globalThis.fetch(url, init);
    }

    if (parsed.hostname === 'bcdnxw.hakunaymatata.com') {
      seenMediaReferer = init.headers?.Referer || init.headers?.referer || '';
      const ua = init.headers?.['User-Agent'] || init.headers?.['user-agent'] || '';
      if (!seenMediaReferer.startsWith('https://mzfi.me/')) {
        return new Response('Missing Referer', { status: 429 });
      }
      if (!ua.includes('Chrome/')) {
        return new Response('428 Forbidden', { status: 428 });
      }
      return new Response('FAKE_MP4_DATA', {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-12/13',
        },
      });
    }

    return new Response('{}', { status: 404 });
  };

  const relayServer = createRelayServer({ fetchImpl: mockFetch, region: 'singapore' });
  await new Promise((resolve) => relayServer.listen(0, '127.0.0.1', resolve));
  const relayBaseUrl = `http://127.0.0.1:${relayServer.address().port}`;

  const prevTmdbToken = process.env.TMDB_ACCESS_TOKEN;
  const prevRelayUrl = process.env.MOVIEBOX_API_URL;
  const prevMovieBox = process.env.MOVIEBOX_ENABLED;
  process.env.TMDB_ACCESS_TOKEN = 'test-tmdb-token';
  process.env.MOVIEBOX_API_URL = relayBaseUrl;
  process.env.MOVIEBOX_ENABLED = 'true';

  const cinovaServer = createServer({
    fetchImpl: mockFetch,
    tmdbFetch: async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: JSON.stringify({ name: 'The Mentalist', first_air_date: '2008-09-23' }),
    }),
  });
  await new Promise((resolve) => cinovaServer.listen(0, '127.0.0.1', resolve));
  const cinovaBase = `http://127.0.0.1:${cinovaServer.address().port}`;

  try {
    const probeRes = await fetch(`${relayBaseUrl}/probe`);
    assert.equal(probeRes.status, 200);
    const probeJson = await probeRes.json();
    assert.equal(probeJson.results['h5-api.aoneroom.com'].searchStatus, 200);

    const tvRes = await fetch(`${cinovaBase}/api/streams/tv/5920?season=1&episode=1`);
    assert.equal(tvRes.status, 200);
    const tvJson = await tvRes.json();
    assert.equal(tvJson.authorized, true);
    assert.equal(tvJson.provider, 'Server 1');
    assert.equal(tvJson.sources.length, 1);
    assert.match(seenPlayReferer, /^https:\/\/mzfi\.me\/spa\/videoPlayPage\/movies\/the-mentalist-oIq4LvQlyl9\?id=7845473610491125400/);

    const mediaUrl = new URL(tvJson.sources[0].url, cinovaBase);
    assert.ok(mediaUrl.searchParams.get('rf')?.startsWith('https://mzfi.me/'));

    const mediaRes = await fetch(mediaUrl.toString(), { headers: { Range: 'bytes=0-12' } });
    assert.equal(mediaRes.status, 206);
    assert.equal(await mediaRes.text(), 'FAKE_MP4_DATA');
    assert.match(seenMediaReferer, /^https:\/\/mzfi\.me\//);

    // Relay /media enforces SSRF allowlist cleanly
    const ssrfRelay = await fetch(`${relayBaseUrl}/media?u=${encodeURIComponent('https://evil.example/video.mp4')}`);
    assert.equal(ssrfRelay.status, 403);

    // Invalid non-https rf must be ignored rather than sent upstream
    const badRefMedia = new URL('/api/streams/media', cinovaBase);
    badRefMedia.searchParams.set('u', 'https://bcdnxw.hakunaymatata.com/bt/test.mp4');
    badRefMedia.searchParams.set('rf', 'http://127.0.0.1:8080/evil\r\nX-Injected: 1');
    const badRefRes = await fetch(badRefMedia.toString());
    assert.equal(badRefRes.status, 429);
    assert.equal(seenMediaReferer, '');

    // Reject false-positive mismatches, spinoffs, and distant remakes while keeping multi-season matches
    assert.deepEqual(
      rankMovieBoxSubjects(
        [{ subjectId: 'vik', title: 'Vikings S1-S6', subjectType: 2, releaseDate: '2013-03-03', hasResource: true }],
        { titles: ['Game of Thrones'], year: '2011', mediaType: 'tv', season: 1 }
      ),
      []
    );
    assert.deepEqual(
      rankMovieBoxSubjects(
        [{ subjectId: 'aot-jh', title: 'Attack on Titan: Junior High [English]', subjectType: 2, releaseDate: '2015-10-04', hasResource: true }],
        { titles: ['Attack on Titan'], year: '2013', mediaType: 'tv', season: 1 }
      ),
      []
    );
    assert.deepEqual(
      rankMovieBoxSubjects(
        [{ subjectId: 'op-la', title: 'One Piece [netflix] S1-S2', subjectType: 2, releaseDate: '2023-08-31', hasResource: true }],
        { titles: ['One Piece'], year: '1999', mediaType: 'tv', season: 1 }
      ),
      []
    );
    const greyMatch = rankMovieBoxSubjects(
      [{ subjectId: 'ga', title: "Grey's Anatomy S21", subjectType: 2, releaseDate: '2024-09-26', hasResource: true }],
      { titles: ["Grey's Anatomy"], year: '2005', mediaType: 'tv', season: 1 }
    );
    assert.equal(greyMatch[0]?.subjectId, 'ga');
    const witcherS4 = rankMovieBoxSubjects(
      [
        { subjectId: 'w-12', title: 'The Witcher S1-S2', subjectType: 2, releaseDate: '2019-12-20', hasResource: true },
        { subjectId: 'w-4', title: 'The Witcher S4', subjectType: 2, releaseDate: '2025-10-30', hasResource: true },
      ],
      { titles: ['The Witcher'], year: '2019', mediaType: 'tv', season: 4 }
    );
    assert.equal(witcherS4[0]?.subjectId, 'w-4');

    // Reject shorter prefix mismatch ("AVENGERS" 2025 for "Avengers: Doomsday" 2026) while matching
    // single-char transliterations ("Esref Tek" for "Eshref Tek" 2026) and edition suffixes.
    assert.deepEqual(
      rankMovieBoxSubjects(
        [{ subjectId: 'avg-25', title: 'AVENGERS', subjectType: 1, releaseDate: '2025-08-24', hasResource: true }],
        { titles: ['Avengers: Doomsday'], year: '2026', mediaType: 'movie' }
      ),
      []
    );
    const esrefMatch = rankMovieBoxSubjects(
      [{ subjectId: 'esref', title: 'Esref Tek', subjectType: 2, releaseDate: '2026-12-15', hasResource: true }],
      { titles: ['Eshref Tek'], year: '2026', mediaType: 'tv', season: 1 }
    );
    assert.equal(esrefMatch[0]?.subjectId, 'esref');
    const extendedMatch = rankMovieBoxSubjects(
      [{ subjectId: 'nwh', title: 'Spider-Man: No Way Home', subjectType: 1, releaseDate: '2021-12-17', hasResource: true }],
      { titles: ['Spider-Man: No Way Home Extended'], year: '2021', mediaType: 'movie' }
    );
    assert.equal(extendedMatch[0]?.subjectId, 'nwh');

    // Relay honors ?refresh=1 to bypass cached /resolve responses
    let relayHits = 0;
    const refreshRelay = createRelayServer({
      fetchImpl: async (reqUrl) => {
        const u = String(reqUrl);
        if (u.includes('/media-player/get-domain')) {
          return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'set-cookie': 'token=tok-r; Path=/' },
          });
        }
        if (u.includes('/subject/search')) {
          relayHits += 1;
          return new Response(
            JSON.stringify({
              code: 0,
              data: {
                items: [
                  { subjectId: '777', detailPath: 'fresh-title-x1', title: 'Fresh Title', subjectType: 1, releaseDate: '2026-12-10', hasResource: true },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.includes('/subject/play')) {
          return new Response(
            JSON.stringify({
              code: 0,
              data: { streams: [{ id: 's1', url: `https://bcdnxw.hakunaymatata.com/v${relayHits}.mp4`, resolutions: '1080', codecName: 'H264', duration: 5400 }] },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ code: 0, data: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    });
    await new Promise((r) => refreshRelay.listen(0, '127.0.0.1', r));
    try {
      const rPort = refreshRelay.address().port;
      const first = await fetch(`http://127.0.0.1:${rPort}/resolve?title=Fresh%20Title&year=2026&mediaType=movie`).then((r) => r.json());
      const cached = await fetch(`http://127.0.0.1:${rPort}/resolve?title=Fresh%20Title&year=2026&mediaType=movie`).then((r) => r.json());
      const forced = await fetch(`http://127.0.0.1:${rPort}/resolve?title=Fresh%20Title&year=2026&mediaType=movie&refresh=1`).then((r) => r.json());
      assert.match(first.sources[0].url, /v1\.mp4/);
      assert.match(cached.sources[0].url, /v1\.mp4/);
      assert.match(forced.sources[0].url, /v2\.mp4/);
      assert.equal(relayHits, 2);
    } finally {
      await new Promise((r) => refreshRelay.close(r));
    }
  } finally {
    if (prevTmdbToken === undefined) delete process.env.TMDB_ACCESS_TOKEN;
    else process.env.TMDB_ACCESS_TOKEN = prevTmdbToken;
    if (prevRelayUrl === undefined) delete process.env.MOVIEBOX_API_URL;
    else process.env.MOVIEBOX_API_URL = prevRelayUrl;
    if (prevMovieBox === undefined) delete process.env.MOVIEBOX_ENABLED;
    else process.env.MOVIEBOX_ENABLED = prevMovieBox;
    await new Promise((resolve) => cinovaServer.close(resolve));
    await new Promise((resolve) => relayServer.close(resolve));
  }
});

test('Download App page, Footer DOWNLOAD APP link, /download route SEO, and direct /cinova.apk serving work', async () => {
  assert.deepEqual(parseInitialLocation({ pathname: '/download', search: '' }), {
    tab: 'download',
    query: '',
    titleRoute: null,
  });
  assert.deepEqual(parseInitialLocation({ pathname: '/download%20app', search: '' }), {
    tab: 'download',
    query: '',
    titleRoute: null,
  });
  assert.deepEqual(parseInitialLocation({ pathname: '/download-app', search: '' }), {
    tab: 'download',
    query: '',
    titleRoute: null,
  });
  assert.equal(getPathForTab('download'), '/download');

  const dlPayload = buildSeoPayload({ pathname: '/download' });
  assert.equal(dlPayload.canonicalUrl, 'https://cinova.coderxx.workers.dev/download');
  const appSchemaNode = dlPayload.jsonLdGraph.find((n) => n['@type'] === 'SoftwareApplication');
  assert.ok(appSchemaNode);
  assert.equal(appSchemaNode.softwareVersion, '1.5.0');

  const apkStat = fs.statSync(path.resolve(process.cwd(), 'public', 'cinova.apk'));
  assert.ok(apkStat.size > 100_000, 'public/cinova.apk should contain the built release APK');

  const footerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'Footer.jsx'),
    'utf8'
  );
  assert.match(footerCode, /DOWNLOAD APP/);
  assert.match(footerCode, /onNavigate\('download'\)/);

  const downloadPageCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'DownloadAppPage.jsx'),
    'utf8'
  );
  assert.match(downloadPageCode, /\/cinova\.apk/);
  assert.match(downloadPageCode, /How to Install/i);
  assert.match(downloadPageCode, /App blocked by Advanced Protection/i);
  assert.match(downloadPageCode, /Add to Home screen/i);
  assert.match(downloadPageCode, /About CINOVA/i);
  assert.match(downloadPageCode, /Built by amaljoe/i);

  const workerApkRes = await workerModule.fetch(
    new Request('https://cinova.example/cinova.apk'),
    {
      ASSETS: {
        fetch: async () =>
          new Response('APK_BYTES', {
            status: 200,
            headers: { 'Content-Type': 'application/octet-stream' },
          }),
      },
    },
    { waitUntil: () => {} }
  );
  assert.equal(workerApkRes.status, 200);
  assert.equal(workerApkRes.headers.get('Content-Type'), 'application/vnd.android.package-archive');
  assert.equal(
    workerApkRes.headers.get('Content-Disposition'),
    'attachment; filename="CINOVA-v1.5.0.apk"'
  );

  // Legacy APK (v1.0.0 .. v1.4.1) update banner, Android v1.4.2+ detection, & external browser opener
  const {
    detectLegacyCinovaAndroidApp,
    getCinovaAppUpdateState,
    LATEST_ANDROID_APP_VERSION,
    openDownloadPageInBrowser,
  } = await import('../src/utils/appVersion.js');
  assert.equal(LATEST_ANDROID_APP_VERSION, '1.5.0');
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: { matchMedia: () => ({ matches: false }) },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    }),
    true
  );
  // Detects v1.0.0 WebView via Client Hints "Android WebView" even if Notification exists and "; wv)" was stripped
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: { Notification: function Notification() {}, matchMedia: () => ({ matches: false }) },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
        userAgentData: {
          brands: [
            { brand: 'Android WebView', version: '134' },
            { brand: 'Chromium', version: '134' },
          ],
        },
      },
    }),
    true
  );
  // Detects v1.0.0 WebView via missing PushManager on HTTPS even if OEM WebView defines Notification
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        isSecureContext: true,
        Notification: function Notification() {},
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    }),
    true
  );
  // Real Android Chrome browser (Google Chrome brand + Notification + PushManager) stays false
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        isSecureContext: true,
        Notification: function Notification() {},
        PushManager: function PushManager() {},
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        userAgentData: {
          brands: [
            { brand: 'Google Chrome', version: '131' },
            { brand: 'Chromium', version: '131' },
          ],
        },
      },
    }),
    false
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: { Notification: function Notification() {}, matchMedia: () => ({ matches: false }) },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: { Notification: function Notification() {}, matchMedia: () => ({ matches: false }) },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
    }),
    false
  );
  const v11State = getCinovaAppUpdateState({
    win: {
      CinovaApp: { getVersionCode: () => 2, getVersionName: () => '1.1.0' },
      matchMedia: () => ({ matches: false }),
    },
    nav: {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.1.0',
    },
  });
  assert.equal(v11State.isApp, true);
  assert.equal(v11State.isLegacy, true);
  assert.equal(v11State.currentVersion, '1.1.0');
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 3, getVersionName: () => '1.2.0' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.2.0',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 4, getVersionName: () => '1.3.0' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.3.0',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 5, getVersionName: () => '1.4.0' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.4.0',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 6, getVersionName: () => '1.4.2' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.4.2',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 7, getVersionName: () => '1.4.3' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.4.3',
      },
    }),
    true
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: {
        CinovaApp: { getVersionCode: () => 8, getVersionName: () => '1.5.0' },
        matchMedia: () => ({ matches: false }),
      },
      nav: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.5.0',
      },
    }),
    false
  );
  assert.equal(
    detectLegacyCinovaAndroidApp({
      win: { matchMedia: () => ({ matches: false }) },
      nav: {
        userAgent:
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      },
    }),
    false
  );

  let openedUrl = null;
  assert.equal(
    openDownloadPageInBrowser({
      win: {
        CinovaApp: {
          openInBrowser: (u) => {
            openedUrl = u;
            return true;
          },
        },
      },
      downloadUrl: 'https://cinova.coderxx.workers.dev/download',
      onInAppNavigate: () => {
        throw new Error('Should prefer external CinovaApp bridge');
      },
    }),
    'external-bridge'
  );
  assert.equal(openedUrl, 'https://cinova.coderxx.workers.dev/download');

  let inAppTab = null;
  assert.equal(
    openDownloadPageInBrowser({
      win: {},
      downloadUrl: 'https://cinova.coderxx.workers.dev/download',
      onInAppNavigate: (tab) => {
        inAppTab = tab;
      },
    }),
    'in-app'
  );
  assert.equal(inAppTab, 'download');

  const appJsx = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.jsx'), 'utf8');
  assert.match(appJsx, /detectLegacyCinovaAndroidApp/);
  assert.match(appJsx, /getCinovaAppUpdateState/);
  assert.match(appJsx, /openDownloadPageInBrowser/);
  assert.match(appJsx, /top-16 sm:top-\[70px\]/);
  assert.match(appJsx, /href="\/download"/);
  assert.match(appJsx, /Update to the latest available version/i);

  const mainActivityKt = fs.readFileSync(
    path.resolve(process.cwd(), 'android', 'app', 'src', 'main', 'kotlin', 'com', 'cinova', 'app', 'MainActivity.kt'),
    'utf8'
  );
  assert.match(mainActivityKt, /CinovaApp/);
  assert.match(mainActivityKt, /setDownloadListener/);
  assert.match(mainActivityKt, /openInBrowser/);
  assert.match(mainActivityKt, /isDownloadOrUpdateUri/);
  assert.match(mainActivityKt, /com\.android\.chrome/);

  const manifestXml = fs.readFileSync(
    path.resolve(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml'),
    'utf8'
  );
  assert.match(manifestXml, /<queries>/);
  assert.match(manifestXml, /android\.intent\.category\.BROWSABLE/);
});

test('TMDB image proxy, expanded KV/Edge caching, getImageUrl, and Worker scheduled warmup work cleanly', async () => {
  const { buildTmdbImageTarget, createApiHandler, getCacheTtlSeconds } = await import('../shared/apiHandlers.mjs');
  const { getImageUrl } = await import('../src/services/tmdbService.js');
  const { default: workerModule } = await import('../worker/index.mjs');

  assert.equal(getImageUrl('/abc123.jpg', 'w342'), '/api/tmdb-image/w342/abc123.jpg');
  assert.equal(getImageUrl('abc123.png', 'w500'), '/api/tmdb-image/w500/abc123.png');
  assert.equal(getImageUrl('https://cdn.example.com/x.jpg'), 'https://cdn.example.com/x.jpg');

  assert.ok(getCacheTtlSeconds('trending/movie/day') >= 1800);
  assert.ok(getCacheTtlSeconds('discover/tv') >= 1800);
  assert.equal(buildTmdbImageTarget('/api/tmdb-image/w500/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg')?.targetUrl, 'https://image.tmdb.org/t/p/w500/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg');
  assert.equal(buildTmdbImageTarget('/api/tmdb-image/w999/evil.jpg'), null);
  assert.equal(buildTmdbImageTarget('/api/tmdb-image/w500/../secret.jpg'), null);

  const edgeStore = new Map();
  const mockEdgeCache = {
    async match(req) {
      const hit = edgeStore.get(String(req.url));
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      edgeStore.set(String(req.url), res.clone());
    },
  };
  const kvStore = new Map();
  const mockKv = {
    async get(key, type) {
      const val = kvStore.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, val) {
      kvStore.set(key, val);
    },
  };

  let imgFetches = 0;
  let tmdbFetches = 0;
  const waited = [];
  const handler = createApiHandler({
    kv: mockKv,
    edgeCache: mockEdgeCache,
    waitUntil: (p) => waited.push(p),
    secrets: { TMDB_ACCESS_TOKEN: 'test-tok' },
    fetchImpl: async (url) => {
      imgFetches += 1;
      assert.equal(String(url), 'https://image.tmdb.org/t/p/w342/poster1.jpg');
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    },
    tmdbFetch: async () => {
      tmdbFetches += 1;
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: JSON.stringify({ results: [{ id: 1, title: 'Hit' }] }),
      };
    },
  });

  // 1st image fetch populates Edge Cache
  const img1 = await handler(new Request('https://cinova.example/api/tmdb-image/w342/poster1.jpg'));
  assert.equal(img1.status, 200);
  assert.equal(img1.headers.get('X-Cache'), 'MISS');
  assert.match(img1.headers.get('Cache-Control') || '', /max-age=604800/);
  assert.equal((await img1.arrayBuffer()).byteLength, 4);
  await Promise.all(waited.splice(0));

  // 2nd image fetch hits Edge Cache with zero upstream calls
  const img2 = await handler(new Request('https://cinova.example/api/tmdb-image/w342/poster1.jpg'));
  assert.equal(img2.status, 200);
  assert.equal(img2.headers.get('X-Cache'), 'EDGE-HIT');
  assert.equal(imgFetches, 1);

  // Bad image path blocked cleanly
  const badImg = await handler(new Request('https://cinova.example/api/tmdb-image/huge/evil.jpg'));
  assert.equal(badImg.status, 400);

  // Page-1 trending feed persists to KV for fast cold-PoP hits
  const trend1 = await handler(new Request('https://cinova.example/api/tmdb/trending/movie/day?language=en-US'));
  assert.equal(trend1.status, 200);
  await Promise.all(waited.splice(0));
  assert.equal(tmdbFetches, 1);
  assert.ok(kvStore.has('tmdb:https://api.themoviedb.org/3/trending/movie/day?language=en-US'));

  // scheduled() warms missing KV keys without rewriting existing ones
  const prevFetch = globalThis.fetch;
  let warmCalls = 0;
  globalThis.fetch = async (targetUrl) => {
    const u = String(targetUrl);
    if (u.startsWith('https://api.themoviedb.org/3/')) {
      warmCalls += 1;
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }
    return new Response('{"ok":true}', { status: 200 });
  };
  try {
    const cronWaited = [];
    await workerModule.scheduled(
      {},
      { MOVIEBOX_API_URL: 'https://relay.example', TMDB_ACCESS_TOKEN: 'tok', TMDB_CACHE: mockKv },
      { waitUntil: (p) => cronWaited.push(p) }
    );
    await Promise.all(cronWaited);
    assert.equal(warmCalls, 13); // 14 warm paths minus 1 already cached in mockKv

    // Second scheduled run writes 0 new KV entries while all 14 are fresh
    const cronWaited2 = [];
    await workerModule.scheduled(
      {},
      { TMDB_ACCESS_TOKEN: 'tok', TMDB_CACHE: mockKv },
      { waitUntil: (p) => cronWaited2.push(p) }
    );
    await Promise.all(cronWaited2);
    assert.equal(warmCalls, 13);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('TMDB canonical param sorting, slimTmdbDetailPayload, KV SWR envelope, getTitleHeroMeta, and signal-safe dedup work', async () => {
  const {
    buildTmdbTarget,
    createApiHandler,
    getCacheTtlSeconds,
    slimTmdbDetailPayload,
    unwrapTmdbKvEntry,
    wrapTmdbKvEntry,
  } = await import('../shared/apiHandlers.mjs');
  const { getTitleHeroMeta } = await import('../src/services/tmdbService.js');

  // Canonical param sorting matches URLSearchParams.sort() code-unit order across callers
  const t1 = buildTmdbTarget('movie/popular', new URLSearchParams('page=1&language=en-US'));
  const t2 = buildTmdbTarget('movie/popular', new URLSearchParams('language=en-US&page=1'));
  assert.equal(t1.toString(), t2.toString());
  const codeUnitParams = new URLSearchParams('a=1&B=2');
  codeUnitParams.sort();
  assert.equal(
    buildTmdbTarget('movie/popular', new URLSearchParams('a=1&B=2')).searchParams.toString(),
    codeUnitParams.toString()
  );
  assert.equal(getCacheTtlSeconds('genre/movie/list'), 86400);

  // Detail payload slimming trims credits, watch/providers, release_dates, similar, recommendations
  const hugeDetail = {
    id: 27205,
    title: 'Inception',
    credits: {
      cast: Array.from({ length: 40 }, (_, i) => ({ id: i, name: `Actor ${i}` })),
      crew: [
        ...Array.from({ length: 8 }, (_, i) => ({ id: i, job: 'Director', department: 'Directing' })),
        ...Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, job: 'Writer', department: 'Writing' })),
        { id: 999, job: 'Best Boy', department: 'Lighting' },
      ],
    },
    'watch/providers': {
      results: { US: { link: 'us' }, IN: { link: 'in' }, GB: { link: 'gb' }, JP: { link: 'jp' }, DE: { link: 'de' }, FR: { link: 'fr' } },
    },
    release_dates: {
      results: [{ iso_3166_1: 'GB' }, { iso_3166_1: 'US' }, { iso_3166_1: 'FR' }],
    },
    similar: { results: Array.from({ length: 20 }, (_, i) => ({ id: i })) },
    recommendations: { results: Array.from({ length: 20 }, (_, i) => ({ id: i })) },
  };
  const slim = slimTmdbDetailPayload('movie/27205', hugeDetail);
  assert.equal(slim.credits.cast.length, 16);
  assert.equal(slim.credits.crew.length, 10);
  assert.deepEqual(Object.keys(slim['watch/providers'].results), ['US', 'IN', 'GB']);
  assert.equal(slim.release_dates.results.length, 1);
  assert.equal(slim.release_dates.results[0].iso_3166_1, 'US');
  assert.equal(slim.similar.results.length, 12);
  assert.equal(slim.recommendations.results.length, 12);

  // KV SWR envelope wraps/unwraps and stays backwards-compatible with plain JSON
  const wrapped = JSON.parse(wrapTmdbKvEntry({ ok: true }, 12345));
  assert.deepEqual(unwrapTmdbKvEntry(wrapped), { payload: { ok: true }, cachedAt: 12345 });
  assert.deepEqual(unwrapTmdbKvEntry({ legacy: 1 }), { payload: { legacy: 1 }, cachedAt: 0 });

  // Stale KV entry returns immediately with KV-STALE (not cached in Edge Cache) and refreshes in background without CORS leakage
  const staleKvMap = new Map();
  const edgeMap = new Map();
  const mockEdgeCache = {
    async match(req) {
      const hit = edgeMap.get(req.url);
      return hit ? hit.clone() : null;
    },
    async put(req, res) {
      edgeMap.set(req.url, res.clone());
    },
  };
  const staleKey = 'tmdb:https://api.themoviedb.org/3/movie/popular?language=en-US&page=1';
  staleKvMap.set(staleKey, wrapTmdbKvEntry({ results: [{ id: 1 }] }, Date.now() - 3600_000));
  const waited = [];
  let upstreamHits = 0;
  const handler = createApiHandler({
    secrets: { TMDB_ACCESS_TOKEN: 'tok', ALLOWED_ORIGIN: 'https://allowed.example' },
    edgeCache: mockEdgeCache,
    kv: {
      async get(k, type) {
        const v = staleKvMap.get(k);
        if (!v) return null;
        return type === 'json' ? JSON.parse(v) : v;
      },
      async put(k, v) {
        staleKvMap.set(k, v);
      },
    },
    waitUntil: (p) => waited.push(p),
    tmdbFetch: async () => {
      upstreamHits += 1;
      return { status: 200, text: JSON.stringify({ results: [{ id: 2 }] }), headers: {} };
    },
  });
  const staleRes = await handler(
    new Request('https://cinova.example/api/tmdb/movie/popular?page=1&language=en-US', {
      headers: { Origin: 'https://allowed.example' },
    })
  );
  assert.equal(staleRes.status, 200);
  assert.equal(staleRes.headers.get('X-Cache'), 'KV-STALE');
  assert.match(staleRes.headers.get('Cache-Control') || '', /max-age=0/);
  assert.equal(staleRes.headers.get('Access-Control-Allow-Origin'), 'https://allowed.example');
  assert.equal(edgeMap.size, 0); // Must NOT write stale entry into Edge Cache
  assert.equal((await staleRes.json()).results[0].id, 1);
  while (waited.length > 0) {
    await Promise.all(waited.splice(0));
  }
  assert.equal(upstreamHits, 1);
  assert.equal(JSON.parse(staleKvMap.get(staleKey)).payload.results[0].id, 2);

  // Refreshed Edge Cache entry must NOT leak Caller A's CORS headers, Pragma, or Vary to Caller B
  const edgeHitB = await handler(
    new Request('https://cinova.example/api/tmdb/movie/popular?page=1&language=en-US', {
      headers: { Origin: 'https://evil.example' },
    })
  );
  assert.equal(edgeHitB.headers.get('X-Cache'), 'EDGE-HIT');
  assert.equal(edgeHitB.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(edgeHitB.headers.get('Access-Control-Allow-Credentials'), null);
  assert.equal(edgeHitB.headers.get('Pragma'), null);
  assert.equal(edgeHitB.headers.get('Vary'), 'Origin');
  assert.equal((await edgeHitB.json()).results[0].id, 2);

  // Unexpected query params (e.g. ?cb=1) must NOT trigger KV writes
  const kvSizeBefore = staleKvMap.size;
  const cbRes = await handler(
    new Request('https://cinova.example/api/tmdb/movie/27205?cb=bust123&language=en-US')
  );
  assert.equal(cbRes.status, 200);
  while (waited.length > 0) {
    await Promise.all(waited.splice(0));
  }
  assert.equal(staleKvMap.size, kvSizeBefore);

  // Regression: duplicate ?page=1&page=999 must NOT persist to KV
  const dupRes = await handler(
    new Request('https://cinova.example/api/tmdb/movie/popular?page=1&page=999&language=en-US')
  );
  assert.equal(dupRes.status, 200);
  while (waited.length > 0) {
    await Promise.all(waited.splice(0));
  }
  assert.equal(staleKvMap.size, kvSizeBefore);

  // Regression: invalid TMDB path outside allowlist or with double slashes must return 400
  const badPathRes = await handler(
    new Request('https://cinova.example/api/tmdb/account/123')
  );
  assert.equal(badPathRes.status, 400);
  const dblSlashRes = await handler(
    new Request('https://cinova.example/api/tmdb/movie//popular')
  );
  assert.equal(dblSlashRes.status, 400);

  // Regression: fresh KV-HIT caps Edge Cache max-age to remaining TTL (never doubles TTL)
  const freshNearExpiryKey = 'tmdb:https://api.themoviedb.org/3/tv/popular?language=en-US&page=1';
  staleKvMap.set(freshNearExpiryKey, wrapTmdbKvEntry({ results: [{ id: 9 }] }, Date.now() - 1790_000));
  const kvHitRes = await handler(
    new Request('https://cinova.example/api/tmdb/tv/popular?language=en-US&page=1')
  );
  assert.equal(kvHitRes.headers.get('X-Cache'), 'KV-HIT');
  const kvHitMaxAge = Number((kvHitRes.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 0);
  assert.ok(kvHitMaxAge > 0 && kvHitMaxAge <= 15, `Expected remaining TTL <= 15s, got ${kvHitMaxAge}s`);
  while (waited.length > 0) {
    await Promise.all(waited.splice(0));
  }
  assert.equal(staleKvMap.size, kvSizeBefore + 1);

  // getTitleHeroMeta requests lightweight append_to_response and dedups concurrent signal callers
  const prevFetch2 = globalThis.fetch;
  let clientFetches = 0;
  let requestedUrl = '';
  globalThis.fetch = async (url) => {
    clientFetches += 1;
    requestedUrl = String(url);
    await new Promise((r) => setTimeout(r, 25));
    return new Response(
      JSON.stringify({
        id: 27205,
        title: 'Inception',
        runtime: 148,
        genres: [{ id: 28, name: 'Action' }],
        release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: 'PG-13' }] }] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = getTitleHeroMeta('movie', 27205, { signal: c1.signal });
    const p2 = getTitleHeroMeta('movie', 27205, { signal: c2.signal });
    c1.abort();
    await assert.rejects(() => p1, { name: 'AbortError' });
    const meta = await p2;
    assert.equal(clientFetches, 1);
    assert.match(requestedUrl, /append_to_response=release_dates/);
    assert.doesNotMatch(requestedUrl, /credits/);
    assert.equal(meta.certification, 'PG-13');
    assert.equal(meta.runtime, 148);

    // getTitleHeroMeta returns null instead of spreading null when payload lacks id
    globalThis.fetch = async () =>
      new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    assert.equal(await getTitleHeroMeta('movie', 99999999), null);
  } finally {
    globalThis.fetch = prevFetch2;
  }

  // localStorage SWR: rejects invalid JSON on HTTP 200, skips page 2, and evicts oldest savedAt
  const prevLs = globalThis.localStorage;
  const prevFetch3 = globalThis.fetch;
  const lsMap = new Map();
  globalThis.localStorage = {
    get length() {
      return lsMap.size;
    },
    key(i) {
      return [...lsMap.keys()][i] ?? null;
    },
    getItem(k) {
      return lsMap.has(k) ? lsMap.get(k) : null;
    },
    setItem(k, v) {
      lsMap.set(k, String(v));
    },
    removeItem(k) {
      lsMap.delete(k);
    },
  };
  try {
    const { getPopularMovies, getTopRatedMovies } = await import('../src/services/tmdbService.js');
    globalThis.fetch = async () =>
      new Response('not-json', { status: 200, headers: { 'Content-Type': 'text/html' } });
    await assert.rejects(() => getPopularMovies(99), /Invalid JSON/);
    assert.equal(lsMap.size, 0);

    // Fill 30 entries with known savedAt (oldest key placed NOT at index 0)
    lsMap.set('cinova_tmdb_v1:/api/tmdb/newest?language=en-US', JSON.stringify({ value: { results: [] }, savedAt: 9000, expiresAt: Date.now() + 60000 }));
    lsMap.set('cinova_tmdb_v1:/api/tmdb/oldest?language=en-US', JSON.stringify({ value: { results: [] }, savedAt: 1000, expiresAt: Date.now() + 60000 }));
    for (let i = 0; i < 28; i++) {
      lsMap.set(`cinova_tmdb_v1:/api/tmdb/item${i}?language=en-US`, JSON.stringify({ value: { results: [] }, savedAt: 5000 + i, expiresAt: Date.now() + 60000 }));
    }
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    await getTopRatedMovies(1);
    assert.equal(lsMap.has('cinova_tmdb_v1:/api/tmdb/oldest?language=en-US'), false);
    assert.equal(lsMap.has('cinova_tmdb_v1:/api/tmdb/newest?language=en-US'), true);
    const sizeAfterPage1 = lsMap.size;
    await getTopRatedMovies(2);
    assert.equal(lsMap.size, sizeAfterPage1); // page 2 not persisted
  } finally {
    globalThis.localStorage = prevLs;
    globalThis.fetch = prevFetch3;
  }
});

test('Server 1-4 place all ad-free embeds upfront and MovieBox HTML5 last as Server 5', async () => {
  const { createApiHandler } = await import('../shared/apiHandlers.mjs');

  // Fallback when HTML5 stream is unavailable: Server 1 VidGold, Server 2 VidRift, Server 3 Vumeto, Server 4 MoonFlix (sandboxed)
  const fallbackHandler = createApiHandler({
    secrets: { MOVIEBOX_ENABLED: 'false' },
  });
  const statusJson = await (
    await fallbackHandler(new Request('https://cinova.example/api/streams/status'))
  ).json();
  assert.equal(statusJson.directNetMirrorEmbeds, true);
  assert.deepEqual(statusJson.providers, [
    'Server 1',
    'Server 2',
    'Server 3',
    'Server 4',
    'Server 5',
    'Server 6',
  ]);

  const fallbackMovie = await (
    await fallbackHandler(new Request('https://cinova.example/api/streams/movie/27205'))
  ).json();
  assert.equal(fallbackMovie.provider, 'Server 1');
  assert.equal(fallbackMovie.embedUrl, 'https://embed.vidrift.net/embed/movie/27205?brandColor=e50914');
  assert.deepEqual(
    fallbackMovie.providers.map((p) => `${p.id}:${p.name}`),
    ['vidrift:Server 1', 'vidprime:Server 2', 'viduki:Server 3', 'vidfast:Server 4', 'vidbackup:Server 5']
  );

  // TV shows must NEVER include vidprime at all (and definitely not as Server 1)
  const fallbackTv = await (
    await fallbackHandler(new Request('https://cinova.example/api/streams/tv/1396?season=1&episode=1'))
  ).json();
  assert.deepEqual(
    fallbackTv.providers.map((p) => `${p.id}:${p.name}`),
    ['vidrift:Server 1', 'viduki:Server 2', 'vidfast:Server 3', 'vidbackup:Server 4']
  );
  assert.ok(!fallbackTv.providers.some((p) => p.id === 'vidprime'));

  // When HTML5 stream sources exist: Server 1 MovieBox HTML5, Server 2 VidPrime (movie-only), Servers 3-6 existing embeds
  const fullHandler = createApiHandler({
    secrets: { STREAM_PROVIDER_URL: 'https://stream.example/resolve' },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          authorized: true,
          sources: [{ label: '720p', url: 'https://cdn.example/video.mp4', type: 'video/mp4' }],
          subtitles: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  const fullMovie = await (
    await fullHandler(new Request('https://cinova.example/api/streams/movie/27205'))
  ).json();
  assert.equal(fullMovie.provider, 'Server 1');
  assert.equal(fullMovie.capabilities.id, 'stream');
  assert.deepEqual(
    fullMovie.providers.map((p) => `${p.id}:${p.name}`),
    [
      'stream:Server 1',
      'vidprime:Server 2',
      'vidrift:Server 3',
      'viduki:Server 4',
      'vidfast:Server 5',
      'vidbackup:Server 6',
    ]
  );
  assert.equal(
    fullMovie.providers.find((p) => p.id === 'vidprime')?.sandbox,
    'allow-scripts allow-same-origin allow-presentation'
  );
  for (const embedId of ['vidrift', 'viduki', 'vidfast', 'vidbackup']) {
    assert.equal(fullMovie.providers.find((p) => p.id === embedId)?.sandbox, undefined);
  }
  const fullTv = await (
    await fullHandler(new Request('https://cinova.example/api/streams/tv/1396?season=1&episode=1'))
  ).json();
  assert.deepEqual(
    fullTv.providers.map((p) => `${p.id}:${p.name}`),
    [
      'stream:Server 1',
      'vidrift:Server 2',
      'viduki:Server 3',
      'vidfast:Server 4',
      'vidbackup:Server 5',
    ]
  );

  // TrailerPlayer forces empty selectedEmbedProvider (always Server 1) and wires VidRift/Viduki/VidFast unavailable & buffering watchdog
  const trailerPlayerContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'TrailerPlayer.jsx'),
    'utf8'
  );
  assert.doesNotMatch(trailerPlayerContent, /preferredProvider\s*===\s*'vidlink'/);
  assert.match(trailerPlayerContent, /embed\.vidrift\.net/);
  assert.match(trailerPlayerContent, /viduki\.net/);
  assert.match(trailerPlayerContent, /supportsPlaybackEvents/);
  assert.match(trailerPlayerContent, /markBuffering/);
  assert.equal(
    classifyVidsrcMessage({ type: 'PLAYER_EVENT', data: { event: 'unavailable', reason: 'notfound' } }, 'Server 1').kind,
    'fail'
  );
  assert.equal(
    classifyVidsrcMessage({ type: 'PLAYER_EVENT', data: { event: 'play', currentTime: 1, duration: 120 } }, 'Server 1').kind,
    'playing'
  );

  // streamingService preserves Server 1-5 ad-free URLs while blocking unsafe http:// URLs
  const prevFetch = globalThis.fetch;
  clearStreamingCache();
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        authorized: true,
        provider: 'Server 1',
        sources: [{ label: '1080p', url: '/api/streams/media?u=https%3A%2F%2Fcdn.example%2Fv.mp4', type: 'video/mp4' }],
        providers: [
          { id: 'stream', name: 'Server 1', mode: 'html5' },
          { id: 'vidrift', name: 'Server 2', url: 'https://embed.vidrift.net/embed/movie/27205?brandColor=e50914' },
          { id: 'viduki', name: 'Server 3', url: 'https://www.viduki.net/1/movie/27205' },
          { id: 'vidfast', name: 'Server 4', url: 'https://vidfast.pro/movie/27205' },
          { id: 'vidbackup', name: 'Server 5', url: 'https://vidly.pro/movie/27205?color=e50914' },
          { id: 'badhttp', name: 'BadHttp', url: 'http://evil.example/embed/27205' },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    const resolved = await resolveStreamingSources({ mediaType: 'movie', id: 27205, forceRefresh: true });
    assert.deepEqual(
      resolved.providers.map((p) => `${p.id}:${p.name}`),
      [
        'stream:Server 1',
        'vidrift:Server 2',
        'viduki:Server 3',
        'vidfast:Server 4',
        'vidbackup:Server 5',
      ]
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('relay/server.mjs reverse proxies /netmirror/*, rewrites paths, strips ad scripts, and blocks SSRF', async () => {
  const { createRelayServer } = await import('../relay/server.mjs');
  const upstreamCalls = [];

  const mockFetch = async (targetUrl, init = {}) => {
    const parsed = new URL(String(targetUrl));
    upstreamCalls.push({
      href: parsed.toString(),
      method: init.method || 'GET',
      origin: init.headers?.Origin,
      referer: init.headers?.Referer,
    });

    if (parsed.pathname === '/watch-tmdb/27205') {
      return new Response(
        `<!doctype html><html><head><link rel="stylesheet" href="/_astro/Layout.css"><script src="https://gpcasla.org/1/ad.js"></script><script src="https://www.googletagmanager.com/gtm.js"></script><script>(function(){if(window.__cbAbRun)return;window.__cbAbRun=1;})()</script><script>navigator.serviceWorker.register("/sw.js")</script><script type="module" src="/_astro/player.js"></script></head><body><div id="player-config" data-proxy-base="/api/proxy/video" data-embeds="[{&quot;n&quot;:5,&quot;m&quot;:&quot;https://embed.vidrift.net/embed/movie/{tmdb}&quot;,&quot;sb&quot;:0},{&quot;n&quot;:6,&quot;m&quot;:&quot;https://vidly.pro/movie/{tmdb}&quot;,&quot;sb&quot;:0},{&quot;n&quot;:8,&quot;m&quot;:&quot;https://playapi1.pages.dev/embed/movie/{tmdb}&quot;,&quot;sb&quot;:0}]"></div><button data-srv="5">Server 5</button><button data-srv="6">Server 6</button><button data-srv="8">Server 8</button><iframe id="embed-frame"></iframe><script src="https://disleksiaindonesia.com/25"></script></body></html>`,
        {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': "default-src 'self'",
          },
        }
      );
    }

    if (parsed.pathname === '/_astro/player.js') {
      return new Response(
        'const cfg={adsEnabled:!0};const base = "/api/proxy/video"; const r = await fetch(`/api/embed-tmdb/27205?type=movie`);frame.removeAttribute("sandbox");',
        { status: 200, headers: { 'Content-Type': 'application/javascript; charset=utf-8' } }
      );
    }

    if (parsed.pathname === '/_astro/Layout.css') {
      return new Response(
        '@font-face { src: url(/cf-fonts/inter.woff2); }',
        { status: 200, headers: { 'Content-Type': 'text/css; charset=utf-8' } }
      );
    }

    if (parsed.pathname === '/x/ping' && init.method === 'POST') {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (parsed.pathname === '/redirect-test') {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://netmirror.live/watch-tmdb/27205?type=movie' },
      });
    }

    return new Response('Not found', { status: 404 });
  };

  const relay = createRelayServer({ fetchImpl: mockFetch });
  await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve));
  const { port } = relay.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/netmirror/watch-tmdb/27205?type=movie`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-frame-options'), null);
    assert.equal(htmlRes.headers.get('content-security-policy'), null);
    const html = await htmlRes.text();
    assert.match(html, /href="\/netmirror\/_astro\/Layout\.css"/);
    assert.match(html, /src="\/netmirror\/_astro\/player\.js"/);
    assert.match(html, /data-proxy-base="\/netmirror\/api\/proxy\/video"/);
    assert.match(html, /data-cinova-netmirror-shim="1"/);
    assert.match(html, /data-cinova-netmirror-adshield="1"/);
    assert.doesNotMatch(
      html,
      /gpcasla\.org|disleksiaindonesia\.com|googletagmanager\.com|__cbAbRun|serviceWorker\.register|playapi1\.pages\.dev|vidly\.pro/
    );
    assert.doesNotMatch(html, /<button\b[^>]*data-srv="(?:6|8)"/);
    assert.match(html, /embed\.vidrift\.net[^"]*?&quot;sb&quot;:1/);
    assert.match(html, /<iframe id="embed-frame" sandbox="allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock allow-pointer-lock">/);

    const jsRes = await fetch(`${baseUrl}/netmirror/_astro/player.js`);
    const js = await jsRes.text();
    assert.match(js, /"\/netmirror\/api\/proxy\/video"/);
    assert.match(js, /`\/netmirror\/api\/embed-tmdb\/27205\?type=movie`/);
    assert.match(js, /adsEnabled:!1/);
    assert.doesNotMatch(js, /\.removeAttribute\(["']sandbox["']\)/);

    const abRes = await fetch(`${baseUrl}/netmirror/x/ab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ st: 'ok' }),
    });
    assert.equal(abRes.status, 200);
    assert.deepEqual(await abRes.json(), { ok: true });

    const cssRes = await fetch(`${baseUrl}/netmirror/_astro/Layout.css`);
    const css = await cssRes.text();
    assert.match(css, /url\(\/netmirror\/cf-fonts\/inter\.woff2\)/);

    const pingRes = await fetch(`${baseUrl}/netmirror/x/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ t: 1 }),
    });
    assert.equal(pingRes.status, 200);
    assert.deepEqual(await pingRes.json(), { ok: true });

    const redirRes = await fetch(`${baseUrl}/netmirror/redirect-test`, { redirect: 'manual' });
    assert.equal(redirRes.status, 302);
    assert.equal(redirRes.headers.get('location'), '/netmirror/watch-tmdb/27205?type=movie');

    // SSRF double-slash check
    const ssrfRes = await fetch(`${baseUrl}/netmirror//evil.example/steal`);
    assert.equal(ssrfRes.status, 400);

    // Ensure non-netmirror routes stay GET/HEAD only
    const badPost = await fetch(`${baseUrl}/health`, { method: 'POST' });
    assert.equal(badPost.status, 405);
    assert.equal(upstreamCalls[0].origin, 'https://netmirror.live');
  } finally {
    await new Promise((resolve) => relay.close(resolve));
  }

  // Dedicated standalone NetMirror Render entrypoint works independently
  const { createNetMirrorServer } = await import('../relay/netmirrorServer.mjs');
  const { RENDER_KEEP_ALIVE_INTERVAL_MS, RENDER_KEEP_ALIVE_MINUTES, RENDER_KEEP_ALIVE_TAG } =
    await import('../relay/server.mjs');
  assert.equal(RENDER_KEEP_ALIVE_MINUTES, 9);
  assert.equal(RENDER_KEEP_ALIVE_INTERVAL_MS, 9 * 60 * 1000);
  assert.equal(RENDER_KEEP_ALIVE_TAG, 'render-self-ping-9m');

  const nmServer = createNetMirrorServer({ fetchImpl: mockFetch, region: 'singapore' });
  await new Promise((resolve) => nmServer.listen(0, '127.0.0.1', resolve));
  const nmUrl = `http://127.0.0.1:${nmServer.address().port}`;
  try {
    const healthJson = await (await fetch(`${nmUrl}/health`)).json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, 'cinova-netmirror-proxy');
    assert.equal(healthJson.region, 'singapore');
    assert.equal(healthJson.keepAlive.tag, 'render-self-ping-9m');
    assert.equal(healthJson.keepAlive.intervalMinutes, 9);

    const nmHtmlRes = await fetch(`${nmUrl}/netmirror/watch-tmdb/27205?type=movie`);
    assert.equal(nmHtmlRes.status, 200);
    assert.match(await nmHtmlRes.text(), /data-cinova-netmirror-shim="1"/);

    const unknownRes = await fetch(`${nmUrl}/resolve`);
    assert.equal(unknownRes.status, 404);
  } finally {
    await new Promise((resolve) => nmServer.close(resolve));
  }
});

test('VERTEXX sponsored carousel slide config, Hero integration, external link safety, and assets work cleanly', async () => {
  const {
    SPONSORED_CAROUSEL_CONFIG,
    buildHeroCarouselSlides,
    handleSponsoredLinkClick,
    isSafeExternalAdUrl,
  } = await import('../src/config/sponsoredSlides.js');

  assert.equal(SPONSORED_CAROUSEL_CONFIG.enabled, true);
  assert.equal(SPONSORED_CAROUSEL_CONFIG.brandName, 'VERTEXX');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.tagline, 'BEYOND BASIC');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.badgeLabel, 'SPONSORED');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.headline, 'BEYOND THE ORDINARY.');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.description, 'Technology. Designed with intent.');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.destinationUrl, 'https://vertexx-shop.shopsz.workers.dev/');
  assert.equal(SPONSORED_CAROUSEL_CONFIG.placement.slotIndex, 1);

  const sampleMovies = Array.from({ length: 6 }, (_, i) => ({
    id: 100 + i,
    mediaType: 'movie',
    title: `Film ${i + 1}`,
    backdropPath: `/bg-${i + 1}.jpg`,
  }));

  // Dedicated sponsored slot inserted once on Home carousel at slotIndex 1
  const homeSlides = buildHeroCarouselSlides(sampleMovies, { activeTab: 'home' });
  assert.equal(homeSlides.length, 6);
  assert.equal(homeSlides[0].id, 100);
  assert.equal(homeSlides[1].isSponsored, true);
  assert.equal(homeSlides[1].brandName, 'VERTEXX');
  assert.equal(homeSlides.filter((s) => s.isSponsored).length, 1);

  // Other category tabs keep pure film carousels when configured for home only
  const moviesTabSlides = buildHeroCarouselSlides(sampleMovies, { activeTab: 'movies' });
  assert.equal(moviesTabSlides.length, 5);
  assert.equal(moviesTabSlides.some((s) => s.isSponsored), false);

  // Disabling sponsored config cleanly removes it
  const disabledSlides = buildHeroCarouselSlides(sampleMovies, {
    config: { ...SPONSORED_CAROUSEL_CONFIG, enabled: false },
    activeTab: 'home',
  });
  assert.equal(disabledSlides.length, 5);
  assert.equal(disabledSlides.some((s) => s.isSponsored), false);

  // Rejects unsafe non-http(s) external URLs
  assert.equal(isSafeExternalAdUrl('https://vertexx-shop.shopsz.workers.dev/'), true);
  assert.equal(isSafeExternalAdUrl('javascript:alert(1)'), false);
  const unsafeSlides = buildHeroCarouselSlides(sampleMovies, {
    config: { ...SPONSORED_CAROUSEL_CONFIG, destinationUrl: 'javascript:alert(1)' },
    activeTab: 'home',
  });
  assert.equal(unsafeSlides.some((s) => s.isSponsored), false);

  // External link handler uses native bridge safely when available and blocks invalid URLs
  let openedAdUrl = null;
  let prevented = false;
  assert.equal(
    handleSponsoredLinkClick(
      { preventDefault: () => { prevented = true; } },
      'https://vertexx-shop.shopsz.workers.dev/',
      { win: { CinovaApp: { openInBrowser: (u) => { openedAdUrl = u; return true; } } } }
    ),
    true
  );
  assert.equal(openedAdUrl, 'https://vertexx-shop.shopsz.workers.dev/');
  assert.equal(prevented, true);

  let blockedPrevented = false;
  assert.equal(
    handleSponsoredLinkClick(
      { preventDefault: () => { blockedPrevented = true; } },
      'javascript:alert(1)',
      { win: {} }
    ),
    false
  );
  assert.equal(blockedPrevented, true);

  // Verify local artwork assets exist cleanly
  for (const file of ['vertexx-logo.svg', 'vertexx-hero-desktop.jpg', 'vertexx-hero-mobile.jpg']) {
    const assetPath = path.resolve(process.cwd(), 'public', 'ads', file);
    assert.equal(fs.existsSync(assetPath), true, `Missing asset ${file}`);
  }

  // Verify Hero.jsx & Android MainActivity.kt wiring
  const heroCode = fs.readFileSync(path.resolve(process.cwd(), 'src', 'components', 'Hero.jsx'), 'utf8');
  assert.match(heroCode, /buildHeroCarouselSlides/);
  assert.match(heroCode, /onTouchStart/);
  assert.match(heroCode, /onTouchEnd/);
  assert.match(heroCode, /rel="noopener noreferrer"/);
  assert.match(heroCode, /if \(!currentItem \|\| currentItem\.isSponsored\)/);

  const mainActivityKt = fs.readFileSync(
    path.resolve(process.cwd(), 'android', 'app', 'src', 'main', 'kotlin', 'com', 'cinova', 'app', 'MainActivity.kt'),
    'utf8'
  );
  assert.match(mainActivityKt, /vertexx-shop\.shopsz\.workers\.dev/);

  const appCode = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.jsx'), 'utf8');
  assert.match(appCode, /<Hero[\s\S]*activeTab=\{activeTab\}/);
  assert.match(appCode, /<ContinueWatchingRow/);
});

test('Server 1 media proxy bounds open-ended MP4 ranges and VideoPlayer avoids eager subtitle stalls & fails over cleanly', async () => {
  const { createApiHandler } = await import('../shared/apiHandlers.mjs');
  const seenRanges = [];
  const handler = createApiHandler({
    secrets: {},
    fetchImpl: async (target, init = {}) => {
      const urlStr = typeof target === 'string' ? target : target.toString();
      if (urlStr.startsWith('https://macdn.hakunaymatata.com/')) {
        seenRanges.push({ url: urlStr, range: init.headers?.Range || '' });
        return new Response('PARTIAL', {
          status: 206,
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Range': 'bytes 0-6/100',
          },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  // Open-ended MP4 Range: bytes=0- is bounded to 2 MB chunk (bytes=0-2097151) for fast moov startup
  const openRes = await handler(
    new Request('https://cinova.example/api/streams/media?u=' + encodeURIComponent('https://macdn.hakunaymatata.com/movie.mp4'), {
      headers: { Range: 'bytes=0-' },
    })
  );
  assert.equal(openRes.status, 206);
  assert.equal(seenRanges[0].range, 'bytes=0-2097151');

  // Explicit closed Range stays untouched
  await handler(
    new Request('https://cinova.example/api/streams/media?u=' + encodeURIComponent('https://macdn.hakunaymatata.com/movie.mp4'), {
      headers: { Range: 'bytes=0-12' },
    })
  );
  assert.equal(seenRanges[1].range, 'bytes=0-12');

  // HLS .m3u8 stays untouched
  await handler(
    new Request('https://cinova.example/api/streams/media?u=' + encodeURIComponent('https://macdn.hakunaymatata.com/master.m3u8'), {
      headers: { Range: 'bytes=0-' },
    })
  );
  assert.equal(seenRanges[2].range, 'bytes=0-');

  const videoPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'VideoPlayer.jsx'),
    'utf8'
  );
  assert.match(videoPlayerCode, /BUFFER_STALL_FAILOVER_MS/);
  assert.match(videoPlayerCode, /selectedSubtitle !== 'off' && sub\.lang === selectedSubtitle/);
  assert.match(videoPlayerCode, /hvc1\.1\.6\.L93\.B0/);

  const rankedH264 = extractStreamsFromSubjectData({
    playStreams: [
      { resolutions: 360, codec: 'h264', url: 'https://bcdnxw.hakunaymatata.com/v360.mp4' },
      { resolutions: 2160, codec: 'h264', url: 'https://bcdnxw.hakunaymatata.com/v2160.mp4' },
      { resolutions: 480, codec: 'h264', url: 'https://bcdnxw.hakunaymatata.com/v480.mp4' },
      { resolutions: 720, codec: 'h264', url: 'https://bcdnxw.hakunaymatata.com/v720.mp4' },
    ],
  });
  assert.deepEqual(
    rankedH264.map((s) => s.label),
    ['2160p', '720p', '480p', '360p']
  );
});

test('backend blocks legacy CINOVA Android app versions below 1.5.0 with 426 APP_UPDATE_REQUIRED while allowing v1.5.0, browsers, and /download', async () => {
  const { createApiHandler } = await import('../shared/apiHandlers.mjs');
  const { inspectCinovaAppRequest } = await import('../shared/appUpdatePolicy.mjs');
  const { default: workerModule } = await import('../worker/index.mjs');

  // Policy unit checks
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.2.0',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36',
      'sec-ch-ua': '"Android WebView";v="131", "Chromium";v="131"',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.3.0',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.4.0',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.4.1',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'CinovaApp/1.4.2 (Android; Native Rust)',
      'x-cinova-app-version': '1.4.2',
      'x-cinova-version-code': '6',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'CinovaApp/1.4.3 (Android; Native Rust)',
      'x-cinova-app-version': '1.4.3',
      'x-cinova-version-code': '7',
    }).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'CinovaApp/1.5.0 (Android; Native Rust)',
      'x-cinova-app-version': '1.5.0',
      'x-cinova-version-code': '8',
    }).isBlocked,
    false
  );
  assert.equal(
    inspectCinovaAppRequest({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36',
      'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131"',
    }).isBlocked,
    false
  );

  // Differential parity: gated Rust crate matches pure-JS appUpdatePolicyCore identically
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const policyCore = await import('../shared/appUpdatePolicyCore.mjs');
  const policyRs = req('../rust/app-update-policy-rs/index.cjs');
  assert.equal(policyRs.compareAppVersions('1.4.0-beta', '1.4.0'), policyCore.compareAppVersions('1.4.0-beta', '1.4.0'));
  assert.equal(policyRs.compareAppVersions('1.3.9', '1.4.0'), policyCore.compareAppVersions('1.3.9', '1.4.0'));
  assert.equal(policyRs.isDownloadRoutePath('/DOWNLOAD?ref=app'), policyCore.isDownloadRoutePath('/DOWNLOAD?ref=app'));
  assert.equal(
    policyRs.isUpdateEnforcementExemptPath('/api/health'),
    policyCore.isUpdateEnforcementExemptPath('/api/health')
  );
  for (const exemptPath of ['/api/streams/media', '/api/streams/subtitle', '/embed/player']) {
    assert.equal(policyRs.isUpdateEnforcementExemptPath(exemptPath), true);
    assert.equal(policyCore.isUpdateEnforcementExemptPath(exemptPath), true);
  }
  assert.equal(
    policyRs.shouldRedirectDownloadUa('CinovaApp/1.3.0', '/download', '1.4.0'),
    policyCore.shouldRedirectDownloadUa('CinovaApp/1.3.0', '/download', '1.4.0')
  );
  assert.deepEqual(
    policyRs.classifyCinovaAppHeaders('Mozilla/5.0 CinovaApp/1.2.0', '', '', '5', '', '1.4.0', 5),
    policyCore.classifyCinovaAppHeaders('Mozilla/5.0 CinovaApp/1.2.0', '', '', '5', '', '1.4.0', 5)
  );
  assert.deepEqual(
    policyRs.classifyCinovaAppHeaders('Mozilla/5.0 (Linux; Android 14; wv)', '', '', '', '', '1.4.0', 5),
    policyCore.classifyCinovaAppHeaders('Mozilla/5.0 (Linux; Android 14; wv)', '', '', '', '', '1.4.0', 5)
  );

  const handler = createApiHandler({
    secrets: { MOVIEBOX_ENABLED: 'false' },
  });

  // Older app v1.2.0 blocked on streams, TMDB, and auth APIs
  for (const pathUrl of ['/api/streams/movie/27205', '/api/tmdb/trending/all/day', '/api/auth/me']) {
    const blockedApi = await handler(
      new Request(`https://cinova.example${pathUrl}`, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.2.0',
        },
      })
    );
    assert.equal(blockedApi.status, 426, `${pathUrl} must return 426 for CinovaApp/1.2.0`);
    const body = await blockedApi.json();
    assert.equal(body.code, 'APP_UPDATE_REQUIRED');
    assert.equal(body.updateRequired, true);
    assert.equal(body.minVersion, '1.5.0');
  }

  // Legacy client JS signal (v1.0.0 unbranded WebView) is also rejected by backend with 426
  const blockedV10Api = await handler(
    new Request('https://cinova.example/api/streams/status', {
      headers: { 'X-Cinova-Legacy-App': '1' },
    })
  );
  assert.equal(blockedV10Api.status, 426);

  // /api/app/version returns 426 with New Year message for blocked clients; /api/health stays 200
  const versionRes = await handler(
    new Request('https://cinova.example/api/app/version', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.1.0',
      },
    })
  );
  assert.equal(versionRes.status, 426);
  const versionJson = await versionRes.json();
  assert.equal(versionJson.minVersion, '1.5.0');
  assert.equal(versionJson.updateRequired, true);
  assert.match(versionJson.error, /Happy New Year 2027/);

  const healthRes = await handler(
    new Request('https://cinova.example/api/health', {
      headers: { 'User-Agent': 'CinovaApp/1.1.0' },
    })
  );
  assert.equal(healthRes.status, 200);

  // Media & subtitle proxies stay exempt so v1.4.2 ExoPlayer (which sends 1.4.0/code 5) can play Server 1
  const mediaExemptRes = await handler(
    new Request('https://cinova.example/api/streams/media?u=http://127.0.0.1/blocked', {
      headers: {
        'User-Agent': 'CinovaApp/1.4.0 (Android; Native Rust)',
        'X-Cinova-App-Version': '1.4.0',
        'X-Cinova-Version-Code': '5',
      },
    })
  );
  assert.equal(mediaExemptRes.status, 403); // Reached SSRF guard instead of 426

  const subExemptRes = await handler(
    new Request('https://cinova.example/api/streams/subtitle?u=http://127.0.0.1/blocked', {
      headers: {
        'User-Agent': 'CinovaApp/1.4.0 (Android; Native Rust)',
        'X-Cinova-App-Version': '1.4.0',
        'X-Cinova-Version-Code': '5',
      },
    })
  );
  assert.equal(subExemptRes.status, 403);

  // Native Rust app v1.5.0 receives same-origin /embed/player iframe wrapper URLs while web stays direct
  const nativeStreamRes = await handler(
    new Request('https://cinova.coderxx.workers.dev/api/streams/movie/940009', {
      headers: {
        'User-Agent': 'CinovaApp/1.5.0 (Android; Native Rust)',
        'X-Cinova-App-Version': '1.5.0',
        'X-Cinova-Version-Code': '8',
      },
    })
  );
  assert.equal(nativeStreamRes.status, 200);
  const nativeStreamJson = await nativeStreamRes.json();
  assert.deepEqual(
    nativeStreamJson.providers.map((p) => p.url),
    [
      'https://cinova.coderxx.workers.dev/embed/player?p=vidrift&t=movie&id=940009',
      'https://cinova.coderxx.workers.dev/embed/player?p=vidprime&t=movie&id=940009',
      'https://cinova.coderxx.workers.dev/embed/player?p=viduki&t=movie&id=940009',
      'https://cinova.coderxx.workers.dev/embed/player?p=vidfast&t=movie&id=940009',
      'https://cinova.coderxx.workers.dev/embed/player?p=vidbackup&t=movie&id=940009',
    ]
  );

  // Worker HTML enforcement: legacy CinovaApp/1.1.0 gets 426 Update Required HTML on /, while /download & /cinova.apk stay 200
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const p = new URL(req.url).pathname;
        if (p === '/cinova.apk') {
          return new Response('APK', { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
        }
        return new Response('<!doctype html><html><head><title>CINOVA</title></head><body><div id="root"></div></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
  };
  const ctx = { waitUntil: () => {} };

  const blockedHome = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.1.0' },
    }),
    env,
    ctx
  );
  assert.equal(blockedHome.status, 426);
  const blockedHtml = await blockedHome.text();
  assert.match(blockedHtml, /Update Required/i);
  assert.match(blockedHtml, /\/cinova\.apk/);
  assert.ok(!blockedHtml.includes('href="/download"'), '426 screen must not link in-app /download');

  // Legacy APK (v1.1.0 / v1.2.0) hitting /download gets redirected to /cinova.apk so DownloadListener launches Chrome
  const redirectedDownload = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/download', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.1.0' },
    }),
    env,
    ctx
  );
  assert.equal(redirectedDownload.status, 302);
  assert.equal(redirectedDownload.headers.get('Location'), 'https://cinova.coderxx.workers.dev/cinova.apk');

  // Desktop Chrome visiting /download still gets 200 HTML page
  const browserDownload = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/download', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36' },
    }),
    env,
    ctx
  );
  assert.equal(browserDownload.status, 200);

  // openDownloadPageInBrowser routes v1.1/v1.2 to /cinova.apk (Chrome via DownloadListener) instead of in-app download screen
  const { openDownloadPageInBrowser } = await import('../src/utils/appVersion.js');
  let assignedApkUrl = null;
  const v12NavRes = openDownloadPageInBrowser({
    win: {
      CinovaApp: { getVersionCode: () => 3, getVersionName: () => '1.2.0' },
      location: { assign: (u) => { assignedApkUrl = u; } },
    },
    nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile CinovaApp/1.2.0' },
    downloadUrl: 'https://cinova.coderxx.workers.dev/download',
    apkUrl: 'https://cinova.coderxx.workers.dev/cinova.apk',
    onInAppNavigate: () => {
      throw new Error('Must not open /download screen inside CinovaApp');
    },
  });
  assert.equal(v12NavRes, 'external-apk');
  assert.equal(assignedApkUrl, 'https://cinova.coderxx.workers.dev/cinova.apk');

  const allowedLatestHome = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/', {
      headers: {
        'User-Agent': 'CinovaApp/1.5.0 (Android; Native Rust)',
        'X-Cinova-App-Version': '1.5.0',
        'X-Cinova-Version-Code': '8',
      },
    }),
    env,
    ctx
  );
  assert.equal(allowedLatestHome.status, 200);
  assert.match(allowedLatestHome.headers.get('Accept-CH') || '', /Sec-CH-UA/);

  // Versions below 1.5.0 (including 1.3.0, 1.4.0, 1.4.2, and 1.4.3) are blocked with 426
  for (const oldVer of ['1.3.0', '1.4.0', '1.4.2', '1.4.3']) {
    const blockedOldHome = await workerModule.fetch(
      new Request('https://cinova.coderxx.workers.dev/', {
        headers: { 'User-Agent': `Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/${oldVer}` },
      }),
      env,
      ctx
    );
    assert.equal(blockedOldHome.status, 426, `CinovaApp/${oldVer} must be blocked with 426`);
  }
  const redirectedOldDownload = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/download', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0.0.0 Mobile Safari/537.36 CinovaApp/1.3.0' },
    }),
    env,
    ctx
  );
  assert.equal(redirectedOldDownload.status, 302);
  assert.equal(redirectedOldDownload.headers.get('Location'), 'https://cinova.coderxx.workers.dev/cinova.apk');

  // /embed/player wraps allowlisted embed URLs inside an iframe and rejects unknown providers/IDs
  const wrapOk = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/embed/player?p=vidbackup&t=movie&id=940009', {
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 15; SM-G991B; wv) Chrome/131.0.0.0 Mobile Safari/537.36' },
    }),
    env,
    ctx
  );
  assert.equal(wrapOk.status, 200);
  const wrapHtml = await wrapOk.text();
  assert.match(wrapHtml, /<iframe src="https:\/\/vidly\.pro\/movie\/940009\?color=e50914"/);
  const wrapFast = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/embed/player?p=vidfast&t=movie&id=940009'),
    env,
    ctx
  );
  assert.equal(wrapFast.status, 200);
  assert.match(await wrapFast.text(), /<iframe src="https:\/\/vidfast\.vc\/movie\/940009"/);
  const wrapPrimeMovie = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/embed/player?p=vidprime&t=movie&id=157336'),
    env,
    ctx
  );
  assert.equal(wrapPrimeMovie.status, 200);
  const wrapPrimeHtml = await wrapPrimeMovie.text();
  assert.match(wrapPrimeHtml, /<iframe src="https:\/\/vidprime\.top\/movie\/157336\?autoplay=1&amp;theme=e50914" sandbox="allow-scripts allow-same-origin allow-presentation"/);
  const wrapPrimeTv = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/embed/player?p=vidprime&t=tv&id=1396&se=1&ep=1'),
    env,
    ctx
  );
  assert.equal(wrapPrimeTv.status, 400);
  const wrapBad = await workerModule.fetch(
    new Request('https://cinova.coderxx.workers.dev/embed/player?p=evil&t=movie&id=940009'),
    env,
    ctx
  );
  assert.equal(wrapBad.status, 400);

  // Frontend ForceUpdateGate verification
  const appJsx = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.jsx'), 'utf8');
  assert.match(appJsx, /force-update-gate/);
  assert.match(appJsx, /installAppUpdateFetchGuard/);
  assert.match(appJsx, /isLegacyUpdateBlocked && activeTab !== 'download'/);
});

test('Server 1 optimizations sort external relay streams, resolve H5-first for movies, cache /resolve in relay, avoid 2160p auto-selection, and mount stream player without waiting on TMDB metadata', async () => {
  const { resolveMovieBoxForTmdb, resolveMovieBoxDirect } = await import('../shared/movieboxProvider.mjs');
  const sorted = await resolveMovieBoxForTmdb({
    mediaType: 'movie',
    id: '155',
    secrets: {
      TMDB_ACCESS_TOKEN: 'test-tok',
      MOVIEBOX_API_URL: 'https://relay.example',
    },
    tmdbFetch: async () => ({
      status: 200,
      text: JSON.stringify({ title: 'The Dark Knight', release_date: '2008-07-18' }),
    }),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          ok: true,
          sources: [
            { label: '720p', url: 'https://bcdnxw.hakunaymatata.com/v720.mp4', codec: 'h264' },
            { label: '480p', url: 'https://bcdnxw.hakunaymatata.com/v480.mp4', codec: 'h264' },
            { label: '2160p', url: 'https://bcdnxw.hakunaymatata.com/v2160.mp4', codec: 'h264' },
            { label: '360p', url: 'https://bcdnxw.hakunaymatata.com/v360.mp4', codec: 'h264' },
          ],
          subtitles: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
  });
  assert.deepEqual(
    sorted.sources.map((s) => s.label),
    ['2160p', '720p', '480p', '360p']
  );

  // Verify H5-first movie lookup skips Mobile BFF 406 delays and caches /resolve in relay/server.mjs
  const calledHosts = [];
  let h5SearchCalls = 0;
  const kvStore = new Map();
  const mockKv = {
    get: async (k) => kvStore.get(k) ?? null,
    put: async (k, v) => { kvStore.set(k, v); },
  };
  const relayH5MockFetch = async (url) => {
    const parsed = new URL(String(url));
    calledHosts.push(parsed.hostname);
    if (parsed.hostname === 'h5-api.aoneroom.com') {
      if (parsed.pathname.endsWith('/home')) {
        return new Response('{"code":0}', {
          status: 200,
          headers: { 'x-user': JSON.stringify({ token: 'h5-fast-tok' }) },
        });
      }
      if (parsed.pathname.endsWith('/media-player/get-domain')) {
        return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), { status: 200 });
      }
      if (parsed.pathname.endsWith('/subject/search')) {
        h5SearchCalls += 1;
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              items: [
                {
                  subjectId: '991122',
                  detailPath: 'tenet-991122',
                  title: 'Tenet',
                  subjectType: 1,
                  releaseDate: '2020-08-26',
                  hasResource: true,
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (parsed.pathname.endsWith('/subject/play')) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              streams: [
                { id: '1', resolutions: '720', url: 'https://bcdnxw.hakunaymatata.com/tenet-720.mp4', codecName: 'h264' },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    }
    return new Response('{}', { status: 404 });
  };

  const directMovie = await resolveMovieBoxDirect({
    titles: ['Tenet'],
    year: '2020',
    mediaType: 'movie',
    kvCache: mockKv,
    fetchImpl: relayH5MockFetch,
    proxyUrls: false,
  });
  assert.equal(directMovie.gateway, 'h5-api.aoneroom.com');
  assert.equal(directMovie.sources.length, 1);
  assert.ok(!calledHosts.includes('apig.inmoviebox.com'), 'H5-first movie lookup should not hit Mobile BFF first');
  assert.equal(kvStore.get('moviebox:h5-domain:v1'), 'https://mzfi.me');

  h5SearchCalls = 0;
  const relayServer = createRelayServer({ fetchImpl: relayH5MockFetch, region: 'singapore' });
  await new Promise((resolve) => relayServer.listen(0, '127.0.0.1', resolve));
  const relayBaseUrl = `http://127.0.0.1:${relayServer.address().port}`;
  try {
    const r1 = await fetch(`${relayBaseUrl}/resolve?title=Tenet&year=2020&mediaType=movie`);
    const r2 = await fetch(`${relayBaseUrl}/resolve?title=Tenet&year=2020&mediaType=movie`);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const j1 = await r1.json();
    const j2 = await r2.json();
    assert.equal(j1.sources.length, 1);
    assert.equal(j2.sources.length, 1);
    assert.equal(h5SearchCalls, 1, 'Second /resolve call should hit relay memory cache');
  } finally {
    await new Promise((resolve) => relayServer.close(resolve));
  }

  const videoPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'VideoPlayer.jsx'),
    'utf8'
  );
  assert.match(videoPlayerCode, /idxNon4k/);
  assert.match(videoPlayerCode, /isHighResInitial/);

  const trailerPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'TrailerPlayer.jsx'),
    'utf8'
  );
  assert.match(trailerPlayerCode, /streamData\?\.authorized &&\s*playbackMode === 'stream' &&\s*!streamLoading/);
  assert.match(trailerPlayerCode, /activeEmbedProvider\?\.mode === 'iframe'\s*&&\s*Boolean\(activeEmbedProvider\?\.supportsPlaybackEvents\)/);
  assert.match(trailerPlayerCode, /fixed inset-0 z-50 bg-\[#141414\] flex flex-col w-full h-\[100dvh\] overflow-hidden/);
  assert.doesNotMatch(trailerPlayerCode, /sm:max-h-\[94dvh\]|sm:rounded-2xl/);
});

test('Cinema Motion animations and original cinova-logo.png branding are wired across UI surfaces', () => {
  const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');
  const css = read('src', 'index.css');
  const hero = read('src', 'components', 'Hero.jsx');
  const cwRow = read('src', 'components', 'ContinueWatchingRow.jsx');
  const movieRow = read('src', 'components', 'MovieRow.jsx');
  const movieCard = read('src', 'components', 'MovieCard.jsx');
  const authModal = read('src', 'components', 'AuthModal.jsx');
  const downloadPage = read('src', 'components', 'DownloadAppPage.jsx');
  const appJsx = read('src', 'App.jsx');

  // Cinema Motion keyframes + reduced-motion coverage
  assert.match(css, /@keyframes cinovaHeroZoom/);
  assert.match(css, /@keyframes cinovaStaggerIn/);
  assert.match(css, /@keyframes cinovaProgressGrow/);
  assert.match(css, /@keyframes cinovaBarSlide/);
  assert.match(css, /prefers-reduced-motion:\s*reduce[\s\S]*\.animate-cinova-stagger/);

  // Animated Hero, Continue Watching, and Poster rows
  assert.match(hero, /cinova-hero-zoom/);
  assert.match(hero, /animate-cinova-stagger/);
  assert.match(cwRow, /animate-cinova-stagger/);
  assert.match(cwRow, /animate-cinova-progress/);
  assert.match(movieRow, /staggerIndex=\{idx\}/);
  assert.match(movieCard, /animate-cinova-stagger/);

  // Original /cinova-logo.png branding across AuthModal, Download mockup, and Force Update Gate
  assert.match(authModal, /<CinovaWordmark/);
  assert.doesNotMatch(downloadPage, /<span>CINOVA<\/span>/);
  assert.match(appJsx, /force-update-gate[\s\S]*src="\/cinova-logo\.png"/);
});

test('Firebase Web Crypto JWT verifier, D1 backup recovery codes, session revocation, and Account Security UI work end-to-end', async () => {
  const { verifyFirebaseIdToken, clearFirebaseJwksCache } = await import(
    '../shared/firebaseAuthVerifier.mjs'
  );
  const { createLocalD1Database } = await import('../server/sqliteD1.mjs');
  const { createApiHandler } = await import('../shared/apiHandlers.mjs');

  clearFirebaseJwksCache();
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const kid = 'test-key-1';
  const jwksPayload = { keys: [{ ...publicJwk, kid, alg: 'RS256', use: 'sig' }] };

  const toB64Url = (input) => {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
    return Buffer.from(bytes)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  };

  async function signTestJwt(payloadOverrides = {}, headerOverrides = {}) {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = { alg: 'RS256', typ: 'JWT', kid, ...headerOverrides };
    const payload = {
      iss: 'https://securetoken.google.com/cinova-test-proj',
      aud: 'cinova-test-proj',
      sub: 'fb-uid-123',
      email: 'alice@cinova.test',
      email_verified: true,
      name: 'Alice Firebase',
      picture: 'https://lh3.googleusercontent.com/a/alice-avatar=s96-c',
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
      firebase: { sign_in_provider: 'google.com' },
      ...payloadOverrides,
    };
    const signingInput = `${toB64Url(JSON.stringify(header))}.${toB64Url(JSON.stringify(payload))}`;
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      kp.privateKey,
      new TextEncoder().encode(signingInput)
    );
    return `${signingInput}.${toB64Url(sig)}`;
  }

  const jwksFetch = async () =>
    new Response(JSON.stringify(jwksPayload), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
    });

  const validJwt = await signTestJwt();
  const decoded = await verifyFirebaseIdToken(validJwt, {
    projectId: 'cinova-test-proj',
    fetchImpl: jwksFetch,
  });
  assert.equal(decoded.uid, 'fb-uid-123');
  assert.equal(decoded.email, 'alice@cinova.test');
  assert.equal(decoded.emailVerified, true);

  // Reject wrong audience, expired tokens, and tampered signatures
  await assert.rejects(
    verifyFirebaseIdToken(await signTestJwt({ aud: 'other-project' }), {
      projectId: 'cinova-test-proj',
      fetchImpl: jwksFetch,
    }),
    /audience/i
  );
  await assert.rejects(
    verifyFirebaseIdToken(await signTestJwt({ exp: Math.floor(Date.now() / 1000) - 60 }), {
      projectId: 'cinova-test-proj',
      fetchImpl: jwksFetch,
    }),
    /expired/i
  );
  const tamperedParts = validJwt.split('.');
  tamperedParts[1] = toB64Url(JSON.stringify({ iss: 'https://securetoken.google.com/cinova-test-proj', aud: 'cinova-test-proj', sub: 'attacker' }));
  await assert.rejects(
    verifyFirebaseIdToken(tamperedParts.join('.'), {
      projectId: 'cinova-test-proj',
      fetchImpl: jwksFetch,
    }),
    /signature/i
  );

  // Full D1 integration (0001_init.sql + 0002_firebase_account_security.sql)
  const db = createLocalD1Database(':memory:', path.resolve(process.cwd(), 'migrations'));
  const kvStore = new Map();
  const mockKv = {
    async get(k) {
      return kvStore.has(k) ? kvStore.get(k) : null;
    },
    async put(k, v) {
      kvStore.set(k, v);
    },
    async delete(k) {
      kvStore.delete(k);
    },
  };
  try {
    const handler = createApiHandler({
      db,
      kv: mockKv,
      secrets: {
        ENVIRONMENT: 'production',
        AUTH_SECRET: 'super-secure-32-character-secret-key',
        FIREBASE_PROJECT_ID: 'cinova-test-proj',
        FIREBASE_API_KEY: 'AIzaTestPublicBrowserKey',
        FIREBASE_AUTH_DOMAIN: 'cinova-test-proj.firebaseapp.com',
      },
      fetchImpl: jwksFetch,
    });

    const cfgRes = await handler(new Request('https://cinova.example/api/auth/config'));
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(cfgJson.firebase.enabled, true);
    assert.equal(cfgJson.firebase.projectId, 'cinova-test-proj');

    // Local signup creates 8 hashed backup recovery codes (never stored plaintext)
    const regRes = await handler(
      new Request('https://cinova.example/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'alice@cinova.test',
          password: 'InitialPassword123',
          displayName: 'Alice',
        }),
      })
    );
    assert.equal(regRes.status, 201);
    const regCookie = (regRes.headers.get('set-cookie') || '').split(';')[0];
    const regJson = await regRes.json();
    assert.equal(regJson.recoveryCodes.length, 8);
    assert.match(regJson.recoveryCodes[0], /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const storedCodes = await db.prepare('SELECT code_hash FROM user_recovery_codes WHERE user_id = ?').bind(regJson.user.id).all();
    assert.equal(storedCodes.results.length, 8);
    assert.ok(!storedCodes.results.some((r) => regJson.recoveryCodes.includes(r.code_hash)));

    // Verified Firebase token links seamlessly to existing D1 account instead of creating a duplicate
    const fbRes = await handler(
      new Request('https://cinova.example/api/auth/firebase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: validJwt }),
      })
    );
    assert.equal(fbRes.status, 200);
    const fbJson = await fbRes.json();
    assert.equal(fbJson.isNewAccount, false);
    assert.equal(fbJson.user.id, regJson.user.id);
    assert.equal(fbJson.user.emailVerified, true);
    assert.equal(
      fbJson.user.avatarUrl,
      'https://lh3.googleusercontent.com/a/alice-avatar=s96-c'
    );

    // Subsequent /api/auth/me must return the Google avatarUrl from the signed session cookie
    const fbCookie = (fbRes.headers.get('set-cookie') || '').split(';')[0];
    const fbMeRes = await handler(
      new Request('https://cinova.example/api/auth/me', {
        headers: { Cookie: fbCookie },
      })
    );
    const fbMeJson = await fbMeRes.json();
    assert.equal(
      fbMeJson.user.avatarUrl,
      'https://lh3.googleusercontent.com/a/alice-avatar=s96-c'
    );

    // Pre-account takeover defense: linking verified Firebase email to an unverified local
    // account must revoke prior session cookies, wipe the old password, and delete old recovery codes.
    const preLinkCookieRes = await handler(
      new Request('https://cinova.example/api/user/state', {
        headers: { Cookie: regCookie },
      })
    );
    assert.equal(preLinkCookieRes.status, 401, 'Pre-link cookie must be revoked on unverified email link');

    const oldPassLoginRes = await handler(
      new Request('https://cinova.example/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'alice@cinova.test',
          password: 'InitialPassword123',
        }),
      })
    );
    assert.equal(oldPassLoginRes.status, 401, 'Pre-link password must be wiped on unverified email link');

    const oldCodeResetRes = await handler(
      new Request('https://cinova.example/api/auth/recovery/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'alice@cinova.test',
          recoveryCode: regJson.recoveryCodes[0],
          newPassword: 'AttackerPassword456',
        }),
      })
    );
    assert.equal(oldCodeResetRes.status, 401, 'Pre-link recovery codes must be deleted on unverified email link');

    // Legitimate linked Firebase user (now with 0 codes remaining) can regenerate fresh recovery codes
    const regenRes = await handler(
      new Request('https://cinova.example/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: fbCookie },
        body: JSON.stringify({}),
      })
    );
    assert.equal(regenRes.status, 200);
    const regenJson = await regenRes.json();
    assert.equal(regenJson.recoveryCodes.length, 8);
    assert.notEqual(regenJson.recoveryCodes[0], regJson.recoveryCodes[0]);

    // Backup code reset rotates token_version and revokes old pre-reset session cookies
    const resetRes = await handler(
      new Request('https://cinova.example/api/auth/recovery/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'alice@cinova.test',
          recoveryCode: regenJson.recoveryCodes[0],
          newPassword: 'RecoveredPassword456',
        }),
      })
    );
    assert.equal(resetRes.status, 200);
    const postResetCookie = (resetRes.headers.get('set-cookie') || '').split(';')[0];

    const staleStateRes = await handler(
      new Request('https://cinova.example/api/user/state', {
        headers: { Cookie: fbCookie },
      })
    );
    assert.equal(staleStateRes.status, 401, 'Pre-reset cookie must be rejected after token_version bump');

    const freshStateRes = await handler(
      new Request('https://cinova.example/api/user/state', {
        headers: { Cookie: postResetCookie },
      })
    );
    assert.equal(freshStateRes.status, 200);

    // Used recovery code cannot be reused
    const reuseRes = await handler(
      new Request('https://cinova.example/api/auth/recovery/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: 'alice@cinova.test',
          recoveryCode: regenJson.recoveryCodes[0],
          newPassword: 'AnotherPassword789',
        }),
      })
    );
    assert.equal(reuseRes.status, 401);

    // Revoke other devices keeps active session valid and rejects older cookies
    const revokeRes = await handler(
      new Request('https://cinova.example/api/auth/sessions/revoke', {
        method: 'POST',
        headers: { Cookie: postResetCookie },
      })
    );
    assert.equal(revokeRes.status, 200);
    const revokedOldRes = await handler(
      new Request('https://cinova.example/api/user/state', {
        headers: { Cookie: postResetCookie },
      })
    );
    assert.equal(revokedOldRes.status, 401);

    // Chrome-to-CinovaApp single-use OAuth ticket handoff
    const badTicketRes = await handler(
      new Request('https://cinova.example/api/auth/app-ticket/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: 'not-hex' }),
      })
    );
    assert.equal(badTicketRes.status, 400);

    const ticketRes = await handler(
      new Request('https://cinova.example/api/auth/app-ticket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: validJwt }),
      })
    );
    assert.equal(ticketRes.status, 201);
    const ticketJson = await ticketRes.json();
    assert.match(ticketJson.ticket, /^[a-f0-9]{64}$/);
    assert.ok(kvStore.has(`auth:app-ticket:${ticketJson.ticket}`));

    const redeemRes = await handler(
      new Request('https://cinova.example/api/auth/app-ticket/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: ticketJson.ticket }),
      })
    );
    assert.equal(redeemRes.status, 200);
    const redeemCookie = (redeemRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(redeemCookie.startsWith('cinova_session='));
    const redeemJson = await redeemRes.json();
    assert.equal(redeemJson.user.id, regJson.user.id);
    assert.equal(
      redeemJson.user.avatarUrl,
      'https://lh3.googleusercontent.com/a/alice-avatar=s96-c'
    );
    assert.equal(kvStore.has(`auth:app-ticket:${ticketJson.ticket}`), false);

    // Single-use ticket cannot be redeemed twice
    const replayTicketRes = await handler(
      new Request('https://cinova.example/api/auth/app-ticket/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket: ticketJson.ticket }),
      })
    );
    assert.equal(replayTicketRes.status, 401);
  } finally {
    db.close();
  }

  // Client UI + Android WebView guard checks + same-origin redirect fallback
  const firebaseClientCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'services', 'firebaseClient.js'),
    'utf8'
  );
  assert.match(firebaseClientCode, /isEmbeddedAndroidWebView/);
  assert.match(firebaseClientCode, /sendPasswordResetEmail/);
  assert.match(firebaseClientCode, /sendEmailVerification/);
  assert.match(firebaseClientCode, /signInWithRedirect/);
  assert.match(firebaseClientCode, /getRedirectResult/);
  assert.match(firebaseClientCode, /authDomain = window\.location\.host/);

  const authModalCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'AuthModal.jsx'),
    'utf8'
  );
  assert.match(authModalCode, /Use Same-Tab Google Sign-In/);

  // Runtime test of setRuntimeFirebaseConfig under HTTPS window (guards against Assignment to constant variable bugs)
  const prevWin = globalThis.window;
  globalThis.window = {
    location: { protocol: 'https:', host: 'cinova.coderxx.workers.dev', hostname: 'cinova.coderxx.workers.dev' },
    innerWidth: 1280,
  };
  try {
    const fbClient = await import('../src/services/firebaseClient.js');
    fbClient.setRuntimeFirebaseConfig({
      apiKey: 'AIzaTestRuntimeKey',
      projectId: 'cinova-stream-auth',
      authDomain: 'cinova-stream-auth.firebaseapp.com',
      appId: '1:123:web:abc',
    });
    assert.equal(fbClient.isFirebaseAuthConfigured(), true);
    assert.equal(fbClient.isGoogleSignInSupported(), true);
    assert.equal(fbClient.getRuntimeFirebaseConfig().authDomain, 'cinova.coderxx.workers.dev');

    // CinovaApp v1.3.0 WebView uses native Chrome handoff instead of hiding Google Sign-In
    const openedUrls = [];
    globalThis.window.CinovaApp = {
      openInBrowser(url) {
        openedUrls.push(url);
        return true;
      },
    };
    assert.equal(fbClient.getGoogleSignInMode(), 'native_chrome_handoff');
    assert.equal(fbClient.isGoogleSignInSupported(), true);
    assert.equal(fbClient.launchAppGoogleSignInInChrome(), true);
    assert.deepEqual(openedUrls, ['https://cinova.coderxx.workers.dev/?app_google_login=1']);
    assert.equal(
      fbClient.buildAppReturnIntentUrl('abc123'),
      'intent://cinova.coderxx.workers.dev/?app_auth_ticket=abc123#Intent;scheme=https;package=com.cinova.app;end'
    );
  } finally {
    globalThis.window = prevWin;
  }

  const navbarCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'Navbar.jsx'),
    'utf8'
  );
  assert.match(navbarCode, /Account & Recovery/);
  assert.match(navbarCode, /user\?\.avatarUrl[\s\S]*referrerPolicy="no-referrer"/);

  const secModalCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'AccountSecurityModal.jsx'),
    'utf8'
  );
  assert.match(secModalCode, /Sign Out Others/);
  assert.match(secModalCode, /Generate 8 New Codes/);
});

test('MobileBottomNav renders floating pill navigation and auto-hides on scroll down / reveals on scroll up', async () => {
  const { resolveScrollNavVisibility } = await import('../src/utils/navScrollVisibility.js');

  // Near top stays visible
  assert.deepEqual(
    resolveScrollNavVisibility({ currentY: 20, lastY: 120, currentlyVisible: false }),
    { visible: true, nextLastY: 20 }
  );

  // Small scroll jitter within threshold does not toggle visibility
  assert.deepEqual(
    resolveScrollNavVisibility({ currentY: 105, lastY: 100, currentlyVisible: true }),
    { visible: true, nextLastY: 100 }
  );

  // Scrolling down past threshold hides nav bar
  assert.deepEqual(
    resolveScrollNavVisibility({ currentY: 140, lastY: 100, currentlyVisible: true }),
    { visible: false, nextLastY: 140 }
  );

  // Scrolling up reveals nav bar immediately once threshold is exceeded
  assert.deepEqual(
    resolveScrollNavVisibility({ currentY: 120, lastY: 140, currentlyVisible: false }),
    { visible: true, nextLastY: 120 }
  );

  const navCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'MobileBottomNav.jsx'),
    'utf8'
  );
  for (const label of ['Home', 'Movies', 'TV', 'Search', 'My List']) {
    assert.ok(navCode.includes(`label: '${label}'`), `MobileBottomNav must include ${label}`);
  }
  assert.match(navCode, /<LiquidGlass/);
  assert.match(navCode, /rounded-\[23px\]/);
  assert.match(navCode, /translate-y-\[140%\]/);
  const lgCss = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'styles', 'liquid-glass.css'),
    'utf8'
  );
  assert.match(lgCss, /backdrop-filter:\s*blur\(/);

  const appCode = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.jsx'), 'utf8');
  assert.match(appCode, /<MobileBottomNav/);
});

test('filterStrictlyUpcomingMovies excludes already-released titles and duplicates from Coming Soon', async () => {
  const { filterStrictlyUpcomingMovies } = await import('../src/services/tmdbService.js');
  const nowMs = Date.parse('2026-12-19T12:00:00Z');
  const items = [
    { id: 1, title: 'Already Out', releaseDate: '2026-12-18', popularity: 99 },
    { id: 2, title: 'Today Release', releaseDate: '2026-12-19', popularity: 88 },
    { id: 3, title: 'Missing Date', releaseDate: '', popularity: 77 },
    { id: 4, title: 'Future One', releaseDate: '2026-12-25', popularity: 50 },
    { id: 4, title: 'Future One Duplicate', releaseDate: '2026-12-25', popularity: 50 },
    { id: 5, title: 'Next Year Film', releaseDate: '2027-03-10', popularity: 60 },
  ];
  const filtered = filterStrictlyUpcomingMovies(items, nowMs);
  assert.deepEqual(
    filtered.map((m) => m.id),
    [4, 5]
  );
});

test('CINOVA redesign surfaces wire mobile category rail, segmented Home sections, Footer accordion FAQ, Profile menu, and Auth sheet', () => {
  const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

  const homeSectionsCode = read('src', 'components', 'HomeRedesignSections.jsx');
  assert.match(homeSectionsCode, /export function MobileCategoryRail/);
  assert.match(homeSectionsCode, /export function SegmentedTabToggle/);
  assert.match(homeSectionsCode, /export function TopRatedRankedSection/);
  assert.match(homeSectionsCode, /export function GenreChipExplorer/);

  const navbarCode = read('src', 'components', 'Navbar.jsx');
  assert.match(navbarCode, /Watch provider region/);
  assert.match(navbarCode, /Autoplay next episode/);
  assert.match(navbarCode, /Sign In \/ Sync Account/);

  const authCode = read('src', 'components', 'AuthModal.jsx');
  assert.match(authCode, /Welcome back/);
  assert.match(authCode, /Continue as guest/);
  assert.match(authCode, /Show password/);

  const footerCode = read('src', 'components', 'Footer.jsx');
  assert.match(footerCode, /Get the CINOVA app/);
  assert.match(footerCode, /aria-expanded=\{isOpen\}/);
  assert.match(footerCode, /--font-serif-editorial/);

  const appCode = read('src', 'App.jsx');
  assert.match(appCode, /<MobileCategoryRail/);
  assert.match(appCode, /<TopRatedRankedSection/);
  assert.match(appCode, /<GenreChipExplorer/);

  const heroCode = read('src', 'components', 'Hero.jsx');
  assert.match(heroCode, /sm:h-\[82vh\]/);
  assert.match(heroCode, /whitespace-nowrap/);
  assert.match(homeSectionsCode, /xl:grid-cols-3/);
});

test('TMDB JSON/image proxies retry transient upstream errors cleanly and MovieCard/Hero never trap cached posters invisible', async () => {
  const { buildTmdbImageTarget, createApiHandler } = await import('../shared/apiHandlers.mjs');
  assert.equal(
    buildTmdbImageTarget('/api/tmdb-image/w342/Poster1.JPG')?.targetUrl,
    'https://image.tmdb.org/t/p/w342/Poster1.JPG'
  );

  let jsonAttempts = 0;
  let imgAttempts = 0;
  const handler = createApiHandler({
    secrets: {
      ENVIRONMENT: 'production',
      TMDB_ACCESS_TOKEN: 'test-token',
    },
    tmdbFetch: async () => {
      jsonAttempts += 1;
      if (jsonAttempts === 1) {
        return { status: 503, headers: {}, text: '{"status_message":"Upstream busy"}' };
      }
      return { status: 200, headers: {}, text: JSON.stringify({ page: 1, results: [{ id: 10 }] }) };
    },
    fetchImpl: async (url) => {
      if (String(url).includes('image.tmdb.org')) {
        imgAttempts += 1;
        if (imgAttempts === 1) {
          return new Response('bad gateway', { status: 502 });
        }
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  });

  const apiRes = await handler(new Request('https://cinova.example/api/tmdb/movie/popular?page=777'));
  assert.equal(apiRes.status, 200);
  assert.equal(jsonAttempts, 2);

  const imgRes = await handler(new Request('https://cinova.example/api/tmdb-image/w342/RetryPoster.jpg'));
  assert.equal(imgRes.status, 200);
  assert.equal(imgAttempts, 2);

  const movieCardCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'MovieCard.jsx'),
    'utf8'
  );
  assert.match(movieCardCode, /el\.complete && el\.naturalWidth > 0/);
  assert.match(movieCardCode, /staggerIndex < 6 \? 'eager' : 'lazy'/);
  assert.ok(!movieCardCode.includes("imgLoaded ? 'opacity-100' : 'opacity-0'"));

  const heroCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'Hero.jsx'),
    'utf8'
  );
  assert.match(heroCode, /el\.complete && el\.naturalWidth > 0/);
});

test('Server 1 MovieBox audio language dubs and tap-to-reveal VideoPlayer controls work cleanly', async () => {
  const { normalizeMovieBoxDubs, resolveMovieBoxDirect } = await import(
    '../shared/movieboxProvider.mjs'
  );

  // normalizeMovieBoxDubs filters out type:1 hardcoded-sub entries, deduplicates, validates IDs/paths, and puts original first
  const dubs = normalizeMovieBoxDubs([
    { subjectId: '111', detailPath: 'inc-hi-1', lanCode: 'hi', lanName: 'Hindi dub', type: 0, original: false },
    { subjectId: '222', detailPath: 'inc-ar-sub', lanCode: 'ar', lanName: 'Arabic sub', type: 1, original: false },
    { subjectId: '333', detailPath: 'inc-en-1', lanCode: 'en', lanName: 'Original Audio', type: 0, original: true },
    { subjectId: '111', detailPath: 'inc-hi-dup', lanCode: 'hi', lanName: 'Hindi dub', type: 0, original: false },
    { subjectId: 'bad-id', detailPath: 'inc-bad', lanCode: 'fr', lanName: 'French dub', type: 0, original: false },
    { subjectId: '444', detailPath: '../escape', lanCode: 'ta', lanName: 'Tamil dub', type: 0, original: false },
    { subjectId: '555', detailPath: 'inc-esla', lanCode: 'esla', lanName: 'esla dub', type: 0, original: false },
  ]);
  assert.deepEqual(
    dubs.map((d) => ({ id: d.subjectId, label: d.label, original: d.original })),
    [
      { id: '333', label: 'Original (English)', original: true },
      { id: '111', label: 'Hindi', original: false },
      { id: '555', label: 'Spanish (LatAm)', original: false },
    ]
  );

  // Explicit subjectId + detailPath resolves via 1-hop H5 /subject/play without running /subject/search
  const calledEndpoints = [];
  const fakeFetch = async (rawUrl) => {
    const u = new URL(rawUrl);
    calledEndpoints.push(u.pathname);
    if (u.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ data: { url: 'https://mzfi.me' } }), {
        status: 200,
        headers: { 'x-user': JSON.stringify({ token: 'tok-test' }) },
      });
    }
    if (u.pathname.endsWith('/subject/play')) {
      return new Response(
        JSON.stringify({
          data: {
            streams: [
              { id: 's1', format: 'MP4', resolutions: '720', codecName: 'h264', url: 'https://bcdnxw.hakunaymatata.com/test/movie-hi.mp4', duration: 3600 },
            ],
          },
        }),
        { status: 200 }
      );
    }
    if (u.pathname.endsWith('/detail')) {
      return new Response(
        JSON.stringify({
          data: {
            subject: {
              dubs: [
                { subjectId: '6391474290696802080', detailPath: 'inception-en', lanCode: 'en', lanName: 'Original Audio', type: 0, original: true },
                { subjectId: '977486567826752424', detailPath: 'inception-hi', lanCode: 'hi', lanName: 'Hindi dub', type: 0, original: false },
                { subjectId: '3053885418996466528', detailPath: 'inception-ar-sub', lanCode: 'ar', lanName: 'Arabic sub', type: 1, original: false },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }
    if (u.pathname.endsWith('/subject/caption')) {
      return new Response(JSON.stringify({ data: { captions: [] } }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const dubResult = await resolveMovieBoxDirect({
    titles: ['Inception'],
    year: '2010',
    mediaType: 'movie',
    subjectId: '977486567826752424',
    detailPath: 'inception-hi',
    fetchImpl: fakeFetch,
    proxyUrls: true,
  });
  assert.ok(!calledEndpoints.some((p) => p.endsWith('/subject/search')), 'Should skip /subject/search when subjectId + detailPath are given');
  assert.equal(dubResult.subjectId, '977486567826752424');
  assert.equal(dubResult.detailPath, 'inception-hi');
  assert.equal(dubResult.dubs.length, 2);
  assert.equal(dubResult.dubs[0].label, 'Original (English)');
  assert.equal(dubResult.dubs[1].label, 'Hindi');

  // API handler rejects invalid subjectId / detailPath query parameters
  const { createApiHandler } = await import('../shared/apiHandlers.mjs');
  const apiHandler = createApiHandler({
    secrets: { MOVIEBOX_ENABLED: 'true', VITE_TMDB_API_KEY: 'test-key' },
    fetchImpl: async () => new Response('{}', { status: 200 }),
  });
  const badSidRes = await apiHandler(new Request('https://cinova.example/api/streams/movie/27205?subjectId=abc'));
  assert.equal(badSidRes.status, 400);
  const badDpRes = await apiHandler(new Request('https://cinova.example/api/streams/movie/27205?detailPath=../evil'));
  assert.equal(badDpRes.status, 400);

  // VideoPlayer source checks: no eager container onTouchStart race, tap reveals controls, audio selector in overlay & utility bar
  const videoPlayerCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'VideoPlayer.jsx'),
    'utf8'
  );
  assert.ok(!videoPlayerCode.includes('onTouchStart={scheduleHideControls}'));
  assert.match(videoPlayerCode, /wasControlsHiddenOnDownRef/);
  assert.match(videoPlayerCode, /controlsInteractingRef/);
  assert.match(videoPlayerCode, /aria-label="Audio language"/);
  assert.match(videoPlayerCode, /audioDubs\.length > 1/);
  assert.match(videoPlayerCode, /onSelectAudioDub/);
  assert.match(videoPlayerCode, /z-20 m-auto w-\[72px\] h-\[72px\]/);
  assert.match(videoPlayerCode, /effectiveFullscreen \? 'block' : 'hidden sm:block'/);
  assert.match(videoPlayerCode, /whitespace-nowrap shrink-0/);
});
