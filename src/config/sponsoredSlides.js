/**
 * Central configuration for first-party sponsored hero carousel placements.
 * Non-secret editorial metadata only — disable by setting `enabled: false`.
 */
export const SPONSORED_CAROUSEL_CONFIG = {
  enabled: true,
  id: 'vertexx-beyond-basic',
  brandName: 'VERTEXX',
  tagline: 'BEYOND BASIC',
  badgeLabel: 'SPONSORED',
  headline: 'BEYOND THE ORDINARY.',
  description: 'Technology. Designed with intent.',
  ctaLabel: 'DISCOVER VERTEXX \u2192',
  destinationUrl: 'https://vertexx-shop.shopsz.workers.dev/',
  placement: {
    slotIndex: 1, // Dedicated 2nd slide in the hero carousel (0-indexed)
    tabs: ['home'], // Render on homepage carousel only
    replaceExistingSlide: false, // Insert as its own carousel slot without dropping featured films
  },
  assets: {
    logoSrc: '/ads/vertexx-logo.svg',
    desktopArtworkSrc: '/ads/vertexx-hero-desktop.jpg',
    mobileArtworkSrc: '/ads/vertexx-hero-mobile.jpg',
    artworkAlt:
      'VERTEXX minimalist matte charcoal hardware sculpture with crimson accent seam against warm stone architectural light',
  },
};

export function isSafeExternalAdUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Merge featured catalog items with the configured sponsored slide (at most once).
 */
export function buildHeroCarouselSlides(
  movieItems = [],
  { config = SPONSORED_CAROUSEL_CONFIG, activeTab = 'home', maxFeatured = 5 } = {}
) {
  const safeMovies = Array.isArray(movieItems)
    ? movieItems.filter((item) => item && item.backdropPath && !item.isSponsored).slice(0, maxFeatured)
    : [];

  if (!config || config.enabled !== true) {
    return safeMovies;
  }

  if (!isSafeExternalAdUrl(config.destinationUrl)) {
    return safeMovies;
  }

  const allowedTabs = Array.isArray(config.placement?.tabs) ? config.placement.tabs : ['home'];
  if (!allowedTabs.includes('all') && !allowedTabs.includes(activeTab)) {
    return safeMovies;
  }

  if (safeMovies.length === 0) {
    return [];
  }

  const sponsoredSlide = {
    isSponsored: true,
    mediaType: 'sponsored',
    id: config.id || 'sponsored-feature',
    brandName: config.brandName,
    tagline: config.tagline,
    badgeLabel: config.badgeLabel || 'SPONSORED',
    headline: config.headline,
    description: config.description,
    ctaLabel: config.ctaLabel,
    destinationUrl: config.destinationUrl.trim(),
    assets: { ...(config.assets || {}) },
  };

  const rawIndex = Number(config.placement?.slotIndex);
  const clampedIndex = Number.isFinite(rawIndex)
    ? Math.max(0, Math.min(Math.trunc(rawIndex), safeMovies.length))
    : Math.min(1, safeMovies.length);

  const combined = [...safeMovies];
  if (config.placement?.replaceExistingSlide && clampedIndex < combined.length) {
    combined.splice(clampedIndex, 1, sponsoredSlide);
  } else {
    combined.splice(clampedIndex, 0, sponsoredSlide);
  }
  return combined;
}

/**
 * Safely open an external sponsored destination using CINOVA's native Android browser bridge
 * when running inside the app shell, or native <a target="_blank" rel="noopener noreferrer"> on web.
 */
export function handleSponsoredLinkClick(event, url, { win = typeof window !== 'undefined' ? window : null } = {}) {
  if (!isSafeExternalAdUrl(url)) {
    event?.preventDefault?.();
    return false;
  }
  const bridge = win?.CinovaApp;
  if (bridge && typeof bridge.openInBrowser === 'function') {
    try {
      if (bridge.openInBrowser(url)) {
        event?.preventDefault?.();
        return true;
      }
    } catch {
      // Fall back to anchor target="_blank" navigation
    }
  }
  return true;
}
