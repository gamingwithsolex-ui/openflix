import { LATEST_ANDROID_APP_VERSION } from './appUpdatePolicy.mjs';

export const SITE_URL = 'https://cinova.coderxx.workers.dev';
export const DEFAULT_OG_IMAGE = `${SITE_URL}/cinova-logo.png`;

export const TAB_TO_PATH = {
  home: '/',
  movies: '/movies',
  tv: '/tv',
  kdrama: '/kdrama',
  anime: '/anime',
  trending: '/trending',
  search: '/search',
  mylist: '/watchlist',
  history: '/history',
  download: '/download',
};

export const PATH_TO_TAB = {
  '/': 'home',
  '/movies': 'movies',
  '/tv': 'tv',
  '/kdrama': 'kdrama',
  '/anime': 'anime',
  '/trending': 'trending',
  '/search': 'search',
  '/watchlist': 'mylist',
  '/mylist': 'mylist',
  '/history': 'history',
  '/download': 'download',
  '/download-app': 'download',
  '/download app': 'download',
};

export const ROUTE_META = {
  home: {
    name: 'Home',
    title: 'CINOVA — Stream Movies, TV Series, K-Drama & Anime',
    description:
      'Explore trending movies, TV shows, K-Dramas, and anime on CINOVA with official trailers, cast profiles, watchlists, Continue Watching, and smart search.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'CINOVA — Movies, TV Series, K-Drama & Anime Discovery',
    summary:
      'CINOVA is a fast, modern entertainment discovery web app where you can browse trending movies, top-rated TV series, Korean dramas, and anime, watch official trailers, check cast credits, and track playback across your personal watchlist.',
  },
  movies: {
    name: 'Movies',
    title: 'Movies — Trending, Top Rated & Now Playing | CINOVA',
    description:
      'Browse trending, now playing, upcoming, action, sci-fi, and thriller movies with ratings, cast credits, trailers, and watch progress on CINOVA.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Discover Movies on CINOVA',
    summary:
      'Explore popular releases, top-rated cinema, sci-fi blockbusters, thrillers, and upcoming films curated dynamically from TMDB metadata.',
  },
  tv: {
    name: 'TV Shows',
    title: 'TV Shows — Popular & Top Rated Series | CINOVA',
    description:
      'Discover popular and top-rated TV series with full season and episode guides, automatic next-episode progression, and watch tracking on CINOVA.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Discover TV Shows & Episode Guides on CINOVA',
    summary:
      'Browse trending series, explore every season and episode synopsis, track watched episodes, and resume playback seamlessly.',
  },
  kdrama: {
    name: 'K-Drama',
    title: 'K-Drama — Trending Korean Series & Films | CINOVA',
    description:
      'Explore trending Korean dramas, romance series, mystery thrillers, and acclaimed Korean films with episode tracking and trailers on CINOVA.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Trending K-Drama & Korean Cinema on CINOVA',
    summary:
      'Find top-rated Korean dramas, romance favorites, gripping thrillers, and Korean feature films organized by genre and popularity.',
  },
  anime: {
    name: 'Anime',
    title: 'Anime — Trending Series & Animated Movies | CINOVA',
    description:
      'Discover trending anime series, sci-fi action shows, and acclaimed Japanese animated movies with season navigation on CINOVA.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Trending Anime Series & Films on CINOVA',
    summary:
      'Browse top-rated anime series, shonen action adventures, animated movies, and complete season episode lists on CINOVA.',
  },
  trending: {
    name: 'Trending',
    title: 'Trending Movies & TV Shows This Week | CINOVA',
    description:
      'See the Top 10 trending movies and TV series worldwide right now, updated daily with trailers and watch options on CINOVA.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Trending Now on CINOVA',
    summary:
      'Track what is trending globally across films and television this week with real-time TMDB popularity rankings.',
  },
  search: {
    name: 'Smart Search',
    title: 'Smart Search — Movies, TV Shows, Actors & Genres | CINOVA',
    description:
      'Search movies, TV series, actors, directors, and genres with typo-tolerant closest-match suggestions on CINOVA.',
    robots: 'index, follow',
    heading: 'Smart Entertainment Search on CINOVA',
    summary:
      'Instantly search across movies, TV shows, actors, directors, and genres with intelligent fuzzy matching and genre discovery.',
  },
  mylist: {
    name: 'My Watchlist',
    title: 'My Watchlist | CINOVA',
    description: 'Manage your saved movies and TV shows in your personal CINOVA Watchlist.',
    robots: 'noindex, nofollow',
    heading: 'My CINOVA Watchlist',
    summary: 'Save movies and TV shows to watch later across desktop and mobile devices.',
  },
  history: {
    name: 'Watch History',
    title: 'Watch History | CINOVA',
    description: 'View and manage your recently watched movies and episodes on CINOVA.',
    robots: 'noindex, nofollow',
    heading: 'Recently Watched History on CINOVA',
    summary: 'Review previously watched movies and individual TV episodes with timestamp progress.',
  },
  download: {
    name: 'Download App',
    title: 'Download CINOVA Android App (APK) — Built by amaljoe | CINOVA',
    description:
      'Download the official CINOVA Android APK directly. Experience HD streaming, 3-server failover, landscape cinema fullscreen, Ad-Shield, and cloud Watchlist sync — built by amaljoe.',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
    heading: 'Download CINOVA for Android',
    summary:
      'Get the official featherweight CINOVA Android APK with full feature parity, custom landscape video fullscreen, built-in Ad-Shield, and cross-device D1 Watchlist sync.',
  },
};

