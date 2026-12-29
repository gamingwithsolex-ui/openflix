/**
 * Pure optical helpers for Apple-style Liquid Glass refraction and reliable browser gating.
 * Zero external dependencies.
 */

const MAP_CACHE = new Map();
const MAX_MAP_CACHE = 24;

/**
 * Reliably detects which Liquid Glass rendering mode the current browser supports.
 * Note: `@supports (backdrop-filter: url(#x))` alone gives false positives in Safari/Firefox,
 * so engine detection is used alongside SVG filter capability checks.
 *
 * Returns:
 * - `'solid'`      when `prefers-reduced-transparency: reduce` is active
 * - `'refraction'` on Chromium desktop / Chrome Android (true SVG feDisplacementMap backdrop-filter)
 * - `'fallback'`   on Safari, ALL iOS/iPadOS browsers (forced WebKit), Firefox, or unknown engines
 */
export function detectLiquidGlassMode({
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '',
  vendor = typeof navigator !== 'undefined' ? navigator.vendor || '' : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0,
  userAgentDataBrands = typeof navigator !== 'undefined' && Array.isArray(navigator.userAgentData?.brands)
    ? navigator.userAgentData.brands
    : [],
  hasChromeObj = typeof window !== 'undefined' ? Boolean(window.chrome) : false,
  reducedTransparency = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-transparency: reduce)').matches
    : false,
  supportsBackdropBlur = typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
    : false,
  supportsSvgDisplacement = typeof document !== 'undefined' && typeof document.createElementNS === 'function'
    ? (() => {
        try {
          return Boolean(
            document.createElementNS('http://www.w3.org/2000/svg', 'feDisplacementMap')
          );
        } catch {
          return false;
        }
      })()
    : false,
} = {}) {
  if (reducedTransparency) {
    return 'solid';
  }

  const ua = String(userAgent || '');
  const vend = String(vendor || '');

  // All iOS / iPadOS browsers use WebKit (including CriOS, FxiOS, EdgiOS) and cannot render SVG backdrop-filter maps.
  const isIOS =
    /iP(?:hone|ad|od)/i.test(ua) ||
    (/Macintosh/i.test(ua) && Number(maxTouchPoints) > 1);
  if (isIOS) {
    return 'fallback';
  }

  // Firefox / Gecko does not render SVG feDisplacementMap via backdrop-filter.
  const isFirefox = /Firefox|FxiOS|Gecko\//i.test(ua) && !/like Gecko/i.test(ua);
  if (isFirefox || /Firefox/i.test(ua)) {
    return 'fallback';
  }

  // Desktop Safari / WebKit (excludes Chromium browsers that also contain "Safari" in UA).
  const isChromiumBrand =
    /\b(?:Chrome|HeadlessChrome|Chromium|Edg|EdgA|OPR|Brave|SamsungBrowser)\//i.test(ua) ||
    (Array.isArray(userAgentDataBrands) &&
      userAgentDataBrands.some((b) => /Chromium|Google Chrome|Microsoft Edge/i.test(b.brand)));
  const isSafari = (/Safari/i.test(ua) && !isChromiumBrand) || (/Apple/i.test(vend) && !isChromiumBrand);
  if (isSafari) {
    return 'fallback';
  }

  // Real SVG backdrop-filter refraction is currently reliable on Blink/Chromium (non-iOS).
  if ((isChromiumBrand || hasChromeObj) && supportsBackdropBlur && supportsSvgDisplacement) {
    return 'refraction';
  }

  return 'fallback';
}

/**
 * Signed distance from point (px, py) to a rounded rectangle centered at (0, 0)
 * with half-extents (hx, hy) and corner radius r. Negative inside, 0 on rim.
 */
export function sdRoundedRect(px, py, hx, hy, r) {
  const safeR = Math.max(0, Math.min(r, hx, hy));
  const qx = Math.abs(px) - (hx - safeR);
  const qy = Math.abs(py) - (hy - safeR);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - safeR;
}

/**
 * Computes raw RGBA displacement field bytes (R=X offset, G=Y offset, neutral=128)
 * for a rounded-rect/capsule Liquid Glass lens.
 *
 * - Center beyond `bezelWidth` inside the rim is strictly (128, 128, 128, 255) for razor-sharp text.
 * - Rim bends strongly using a smooth convex squircle curvature profile so light wraps along the edge.
 */
