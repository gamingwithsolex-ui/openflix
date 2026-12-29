export const LATEST_ANDROID_APP_VERSION = '1.4.3';
export const LATEST_ANDROID_VERSION_CODE = 7;
export const MIN_SUPPORTED_ANDROID_APP_VERSION = '1.4.2';
export const MIN_SUPPORTED_ANDROID_VERSION_CODE = 6;

export const NEW_YEAR_2027_UPDATE_MESSAGE =
  'Happy New Year 2027! 🎉 CINOVA 1.5.0 is here with a fresh new look. Please update to keep watching. Wishing you a wonderful year full of great movies and shows. From the developer of CINOVA';

export const ANDROID_150_GATE_CONFIG = {
  enabled: false,
  minVersion: '1.5.0',
  minVersionCode: 8,
  latestVersion: '1.5.0',
  latestVersionCode: 8,
  message: NEW_YEAR_2027_UPDATE_MESSAGE,
  enforceOnVersionEndpoint: true,
};

/**
 * Resolves the active Android update policy from environment flags.
 * Stays on the existing 1.4.2/1.4.3 defaults unless `ANDROID_150_UPDATE_GATE === "true"`.
 */
export function resolveAndroidUpdatePolicy(env = {}) {
  const flag = String(env?.ANDROID_150_UPDATE_GATE || '').trim().toLowerCase();
  if (flag === 'true') {
    return {
      ...ANDROID_150_GATE_CONFIG,
      enabled: true,
    };
  }
  return {
    enabled: false,
    minVersion: MIN_SUPPORTED_ANDROID_APP_VERSION,
    minVersionCode: MIN_SUPPORTED_ANDROID_VERSION_CODE,
    latestVersion: LATEST_ANDROID_APP_VERSION,
    latestVersionCode: LATEST_ANDROID_VERSION_CODE,
    message: null,
    enforceOnVersionEndpoint: false,
  };
}

export const THIRD_PARTY_ANDROID_BROWSER_RE =
  /EdgA|SamsungBrowser|OPR|Firefox|DuckDuckGo|Brave|UCBrowser|YaBrowser|Vivaldi|MiuiBrowser|Kiwi|XiaoMi|Puffin|Whale|Focus/i;

function parseSemverParts(version = '') {
  const m = String(version || '').trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
}

