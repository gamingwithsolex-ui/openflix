import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMovieBoxDirect } from '../shared/movieboxProvider.mjs';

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
  const mockFetch = async (url) => {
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
