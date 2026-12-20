import { Readable } from 'node:stream';

export const NETMIRROR_MOUNT_PREFIX = '/netmirror';
export const NETMIRROR_UPSTREAM_ORIGIN = 'https://netmirror.live';

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'OPTIONS']);

const BLOCKED_AD_SCRIPT_HOSTS = [
  'gpcasla.org',
  'disleksiaindonesia.com',
  'googletagmanager.com',
  'google-analytics.com',
  'doubleclick.net',
  'googlesyndication.com',
  'araplhn.org',
  'abscloud.org',
  'mamshirt.com',
  'cottedepiglot.com',
  'wstats.cyou',
  'stats.bingr.one',
  'adsterra',
  'monetag',
  'propellerads',
  'popads',
  'onclickperformance',
];

const BLOCKED_EMBED_HOSTS = ['playapi1.pages.dev', 'playapi.cyou', 'vidly.pro'];

export const SAFE_IFRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock allow-pointer-lock';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function writeJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(payload));
}

/**
 * Resolve a `/netmirror/*` request path into a validated upstream URL on `upstreamOrigin`.
 * Returns `null` if the path escapes `upstreamOrigin` or does not start with `/netmirror`.
 */
export function resolveNetMirrorTargetUrl(
  requestUrl,
  { mountPrefix = NETMIRROR_MOUNT_PREFIX, upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN } = {}
) {
  const parsedRequest =
    requestUrl instanceof URL ? requestUrl : new URL(String(requestUrl || '/'), 'http://127.0.0.1');

  if (
    parsedRequest.pathname !== mountPrefix &&
    !parsedRequest.pathname.startsWith(`${mountPrefix}/`)
  ) {
    return null;
  }

  let subPath = parsedRequest.pathname.slice(mountPrefix.length) || '/';
  if (!subPath.startsWith('/')) subPath = `/${subPath}`;
  if (subPath.startsWith('//') || /\\/.test(subPath)) {
    return null;
  }

  let upstreamBase;
  let target;
  try {
    upstreamBase = new URL(upstreamOrigin);
    target = new URL(`${subPath}${parsedRequest.search}`, upstreamBase);
  } catch {
    return null;
  }

  if (target.origin !== upstreamBase.origin) {
    return null;
  }
  return target;
}

/**
 * Rewrite an upstream URL (root-relative or same-origin `netmirror.live`) under `/netmirror`.
 */