export const FAQ_ITEMS = [
  {
    question: 'What is CINOVA?',
    answer:
      'CINOVA (cinova.coderxx.workers.dev) is a fast, responsive web platform for discovering trending movies, TV shows, Korean dramas (K-Drama), and anime, complete with official trailers, cast filmographies, episode guides, and personal watchlists.',
  },
  {
    question: 'What genres and categories can I explore on CINOVA?',
    answer:
      'CINOVA organizes dedicated discovery hubs for Movies, TV Shows, K-Drama, Anime, and Weekly Top 10 Trending titles, alongside Smart Search across titles, actors, directors, and genres.',
  },
  {
    question: 'How do Continue Watching, Watchlist, and Episode Navigation work?',
    answer:
      'CINOVA saves your Watchlist, Recently Watched history, and per-episode playback progress locally and syncs across devices when signed in to an account, including a Season & Episode Navigator with Next Episode progression.',
  },
  {
    question: 'Is CINOVA free to use on mobile and desktop browsers?',
    answer:
      'Yes. CINOVA runs directly in modern mobile and desktop web browsers as an installable Progressive Web App with zero subscription fees.',
  },
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export { escapeHtml };

export function safeJsonLd(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function parseTitlePath(pathname = '/') {
  const clean = String(pathname || '/').replace(/\/+$/, '') || '/';
  const match = clean.match(/^\/(movie|tv)\/(\d+)(?:-[^/]*)?$/i);
  if (!match) return null;
  return {
    mediaType: match[1].toLowerCase(),
    id: Number(match[2]),
  };
}

function normalizePathname(pathname = '/') {
  let raw = String(pathname || '/');
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // Keep raw pathname if percent-encoding is malformed
  }
  return raw.replace(/\/+$/, '') || '/';
}

export function isKnownRoutePath(pathname = '/') {
  const normalized = normalizePathname(pathname);
  return Boolean(PATH_TO_TAB[normalized] || parseTitlePath(normalized));
}

export function parseInitialLocation(loc = typeof window !== 'undefined' ? window.location : null) {
  if (!loc) return { tab: 'home', query: '', titleRoute: null };
  const normalizedPath = normalizePathname(loc.pathname || '/');
  const titleRoute = parseTitlePath(normalizedPath);
  if (titleRoute) {
    return {
      tab: titleRoute.mediaType === 'tv' ? 'tv' : 'movies',
      query: '',
      titleRoute,
    };
  }
  const params = new URLSearchParams(loc.search || '');
  const query = (params.get('q') || '').trim();
  if (query) {
    return { tab: 'search', query, titleRoute: null };
  }
  return {
    tab: PATH_TO_TAB[normalizedPath] || 'home',
    query: '',
    titleRoute: null,
  };
}

export function getPathForTab(tab, query = '') {
  const basePath = Object.hasOwn(TAB_TO_PATH, tab) ? TAB_TO_PATH[tab] : '/';
  if (tab === 'search' && query && query.trim()) {
    return `/search?q=${encodeURIComponent(query.trim())}`;
  }
  return basePath;
}

export function getPathForTitle(mediaType, id) {
  const type = mediaType === 'tv' ? 'tv' : 'movie';
  return `/${type}/${id}`;
}

export function buildSeoPayload({
  pathname = '/',
  search = '',
  titleData = null,
  trendingItems = [],
  searchQuery = '',
} = {}) {
  const parsed = parseInitialLocation({ pathname, search });
  const effectiveTab = parsed.tab || 'home';
  const base = ROUTE_META[effectiveTab] || ROUTE_META.home;
  const activeQuery = (searchQuery || parsed.query || '').trim();
  const titleRoute = parsed.titleRoute;

  const orgNode = {
    '@type': 'Organization',
    '@id': `${SITE_URL}/#organization`,
    name: 'CINOVA',
    url: `${SITE_URL}/`,
    logo: DEFAULT_OG_IMAGE,
  };

  const websiteNode = {
    '@type': 'WebSite',
    '@id': `${SITE_URL}/#website`,
    name: 'CINOVA',
    url: `${SITE_URL}/`,
    publisher: { '@id': `${SITE_URL}/#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: `${SITE_URL}/search?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  };

  // Dedicated movie or TV series landing metadata & Schema
  if (titleRoute || titleData?.id) {
    const mediaType = (titleData?.mediaType || titleRoute?.mediaType) === 'tv' ? 'tv' : 'movie';
    const id = titleData?.id || titleRoute?.id;
    const rawTitle =
      titleData?.title ||
      titleData?.name ||
      `${mediaType === 'tv' ? 'TV Series' : 'Movie'} #${id}`;
    const releaseDate =
      titleData?.releaseDate || titleData?.release_date || titleData?.first_air_date || '';
    const year = titleData?.year || (releaseDate ? String(releaseDate).slice(0, 4) : '');
    const yearSuffix = year ? ` (${year})` : '';
    const canonicalUrl = `${SITE_URL}${getPathForTitle(mediaType, id)}`;
    const overview =
      titleData?.overview ||
      `Explore ${rawTitle}${yearSuffix} synopsis, cast, trailers, episodes, and watch options on CINOVA.`;
    const posterPath = titleData?.posterPath || titleData?.poster_path;
    const backdropPath = titleData?.backdropPath || titleData?.backdrop_path;
    const ogImage = posterPath
      ? `https://image.tmdb.org/t/p/w780${posterPath.startsWith('/') ? posterPath : `/${posterPath}`}`
      : backdropPath
      ? `https://image.tmdb.org/t/p/w1280${backdropPath.startsWith('/') ? backdropPath : `/${backdropPath}`}`
      : DEFAULT_OG_IMAGE;

    const categoryTab = mediaType === 'tv' ? 'tv' : 'movies';
    const categoryMeta = ROUTE_META[categoryTab];
    const breadcrumbs = {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        {
          '@type': 'ListItem',
          position: 2,
          name: categoryMeta.name,
          item: `${SITE_URL}${TAB_TO_PATH[categoryTab]}`,
        },
        { '@type': 'ListItem', position: 3, name: rawTitle, item: canonicalUrl },
      ],
    };

    const mediaSchema = {
      '@type': mediaType === 'tv' ? 'TVSeries' : 'Movie',
      name: rawTitle,
      url: canonicalUrl,
      image: ogImage,
      description: overview.slice(0, 300),
      ...(releaseDate ? { datePublished: releaseDate } : {}),
      ...(Array.isArray(titleData?.genres) && titleData.genres.length > 0
        ? { genre: titleData.genres.map((g) => g.name || g).filter(Boolean) }
        : {}),
      ...(Number(titleData?.voteAverage ?? titleData?.vote_average) > 0
        ? {
            aggregateRating: {
              '@type': 'AggregateRating',
              ratingValue: Number(
                Number(titleData?.voteAverage ?? titleData?.vote_average).toFixed(1)
              ),
              bestRating: 10,
              worstRating: 1,
              ratingCount: Math.max(1, Number(titleData?.voteCount ?? titleData?.vote_count ?? 1)),
            },
          }
        : {}),
    };

    return {
      title: `${rawTitle}${yearSuffix} — Trailers, Cast & Watch Guide | CINOVA`,
      description: overview.slice(0, 158),
      robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1',
      canonicalUrl,
      ogType: mediaType === 'tv' ? 'video.tv_show' : 'video.movie',
      ogImage,
      heading: `${rawTitle}${yearSuffix}`,
      summary: overview,
      jsonLdGraph: [orgNode, websiteNode, breadcrumbs, mediaSchema],
    };
  }

  const routePath = TAB_TO_PATH[effectiveTab] || '/';
  const canonicalUrl = routePath === '/' ? `${SITE_URL}/` : `${SITE_URL}${routePath}`;

  if (effectiveTab === 'search' && activeQuery) {
    return {
      title: `Search "${activeQuery}" | CINOVA`,
      description: `Search results for "${activeQuery}" across movies, TV series, actors, directors, and genres on CINOVA.`,
      robots: 'noindex, follow',
      canonicalUrl: `${SITE_URL}/search`,
      ogType: 'website',
      ogImage: DEFAULT_OG_IMAGE,
      heading: `Search results for "${activeQuery}" on CINOVA`,
      summary: base.summary,
      jsonLdGraph: [orgNode, websiteNode],
    };
  }

  if (!isKnownRoutePath(pathname) && !activeQuery) {
    return {
      notFound: true,
      title: 'Page Not Found | CINOVA',
      description: 'The requested page could not be found on CINOVA.',
      robots: 'noindex, nofollow',
      canonicalUrl: `${SITE_URL}/`,
      ogType: 'website',
      ogImage: DEFAULT_OG_IMAGE,
      heading: 'Page Not Found on CINOVA',
      summary: 'The requested page could not be found. Browse trending movies, TV shows, K-Drama, or anime on CINOVA.',
      jsonLdGraph: [orgNode, websiteNode],
    };
  }

  const graph = [orgNode, websiteNode];

  if (effectiveTab === 'home') {
    graph.push({
      '@type': 'WebApplication',
      name: 'CINOVA',
      url: `${SITE_URL}/`,
      applicationCategory: 'EntertainmentApplication',
      operatingSystem: 'Any',
      description: base.description,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    });
    graph.push({
      '@type': 'FAQPage',
      mainEntity: FAQ_ITEMS.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
      })),
    });
  } else if (base.robots.startsWith('index')) {
    graph.push({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
        { '@type': 'ListItem', position: 2, name: base.name, item: canonicalUrl },
      ],
    });
    if (effectiveTab === 'download') {
      graph.push({
        '@type': 'SoftwareApplication',
        name: 'CINOVA',
        operatingSystem: 'Android 7.0+',
        applicationCategory: 'EntertainmentApplication',
        softwareVersion: LATEST_ANDROID_APP_VERSION,
        downloadUrl: `${SITE_URL}/cinova.apk`,
        url: canonicalUrl,
        description: base.description,
        author: {
          '@type': 'Person',
          name: 'amaljoe',
          url: 'https://amal42.pages.dev',
        },
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      });
    }
  }

  if (Array.isArray(trendingItems) && trendingItems.length > 0 && base.robots.startsWith('index')) {
    graph.push({
      '@type': 'ItemList',
      name: `${base.name} Featured Titles`,
      itemListElement: trendingItems.slice(0, 12).map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: item.title || item.name,
        url: `${SITE_URL}${getPathForTitle(item.mediaType || item.media_type, item.id)}`,
      })),
    });
  }

  return {
    title: base.title,
    description: base.description,
    robots: base.robots,
    canonicalUrl,
    ogType: 'website',
    ogImage: DEFAULT_OG_IMAGE,
    heading: base.heading,
    summary: base.summary,
    jsonLdGraph: graph,
  };
}

