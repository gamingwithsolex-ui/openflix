import {
  DEFAULT_OG_IMAGE,
  SITE_URL,
  buildSeoPayload,
  getPathForTab,
  getPathForTitle,
  parseInitialLocation,
  parseTitlePath,
} from '../../shared/seoMetadata.mjs';

export {
  DEFAULT_OG_IMAGE,
  SITE_URL,
  getPathForTab,
  getPathForTitle,
  parseInitialLocation,
  parseTitlePath,
};

export function getSeoMetaForRoute(tab = 'home', { searchQuery = '', titleTarget = null } = {}) {
  const pathname = titleTarget?.id
    ? getPathForTitle(titleTarget.mediaType, titleTarget.id)
    : getPathForTab(tab);
  return buildSeoPayload({
    pathname,
    search: searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : '',
    titleData: titleTarget,
    searchQuery,
  });
}

function upsertMetaTag(doc, attrName, attrValue, content) {
  let el = doc.querySelector(`meta[${attrName}="${attrValue}"]`);
  if (!el) {
    el = doc.createElement('meta');
    el.setAttribute(attrName, attrValue);
    doc.head?.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function applySeoMetadata(meta, doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || !meta) return;
  doc.title = meta.title;
  upsertMetaTag(doc, 'name', 'description', meta.description);
  upsertMetaTag(doc, 'name', 'robots', meta.robots || 'index, follow');
  upsertMetaTag(doc, 'property', 'og:type', meta.ogType || 'website');
  upsertMetaTag(doc, 'property', 'og:title', meta.title);
  upsertMetaTag(doc, 'property', 'og:description', meta.description);
  upsertMetaTag(doc, 'property', 'og:url', meta.canonicalUrl);
  if (meta.ogImage) {
    upsertMetaTag(doc, 'property', 'og:image', meta.ogImage);
    upsertMetaTag(doc, 'name', 'twitter:image', meta.ogImage);
  }
  upsertMetaTag(doc, 'name', 'twitter:title', meta.title);
  upsertMetaTag(doc, 'name', 'twitter:description', meta.description);

  let canonical = doc.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = doc.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    doc.head?.appendChild(canonical);
  }
  canonical.setAttribute('href', meta.canonicalUrl);
}