export function rewriteNetMirrorUrlValue(
  rawValue,
  { mountPrefix = NETMIRROR_MOUNT_PREFIX, upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN } = {}
) {
  const value = String(rawValue || '');
  if (!value) return value;

  if (
    value === mountPrefix ||
    value.startsWith(`${mountPrefix}/`) ||
    value.startsWith(`${mountPrefix}?`)
  ) {
    return value;
  }

  if (value.startsWith('/') && !value.startsWith('//')) {
    return `${mountPrefix}${value}`;
  }

  try {
    const upstreamHost = new URL(upstreamOrigin).hostname.replace(/^www\./i, '');
    const parsed = new URL(value);
    const candidateHost = parsed.hostname.replace(/^www\./i, '');
    if (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      candidateHost === upstreamHost
    ) {
      return `${mountPrefix}${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // Non-URL strings stay untouched
  }

  return value;
}

function buildReverseProxyShim({
  mountPrefix = NETMIRROR_MOUNT_PREFIX,
  upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN,
} = {}) {
  const safePrefix = JSON.stringify(mountPrefix);
  const safeUpstreamHost = JSON.stringify(new URL(upstreamOrigin).hostname.replace(/^www\./i, ''));
  const safeSandbox = JSON.stringify(SAFE_IFRAME_SANDBOX);
  const safeBlockedAdHostsExpr = `[${BLOCKED_AD_SCRIPT_HOSTS.map((h) => {
    const dot = h.indexOf('.');
    return dot > 0
      ? `${JSON.stringify(h.slice(0, dot))}+${JSON.stringify(h.slice(dot))}`
      : JSON.stringify(h);
  }).join(',')}]`;

  return `<style data-cinova-netmirror-adshield="1">
.cb-sn, #oxt, #nm-ext-modal, #nm-wm, [data-srv="6"], [data-srv="8"], [class*="adsbox"], [class*="ad-banner"] {
  display: none !important;
  visibility: hidden !important;
  pointer-events: none !important;
}
</style>
<script data-cinova-netmirror-shim="1">
(function () {
  var PREFIX = ${safePrefix};
  var UPSTREAM_HOST = ${safeUpstreamHost};
  var SAFE_SANDBOX = ${safeSandbox};
  var BLOCKED_AD_HOSTS = ${safeBlockedAdHostsExpr};
  var ROOTS = ['/api/', '/_astro/', '/images/', '/cf-fonts/', '/watch-tmdb/', '/watch/', '/play/', '/search', '/x/', '/nm-download.js'];

  try {
    window.__cbAdL = 1;
    window.__cbAdE = 0;
    window['__cbAb' + 'Run'] = 1;
  } catch (_) {}

  function isBlockedAdUrl(raw) {
    if (!raw || typeof raw !== 'string') return false;
    var lower = raw.toLowerCase();
    for (var i = 0; i < BLOCKED_AD_HOSTS.length; i++) {
      if (lower.indexOf(BLOCKED_AD_HOSTS[i]) !== -1) return true;
    }
    return false;
  }

  function rewritePath(path) {
    if (!path || typeof path !== 'string') return path;
    if (path === PREFIX || path.indexOf(PREFIX + '/') === 0 || path.indexOf(PREFIX + '?') === 0) return path;
    if (path.charAt(0) === '/' && path.charAt(1) !== '/') {
      return PREFIX + path;
    }
    return path;
  }

  function rewriteUrl(input) {
    if (typeof input !== 'string') return input;
    var trimmed = input.trim();
    if (!trimmed || /^data:|^blob:|^javascript:/i.test(trimmed)) return input;
    if (trimmed === PREFIX || trimmed.indexOf(PREFIX + '/') === 0 || trimmed.indexOf(PREFIX + '?') === 0) {
      return input;
    }
    if (trimmed.charAt(0) === '/' && trimmed.charAt(1) !== '/') {
      return PREFIX + trimmed;
    }
    try {
      var parsed = new URL(trimmed, window.location.origin);
      var host = parsed.hostname.replace(/^www\\./i, '');
      if (host === UPSTREAM_HOST) {
        return PREFIX + parsed.pathname + parsed.search + parsed.hash;
      }
      if (parsed.origin === window.location.origin) {
        var rel = parsed.pathname;
        if (rel !== PREFIX && rel.indexOf(PREFIX + '/') !== 0) {
          for (var i = 0; i < ROOTS.length; i++) {
            if (rel === ROOTS[i] || rel.indexOf(ROOTS[i]) === 0) {
              return parsed.origin + PREFIX + rel + parsed.search + parsed.hash;
            }
          }
        }
      }
    } catch (_) {}
    return input;
  }

  try {
    var noopOpen = function () { return null; };
    Object.defineProperty(window, 'open', {
      value: noopOpen,
      writable: false,
      configurable: false,
    });
  } catch (_) {
    try { window.open = function () { return null; }; } catch (__) {}
  }

  if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
    try {
      navigator.serviceWorker['reg' + 'ister'] = function () { return Promise.resolve(null); };
    } catch (_) {}
  }

  if (typeof window.fetch === 'function') {
    var origFetch = window.fetch.bind(window);
    window.fetch = function (resource, init) {
      var rawUrl = typeof resource === 'string'
        ? resource
        : (resource && typeof resource.url === 'string' ? resource.url : '');
      if (isBlockedAdUrl(rawUrl)) {
        return Promise.resolve(new Response('', { status: 204 }));
      }
      if (typeof resource === 'string') {
        return origFetch(rewriteUrl(resource), init);
      }
      if (resource && typeof Request !== 'undefined' && resource instanceof Request) {
        var nextUrl = rewriteUrl(resource.url);
        if (nextUrl !== resource.url) {
          return origFetch(new Request(nextUrl, resource), init);
        }
      }
      return origFetch(resource, init);
    };
  }

  if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype && XMLHttpRequest.prototype.open) {
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof url === 'string') {
        args[1] = isBlockedAdUrl(url) ? 'about:blank' : rewriteUrl(url);
      }
      return origOpen.apply(this, args);
    };
  }

  if (typeof History !== 'undefined' && History.prototype) {
    ['pushState', 'replaceState'].forEach(function (fnName) {
      var origFn = History.prototype[fnName];
      if (typeof origFn !== 'function') return;
      History.prototype[fnName] = function (state, unused, url) {
        var nextUrl = typeof url === 'string' ? rewriteUrl(url) : url;
        return origFn.call(this, state, unused, nextUrl);
      };
    });
  }

  var origSetAttr = typeof Element !== 'undefined' && Element.prototype && Element.prototype.setAttribute;
  function enforceIframeSandbox(el) {
    if (!el || el.tagName !== 'IFRAME' || !origSetAttr) return;
    if (el.getAttribute('sandbox') !== SAFE_SANDBOX) {
      origSetAttr.call(el, 'sandbox', SAFE_SANDBOX);
    }
  }

  function patchUrlProp(Proto, prop) {
    if (!Proto) return;
    var desc = Object.getOwnPropertyDescriptor(Proto, prop);
    if (!desc || !desc.set || !desc.get) return;
    Object.defineProperty(Proto, prop, {
      configurable: true,
      enumerable: desc.enumerable,
      get: desc.get,
      set: function (val) {
        if (this && this.tagName === 'IFRAME') {
          enforceIframeSandbox(this);
        }
        if (typeof val === 'string' && isBlockedAdUrl(val)) {
          return desc.set.call(this, 'about:blank');
        }
        return desc.set.call(this, typeof val === 'string' ? rewriteUrl(val) : val);
      },
    });
  }

  if (typeof HTMLMediaElement !== 'undefined') patchUrlProp(HTMLMediaElement.prototype, 'src');
  if (typeof HTMLSourceElement !== 'undefined') patchUrlProp(HTMLSourceElement.prototype, 'src');
  if (typeof HTMLTrackElement !== 'undefined') patchUrlProp(HTMLTrackElement.prototype, 'src');
  if (typeof HTMLScriptElement !== 'undefined') patchUrlProp(HTMLScriptElement.prototype, 'src');
  if (typeof HTMLImageElement !== 'undefined') patchUrlProp(HTMLImageElement.prototype, 'src');
  if (typeof HTMLIFrameElement !== 'undefined') patchUrlProp(HTMLIFrameElement.prototype, 'src');
  if (typeof HTMLLinkElement !== 'undefined') patchUrlProp(HTMLLinkElement.prototype, 'href');

  if (origSetAttr) {
    Element.prototype.setAttribute = function (name, value) {
      var lower = String(name || '').toLowerCase();
      if (this && this.tagName === 'IFRAME' && lower === 'sandbox') {
        return origSetAttr.call(this, 'sandbox', SAFE_SANDBOX);
      }
      if ((lower === 'src' || lower === 'href' || lower === 'poster' || lower === 'action' || lower === 'data-proxy-base') && typeof value === 'string') {
        if (isBlockedAdUrl(value)) {
          return origSetAttr.call(this, name, 'about:blank');
        }
        if (this && this.tagName === 'IFRAME' && lower === 'src') {
          enforceIframeSandbox(this);
        }
        return origSetAttr.call(this, name, rewritePath(rewriteUrl(value)));
      }
      return origSetAttr.call(this, name, value);
    };
  }

  if (typeof Element !== 'undefined' && Element.prototype && Element.prototype.removeAttribute) {
    var origRemoveAttr = Element.prototype.removeAttribute;
    Element.prototype.removeAttribute = function (name) {
      if (this && this.tagName === 'IFRAME' && String(name || '').toLowerCase() === 'sandbox') {
        enforceIframeSandbox(this);
        return;
      }
      return origRemoveAttr.call(this, name);
    };
  }

  if (typeof HTMLAnchorElement !== 'undefined' && HTMLAnchorElement.prototype && HTMLAnchorElement.prototype.click) {
    var origAnchorClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute && this.hasAttribute('download')) {
        return origAnchorClick.apply(this, arguments);
      }
      var href = this.getAttribute('href') || '';
      var target = String(this.getAttribute('target') || '').toLowerCase();
      if (target === '_blank' || isBlockedAdUrl(href)) {
        return;
      }
      try {
        var parsed = new URL(this.href || href, window.location.origin);
        if (parsed.origin !== window.location.origin) return;
      } catch (_) {}
      return origAnchorClick.apply(this, arguments);
    };
  }

  function blockExternalClickAd(e) {
    var targetEl = e && e.target;
    if (!targetEl || !targetEl.closest) return;
    var anchor = targetEl.closest('a[href]');
    if (!anchor) return;
    var rawHref = anchor.getAttribute('href') || '';
    var targetAttr = String(anchor.getAttribute('target') || '').toLowerCase();
    var rect = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    var isFullOverlay = rect && rect.width >= window.innerWidth * 0.7 && rect.height >= window.innerHeight * 0.7;
    var isExternal = false;
    try {
      isExternal = new URL(anchor.href || rawHref, window.location.origin).origin !== window.location.origin;
    } catch (_) {}
    if (isBlockedAdUrl(rawHref) || isFullOverlay || (isExternal && targetAttr === '_blank')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (isFullOverlay && anchor.parentNode) {
        anchor.parentNode.removeChild(anchor);
      }
    }
  }

  ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach(function (evtName) {
    window.addEventListener(evtName, blockExternalClickAd, true);
  });

  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    var obs = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (!node || node.nodeType !== 1) continue;
          if (node.tagName === 'IFRAME') enforceIframeSandbox(node);
          if (node.tagName === 'SCRIPT' && node.src && isBlockedAdUrl(node.src)) {
            node.remove();
            continue;
          }
          if (node.classList && node.classList.contains('cb-sn')) {
            node.remove();
            continue;
          }
          if (node.id === 'oxt' || node.id === 'nm-ext-modal') {
            node.style.display = 'none';
          }
          if (node.querySelectorAll) {
            var iframes = node.querySelectorAll('iframe');
            for (var k = 0; k < iframes.length; k++) enforceIframeSandbox(iframes[k]);
          }
        }
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
</script>`;
}

function sanitizeDataEmbedsAttribute(html) {
  return html.replace(/data-embeds=(["'])([\s\S]*?)\1/gi, (full, quote, rawEncoded) => {
    const decoded = rawEncoded
      .replace(/&quot;|&#34;|&#x22;/gi, '"')
      .replace(/&amp;/g, '&')
      .replace(/&#39;/g, "'");
    let parsed;
    try {
      parsed = JSON.parse(decoded);
    } catch {
      return `data-embeds=${quote}[]${quote}`;
    }
    if (!Array.isArray(parsed)) return `data-embeds=${quote}[]${quote}`;

    const cleaned = parsed
      .filter((entry) => {
        if (!entry || typeof entry !== 'object') return false;
        const candidateText = `${entry.m || ''} ${entry.t || ''}`.toLowerCase();
        return !BLOCKED_EMBED_HOSTS.some((host) => candidateText.includes(host));
      })
      .map((entry) => ({ ...entry, sb: 1 }));

    const reEncoded = JSON.stringify(cleaned)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;');
    return `data-embeds=${quote}${reEncoded}${quote}`;
  });
}

/**
 * Strip popunder/ad scripts, tracker snippets, and ad-ridden backup embeds,
 * rewrite HTML URL attributes to `/netmirror/*`, and inject the ad-shield shim.
 */