export function compareAppVersions(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

function readHeader(requestOrHeaders, name) {
  if (!requestOrHeaders) return '';
  const source = requestOrHeaders.headers || requestOrHeaders;
  if (typeof source.get === 'function') {
    return String(source.get(name) || '').trim();
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(source)) {
    if (String(k).toLowerCase() === lower && v !== undefined && v !== null) {
      return Array.isArray(v) ? String(v[0] || '').trim() : String(v).trim();
    }
  }
  return '';
}

export function isDownloadRoutePath(pathname = '/') {
  const clean = String(pathname || '/').split('?')[0].toLowerCase();
  return (
    clean === '/download' ||
    clean === '/download-app' ||
    clean === '/download app' ||
    clean === '/download%20app'
  );
}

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
  if (
    clean.startsWith('/assets/') ||
    clean.startsWith('/ads/') ||
    clean.startsWith('/favicon') ||
    clean.startsWith('/cinova-logo')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true when an older APK shell with DownloadListener support (`CinovaApp/1.1.x`, `1.2.x`, or `1.3.x`)
 * hits `/download` inside its WebView — redirecting to `/cinova.apk` triggers Android `DownloadListener`
 * (`openExternalBrowser`), launching Chrome directly instead of rendering `/download` inside the app.
 */
export function shouldRedirectAppDownloadToChromeApk(
  requestOrHeaders,
  pathname = '/',
  minVersion = MIN_SUPPORTED_ANDROID_APP_VERSION
) {
  if (!isDownloadRoutePath(pathname)) return false;
  const ua = readHeader(requestOrHeaders, 'user-agent');
  const match = ua.match(/\bCinovaApp\/(\d+\.\d+(?:\.\d+)?)/i);
  if (!match) return false;
  const cmp = compareAppVersions(match[1], minVersion);
  return cmp !== null && cmp < 0;
}

export function inspectCinovaAppRequest(
  requestOrHeaders,
  {
    minVersion = MIN_SUPPORTED_ANDROID_APP_VERSION,
    minVersionCode = MIN_SUPPORTED_ANDROID_VERSION_CODE,
    latestVersion = LATEST_ANDROID_APP_VERSION,
    latestVersionCode = LATEST_ANDROID_VERSION_CODE,
  } = {}
) {
  const ua = readHeader(requestOrHeaders, 'user-agent');
  const secChUa = readHeader(requestOrHeaders, 'sec-ch-ua');
  const headerVersion = readHeader(requestOrHeaders, 'x-cinova-app-version');
  const headerCodeRaw = readHeader(requestOrHeaders, 'x-cinova-version-code');
  const headerLegacy = readHeader(requestOrHeaders, 'x-cinova-legacy-app');

  const uaMatch = ua.match(/\bCinovaApp\/(\d+\.\d+(?:\.\d+)?)/i);
  const uaVersion = uaMatch ? uaMatch[1] : null;
  const currentVersion = headerVersion || uaVersion;

  const parsedCode = headerCodeRaw ? Number(headerCodeRaw) : NaN;
  const currentVersionCode = Number.isFinite(parsedCode) && parsedCode > 0 ? parsedCode : null;

  const base = {
    isApp: false,
    isBlocked: false,
    reason: 'ok',
    currentVersion,
    currentVersionCode,
    minVersion,
    minVersionCode,
    latestVersion,
    latestVersionCode,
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

  if (headerLegacy === '1' || headerLegacy.toLowerCase() === 'true') {
    return {
      ...base,
      isApp: true,
      isBlocked: true,
      currentVersion: '1.0.0',
      reason: 'legacy_client_signal',
    };
  }

  if (/Android/i.test(ua) && !THIRD_PARTY_ANDROID_BROWSER_RE.test(ua)) {
    const hasWebViewUaToken = /;\s*wv\b|\bVersion\/\d+/i.test(ua);
    const hasWebViewClientHint =
      /Android WebView/i.test(secChUa) ||
      (/Chromium/i.test(secChUa) && !/Google Chrome/i.test(secChUa));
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

export function buildLegacyAppBlockedPayload(appStatus = {}, { message = null } = {}) {
  const minVersion = appStatus.minVersion || MIN_SUPPORTED_ANDROID_APP_VERSION;
  const latestVersion = appStatus.latestVersion || LATEST_ANDROID_APP_VERSION;
  const currentLabel = appStatus.currentVersion ? `v${appStatus.currentVersion}` : 'an older version';
  const customMessage =
    typeof message === 'string' && message.trim()
      ? message.trim()
      : typeof appStatus.message === 'string' && appStatus.message.trim()
        ? appStatus.message.trim()
        : null;
  return {
    error:
      customMessage ||
      `CINOVA ${currentLabel} is no longer supported. Update to v${latestVersion} to continue using the app.`,
    code: 'APP_UPDATE_REQUIRED',
    updateRequired: true,
    isLegacy: true,
    currentVersion: appStatus.currentVersion || null,
    currentVersionCode: appStatus.currentVersionCode || null,
    minVersion,
    minVersionCode: appStatus.minVersionCode || MIN_SUPPORTED_ANDROID_VERSION_CODE,
    latestVersion,
    latestVersionCode: appStatus.latestVersionCode || LATEST_ANDROID_VERSION_CODE,
    downloadUrl: 'https://cinova.coderxx.workers.dev/download',
    apkUrl: 'https://cinova.coderxx.workers.dev/cinova.apk',
  };
}

export function buildLegacyAppBlockedApiResponse({
  appStatus = {},
  corsHeaders = {},
  message = null,
} = {}) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Cinova-Update-Required': '1',
    'X-Cinova-Min-Version': appStatus.minVersion || MIN_SUPPORTED_ANDROID_APP_VERSION,
  });
  for (const [k, v] of Object.entries(corsHeaders || {})) {
    headers.set(k, v);
  }
  return new Response(JSON.stringify(buildLegacyAppBlockedPayload(appStatus, { message })), {
    status: 426,
    statusText: 'Upgrade Required',
    headers,
  });
}

function escapeHtmlText(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildLegacyAppBlockedHtmlResponse({ appStatus = {}, message = null } = {}) {
  const payload = buildLegacyAppBlockedPayload(appStatus, { message });
  const currentVersionLabel = payload.currentVersion ? `v${escapeHtmlText(payload.currentVersion)}` : 'Older App';
  const latestVersionLabel = `v${escapeHtmlText(payload.latestVersion)}`;
  const bodyCopy =
    typeof message === 'string' && message.trim()
      ? escapeHtmlText(message.trim())
      : `This older version of the CINOVA app is no longer supported on the backend. Tap below to open Chrome and install ${latestVersionLabel}.`;
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Update Required — CINOVA ${latestVersionLabel}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at top, #2a070b 0%, #0d0d10 55%, #070709 100%);
      color: #f5f5f5;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: rgba(20, 20, 24, 0.94);
      border: 1px solid rgba(229, 9, 20, 0.45);
      border-radius: 18px;
      padding: 28px 24px;
      text-align: center;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
    }
    .badge {
      display: inline-block;
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(229, 9, 20, 0.16);
      border: 1px solid rgba(229, 9, 20, 0.45);
      color: #ff8a90;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      margin-bottom: 16px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 24px;
      line-height: 1.25;
      color: #ffffff;
    }
    p {
      margin: 0 0 20px;
      font-size: 14px;
      line-height: 1.6;
      color: #b8b8c2;
    }
    .btn-primary {
      display: block;
      width: 100%;
      padding: 13px 18px;
      border-radius: 10px;
      background: #e50914;
      color: #ffffff;
      text-decoration: none;
      font-weight: 700;
      font-size: 15px;
      margin-bottom: 10px;
    }
    .btn-secondary {
      display: block;
      width: 100%;
      padding: 12px 18px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f5f5f5;
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      margin-bottom: 14px;
    }
    .url-box {
      font-size: 12px;
      color: #9e9eaa;
      word-break: break-all;
      background: rgba(0, 0, 0, 0.4);
      padding: 10px 12px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
  </style>
</head>
<body>
  <main class="card" data-update-required="true">
    <div class="badge">Update Required</div>
    <h1>Please Update CINOVA (${currentVersionLabel} &rarr; ${latestVersionLabel})</h1>
    <p>${bodyCopy}</p>
    <a class="btn-primary" href="/cinova.apk" download="CINOVA-${latestVersionLabel}.apk">Update in Chrome (Download ${latestVersionLabel} APK)</a>
    <button type="button" id="copy-chrome-url" class="btn-secondary" style="cursor:pointer;">Copy Chrome Download Link</button>
    <div class="url-box" id="chrome-url-hint">https://cinova.coderxx.workers.dev/download</div>
  </main>
  <script>
    (function () {
      var btn = document.getElementById('copy-chrome-url');
      if (!btn) return;
      btn.addEventListener('click', function () {
        var target = 'https://cinova.coderxx.workers.dev/download';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(target).then(function () {
            btn.textContent = 'Copied! Open Chrome and paste URL';
          }).catch(function () {
            btn.textContent = target;
          });
        } else {
          btn.textContent = target;
        }
      });
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 426,
    statusText: 'Upgrade Required',
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, private',
      Pragma: 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "frame-ancestors 'none'",
      'Accept-CH': 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform',
      'Critical-CH': 'Sec-CH-UA',
      'X-Cinova-Update-Required': '1',
      'X-Cinova-Min-Version': payload.minVersion,
    },
  });
}
