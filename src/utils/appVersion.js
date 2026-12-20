import {
  compareAppVersions,
  LATEST_ANDROID_APP_VERSION,
  LATEST_ANDROID_VERSION_CODE,
  MIN_SUPPORTED_ANDROID_APP_VERSION,
  MIN_SUPPORTED_ANDROID_VERSION_CODE,
  THIRD_PARTY_ANDROID_BROWSER_RE,
} from '../../shared/appUpdatePolicy.mjs';

export {
  compareAppVersions,
  LATEST_ANDROID_APP_VERSION,
  LATEST_ANDROID_VERSION_CODE,
  MIN_SUPPORTED_ANDROID_APP_VERSION,
  MIN_SUPPORTED_ANDROID_VERSION_CODE,
};

/**
 * Inspect whether the current client is running inside CINOVA's Android app shell
 * and whether its version is older than the latest release (`LATEST_ANDROID_APP_VERSION`).
 * Covers:
 * - v1.1.0 / v1.2.0 / future APK builds via `window.CinovaApp` bridge or `CinovaApp/x.y.z` UA
 * - v1.0.0 WebView builds (no JS bridge, `; wv)` stripped) via UA Client Hints brands, WebView tokens,
 *   missing Notification API, or missing Web Push (`PushManager`) in secure contexts
 */