function buildNoscriptHtml(payload, trendingItems = []) {
  const navLinks = [
    { href: '/', label: 'Home' },
    { href: '/movies', label: 'Movies' },
    { href: '/tv', label: 'TV Shows' },
    { href: '/kdrama', label: 'K-Drama' },
    { href: '/anime', label: 'Anime' },
    { href: '/trending', label: 'Trending' },
    { href: '/download', label: 'Download App' },
    { href: '/search', label: 'Search' },
  ]
    .map((l) => `<a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`)
    .join(' · ');

  const itemLinks = Array.isArray(trendingItems) && trendingItems.length > 0
    ? `<h2>Featured Titles</h2><ul>${trendingItems
        .slice(0, 12)
        .map((item) => {
          const href = getPathForTitle(item.mediaType || item.media_type, item.id);
          const label = item.title || item.name || 'Untitled';
          return `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`;
        })
        .join('')}</ul>`
    : '';

  const faqHtml = FAQ_ITEMS.map(
    (f) => `<h3>${escapeHtml(f.question)}</h3><p>${escapeHtml(f.answer)}</p>`
  ).join('');

  return `<noscript><main style="max-width:780px;margin:48px auto;padding:24px;color:#fff;font-family:sans-serif"><nav aria-label="Primary">${navLinks}</nav><h1>${escapeHtml(
    payload.heading || 'CINOVA'
  )}</h1><p>${escapeHtml(
    payload.summary || payload.description
  )}</p>${itemLinks}<section><h2>Frequently Asked Questions</h2>${faqHtml}</section></main></noscript>`;
}

