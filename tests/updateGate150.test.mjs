import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANDROID_150_GATE_CONFIG,
  LATEST_ANDROID_APP_VERSION,
  LATEST_ANDROID_VERSION_CODE,
  MIN_SUPPORTED_ANDROID_APP_VERSION,
  MIN_SUPPORTED_ANDROID_VERSION_CODE,
  NEW_YEAR_2027_UPDATE_MESSAGE,
  inspectCinovaAppRequest,
  resolveAndroidUpdatePolicy,
  shouldRedirectAppDownloadToChromeApk,
} from '../shared/appUpdatePolicy.mjs';
import { createApiHandler } from '../shared/apiHandlers.mjs';
import workerModule from '../worker/index.mjs';

const EXPECTED_MESSAGE =
  'Happy New Year 2027! 🎉 CINOVA 1.5.0 is here with a fresh new look. Please update to keep watching. Wishing you a wonderful year full of great movies and shows. From the developer of CINOVA';

const APP_142 = {
  'user-agent': 'CinovaApp/1.4.2 (Android; Native Rust)',
  'x-cinova-app-version': '1.4.2',
  'x-cinova-version-code': '6',
};
const APP_143 = {
  'user-agent': 'CinovaApp/1.4.3 (Android; Native Rust)',
  'x-cinova-app-version': '1.4.3',
  'x-cinova-version-code': '7',
};
const APP_150 = {
  'user-agent': 'CinovaApp/1.5.0 (Android; Native Rust)',
  'x-cinova-app-version': '1.5.0',
  'x-cinova-version-code': '8',
};
const LEGACY_WEBVIEW = {
  'user-agent':
    'Mozilla/5.0 (Linux; Android 14; SM-G991B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  'sec-ch-ua': '"Android WebView";v="131", "Chromium";v="131"',
};
const BROWSERS = [
  {
    name: 'Android Chrome',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Linux; Android 15; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36',
      'sec-ch-ua': '"Google Chrome";v="135", "Chromium";v="135"',
    },
  },
  {
    name: 'iOS Safari',
    headers: {
      'user-agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
    },
  },
  {
    name: 'Desktop Edge',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0',
    },
  },
  {
    name: 'Android Firefox',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0',
    },
  },
  {
    name: 'Samsung Internet',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/131.0.0.0 Mobile Safari/537.36',
    },
  },
];

