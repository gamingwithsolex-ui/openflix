import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractH5PlayHeadersFromBundle,
  resolveMovieBoxDirect,
  resolveMovieBoxForTmdb,
} from '../shared/movieboxProvider.mjs';
import { createRelayServer } from '../relay/server.mjs';

test('resolveMovieBoxDirect uses dynamic playerOrigin host (not hardcoded moviebox.ph) for H5 search and play', async () => {
  const seen = [];
  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    seen.push({
      path: parsed.pathname,
      hostParam: parsed.searchParams.get('host'),
      origin: init.headers?.Origin || init.headers?.origin || '',
      referer: init.headers?.Referer || init.headers?.referer || '',
    });

    if (parsed.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-user': JSON.stringify({ token: 'tok-dynamic-host' }),
        },
      });
    }

    if (parsed.pathname.endsWith('/subject/search')) {
      // Simulate moviebox.ph returning stripped catalog while mzfi.me returns full catalog
      const items =
        parsed.searchParams.get('host') === 'mzfi.me'
          ? [
              {
                subjectId: '7976741359531216672',
                detailPath: 'the-matrix-WVUBuQIyfv9',
                title: 'The Matrix',
                releaseDate: '1999-03-31',
                subjectType: 1,
                hasResource: true,
              },
            ]
          : [];
      return new Response(JSON.stringify({ code: 0, data: { items } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (parsed.pathname.endsWith('/subject/play')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            streams: [
              {
                id: 's1',
                resolutions: '1080',
                format: 'MP4',
                codecName: 'h264',
                url: 'https://bcdnxw.hakunaymatata.com/resource/matrix1080.mp4?sign=ok&t=1',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (parsed.pathname.endsWith('/subject/caption')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            captions: [
              { lan: 'ar', lanName: 'Arabic', url: 'https://cacdn.hakunaymatata.com/sub/ar.srt' },
              { lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/sub/en.srt' },
              { lan: 'fr', lanName: 'French', url: 'https://cacdn.hakunaymatata.com/sub/fr.srt' },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ code: 0, data: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await resolveMovieBoxDirect({
    titles: ['The Matrix'],
    year: '1999',
    mediaType: 'movie',
    fetchImpl: mockFetch,
    proxyUrls: true,
  });

  assert.equal(result.sources.length, 1);
  assert.equal(result.subjectId, '7976741359531216672');
  assert.deepEqual(
    result.subtitles.map((s) => s.lang),
    ['en', 'ar', 'fr']
  );

  const searchCall = seen.find((s) => s.path.endsWith('/subject/search'));
  assert.ok(searchCall, 'Expected H5 /subject/search call');
  assert.equal(searchCall.hostParam, 'mzfi.me');
  assert.equal(searchCall.origin, 'https://mzfi.me');
  assert.equal(searchCall.referer, 'https://mzfi.me/');
});

test('resolveMovieBoxDirect uses /subject/download streams + inline captions when /subject/play returns 23s notice clip', async () => {
  const calledPaths = [];
  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    calledPaths.push(parsed.pathname);

    if (parsed.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-user': JSON.stringify({ token: 'tok-dl-test' }),
        },
      });
    }

    if (parsed.pathname.endsWith('/subject/search')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            items: [
              {
                subjectId: '1319930206253107928',
                detailPath: 'avengers-doomsday-SNBeotfivz1',
                title: 'Avengers: Doomsday',
                releaseDate: '2026-12-18',
                subjectType: 1,
                hasResource: true,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (parsed.pathname.endsWith('/subject/download')) {
      const fetcUrl = init?.headers?.['x-fetc-url'] || init?.headers?.['X-Fetc-Url'];
      const fetchThief = init?.headers?.['x-fetch-thief'] || init?.headers?.['X-Fetch-Thief'];
      const fetchThief1 = init?.headers?.['x-fetch-thief1'] || init?.headers?.['X-Fetch-Thief1'];
      const noRisk = init?.headers?.['X-No-High-Risk-Restrict'] || init?.headers?.['x-no-high-risk-restrict'];
      assert.equal(fetcUrl, 'h5sec\u00A0', 'Must preserve trailing NBSP on x-fetc-url');
      assert.equal(fetchThief, 'everyday\u00A0', 'Must preserve trailing NBSP on x-fetch-thief');
      assert.equal(fetchThief1, 'everyday1\u00A0', 'Must preserve trailing NBSP on x-fetch-thief1');
      assert.equal(noRisk, '0', 'Must send X-No-High-Risk-Restrict: 0');
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            downloads: [
              {
                id: 'dl720',
                format: 'MP4',
                resolution: 720,
                codecName: 'h264',
                duration: 8536,
                url: 'https://bcdnw.hakunaymatata.com/resource/doomsday720.mp4?sign=ok&t=1',
              },
              {
                id: 'dl360',
                format: 'MP4',
                resolution: 360,
                codecName: 'h264',
                duration: 8536,
                url: 'https://bcdnw.hakunaymatata.com/bt/doomsday360.mp4?sign=ok&t=1',
              },
            ],
            captions: [
              { lan: 'ar', lanName: 'Arabic', url: 'https://cacdn.hakunaymatata.com/sub/ar.srt' },
              { lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/sub/en.srt' },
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
              {
                id: '1',
                format: 'MP4',
                resolutions: '',
                duration: 23,
                codecName: 'h264',
                url: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4',
              },
            ],
            freeNum: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ code: 0, data: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await resolveMovieBoxDirect({
    titles: ['Avengers: Doomsday'],
    year: '2026',
    mediaType: 'movie',
    fetchImpl: mockFetch,
    proxyUrls: true,
  });

  assert.deepEqual(
    result.sources.map((s) => s.label),
    ['720p', '360p']
  );
  assert.deepEqual(
    result.subtitles.map((s) => s.lang),
    ['en', 'ar']
  );
  assert.ok(!calledPaths.some((p) => p.endsWith('/subject/caption')), 'Should reuse inline /subject/download captions');
  assert.ok(calledPaths.some((p) => p.endsWith('/subject/play')), 'Should try /subject/play?seep=all first');
  assert.ok(calledPaths.indexOf('/wefeed-h5api-bff/subject/play') < calledPaths.indexOf('/wefeed-h5api-bff/subject/download'));
});

test('resolveMovieBoxDirect sends seep=all on /subject/play and returns full streams without hitting /subject/download', async () => {
  const called = [];
  const mockFetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    called.push({ path: parsed.pathname, seep: parsed.searchParams.get('seep'), headers: init.headers || {} });
    if (parsed.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'x-user': JSON.stringify({ token: 'tok-seep' }) },
      });
    }
    if (parsed.pathname.endsWith('/subject/search')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            items: [{ subjectId: '7976741359531216672', detailPath: 'the-matrix-WVUBuQIyfv9', title: 'The Matrix', releaseDate: '1999-03-31', subjectType: 1, hasResource: true }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (parsed.pathname.endsWith('/subject/play')) {
      const ok =
        parsed.searchParams.get('seep') === 'all' &&
        init.headers?.['x-fetch-thief1'] === 'everyday1\u00A0';
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            streams: ok
              ? [{ id: 's1080', format: 'MP4', resolutions: '1080', codecName: 'h264', duration: 8180, url: 'https://bcdnxw.hakunaymatata.com/resource/matrix1080.mp4' }]
              : [{ id: '1', format: 'MP4', resolutions: '', codecName: 'h264', duration: 23, url: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ code: 0, data: { captions: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const result = await resolveMovieBoxDirect({
    titles: ['The Matrix'],
    year: '1999',
    mediaType: 'movie',
    fetchImpl: mockFetch,
    proxyUrls: true,
  });
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].label, '1080p');
  assert.equal(called.some((c) => c.path.endsWith('/subject/download')), false);
});

test('relay /probe?deep=1 checks real stream resolution and MP4 ftyp header without leaking upstream URLs', async () => {
  const makeFetch = (mediaBytes, { returnStreams = true } = {}) => async (rawUrl) => {
    const u = new URL(String(rawUrl));
    if (u.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'x-user': JSON.stringify({ token: 'tok-probe' }) },
      });
    }
    if (u.pathname.endsWith('/subject/search')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            items: [
              {
                subjectId: '7976741359531216672',
                detailPath: 'the-matrix-WVUBuQIyfv9',
                title: 'The Matrix',
                releaseDate: '1999-03-31',
                subjectType: 1,
                hasResource: true,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.pathname.endsWith('/subject/download')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            downloads: returnStreams
              ? [
                  {
                    id: 'm1',
                    format: 'MP4',
                    resolution: 720,
                    codecName: 'h264',
                    duration: 8178,
                    url: 'https://bcdnw.hakunaymatata.com/resource/matrix-secret-sig.mp4?sign=xyz',
                  },
                ]
              : [],
            captions: [{ lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/sub/en.srt' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.hostname === 'bcdnw.hakunaymatata.com') {
      return new Response(mediaBytes, {
        status: 206,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Range': 'bytes 0-15/123456',
        },
      });
    }
    return new Response(JSON.stringify({ code: 0, data: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // Passing deep probe: valid MP4 ftyp header
  const ftyp = new Uint8Array([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0]);
  const okServer = createRelayServer({ fetchImpl: makeFetch(ftyp), region: 'singapore' });
  await new Promise((r) => okServer.listen(0, '127.0.0.1', r));
  try {
    const port = okServer.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/probe?deep=1`);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.ok(!bodyText.includes('matrix-secret-sig'), 'Must not leak signed upstream URL');
    const json = JSON.parse(bodyText);
    assert.equal(json.ok, true);
    assert.equal(json.playback.ok, true);
    assert.equal(json.playback.hasValidHeader, true);
    assert.equal(json.playback.mediaStatus, 206);
    assert.equal(json.playback.sourcesCount, 1);
    assert.equal(json.playback.subtitlesCount, 1);
  } finally {
    await new Promise((r) => okServer.close(r));
  }

  // Failing deep probe: search works (200) but stream resolution is empty -> must return 502
  const failServer = createRelayServer({ fetchImpl: makeFetch(ftyp, { returnStreams: false }), region: 'singapore' });
  await new Promise((r) => failServer.listen(0, '127.0.0.1', r));
  try {
    const port = failServer.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/probe?deep=1`);
    assert.equal(res.status, 502);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.equal(json.playback.ok, false);
    assert.equal(json.playback.sourcesCount, 0);
  } finally {
    await new Promise((r) => failServer.close(r));
  }
});

test('extractH5PlayHeadersFromBundle parses rotated MovieBox headers safely and ignores invalid input', () => {
  const currentSample =
    'const xS={"x-fetc-url":"h5sec\\xA0","x-fetch-thief":"everyday\\xA0"};if(r==="/wefeed-h5api-bff/subject/play")for(const[o,s]of Object.entries(xS))n.set(o,s);Ld="X-No-High-Risk-Restrict",MS="0"';
  assert.deepEqual(extractH5PlayHeadersFromBundle(currentSample), {
    'x-fetc-url': 'h5sec\u00A0',
    'x-fetch-thief': 'everyday\u00A0',
    'X-No-High-Risk-Restrict': '0',
  });

  const rotatedSample =
    'const zQ={"x-next-gate":"alpha\\u00A0","x-check-v2":"beta\\xA0","cookie":"blocked"};if(r==="/wefeed-h5api-bff/subject/play")for(const[o,s]of Object.entries(zQ))n.set(o,s);Ld="X-No-High-Risk-Restrict",MS="1"';
  assert.deepEqual(extractH5PlayHeadersFromBundle(rotatedSample), {
    'x-next-gate': 'alpha\u00A0',
    'x-check-v2': 'beta\u00A0',
    'X-No-High-Risk-Restrict': '1',
  });

  const spreadTernarySample =
    'const Ng={"x-fetc-url":"h5sec\\xA0","x-fetch-thief":"everyday\\xA0"},DS={...Ng,"x-fetch-thief1":"everyday1\\xA0"},La=(e,t={})=>{const o=r==="/wefeed-h5api-bff/subject/play"||r==="/wefeed-h5api-bff/subject/play/v2";if(o||r==="/wefeed-h5api-bff/detail"){const s=o?DS:Ng;for(const[i,a]of Object.entries(s))n.set(i,a)}},Ld="X-No-High-Risk-Restrict",FS="0"';
  assert.deepEqual(extractH5PlayHeadersFromBundle(spreadTernarySample), {
    'x-fetc-url': 'h5sec\u00A0',
    'x-fetch-thief': 'everyday\u00A0',
    'x-fetch-thief1': 'everyday1\u00A0',
    'X-No-High-Risk-Restrict': '0',
  });

  assert.equal(extractH5PlayHeadersFromBundle('not a bundle'), null);
  assert.equal(extractH5PlayHeadersFromBundle(''), null);
});

test('resolveMovieBoxDirect auto-refreshes rotated H5 play headers from allowlisted bundle and caches them', async () => {
  const store = new Map();
  const memoryCache = {
    get: (k) => store.get(k) || null,
    set: (k, v) => store.set(k, v),
  };

  let htmlFetches = 0;
  let bundleFetches = 0;
  let blockedBundleFetches = 0;
  const mockFetch = async (rawUrl, init = {}) => {
    const u = new URL(String(rawUrl));
    if (u.hostname === 'evil.example') {
      blockedBundleFetches += 1;
      return new Response('', { status: 500 });
    }
    if (u.pathname.endsWith('/media-player/get-domain')) {
      return new Response(JSON.stringify({ code: 0, data: 'https://mzfi.me/' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'x-user': JSON.stringify({ token: 'tok-auto' }) },
      });
    }
    if (u.pathname.endsWith('/subject/search')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            items: [
              {
                subjectId: '7976741359531216672',
                detailPath: 'the-matrix-WVUBuQIyfv9',
                title: 'The Matrix',
                releaseDate: '1999-03-31',
                subjectType: 1,
                hasResource: true,
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.hostname === 'mzfi.me' && u.pathname.startsWith('/spa/videoPlayPage/')) {
      htmlFetches += 1;
      return new Response(
        '<script src="https://evil.example/spa/videoPlayPage/assets/index.bad.js"></script>' +
          '<script src="https://h5-static.aoneroom.com/spa/videoPlayPage/assets/index.new999.js"></script>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (u.hostname === 'h5-static.aoneroom.com' && u.pathname === '/spa/videoPlayPage/assets/index.new999.js') {
      bundleFetches += 1;
      return new Response(
        'const nH={"x-new-lock":"fresh\\xA0","x-new-key":"auto\\xA0"};if(r==="/wefeed-h5api-bff/subject/play")for(const[o,s]of Object.entries(nH))n.set(o,s);Ld="X-No-High-Risk-Restrict",MS="0"',
        { status: 200, headers: { 'Content-Type': 'application/javascript' } }
      );
    }
    if (u.pathname.endsWith('/subject/download') || u.pathname.endsWith('/subject/play')) {
      const hasRotated = init?.headers?.['x-new-lock'] === 'fresh\u00A0' && init?.headers?.['x-new-key'] === 'auto\u00A0';
      if (!hasRotated) {
        return new Response(
          JSON.stringify({
            code: 0,
            data: {
              downloads: [{ id: '1', format: 'MP4', resolution: 0, duration: 23, url: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4' }],
              streams: [{ id: '1', format: 'MP4', resolutions: '', duration: 23, url: 'https://macdn.aoneroom.com/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4' }],
              freeNum: 0,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            downloads: [
              { id: 'real1', format: 'MP4', resolution: 720, codecName: 'h264', duration: 8180, url: 'https://bcdnw.hakunaymatata.com/resource/matrix-720.mp4' },
            ],
            captions: [{ lan: 'en', lanName: 'English', url: 'https://cacdn.hakunaymatata.com/sub/en.srt' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ code: 0, data: {} }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // First call: stale headers -> trap -> auto-discovers rotated headers -> succeeds!
  const first = await resolveMovieBoxDirect({
    titles: ['The Matrix'],
    year: '1999',
    mediaType: 'movie',
    memoryCache,
    fetchImpl: mockFetch,
    proxyUrls: true,
  });
  assert.equal(first.sources.length, 1);
  assert.equal(first.subtitles[0]?.lang, 'en');
  assert.equal(htmlFetches, 1);
  assert.equal(bundleFetches, 1);
  assert.equal(blockedBundleFetches, 0, 'Must never fetch non-allowlisted bundle hosts');

  // Second call: reuses cached rotated headers -> succeeds on first hop with zero extra bundle fetches!
  const second = await resolveMovieBoxDirect({
    titles: ['The Matrix'],
    year: '1999',
    mediaType: 'movie',
    memoryCache,
    fetchImpl: mockFetch,
    proxyUrls: true,
  });
  assert.equal(second.sources.length, 1);
  assert.equal(htmlFetches, 1);
  assert.equal(bundleFetches, 1);
});

test('resolveMovieBoxForTmdb retries once on transient Render 502 HTML response', async () => {
  let relayAttempts = 0;
  const mockFetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/resolve') {
      relayAttempts += 1;
      if (relayAttempts === 1) {
        return new Response('<!DOCTYPE html><title>502</title>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          subjectId: '7976741359531216672',
          referer: 'https://mzfi.me/',
          sources: [
            {
              label: '1080p',
              url: 'https://bcdnxw.hakunaymatata.com/resource/matrix1080.mp4?sign=ok&t=1',
              type: 'video/mp4',
              codec: 'h264',
            },
          ],
          subtitles: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 404 });
  };

  const result = await resolveMovieBoxForTmdb({
    mediaType: 'movie',
    id: 603,
    tmdbFetch: async () => ({
      status: 200,
      text: JSON.stringify({ title: 'The Matrix', release_date: '1999-03-31' }),
    }),
    secrets: {
      TMDB_ACCESS_TOKEN: 'dummy',
      MOVIEBOX_API_URL: 'https://relay.example.com',
    },
    fetchImpl: mockFetch,
  });

  assert.equal(relayAttempts, 2);
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].label, '1080p');
});