export function injectSeoIntoHtml(html, payload, trendingItems = []) {
  if (!html || !payload) return html;
  let out = String(html);

  out = out.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(payload.title)}</title>`);
  out = out.replace(
    /<meta\s+name="description"[\s\S]*?\/>/i,
    () => `<meta name="description" content="${escapeHtml(payload.description)}" />`
  );
  out = out.replace(
    /<meta\s+name="robots"[\s\S]*?\/>/i,
    () => `<meta name="robots" content="${escapeHtml(payload.robots)}" />`
  );
  out = out.replace(
    /<link\s+rel="canonical"[\s\S]*?\/>/i,
    () => `<link rel="canonical" href="${escapeHtml(payload.canonicalUrl)}" />`
  );
  out = out.replace(
    /<meta\s+property="og:type"[\s\S]*?\/>/i,
    () => `<meta property="og:type" content="${escapeHtml(payload.ogType || 'website')}" />`
  );
  out = out.replace(
    /<meta\s+property="og:title"[\s\S]*?\/>/i,
    () => `<meta property="og:title" content="${escapeHtml(payload.title)}" />`
  );
  out = out.replace(
    /<meta\s+property="og:description"[\s\S]*?\/>/i,
    () => `<meta property="og:description" content="${escapeHtml(payload.description)}" />`
  );
  out = out.replace(
    /<meta\s+property="og:url"[\s\S]*?\/>/i,
    () => `<meta property="og:url" content="${escapeHtml(payload.canonicalUrl)}" />`
  );
  out = out.replace(
    /<meta\s+property="og:image"[\s\S]*?\/>/i,
    () => `<meta property="og:image" content="${escapeHtml(payload.ogImage || DEFAULT_OG_IMAGE)}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:title"[\s\S]*?\/>/i,
    () => `<meta name="twitter:title" content="${escapeHtml(payload.title)}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:description"[\s\S]*?\/>/i,
    () => `<meta name="twitter:description" content="${escapeHtml(payload.description)}" />`
  );
  out = out.replace(
    /<meta\s+name="twitter:image"[\s\S]*?\/>/i,
    () => `<meta name="twitter:image" content="${escapeHtml(payload.ogImage || DEFAULT_OG_IMAGE)}" />`
  );
  out = out.replace(
    /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
    () =>
      `<script type="application/ld+json">${safeJsonLd({
        '@context': 'https://schema.org',
        '@graph': payload.jsonLdGraph || [],
      })}</script>`
  );
  out = out.replace(/<noscript>[\s\S]*?<\/noscript>/i, () => buildNoscriptHtml(payload, trendingItems));

  return out;
}

export function buildDynamicSitemapXml(items = [], today = '2026-12-04') {
  const staticUrls = [
    { loc: `${SITE_URL}/`, changefreq: 'daily', priority: '1.0' },
    { loc: `${SITE_URL}/movies`, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/tv`, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/kdrama`, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/anime`, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/trending`, changefreq: 'daily', priority: '0.9' },
    { loc: `${SITE_URL}/download`, changefreq: 'weekly', priority: '0.85' },
    { loc: `${SITE_URL}/search`, changefreq: 'weekly', priority: '0.7' },
  ];

  const seen = new Set(staticUrls.map((u) => u.loc));
  const titleUrls = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.id) continue;
    const mediaType =
      item.mediaType || item.media_type || (item.first_air_date || item.name ? 'tv' : 'movie');
    const loc = `${SITE_URL}${getPathForTitle(mediaType, item.id)}`;
    if (seen.has(loc)) continue;
    seen.add(loc);
    titleUrls.push({ loc, changefreq: 'weekly', priority: '0.8' });
    if (titleUrls.length >= 60) break;
  }

  const all = [...staticUrls, ...titleUrls];
  const entries = all
    .map(
      (u) =>
        `  <url>\n    <loc>${escapeHtml(u.loc)}</loc>\n    <lastmod>${escapeHtml(today)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