export function computeGlassDisplacementPixels(width, height, cornerRadius, bezelWidth) {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const hx = w / 2;
  const hy = h / 2;
  const r = Math.max(0, Math.min(cornerRadius, hx, hy));
  const bezel = Math.max(3, Math.min(bezelWidth, Math.min(hx, hy)));
  const data = new Uint8ClampedArray(w * h * 4);

  const sampleProfile = (px, py) => {
    const dist = sdRoundedRect(px, py, hx, hy, r);
    const depth = -dist; // positive inside
    if (depth <= 0) return 1; // outside -> rim max slope
    if (depth >= bezel) return 0; // flat clear center
    const u = depth / bezel; // 0 at edge, 1 at flat interior
    // Convex squircle lens curve: steep tangent at edge (u -> 0), smooth zero slope at interior (u -> 1)
    const inv = 1 - u;
    return Math.pow(inv, 2.6);
  };

  for (let y = 0; y < h; y++) {
    const py = y + 0.5 - hy;
    for (let x = 0; x < w; x++) {
      const px = x + 0.5 - hx;
      const idx = (y * w + x) * 4;
      const dist = sdRoundedRect(px, py, hx, hy, r);
      const depth = -dist;

      if (depth >= bezel) {
        // Strictly neutral center — zero refraction over text/icons.
        data[idx] = 128;
        data[idx + 1] = 128;
        data[idx + 2] = 128;
        data[idx + 3] = 255;
        continue;
      }

      // Central difference of lens profile gives inward-pointing refraction normal.
      const eps = 1.0;
      const gx = sampleProfile(px + eps, py) - sampleProfile(px - eps, py);
      const gy = sampleProfile(px, py + eps) - sampleProfile(px, py - eps);
      const mag = Math.hypot(gx, gy);

      let dx = 0;
      let dy = 0;
      if (mag > 1e-5) {
        // Strength ramps steeply near the outer edge and drops to 0 smoothly into the flat center.
        const t = Math.max(0, Math.min(1, 1 - depth / bezel));
        const strength = Math.pow(t, 1.35);
        dx = (-gx / mag) * strength;
        dy = (-gy / mag) * strength;
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
      data[idx + 2] = 128;
      data[idx + 3] = 255;
    }
  }

  return { width: w, height: h, data };
}

/**
 * Generates (and caches) a PNG data URL displacement map for a glass capsule of exact size and corner radius.
 * Only called on mount / ResizeObserver — never on scroll.
 */
export function generateGlassDisplacementMap({ width, height, radius, bezelWidth }) {
  if (typeof document === 'undefined') return '';
  const w = Math.max(4, Math.round(width));
  const h = Math.max(4, Math.round(height));
  const r = Math.max(0, Math.round(Math.min(radius, w / 2, h / 2)));
  const bezel = Math.max(4, Math.round(Math.min(bezelWidth ?? Math.min(h * 0.42, 24), w / 2, h / 2)));

  // Downscale very large bars slightly for crisp SVG sampling & faster regeneration on resize.
  const scaleFactor = w > 900 ? 0.5 : 1;
  const mw = Math.max(8, Math.round(w * scaleFactor));
  const mh = Math.max(8, Math.round(h * scaleFactor));
  const mr = Math.round(r * scaleFactor);
  const mb = Math.max(3, Math.round(bezel * scaleFactor));

  const key = `${mw}x${mh}:r${mr}:b${mb}`;
  const cached = MAP_CACHE.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = mw;
  canvas.height = mh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const pixels = computeGlassDisplacementPixels(mw, mh, mr, mb);
  const imgData = new ImageData(pixels.data, pixels.width, pixels.height);
  ctx.putImageData(imgData, 0, 0);

  const url = canvas.toDataURL('image/png');
  if (MAP_CACHE.size >= MAX_MAP_CACHE) {
    const oldest = MAP_CACHE.keys().next().value;
    if (oldest !== undefined) MAP_CACHE.delete(oldest);
  }
  MAP_CACHE.set(key, url);
  return url;
}

/**
 * Computes WCAG 2.1 contrast ratio between two sRGB colors [r, g, b].
 */
export function contrastRatio(fgRgb, bgRgb) {
  const lum = ([r, g, b]) => {
    const chan = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  };
  const l1 = lum(fgRgb);
  const l2 = lum(bgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Blends an RGBA foreground tint over an opaque RGB backdrop (e.g. bright poster #FFFFFF).
 */
export function compositeOver([fr, fg, fb, fa], [br, bg, bb]) {
  const a = Math.max(0, Math.min(1, fa));
  return [
    fr * a + br * (1 - a),
    fg * a + bg * (1 - a),
    fb * a + bb * (1 - a),
  ];
}
