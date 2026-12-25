import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMovieBoxDirect } from '../shared/movieboxProvider.mjs';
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
      const noRisk = init?.headers?.['X-No-High-Risk-Restrict'] || init?.headers?.['x-no-high-risk-restrict'];
      assert.equal(fetcUrl, 'h5sec\u00A0', 'Must preserve trailing NBSP on x-fetc-url');
      assert.equal(fetchThief, 'everyday\u00A0', 'Must preserve trailing NBSP on x-fetch-thief');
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
  assert.ok(!calledPaths.some((p) => p.endsWith('/subject/play')), 'Should not need /subject/play when /subject/download succeeds');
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
