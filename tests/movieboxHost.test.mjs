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

  const searchCall = seen.find((s) => s.path.endsWith('/subject/search'));
  assert.ok(searchCall, 'Expected H5 /subject/search call');
  assert.equal(searchCall.hostParam, 'mzfi.me');
  assert.equal(searchCall.origin, 'https://mzfi.me');
  assert.equal(searchCall.referer, 'https://mzfi.me/');
});
