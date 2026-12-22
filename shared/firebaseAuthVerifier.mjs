const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_JWKS_TTL_MS = 60 * 60 * 1000;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

const jwksCache = new Map();

function base64UrlToBytes(input) {
  const normalized = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJsonBase64Url(segment) {
  return JSON.parse(decoder.decode(base64UrlToBytes(segment)));
}

function parseCacheControlMaxAgeMs(headerValue) {
  const match = String(headerValue || '').match(/max-age=(\d+)/i);
  if (!match) return DEFAULT_JWKS_TTL_MS;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_JWKS_TTL_MS;
  return Math.min(Math.max(seconds, 60), 24 * 60 * 60) * 1000;
}

async function loadFirebaseJwks({ fetchImpl = fetch, jwksUrl = FIREBASE_JWKS_URL, forceRefresh = false } = {}) {
  const cached = jwksCache.get(jwksUrl);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.keys;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetchImpl(jwksUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Unable to load Firebase public keys (${res.status}).`);
    }
    const data = await res.json();
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    if (keys.length === 0) {
      throw new Error('Firebase JWKS response contained no keys.');
    }
    const ttlMs = parseCacheControlMaxAgeMs(res.headers?.get?.('cache-control'));
    jwksCache.set(jwksUrl, { keys, expiresAt: Date.now() + ttlMs });
    return keys;
  } finally {
    clearTimeout(timer);
  }
}

export function clearFirebaseJwksCache() {
  jwksCache.clear();
}

/**
 * Verifies a Firebase Auth ID token JWT in Cloudflare Workers & Node.js using
 * Web Crypto RS256 against Google's Secure Token public JWK certificates.
 */
export async function verifyFirebaseIdToken(
  idToken,
  {
    projectId,
    fetchImpl = fetch,
    jwksUrl = FIREBASE_JWKS_URL,
    nowMs = Date.now(),
  } = {}
) {
  const cleanProjectId = String(projectId || '').trim();
  if (!cleanProjectId) {
    throw new Error('FIREBASE_PROJECT_ID is not configured.');
  }

  const rawToken = String(idToken || '').trim();
  const parts = rawToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error('Invalid Firebase ID token format.');
  }

  let header;
  let payload;
  try {
    header = parseJsonBase64Url(parts[0]);
    payload = parseJsonBase64Url(parts[1]);
  } catch {
    throw new Error('Malformed Firebase ID token payload.');
  }

  if (header?.alg !== 'RS256' || !header?.kid) {
    throw new Error('Unsupported Firebase token signing algorithm.');
  }

  let keys = await loadFirebaseJwks({ fetchImpl, jwksUrl, forceRefresh: false });
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    const cache = jwksCache.get(jwksUrl);
    const canForceRefresh = !cache || Date.now() - (cache.lastForceRefreshAt || 0) >= 60_000;
    if (canForceRefresh) {
      keys = await loadFirebaseJwks({ fetchImpl, jwksUrl, forceRefresh: true });
      const updated = jwksCache.get(jwksUrl);
      if (updated) updated.lastForceRefreshAt = Date.now();
      jwk = keys.find((k) => k.kid === header.kid);
    }
  }
  if (!jwk) {
    throw new Error('Unknown Firebase signing key.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signingInput = encoder.encode(`${parts[0]}.${parts[1]}`);
  const signatureBytes = base64UrlToBytes(parts[2]);
  const signatureValid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signingInput
  );
  if (!signatureValid) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const nowSec = Math.floor(nowMs / 1000);
  const expectedIssuer = `https://securetoken.google.com/${cleanProjectId}`;

  if (payload?.iss !== expectedIssuer) {
    throw new Error('Invalid Firebase token issuer.');
  }
  if (payload?.aud !== cleanProjectId) {
    throw new Error('Invalid Firebase token audience.');
  }
  if (typeof payload?.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Invalid Firebase subject.');
  }
  if (!Number.isFinite(payload?.exp) || payload.exp <= nowSec) {
    throw new Error('Firebase token has expired.');
  }
  if (!Number.isFinite(payload?.iat) || payload.iat > nowSec + 300) {
    throw new Error('Firebase token issued-at timestamp is invalid.');
  }
  if (!Number.isFinite(payload?.auth_time) || payload.auth_time > nowSec + 300) {
    throw new Error('Firebase auth_time timestamp is invalid.');
  }

  let picture = '';
  if (typeof payload.picture === 'string' && payload.picture.trim()) {
    try {
      const parsedPic = new URL(payload.picture.trim());
      if (parsedPic.protocol === 'https:' && parsedPic.href.length <= 512) {
        picture = parsedPic.href;
      }
    } catch {
      picture = '';
    }
  }

  return {
    uid: payload.sub.trim(),
    email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
    emailVerified: Boolean(payload.email_verified),
    name: typeof payload.name === 'string' ? payload.name.trim().slice(0, 60) : '',
    picture,
    authTime: payload.auth_time,
    signInProvider: payload?.firebase?.sign_in_provider || '',
  };
}