function makeAssetsStub() {
  return {
    fetch: async () =>
      new Response('<html><head></head><body>WEB_OK</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  };
}

test('1.5.0 update gate defaults to OFF with existing 1.4.2/1.4.3 policy untouched', async () => {
  assert.equal(ANDROID_150_GATE_CONFIG.enabled, false);
  assert.equal(NEW_YEAR_2027_UPDATE_MESSAGE, EXPECTED_MESSAGE);
  assert.equal(MIN_SUPPORTED_ANDROID_APP_VERSION, '1.4.2');
  assert.equal(MIN_SUPPORTED_ANDROID_VERSION_CODE, 6);
  assert.equal(LATEST_ANDROID_APP_VERSION, '1.4.3');
  assert.equal(LATEST_ANDROID_VERSION_CODE, 7);

  for (const env of [{}, { ANDROID_150_UPDATE_GATE: 'false' }, { ANDROID_150_UPDATE_GATE: '' }]) {
    const policy = resolveAndroidUpdatePolicy(env);
    assert.equal(policy.enabled, false);
    assert.equal(policy.minVersion, '1.4.2');
    assert.equal(policy.minVersionCode, 6);
    assert.equal(policy.enforceOnVersionEndpoint, false);
    assert.equal(inspectCinovaAppRequest(APP_142, policy).isBlocked, false);
    assert.equal(inspectCinovaAppRequest(APP_143, policy).isBlocked, false);
    assert.equal(inspectCinovaAppRequest(APP_150, policy).isBlocked, false);
    assert.equal(shouldRedirectAppDownloadToChromeApk(APP_143, '/download', policy.minVersion), false);
  }

  const handler = createApiHandler({ db: null, secrets: {} });
  const res143 = await handler(new Request('https://cinova.example/api/app/version', { headers: APP_143 }));
  assert.equal(res143.status, 200);
  const body143 = await res143.json();
  assert.equal(body143.minVersion, '1.4.2');
  assert.equal(body143.client.isBlocked, false);

  const workerRes143 = await workerModule.fetch(
    new Request('https://cinova.example/', { headers: APP_143 }),
    { ASSETS: makeAssetsStub() },
    { waitUntil: () => {} }
  );
  assert.equal(workerRes143.status, 200);
});

test('when ANDROID_150_UPDATE_GATE=true, blocks all Android versions below 1.5.0 with exact New Year message', async () => {
  const env = { ANDROID_150_UPDATE_GATE: 'true' };
  const policy = resolveAndroidUpdatePolicy(env);
  assert.equal(policy.enabled, true);
  assert.equal(policy.minVersion, '1.5.0');
  assert.equal(policy.minVersionCode, 8);
  assert.equal(policy.latestVersion, '1.5.0');
  assert.equal(policy.latestVersionCode, 8);
  assert.equal(policy.enforceOnVersionEndpoint, true);

  // Unit classification checks
  for (const headers of [APP_142, APP_143, LEGACY_WEBVIEW]) {
    const status = inspectCinovaAppRequest(headers, policy);
    assert.equal(status.isApp, true);
    assert.equal(status.isBlocked, true);
    assert.equal(status.minVersion, '1.5.0');
    assert.equal(status.minVersionCode, 8);
  }
  assert.equal(
    inspectCinovaAppRequest(
      { 'user-agent': 'CinovaApp/1.4.3 (Android; Native Rust)' },
      policy
    ).isBlocked,
    true
  );
  assert.equal(
    inspectCinovaAppRequest(
      { 'user-agent': 'CinovaApp/1.5.0 (Android; Native Rust)' },
      policy
    ).isBlocked,
    false
  );
  assert.equal(inspectCinovaAppRequest(APP_150, policy).isBlocked, false);
  assert.equal(shouldRedirectAppDownloadToChromeApk(APP_143, '/download', policy.minVersion), true);
  assert.equal(shouldRedirectAppDownloadToChromeApk(APP_150, '/download', policy.minVersion), false);

  const handler = createApiHandler({ db: null, secrets: env });

  // /api/health reflects active policy when enabled
  const healthRes = await handler(new Request('https://cinova.example/api/health'));
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.minAndroidVersion, '1.5.0');
  assert.equal(health.latestAndroidVersion, '1.5.0');

  // /api/app/version returns HTTP 426 with exact New Year message so 1.4.3 displays it verbatim
  for (const headers of [APP_142, APP_143, LEGACY_WEBVIEW]) {
    const verRes = await handler(new Request('https://cinova.example/api/app/version', { headers }));
    assert.equal(verRes.status, 426);
    const verBody = await verRes.json();
    assert.equal(verBody.error, EXPECTED_MESSAGE);
    assert.equal(verBody.code, 'APP_UPDATE_REQUIRED');
    assert.equal(verBody.minVersion, '1.5.0');
    assert.equal(verBody.minVersionCode, 8);
    assert.equal(verBody.downloadUrl, 'https://cinova.coderxx.workers.dev/download');
    assert.equal(verBody.apkUrl, 'https://cinova.coderxx.workers.dev/cinova.apk');

    const apiRes = await handler(new Request('https://cinova.example/api/tmdb/trending/all/day', { headers }));
    assert.equal(apiRes.status, 426);
    const apiBody = await apiRes.json();
    assert.equal(apiBody.error, EXPECTED_MESSAGE);
  }

  // Worker HTML route serves 426 with exact New Year message and Chrome APK link to blocked apps
  const htmlBlockedRes = await workerModule.fetch(
    new Request('https://cinova.example/', { headers: LEGACY_WEBVIEW }),
    { ...env, ASSETS: makeAssetsStub() },
    { waitUntil: () => {} }
  );
  assert.equal(htmlBlockedRes.status, 426);
  const htmlText = await htmlBlockedRes.text();
  assert.ok(htmlText.includes(EXPECTED_MESSAGE));
  assert.ok(htmlText.includes('href="/cinova.apk"'));

  // /download redirects blocked CinovaApp UA directly to /cinova.apk
  const dlRedirect = await workerModule.fetch(
    new Request('https://cinova.example/download', { headers: APP_143 }),
    { ...env, ASSETS: makeAssetsStub() },
    { waitUntil: () => {} }
  );
  assert.equal(dlRedirect.status, 302);
  assert.equal(dlRedirect.headers.get('Location'), 'https://cinova.coderxx.workers.dev/cinova.apk');

  // 1.5.0 (build 8) passes /api/app/version and HTML routes
  const ver150 = await handler(new Request('https://cinova.example/api/app/version', { headers: APP_150 }));
  assert.equal(ver150.status, 200);
  const body150 = await ver150.json();
  assert.equal(body150.client.isBlocked, false);
  const html150 = await workerModule.fetch(
    new Request('https://cinova.example/', { headers: APP_150 }),
    { ...env, ASSETS: makeAssetsStub() },
    { waitUntil: () => {} }
  );
  assert.equal(html150.status, 200);

  // Web browsers are NEVER blocked even when ANDROID_150_UPDATE_GATE=true
  for (const browser of BROWSERS) {
    assert.equal(inspectCinovaAppRequest(browser.headers, policy).isBlocked, false, browser.name);
    const verBrowser = await handler(
      new Request('https://cinova.example/api/app/version', { headers: browser.headers })
    );
    assert.equal(verBrowser.status, 200, `${browser.name} /api/app/version`);
    const htmlBrowser = await workerModule.fetch(
      new Request('https://cinova.example/', { headers: browser.headers }),
      { ...env, ASSETS: makeAssetsStub() },
      { waitUntil: () => {} }
    );
    assert.equal(htmlBrowser.status, 200, `${browser.name} HTML`);
  }
});