export function getCinovaAppUpdateState({
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  const base = {
    isApp: false,
    isLegacy: false,
    currentVersion: null,
    currentVersionCode: null,
    latestVersion: LATEST_ANDROID_APP_VERSION,
    latestVersionCode: LATEST_ANDROID_VERSION_CODE,
    minVersion: MIN_SUPPORTED_ANDROID_APP_VERSION,
    minVersionCode: MIN_SUPPORTED_ANDROID_VERSION_CODE,
  };

  if (!win || !nav) return base;

  const ua = String(nav.userAgent || '');
  const cinovaMatch = ua.match(/\bCinovaApp\/(\d+\.\d+(?:\.\d+)?)/i);
  const uaVersion = cinovaMatch ? cinovaMatch[1] : null;

  const bridge = win.CinovaApp;
  let bridgeCode = null;
  let bridgeName = null;
  if (bridge) {
    if (typeof bridge.getVersionCode === 'function') {
      try {
        const code = Number(bridge.getVersionCode());
        if (Number.isFinite(code) && code > 0) bridgeCode = code;
      } catch {
        // Ignore bridge access error
      }
    }
    if (typeof bridge.getVersionName === 'function') {
      try {
        const name = String(bridge.getVersionName() || '').trim();
        if (name) bridgeName = name;
      } catch {
        // Ignore bridge access error
      }
    }
  }

  const detectedVersion = bridgeName || uaVersion;
  if (bridgeCode !== null || detectedVersion) {
    const olderByCode = bridgeCode !== null ? bridgeCode < MIN_SUPPORTED_ANDROID_VERSION_CODE : false;
    const cmp = detectedVersion ? compareAppVersions(detectedVersion, MIN_SUPPORTED_ANDROID_APP_VERSION) : null;
    const olderBySemver = cmp !== null ? cmp < 0 : false;
    return {
      ...base,
      isApp: true,
      isLegacy: olderByCode || (bridgeCode === null && olderBySemver),
      currentVersion: detectedVersion,
      currentVersionCode: bridgeCode,
    };
  }

  if (!/Android/i.test(ua)) {
    return base;
  }

  if (THIRD_PARTY_ANDROID_BROWSER_RE.test(ua)) {
    return base;
  }

  try {
    if (
      win.matchMedia?.('(display-mode: standalone)')?.matches ||
      nav.standalone === true
    ) {
      return base;
    }
  } catch {
    // Ignore matchMedia failure
  }

  // Standard Android WebView markers when unstripped
  if (/;\s*wv\b|\bVersion\/\d+/i.test(ua)) {
    return { ...base, isApp: true, isLegacy: true, currentVersion: '1.0.0' };
  }

  // Chromium User-Agent Client Hints expose "Android WebView" (and omit "Google Chrome")
  // even when MainActivity strips "; wv)" from navigator.userAgent.
  const brands = Array.isArray(nav.userAgentData?.brands) ? nav.userAgentData.brands : [];
  if (brands.length > 0) {
    const hasWebViewBrand = brands.some((b) => /WebView/i.test(String(b?.brand || '')));
    const hasGoogleChrome = brands.some((b) => /Google Chrome/i.test(String(b?.brand || '')));
    const hasChromium = brands.some((b) => /Chromium/i.test(String(b?.brand || '')));
    if (hasWebViewBrand || (hasChromium && !hasGoogleChrome)) {
      return { ...base, isApp: true, isLegacy: true, currentVersion: '1.0.0' };
    }
  }

  if (!/Chrome\/\d+/i.test(ua)) {
    return { ...base, isApp: true, isLegacy: true, currentVersion: '1.0.0' };
  }

  if (typeof win.Notification === 'undefined' && !win.chrome?.runtime) {
    return { ...base, isApp: true, isLegacy: true, currentVersion: '1.0.0' };
  }

  // Fallback for newer OEM Android WebViews where Notification may exist but Web Push does not
  if (
    win.isSecureContext === true &&
    typeof win.PushManager === 'undefined' &&
    !win.chrome?.runtime
  ) {
    return { ...base, isApp: true, isLegacy: true, currentVersion: '1.0.0' };
  }

  return base;
}

export function detectLegacyCinovaAndroidApp(options = {}) {
  return getCinovaAppUpdateState(options).isLegacy;
}

/**
 * Open the /download or APK update flow in Chrome when running inside any CINOVA Android APK:
 * - v1.3.0+: `window.CinovaApp.openInBrowser(downloadUrl)` opens Chrome on `/download`
 * - v1.1.0 / v1.2.0 / v1.3.0 fallback: navigating WebView to `/cinova.apk` triggers `DownloadListener` -> Chrome
 * - v1.0.0 WebView (no CinovaApp bridge): never navigates in-app to `/download`; calls `onLegacyWebViewManualOpen` or copies link
 * - Standard web browsers: navigates SPA to `'download'`
 */
export function openDownloadPageInBrowser({
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  downloadUrl = 'https://cinova.coderxx.workers.dev/download',
  apkUrl = 'https://cinova.coderxx.workers.dev/cinova.apk',
  onInAppNavigate = null,
  onLegacyWebViewManualOpen = null,
} = {}) {
  const bridge = win?.CinovaApp;
  if (bridge && typeof bridge.openInBrowser === 'function') {
    try {
      if (bridge.openInBrowser(downloadUrl)) {
        return 'external-bridge';
      }
    } catch {
      // Fall back below if bridge throws
    }
  }

  const state = getCinovaAppUpdateState({ win, nav });
  const hasDownloadListenerApp =
    Boolean(bridge) || /\bCinovaApp\/1\.[123](?:\.\d+)?\b/i.test(String(nav?.userAgent || ''));
  if (hasDownloadListenerApp) {
    if (win?.location?.assign) {
      win.location.assign(apkUrl);
      return 'external-apk';
    }
  }

  if (state.isApp && state.isLegacy) {
    if (typeof onLegacyWebViewManualOpen === 'function') {
      onLegacyWebViewManualOpen(downloadUrl);
      return 'manual-browser';
    }
    if (win?.location?.assign) {
      win.location.assign(apkUrl);
      return 'external-apk';
    }
  }

  if (typeof onInAppNavigate === 'function') {
    onInAppNavigate('download');
    return 'in-app';
  }

  if (win?.location?.assign) {
    win.location.assign(downloadUrl);
    return 'location';
  }

  return 'none';
}

/**
 * Attach legacy app version signaling headers on same-origin `/api/*` fetches
 * and invoke `onUpdateRequired(payload)` whenever the backend returns `426`.
 */
export function installAppUpdateFetchGuard({
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
  onUpdateRequired = null,
} = {}) {
  if (!win || typeof win.fetch !== 'function') return () => {};
  const originalFetch = win.fetch.bind(win);

  win.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    const isSameOriginApi =
      urlStr.startsWith('/api/') ||
      (win.location?.origin && urlStr.startsWith(`${win.location.origin}/api/`));

    let nextInit = init;
    if (isSameOriginApi) {
      const state = getCinovaAppUpdateState({ win, nav });
      const headers = new Headers(init?.headers || (typeof input !== 'string' ? input?.headers : undefined));
      if (state.isLegacy && !headers.has('X-Cinova-Legacy-App')) {
        headers.set('X-Cinova-Legacy-App', '1');
      }
      if (state.currentVersion && !headers.has('X-Cinova-App-Version')) {
        headers.set('X-Cinova-App-Version', state.currentVersion);
      }
      if (state.currentVersionCode && !headers.has('X-Cinova-Version-Code')) {
        headers.set('X-Cinova-Version-Code', String(state.currentVersionCode));
      }
      nextInit = { ...init, headers };
    }

    const response = await originalFetch(input, nextInit);
    if (isSameOriginApi && response.status === 426) {
      response
        .clone()
        .json()
        .then((payload) => {
          onUpdateRequired?.(payload);
        })
        .catch(() => {
          onUpdateRequired?.({ updateRequired: true });
        });
    }
    return response;
  };

  return () => {
    win.fetch = originalFetch;
  };
}
