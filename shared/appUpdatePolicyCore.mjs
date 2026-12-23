/**
 * Pure, runtime-agnostic decision functions extracted from `shared/appUpdatePolicy.mjs`.
 * Zero Web API (`Request`/`Headers`/`Response`) dependencies so it can be gated and ported to Rust.
 */

export const LATEST_ANDROID_APP_VERSION = '1.4.3';
export const LATEST_ANDROID_VERSION_CODE = 7;
export const MIN_SUPPORTED_ANDROID_APP_VERSION = '1.4.2';
export const MIN_SUPPORTED_ANDROID_VERSION_CODE = 6;

const THIRD_PARTY_ANDROID_BROWSER_RE =
  /EdgA|SamsungBrowser|OPR|Firefox|DuckDuckGo|Brave|UCBrowser|YaBrowser|Vivaldi|MiuiBrowser|Kiwi|XiaoMi|Puffin|Whale|Focus/i;

/**
 * @param {string} a
 * @param {string} b
 * @returns {number | null}
 */
export function compareAppVersions(a, b) {
  const ma = String(a || '').trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  const mb = String(b || '').trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!ma || !mb) return null;
  const pa = [Number(ma[1]), Number(ma[2]), Number(ma[3] || 0)];
  const pb = [Number(mb[1]), Number(mb[2]), Number(mb[3] || 0)];
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isDownloadRoutePath(pathname = '/') {
  const clean = String(pathname || '/').split('?')[0].toLowerCase();
  return (
    clean === '/download' ||
    clean === '/download-app' ||
    clean === '/download app' ||
    clean === '/download%20app'
  );
}

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isUpdateEnforcementExemptPath(pathname = '/') {
  const clean = String(pathname || '/').split('?')[0].toLowerCase();
  if (
    isDownloadRoutePath(clean) ||
    clean === '/cinova.apk' ||
    clean === '/api/app/version' ||
    clean === '/api/health' ||
    clean === '/api/streams/media' ||
    clean === '/api/streams/subtitle' ||
    clean === '/embed/player' ||
    clean === '/manifest.json' ||
    clean === '/robots.txt' ||
    clean === '/sitemap.xml'
  ) {
    return true;
  }
  return (
    clean.startsWith('/assets/') ||
    clean.startsWith('/ads/') ||
    clean.startsWith('/favicon') ||
    clean.startsWith('/cinova-logo')
  );
}

/**
 * @param {string} userAgent
 * @param {string} pathname
 * @param {string} minVersion
 * @returns {boolean}
 */
export function shouldRedirectDownloadUa(
  userAgent = '',
  pathname = '/',
  minVersion = MIN_SUPPORTED_ANDROID_APP_VERSION
) {
  if (!isDownloadRoutePath(pathname)) return false;
  const match = String(userAgent || '').trim().match(/\bCinovaApp\/(\d+\.\d+(?:\.\d+)?)/i);
  if (!match) return false;
  const cmp = compareAppVersions(match[1], minVersion);
  return cmp !== null && cmp < 0;
}

/**
 * Pure classification logic behind `inspectCinovaAppRequest`.
 * @param {string} ua
 * @param {string} secChUa
 * @param {string} headerVersion
 * @param {string} headerCodeRaw
 * @param {string} headerLegacy
 * @param {string} minVersion
 * @param {number} minVersionCode
 * @returns {{isApp: boolean, isBlocked: boolean, reason: string, currentVersion: string | null, currentVersionCode: number | null, minVersion: string, minVersionCode: number, latestVersion: string, latestVersionCode: number}}
 */
export function classifyCinovaAppHeaders(
  ua = '',
  secChUa = '',
  headerVersion = '',
  headerCodeRaw = '',
  headerLegacy = '',
  minVersion = MIN_SUPPORTED_ANDROID_APP_VERSION,
  minVersionCode = MIN_SUPPORTED_ANDROID_VERSION_CODE
) {
  const uaClean = String(ua || '').trim();
  const chClean = String(secChUa || '').trim();
  const verClean = String(headerVersion || '').trim();
  const codeClean = String(headerCodeRaw || '').trim();
  const legacyClean = String(headerLegacy || '').trim();

  const uaMatch = uaClean.match(/\bCinovaApp\/(\d+\.\d+(?:\.\d+)?)/i);
  const uaVersion = uaMatch ? uaMatch[1] : null;
  const currentVersion = verClean || uaVersion;

  const parsedCode = codeClean ? Number(codeClean) : NaN;
  const currentVersionCode = Number.isFinite(parsedCode) && parsedCode > 0 ? parsedCode : null;

  const base = {
    isApp: false,
    isBlocked: false,
    reason: 'ok',
    currentVersion,
    currentVersionCode,
    minVersion,
    minVersionCode,
    latestVersion: LATEST_ANDROID_APP_VERSION,
    latestVersionCode: LATEST_ANDROID_VERSION_CODE,
  };

  if (currentVersionCode !== null || currentVersion) {
    const blockedByCode =
      currentVersionCode !== null ? currentVersionCode < minVersionCode : false;
    const cmp = currentVersion ? compareAppVersions(currentVersion, minVersion) : null;
    const blockedByVersion = cmp !== null ? cmp < 0 : false;
    const isBlocked = blockedByCode || (currentVersionCode === null && blockedByVersion);
    return {
      ...base,
      isApp: true,
      isBlocked,
      reason: isBlocked ? 'version_too_old' : 'supported_app_version',
    };
  }

  if (legacyClean === '1' || legacyClean.toLowerCase() === 'true') {
    return {
      ...base,
      isApp: true,
      isBlocked: true,
      currentVersion: '1.0.0',
      reason: 'legacy_client_signal',
    };
  }

  if (/Android/i.test(uaClean) && !THIRD_PARTY_ANDROID_BROWSER_RE.test(uaClean)) {
    const hasWebViewUaToken = /;\s*wv\b|\bVersion\/\d+/i.test(uaClean);
    const hasWebViewClientHint =
      /Android WebView/i.test(chClean) ||
      (/Chromium/i.test(chClean) && !/Google Chrome/i.test(chClean));
    if (hasWebViewUaToken || hasWebViewClientHint) {
      return {
        ...base,
        isApp: true,
        isBlocked: true,
        currentVersion: '1.0.0',
        reason: hasWebViewClientHint ? 'legacy_webview_client_hint' : 'legacy_webview_ua',
      };
    }
  }

  return base;
}