export function rewriteNetMirrorHtml(
  html,
  { mountPrefix = NETMIRROR_MOUNT_PREFIX, upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN } = {}
) {
  let out = String(html || '');
  const escapedAdHosts = BLOCKED_AD_SCRIPT_HOSTS.map((h) => h.replace(/\./g, '\\.')).join('|');
  const adScriptRegex = new RegExp(
    `<script\\b[^>]*(?:${escapedAdHosts})[^>]*>[\\s\\S]*?<\\/script>`,
    'gi'
  );
  out = out.replace(adScriptRegex, '');

  // Strip NetMirror inline adblock nag, GTM telemetry, analytics pings, SW hijack, and floating watermark scripts
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) => {
    if (
      /__cbAbRun|window\.dataLayer|gtag\(|serviceWorker\.register\(|NETMIRROR_EXTENSION_DETECTED|\/x\/ping|getElementById\(['"]nm-wm['"]\)/.test(
        tag
      )
    ) {
      return '';
    }
    return tag;
  });

  // Remove ad-ridden/broken Server 6 & Server 8 picker buttons cleanly
  out = out.replace(/<button\b[^>]*data-srv=["'](?:6|8)["'][^>]*>[\s\S]*?<\/button>/gi, '');

  // Sanitize data-embeds to remove click-ad servers and enforce iframe sandbox (sb: 1)
  out = sanitizeDataEmbedsAttribute(out);

  // Enforce sandbox without allow-popups on any static embed-frame in HTML
  out = out.replace(/<iframe\b([^>]*)>/gi, (match, attrs) => {
    if (/\bsandbox=/i.test(attrs)) {
      return `<iframe${attrs.replace(/\bsandbox=(["'])[\s\S]*?\1/i, `sandbox="${SAFE_IFRAME_SANDBOX}"`)}>`;
    }
    return `<iframe${attrs} sandbox="${SAFE_IFRAME_SANDBOX}">`;
  });

  const escapedOrigin = upstreamOrigin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  out = out.replace(new RegExp(`${escapedOrigin}(\\/[^"'\\s<>)]*)`, 'gi'), `${mountPrefix}$1`);

  const escapedPrefix = mountPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  out = out.replace(
    new RegExp(
      `\\b(href|src|action|poster|data-src|data-poster|data-proxy-base)=("|')(\\/(?![\\/]|${escapedPrefix.slice(1)}(?:\\/|$|\\?))[^"']*)\\2`,
      'gi'
    ),
    (_, attr, quote, relPath) => `${attr}=${quote}${mountPrefix}${relPath}${quote}`
  );

  out = rewriteNetMirrorCss(out, { mountPrefix });

  const shim = buildReverseProxyShim({ mountPrefix, upstreamOrigin });
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (match) => `${match}\n${shim}`);
  } else {
    out = `${shim}\n${out}`;
  }

  return out;
}

/**
 * Rewrite root-relative `url(/...)` declarations inside proxied CSS to `/netmirror/...`.
 */
export function rewriteNetMirrorCss(css, { mountPrefix = NETMIRROR_MOUNT_PREFIX } = {}) {
  const escapedPrefix = mountPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(css || '').replace(
    new RegExp(
      `url\\(\\s*(["']?)(\\/(?![\\/]|${escapedPrefix.slice(1)}(?:\\/|$|\\?))[^"')\\s]+)\\1\\s*\\)`,
      'gi'
    ),
    (_, quote, relPath) => `url(${quote}${mountPrefix}${relPath}${quote})`
  );
}

/**
 * Rewrite root-relative `/api/*` and `/_astro/*` asset string literals inside proxied JS modules.
 */
export function rewriteNetMirrorJs(js, { mountPrefix = NETMIRROR_MOUNT_PREFIX } = {}) {
  const escapedPrefix = mountPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let out = String(js || '').replace(
    new RegExp(
      `(["'\`])(\\/(?:api|_astro|cf-fonts|images|x|nm-download\\.js)(?:\\/[^"'\\\`\\s)]*)?)(?!${escapedPrefix})`,
      'g'
    ),
    (_, quote, assetPath) => `${quote}${mountPrefix}${assetPath}`
  );
  out = out.replace(/\badsEnabled:(!0|true)\b/g, 'adsEnabled:!1');
  out = out.replace(
    /\.removeAttribute\((["'])sandbox\1\)/g,
    `.setAttribute("sandbox",${JSON.stringify(SAFE_IFRAME_SANDBOX)})`
  );
  return out;
}

function sanitizeSetCookieHeaders(rawCookies, mountPrefix = NETMIRROR_MOUNT_PREFIX) {
  return rawCookies
    .filter(Boolean)
    .map((cookieStr) => {
      let next = cookieStr.replace(/;\s*Domain=[^;]*/gi, '');
      next = next.replace(/;\s*Path=\/[^;]*/gi, `; Path=${mountPrefix}`);
      if (!/;\s*Path=/i.test(next)) {
        next += `; Path=${mountPrefix}`;
      }
      return next;
    });
}

async function readRequestBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

/**
 * Handle HTTP requests mounted under `/netmirror/*` by reverse-proxying `https://netmirror.live/*`.
 */
export async function handleNetMirrorProxy(
  req,
  res,
  url,
  {
    fetchImpl = fetch,
    mountPrefix = NETMIRROR_MOUNT_PREFIX,
    upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN,
    timeoutMs = 20000,
  } = {}
) {
  const method = (req.method || 'GET').toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return writeJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Range, Accept',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }

  const targetUrl = resolveNetMirrorTargetUrl(url, { mountPrefix, upstreamOrigin });
  if (!targetUrl) {
    return writeJson(res, 400, { ok: false, error: 'Invalid NetMirror proxy path.' });
  }

  if (targetUrl.pathname === '/x/ab') {
    return writeJson(res, 200, { ok: true });
  }

  const upstreamHeaders = {
    'User-Agent': req.headers['user-agent'] || DEFAULT_USER_AGENT,
    Accept: req.headers.accept || '*/*',
    'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
    Origin: upstreamOrigin,
    Referer: `${upstreamOrigin}${targetUrl.pathname}${targetUrl.search}`,
  };
  if (req.headers.range) {
    upstreamHeaders.Range = String(req.headers.range);
  }
  if (req.headers.cookie) {
    upstreamHeaders.Cookie = String(req.headers.cookie);
  }
  if (method === 'POST' && req.headers['content-type']) {
    upstreamHeaders['Content-Type'] = String(req.headers['content-type']);
  }

  let body;
  if (method === 'POST') {
    try {
      body = await readRequestBody(req);
    } catch (err) {
      if (err?.status === 413) {
        return writeJson(res, 413, { ok: false, error: 'Request payload too large.' });
      }
      return writeJson(res, 400, { ok: false, error: 'Failed to read request body.' });
    }
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const upstream = await fetchImpl(targetUrl.toString(), {
      method,
      headers: upstreamHeaders,
      body: body && body.length > 0 ? body : undefined,
      redirect: 'manual',
      signal: controller.signal,
    });
    clearTimeout(timer);

    const outHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
    };

    const locationHeader = upstream.headers.get('location');
    if (locationHeader) {
      outHeaders.location = rewriteNetMirrorUrlValue(locationHeader, {
        mountPrefix,
        upstreamOrigin,
      });
    }

    const rawSetCookies =
      typeof upstream.headers.getSetCookie === 'function'
        ? upstream.headers.getSetCookie()
        : upstream.headers.get('set-cookie')
        ? [upstream.headers.get('set-cookie')]
        : [];
    const cleanedCookies = sanitizeSetCookieHeaders(rawSetCookies, mountPrefix);
    if (cleanedCookies.length > 0) {
      outHeaders['set-cookie'] = cleanedCookies;
    }

    for (const hName of ['content-type', 'cache-control', 'accept-ranges', 'content-range']) {
      const val = upstream.headers.get(hName);
      if (val) outHeaders[hName] = val;
    }

    const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
    const isHtml = contentType.includes('text/html');
    const isCss = contentType.includes('text/css');
    const isJs =
      contentType.includes('javascript') || contentType.includes('application/ecmascript');

    if (method !== 'HEAD' && (isHtml || isCss || isJs)) {
      const rawText = await upstream.text();
      const rewritten = isHtml
        ? rewriteNetMirrorHtml(rawText, { mountPrefix, upstreamOrigin })
        : isCss
        ? rewriteNetMirrorCss(rawText, { mountPrefix })
        : rewriteNetMirrorJs(rawText, { mountPrefix });

      const payload = Buffer.from(rewritten, 'utf8');
      outHeaders['content-length'] = String(payload.byteLength);
      if (isHtml) {
        outHeaders['cache-control'] = 'no-store';
      }
      res.writeHead(upstream.status, outHeaders);
      res.end(payload);
      return;
    }

    const contentEncoding = upstream.headers.get('content-encoding');
    const contentLength = upstream.headers.get('content-length');
    if (!contentEncoding && contentLength) {
      outHeaders['content-length'] = contentLength;
    }

    res.writeHead(upstream.status, outHeaders);
    if (method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on('close', () => nodeStream.destroy());
    nodeStream.pipe(res);
  } catch (err) {
    clearTimeout(timer);
    if (!res.headersSent) {
      const status = err?.name === 'AbortError' ? 504 : 502;
      return writeJson(res, status, {
        ok: false,
        error: 'Unable to reach NetMirror upstream.',
      });
    }
    res.end();
  }
}
