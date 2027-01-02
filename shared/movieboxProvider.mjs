const MOVIEBOX_GATEWAYS = [
  'https://apig.inmoviebox.com',
  'https://api5.aoneroom.com',
];
const MOVIEBOX_H5_BASE_URL = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const MOVIEBOX_H5_BASE_URLS = [
  'https://h5-api.aoneroom.com/wefeed-h5api-bff',
  'https://moviebox.ph/wefeed-h5api-bff',
];
const MOVIEBOX_H5_DEFAULT_ORIGIN = 'https://mzfi.me';
const MOVIEBOX_H5_TOKEN_CACHE_KEY = 'moviebox:h5-token:v1';
const MOVIEBOX_H5_DOMAIN_CACHE_KEY = 'moviebox:h5-domain:v1';
const MOVIEBOX_H5_TTL_MS = 5 * 60 * 1000;
const MOVIEBOX_H5_DOMAIN_TTL_MS = 6 * 60 * 60 * 1000;
const inflightH5SessionByCache = new WeakMap();
const MOVIEBOX_GATEWAY_URL = MOVIEBOX_GATEWAYS[0];
const MOVIEBOX_SECRET_B64 = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
const MOVIEBOX_GUEST_CACHE_KEY = 'moviebox:guest-token:v1';
const MOVIEBOX_GUEST_TTL_MS = 12 * 60 * 60 * 1000;
const MOVIEBOX_GUEST_TTL_SEC = 12 * 60 * 60;

const ALLOWED_MEDIA_HOST_SUFFIXES = [
  'hakunaymatata.com',
  'aoneroom.com',
  'inmoviebox.com',
];

const TRAP_URL_FRAGMENTS = [
  'notice.mp4',
  '1c7de0bd3393702d9191801f15f88f8d',
  '9a0461bc39da389663bf3dbb17091d3f',
  '80da52722ee7de7a4303290af6783424',
  'b164fbfb4347792950bdfbfb563d39d9',
];

const utf8Encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Pure-JS RFC 1321 MD5 & HMAC-MD5 (Cloudflare Workers WebCrypto lacks MD5)
// ---------------------------------------------------------------------------
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Uint32Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
);

function toUtf8Bytes(input) {
  return input instanceof Uint8Array ? input : utf8Encoder.encode(String(input ?? ''));
}

export function md5Bytes(input) {
  const bytes = toUtf8Bytes(input);
  const bitLen = bytes.length * 8;
  const paddedLen = (((bytes.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < 64; i += 1) {
      let f;
      let g;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }

      const word = view.getUint32(offset + g * 4, true);
      const sum = (a + f + MD5_K[i] + word) >>> 0;
      const shift = MD5_S[i];
      const rot = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rot) >>> 0;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

export function md5Hex(input) {
  return Array.from(md5Bytes(input))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function hmacMd5Base64(keyBytes, message) {
  const blockSize = 64;
  const normKey = keyBytes.length > blockSize ? md5Bytes(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize);
  const iPad = new Uint8Array(blockSize);
  oPad.fill(0x5c);
  iPad.fill(0x36);

  for (let i = 0; i < normKey.length; i += 1) {
    oPad[i] ^= normKey[i];
    iPad[i] ^= normKey[i];
  }

  const msgBytes = toUtf8Bytes(message);
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(iPad, 0);
  innerInput.set(msgBytes, blockSize);
  const innerHash = md5Bytes(innerInput);

  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oPad, 0);
  outerInput.set(innerHash, blockSize);
  return bytesToBase64(md5Bytes(outerInput));
}

export function generateMovieBoxClientToken(nowMs = Date.now()) {
  const ts = String(nowMs);
  const reversed = ts.split('').reverse().join('');
  return `${ts},${md5Hex(reversed)}`;
}

export function generateMovieBoxSignature(method, requestUrl, bodyStr = '', timestamp = Date.now()) {
  const parsed = new URL(requestUrl);
  const sortedParams = Array.from(parsed.searchParams.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const resource = sortedParams ? `${parsed.pathname}?${sortedParams}` : parsed.pathname;
  const bodyMd5 = bodyStr ? md5Hex(bodyStr.slice(0, 0x19000)) : '';
  const canonical = [
    String(method || 'GET').toUpperCase(),
    'application/json',
    'application/json;charset=UTF-8',
    bodyStr ? String(bodyStr.length) : '',
    String(timestamp),
    bodyMd5,
    resource,
  ].join('\n');

  const keyBytes = base64ToBytes(MOVIEBOX_SECRET_B64);
  const sigB64 = hmacMd5Base64(keyBytes, canonical);
  return `${timestamp}|2|${sigB64}`;
}

export function normalizeMovieBoxReferer(rawRef) {
  const cleaned = String(rawRef || '').replace(/[\r\n\0]/g, '').trim();
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

const H5_PLAYER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function buildMovieBoxMediaHeaders({ referer = '', cookie = '', range = '' } = {}) {
  const validReferer = normalizeMovieBoxReferer(referer);
  const headers = {
    'User-Agent': validReferer ? H5_PLAYER_USER_AGENT : 'ExoPlayerLib/2.18.7',
  };
  const cleanRange = String(range || '').replace(/[\r\n]/g, '').trim();
  if (cleanRange) {
    headers.Range = cleanRange;
  }
  const cleanCookie = String(cookie || '').replace(/[\r\n]/g, '').trim();
  if (cleanCookie) {
    headers.Cookie = cleanCookie;
  }
  if (validReferer) {
    headers.Referer = validReferer;
    headers.Origin = new URL(validReferer).origin;
  }
  return headers;
}

export function isAllowedMovieBoxMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_MEDIA_HOST_SUFFIXES.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`)
    );
  } catch {
    return false;
  }
}

export function isTrapStreamUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return true;
  const lower = rawUrl.toLowerCase();
  if (TRAP_URL_FRAGMENTS.some((frag) => lower.includes(frag))) return true;
  if (lower.includes('macdn.aoneroom.com') && lower.includes('/other/')) return true;
  return false;
}

export function isPlayableDirectMediaUrl(rawUrl) {
  if (!isAllowedMovieBoxMediaUrl(rawUrl) || isTrapStreamUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLowerCase();
    return (
      pathname.endsWith('.mp4') ||
      pathname.endsWith('.m3u8') ||
      pathname.includes('/resource/')
    );
  } catch {
    return false;
  }
}

export function convertSrtToVtt(srtText) {
  const normalized = String(srtText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return 'WEBVTT\n\n';
  if (normalized.startsWith('WEBVTT')) return `${normalized}\n`;
  const converted = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})(\s*-->\s*\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2$3.$4'
  );
  return `WEBVTT\n\n${converted}\n`;
}

function buildMovieBoxClientInfo() {
  return JSON.stringify({
    package_name: 'com.community.oneroom',
    version_name: '4.0.02',
    version_code: 50020126,
    os: 'android',
    os_version: '14',
    install_ch: 'ps',
    device_id: '868203051234567',
    install_store: 'ps',
    gaid: '',
    brand: 'Google',
    model: 'Pixel 6',
    system_language: 'en',
    net: 'wifi',
    region: 'IN',
    timezone: 'Asia/Kolkata',
    sp_code: '404',
  });
}

async function movieBoxRequest({
  gatewayUrl = MOVIEBOX_GATEWAY_URL,
  method = 'GET',
  endpoint,
  params = {},
  bodyObj = null,
  token = '',
  fetchImpl = fetch,
  timeoutMs = 7000,
}) {
  const ts = Date.now();
  const baseHost = new URL(gatewayUrl).host;
  const target = new URL(`${gatewayUrl}${endpoint}`);
  const mergedParams = { host: baseHost, ...params };
  for (const key of Object.keys(mergedParams).sort()) {
    if (mergedParams[key] !== undefined && mergedParams[key] !== null) {
      target.searchParams.set(key, String(mergedParams[key]));
    }
  }

  const bodyStr = bodyObj !== null ? JSON.stringify(bodyObj) : '';
  const headers = {
    'User-Agent': 'MovieBox/4.0.02 (Android 14; Pixel 6)',
    Accept: 'application/json',
    'Content-Type': 'application/json;charset=UTF-8',
    'X-M-Version': '4.0.02',
    Referer: `${gatewayUrl}/`,
    'X-Sign-Version': '2.0',
    'X-Client-Token': generateMovieBoxClientToken(ts),
    'X-Client-Info': buildMovieBoxClientInfo(),
    'X-Client-Status': token ? '0' : '1',
    'X-Play-Mode': '2',
    appid: '4U01pxRu278GqCZKY9',
    region: 'IN',
    lang: 'en',
    os: 'android',
    'X-Timestamp': String(ts),
    'x-tr-signature': generateMovieBoxSignature(method, target.toString(), bodyStr, ts),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(target.toString(), {
      method,
      headers,
      body: method === 'POST' ? bodyStr : undefined,
      signal: controller.signal,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, gatewayUrl };
  } catch {
    return { status: 0, json: null, gatewayUrl };
  } finally {
    clearTimeout(timer);
  }
}

async function getGuestToken({
  gatewayUrl = MOVIEBOX_GATEWAY_URL,
  memoryCache,
  kvCache,
  fetchImpl = fetch,
  forceRefresh = false,
}) {
  const cacheKey = `${MOVIEBOX_GUEST_CACHE_KEY}:${new URL(gatewayUrl).host}`;
  if (!forceRefresh && memoryCache) {
    const cached = memoryCache.get(cacheKey);
    if (typeof cached === 'string' && cached) return cached;
  }
  if (!forceRefresh && kvCache) {
    try {
      const kvVal = await kvCache.get(cacheKey);
      if (kvVal) {
        if (memoryCache) memoryCache.set(cacheKey, kvVal, MOVIEBOX_GUEST_TTL_MS);
        return kvVal;
      }
    } catch {
      // Ignore KV failure
    }
  }

  const login = await movieBoxRequest({
    gatewayUrl,
    method: 'POST',
    endpoint: '/wefeed-mobile-bff/user-api/visitor-login',
    bodyObj: {},
    fetchImpl,
  });
  const token = login.json?.data?.token;
  if (!token) return '';

  if (memoryCache) {
    memoryCache.set(cacheKey, token, MOVIEBOX_GUEST_TTL_MS);
  }
  if (kvCache) {
    kvCache
      .put(cacheKey, token, { expirationTtl: MOVIEBOX_GUEST_TTL_SEC })
      .catch(() => {});
  }
  return token;
}

const EDITION_SUFFIX_RE =
  /^(?:extended|uncut|unrated|imax|remastered|remaster|directors?\s+cut|special\s+edition|final\s+cut|theatrical(?:\s+cut)?|full\s+movie|hd|4k)(?:\s+(?:edition|cut|version|movie))?$/i;

function normalizeTitle(str, { stripSeasonSuffix = false } = {}) {
  let normalized = String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (stripSeasonSuffix) {
    normalized = normalized.replace(/\b(?:s\d+(?:\s+s?\d+)?|season\s+\d+(?:\s+\d+)?)$/i, '').trim();
  }
  return normalized;
}

function hasSingleCharEdit(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1 || Math.min(la, lb) < 7) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (la > lb) i += 1;
      else if (lb > la) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  return edits + (la - i) + (lb - j) <= 1;
}

function stripLeadingArticle(str) {
  return String(str || '').replace(/^(?:the|a|an)\s+/i, '').trim();
}

function parseSeasonRange(rawTitle) {
  const str = String(rawTitle || '');
  const rangeMatch = str.match(/\bs(\d+)\s*-\s*s?(\d+)\b/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (a > 0 && b >= a) return { min: a, max: b };
  }
  const singleMatch = str.match(/\b(?:s(\d+)|season\s*(\d+))\b/i);
  if (singleMatch) {
    const n = Number(singleMatch[1] || singleMatch[2]);
    if (n > 0) return { min: n, max: n };
  }
  return null;
}

const DUB_TAG_RE = /\[(hindi|tamil|telugu|dubbed|malayalam|kannada|bengali|marathi|punjabi|urdu|indonesian|tagalog|filipino|vietnamese|thai|arabic|spanish|latino|french|portuguese|german|russian|turkish)\]/i;

const MOVIEBOX_DUB_LANG_NAMES = {
  en: 'English',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
  mr: 'Marathi',
  pa: 'Punjabi',
  ur: 'Urdu',
  fr: 'French',
  es: 'Spanish',
  esla: 'Spanish (LatAm)',
  pt: 'Portuguese',
  ptbr: 'Portuguese (Brazil)',
  ru: 'Russian',
  ar: 'Arabic',
  de: 'German',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  zh: 'Chinese',
  tr: 'Turkish',
  id: 'Indonesian',
  tl: 'Filipino',
  fil: 'Filipino',
  vi: 'Vietnamese',
  th: 'Thai',
};

const MOVIEBOX_SUBJECT_ID_RE = /^\d{1,32}$/;
const MOVIEBOX_DETAIL_PATH_RE = /^[a-zA-Z0-9._-]{1,160}$/;

export function normalizeMovieBoxDubs(rawDubs = []) {
  if (!Array.isArray(rawDubs) || rawDubs.length === 0) return [];
  const seen = new Set();
  const list = [];
  for (const d of rawDubs) {
    const subjectId = String(d?.subjectId || '').trim();
    const detailPath = String(d?.detailPath || '').trim();
    if (!MOVIEBOX_SUBJECT_ID_RE.test(subjectId) || !MOVIEBOX_DETAIL_PATH_RE.test(detailPath)) {
      continue;
    }
    const isOriginal = Boolean(d?.original);
    // Skip hardcoded-subtitle entries (type: 1); keep audio dubs & original audio (type: 0).
    if (!isOriginal && Number(d?.type ?? 0) !== 0) continue;
    if (seen.has(subjectId)) continue;
    seen.add(subjectId);

    const lanCode = String(d?.lanCode || '').trim().toLowerCase();
    const rawName = String(d?.lanName || '').trim();
    let label = MOVIEBOX_DUB_LANG_NAMES[lanCode] || rawName.replace(/\s+dub$/i, '').trim() || lanCode.toUpperCase() || 'Audio';
    if (isOriginal) {
      label = MOVIEBOX_DUB_LANG_NAMES[lanCode] ? `Original (${MOVIEBOX_DUB_LANG_NAMES[lanCode]})` : 'Original Audio';
    }
    list.push({
      subjectId,
      detailPath,
      lanCode,
      label,
      original: isOriginal,
    });
  }
  list.sort((a, b) => {
    if (a.original !== b.original) return a.original ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  return list;
}

export function rankMovieBoxSubjects(items, { titles = [], year = '', mediaType = 'movie', season = 0, maxResults = 3 } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const expectedType = mediaType === 'tv' ? 2 : 1;
  const stripSeasonSuffix = mediaType === 'tv';
  const targetSeason = mediaType === 'tv' ? Number(season || 0) : 0;
  const normTargets = titles.map((t) => normalizeTitle(t, { stripSeasonSuffix })).filter(Boolean);
  const targetYear = /^\d{4}/.test(String(year || '')) ? Number(String(year).slice(0, 4)) : 0;

  const scored = [];
  for (const item of items) {
    if (!item?.subjectId) continue;
    const rawTitle = String(item.title || '');
    const normItem = normalizeTitle(rawTitle, { stripSeasonSuffix });
    if (!normItem) continue;

    const itemYear = /^\d{4}/.test(String(item.releaseDate || ''))
      ? Number(String(item.releaseDate).slice(0, 4))
      : 0;
    const yearDiff = targetYear && itemYear ? Math.abs(targetYear - itemYear) : null;

    let titleScore = 0;
    const itemNoArt = stripLeadingArticle(normItem);
    for (const t of normTargets) {
      if (normItem === t) {
        titleScore = Math.max(titleScore, 80);
      } else {
        const tNoArt = stripLeadingArticle(t);
        if (tNoArt.length >= 4 && itemNoArt === tNoArt) {
          titleScore = Math.max(titleScore, 65);
        } else if (
          yearDiff !== null &&
          yearDiff <= 1 &&
          normItem.split(' ').length === t.split(' ').length &&
          hasSingleCharEdit(normItem, t)
        ) {
          titleScore = Math.max(titleScore, 70);
        } else if (normItem.length >= 6 && t.startsWith(`${normItem} `)) {
          const missingSuffix = t.slice(normItem.length).trim();
          if (EDITION_SUFFIX_RE.test(missingSuffix)) {
            titleScore = Math.max(titleScore, 55);
          }
        } else if (t.length >= 5 && normItem.startsWith(`${t} `)) {
          const extraWords = normItem.slice(t.length).trim().split(' ').filter(Boolean).length;
          if (extraWords <= 3 && yearDiff !== null && yearDiff <= 1) {
            titleScore = Math.max(titleScore, 40);
          }
        }
      }
    }
    if (titleScore === 0) continue;

    let score = titleScore;
    const itemType = Number(item.subjectType || 0);
    if (itemType === expectedType) score += 40;
    else if (itemType !== 0 && itemType !== expectedType) score -= 50;

    if (!DUB_TAG_RE.test(rawTitle)) {
      score += 20;
    } else {
      score -= 60;
    }

    const sRange = targetSeason > 0 ? parseSeasonRange(rawTitle) : null;
    if (yearDiff !== null && yearDiff > 10 && (mediaType !== 'tv' || !sRange || sRange.max <= 3)) {
      continue;
    }

    if (targetSeason > 0 && sRange) {
      if (sRange.min === targetSeason && sRange.max === targetSeason) score += 30;
      else if (targetSeason >= sRange.min && targetSeason <= sRange.max) score += 25;
      else if (sRange.max < targetSeason) score -= 30;
    }

    if (yearDiff !== null) {
      if (yearDiff === 0) score += 30;
      else if (yearDiff === 1) score += 15;
      else if (yearDiff > 10) score -= 75;
      else if (yearDiff > 3) score -= 25;
    }

    if (item.hasResource === true) score += 25;
    else if (item.hasResource === false) score -= 15;

    if (score >= 40) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const unique = [];
  const seenIds = new Set();
  for (const entry of scored) {
    const sid = String(entry.item.subjectId);
    if (seenIds.has(sid)) continue;
    seenIds.add(sid);
    unique.push(entry.item);
    if (unique.length >= maxResults) break;
  }
  return unique;
}

export function pickBestMovieBoxSubject(items, opts = {}) {
  return rankMovieBoxSubjects(items, { ...opts, maxResults: 1 })[0] || null;
}

function parseQualityRank(label, codec = '') {
  const lowerCodec = String(codec || '').toLowerCase();
  const isHevc = lowerCodec.includes('hevc') || lowerCodec.includes('265') || lowerCodec.includes('hev1');
  const numMatch = String(label || '').match(/(\d{3,4})/);
  const res = numMatch ? Number(numMatch[1]) : 0;
  const resScore =
    res === 2160 ? 45 : res === 1080 ? 40 : res === 720 ? 35 : res === 480 ? 25 : res === 360 ? 15 : 10;
  // Universal browser codecs (H.264 / HLS) outrank HEVC by a large margin
  return (isHevc ? 0 : 100) + resScore;
}

function buildProxiedStreamUrl(rawUrl, signCookie = '', referer = '') {
  const params = new URLSearchParams({ u: rawUrl });
  if (signCookie) params.set('ck', signCookie);
  if (referer) params.set('rf', referer);
  return `/api/streams/media?${params.toString()}`;
}

function buildProxiedSubtitleUrl(rawUrl, referer = '') {
  const params = new URLSearchParams({ u: rawUrl });
  if (referer) params.set('rf', referer);
  return `/api/streams/subtitle?${params.toString()}`;
}

function normalizeMovieBoxSubtitles(rawSubs = [], { proxyUrls = true, referer = '' } = {}) {
  const seenSubs = new Set();
  const subtitles = [];
  for (const sub of rawSubs) {
    const subUrl = sub?.url || sub?.src;
    if (!subUrl || seenSubs.has(subUrl) || !isAllowedMovieBoxMediaUrl(subUrl)) continue;
    seenSubs.add(subUrl);
    const lang = String(sub.lan || sub.lang || 'en');
    const label = String(sub.lanName || sub.label || sub.lan || 'Subtitles');
    subtitles.push(
      proxyUrls
        ? { lang, label, src: buildProxiedSubtitleUrl(subUrl, sub.referer || referer) }
        : { lang, label, url: subUrl, referer: sub.referer || referer || '' }
    );
  }
  // Prefer English subtitles first while preserving original order for all other languages.
  return subtitles.sort((a, b) => {
    const aEn = /^en(?:$|[-_])/i.test(a.lang) || /^eng$/i.test(a.lang) ? 0 : 1;
    const bEn = /^en(?:$|[-_])/i.test(b.lang) || /^eng$/i.test(b.lang) ? 0 : 1;
    return aEn - bEn;
  });
}

export function extractStreamsFromSubjectData({
  detectors = [],
  r2List = [],
  playStreams = [],
  mediaType = 'movie',
  season = 1,
  episode = 1,
  proxyUrls = true,
  referer = '',
}) {
  const rawCandidates = [];

  for (const det of detectors) {
    const detCookie = det?.signCookie || '';
    const resList = Array.isArray(det?.resolutionList) ? det.resolutionList : [];
    for (const rItem of resList) {
      if (mediaType === 'tv') {
        const iSe = rItem.se ?? rItem.season;
        const iEp = rItem.ep ?? rItem.episode;
        if (iSe !== undefined && iEp !== undefined && (Number(iSe) !== Number(season) || Number(iEp) !== Number(episode))) {
          continue;
        }
      }
      const mediaUrl = rItem.downloadUrl || rItem.resourceLink || rItem.url;
      if (isPlayableDirectMediaUrl(mediaUrl)) {
        rawCandidates.push({
          url: mediaUrl,
          resolution: rItem.resolution,
          codec: rItem.codecName || det?.codecName || '',
          signCookie: detCookie || rItem.signCookie || '',
          duration: Number(rItem.duration || det?.duration || 0),
        });
      }
    }

    const topUrl = det?.downloadUrl || det?.resourceLink;
    if (isPlayableDirectMediaUrl(topUrl)) {
      rawCandidates.push({
        url: topUrl,
        resolution: det.resolution,
        codec: det.codecName || '',
        signCookie: detCookie,
        duration: Number(det.duration || 0),
      });
    }
  }

  for (const item of r2List) {
    if (mediaType === 'tv') {
      const iSe = item.se ?? item.season;
      const iEp = item.ep ?? item.episode;
      if (iSe !== undefined && iEp !== undefined && (Number(iSe) !== Number(season) || Number(iEp) !== Number(episode))) {
        continue;
      }
    }
    const mediaUrl = item?.resourceLink || item?.downloadUrl || item?.url;
    if (isPlayableDirectMediaUrl(mediaUrl)) {
      rawCandidates.push({
        url: mediaUrl,
        resolution: item.resolution,
        codec: item.codecName || '',
        signCookie: item.signCookie || '',
        duration: Number(item.duration || 0),
      });
    }
  }

  for (const st of playStreams) {
    const mediaUrl = st?.url;
    if (isPlayableDirectMediaUrl(mediaUrl)) {
      rawCandidates.push({
        url: mediaUrl,
        resolution: st.resolutions || st.resolution || st.quality,
        codec: st.codecName || st.codec || '',
        signCookie: st.signCookie || '',
        duration: Number(st.duration || 0),
      });
    }
  }

  const seenUrls = new Set();
  const deduped = [];
  for (const cand of rawCandidates) {
    if (!cand.url || seenUrls.has(cand.url)) continue;
    // Filter obvious 23s notice trailers/traps if duration is explicitly short for feature playback
    if (cand.duration > 0 && cand.duration <= 35) continue;
    seenUrls.add(cand.url);
    const resNum = cand.resolution ? String(cand.resolution).replace(/p$/i, '') : '';
    const isHls = cand.url.toLowerCase().includes('.m3u8');
    const isHevc = /hevc|265|hev1/i.test(cand.codec || cand.url);
    const labelParts = [resNum ? `${resNum}p` : isHls ? 'HLS' : 'Auto'];
    if (isHevc) labelParts.push('HEVC');
    deduped.push({
      label: labelParts.join(' · '),
      url: proxyUrls ? buildProxiedStreamUrl(cand.url, cand.signCookie, referer) : cand.url,
      signCookie: proxyUrls ? undefined : cand.signCookie || '',
      referer: proxyUrls ? undefined : referer || '',
      type: isHls ? 'application/vnd.apple.mpegurl' : 'video/mp4',
      codec: isHevc ? 'hevc' : 'h264',
      rank: parseQualityRank(resNum, isHevc ? 'hevc' : 'h264'),
    });
  }

  deduped.sort((a, b) => b.rank - a.rank);

  // Only keep HEVC fallbacks if there are no browser-universal H.264/HLS sources
  const h264Sources = deduped.filter((s) => s.codec !== 'hevc');
  const finalSources = (h264Sources.length > 0 ? h264Sources : deduped).map(
    ({ label, url, signCookie, referer: srcReferer, type, codec }) =>
      proxyUrls
        ? { label, url, type, codec }
        : { label, url, signCookie, ...(srcReferer ? { referer: srcReferer } : {}), type, codec }
  );

  return finalSources;
}

async function resolveFromExternalMovieBoxApi({
  apiBaseUrl,
  relaySecret = '',
  titles = [],
  year,
  mediaType,
  season,
  episode,
  subjectId = '',
  detailPath = '',
  forceRefresh = false,
  fetchImpl = fetch,
}) {
  const cleanBase = apiBaseUrl.replace(/\/+$/, '');
  const title = titles[0] || '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const reqHeaders = relaySecret ? { Authorization: `Bearer ${relaySecret}` } : {};
  try {
    // Primary contract: single-hop Node relay GET /resolve returning raw CDN URLs
    const resolveParams = new URLSearchParams({
      title,
      year: String(year || ''),
      mediaType,
      season: String(season ?? 1),
      episode: String(episode ?? 1),
    });
    if (titles.length > 1) {
      resolveParams.set('altTitles', titles.slice(1).join('|'));
    }
    if (MOVIEBOX_SUBJECT_ID_RE.test(String(subjectId || ''))) {
      resolveParams.set('subjectId', String(subjectId));
    }
    if (MOVIEBOX_DETAIL_PATH_RE.test(String(detailPath || ''))) {
      resolveParams.set('detailPath', String(detailPath));
    }
    if (forceRefresh) {
      resolveParams.set('refresh', '1');
    }
    const resolveUrl = `${cleanBase}/resolve?${resolveParams.toString()}`;
    let rRes = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      rRes = await fetchImpl(resolveUrl, {
        headers: reqHeaders,
        signal: controller.signal,
      }).catch(() => null);
      const isTransient = !rRes || [502, 503, 504].includes(rRes.status);
      if (!isTransient || attempt === 1) break;
      await rRes?.body?.cancel?.().catch(() => {});
      await new Promise((r) => setTimeout(r, 400));
    }

    if (rRes?.ok) {
      const rJson = await rRes.json().catch(() => null);
      const rawSources = Array.isArray(rJson?.sources) ? rJson.sources : [];
      const fallbackReferer = typeof rJson?.referer === 'string' ? rJson.referer : '';
      const sources = rawSources
        .filter((s) => isPlayableDirectMediaUrl(s?.url))
        .map((s) => {
          const label = String(s.label || 'Auto');
          const codec = String(s.codec || (/hevc|265|hev1/i.test(s.url) ? 'hevc' : 'h264'));
          return {
            label,
            url: buildProxiedStreamUrl(s.url, s.signCookie || '', s.referer || fallbackReferer),
            type: String(
              s.type || (s.url.toLowerCase().includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4')
            ),
            codec,
            _rank: parseQualityRank(label, codec),
          };
        })
        .sort((a, b) => b._rank - a._rank)
        .map(({ _rank, ...rest }) => rest);
      if (sources.length > 0) {
        const rawSubs = Array.isArray(rJson?.subtitles) ? rJson.subtitles : [];
        const subtitles = normalizeMovieBoxSubtitles(rawSubs, {
          proxyUrls: true,
          referer: fallbackReferer,
        });
        const dubs = normalizeMovieBoxDubs(rJson?.dubs || []);
        return {
          sources,
          subtitles,
          subjectId: String(rJson?.subjectId || ''),
          ...(typeof rJson?.detailPath === 'string' && MOVIEBOX_DETAIL_PATH_RE.test(rJson.detailPath)
            ? { detailPath: rJson.detailPath }
            : {}),
          dubs,
        };
      }
    }

    if (rRes && rRes.status !== 404) {
      return null;
    }

    // Legacy FastAPI moviebox-internal-api fallback (/search + /stream + /subtitles)
    const searchUrl = `${cleanBase}/search?q=${encodeURIComponent(title)}`;
    const sRes = await fetchImpl(searchUrl, { headers: reqHeaders, signal: controller.signal });
    if (!sRes.ok) return null;
    const sJson = await sRes.json().catch(() => null);
    const items = sJson?.data?.items || sJson?.items || [];
    const matched = pickBestMovieBoxSubject(items, { titles, year, mediaType });
    if (!matched?.subjectId) return null;

    const streamUrl =
      mediaType === 'tv'
        ? `${cleanBase}/stream/${encodeURIComponent(matched.subjectId)}?season=${season}&episode=${episode}`
        : `${cleanBase}/stream/${encodeURIComponent(matched.subjectId)}`;
    const stRes = await fetchImpl(streamUrl, { headers: reqHeaders, signal: controller.signal });
    if (!stRes.ok) return null;
    const stJson = await stRes.json().catch(() => null);
    const rawUrl = stJson?.url;
    if (!isPlayableDirectMediaUrl(rawUrl)) return null;

    const signCookie = stJson?.headers?.Cookie || '';
    const isHls = rawUrl.toLowerCase().includes('.m3u8');
    const sources = [
      {
        label: stJson?.quality || 'Auto',
        url: buildProxiedStreamUrl(rawUrl, signCookie),
        type: isHls ? 'application/vnd.apple.mpegurl' : 'video/mp4',
        codec: /hevc|265|hev1/i.test(rawUrl) ? 'hevc' : 'h264',
      },
    ];

    const subtitles = [];
    const subUrl = `${cleanBase}/subtitles/${encodeURIComponent(matched.subjectId)}?se=${season}&ep=${episode}`;
    const subRes = await fetchImpl(subUrl, { headers: reqHeaders, signal: controller.signal }).catch(() => null);
    if (subRes?.ok) {
      const subJson = await subRes.json().catch(() => null);
      const list = subJson?.data?.list || [];
      for (const sub of list) {
        if (isAllowedMovieBoxMediaUrl(sub?.url)) {
          subtitles.push({
            lang: String(sub.lan || 'en'),
            label: String(sub.lanName || sub.lan || 'Subtitles'),
            src: buildProxiedSubtitleUrl(sub.url),
          });
        }
      }
    }

    return { sources, subtitles, subjectId: matched.subjectId };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function resolveH5Host(origin = '') {
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' && parsed.hostname ? parsed.hostname : '';
  } catch {
    return '';
  }
}

// Verified H5 playback gate headers from MovieBox's videoPlayPage bundle (trailing NBSP is significant).
const MOVIEBOX_H5_DEFAULT_PLAY_HEADERS = Object.freeze({
  'x-fetc-url': 'h5sec\u00A0',
  'x-fetch-thief': 'everyday\u00A0',
  'x-fetch-thief1': 'everyday1\u00A0',
  'X-No-High-Risk-Restrict': '0',
});
const MOVIEBOX_H5_PLAY_HEADER_ENDPOINTS = new Set([
  '/subject/play',
  '/subject/play/v2',
  '/subject/download',
  '/detail',
]);
const MOVIEBOX_H5_PLAY_HEADERS_CACHE_KEY = 'moviebox:h5-play-headers:v1';
const MOVIEBOX_H5_PLAY_HEADERS_TTL_MS = 60 * 60 * 1000;
const MOVIEBOX_H5_BUNDLE_PATH_RE = /^\/spa\/videoPlayPage\/assets\/index\.[a-zA-Z0-9_-]+\.js$/;
const MOVIEBOX_H5_HEADER_NAME_RE = /^x-[a-z0-9-]{1,40}$/i;
const MOVIEBOX_H5_MAX_BUNDLE_CHARS = 2_000_000;
const inflightPlayHeadersByCache = new WeakMap();
let fallbackPlayHeaders = MOVIEBOX_H5_DEFAULT_PLAY_HEADERS;
let fallbackPlayHeadersExpiresAt = 0;

function decodeSafeJsHeaderValue(raw = '') {
  return String(raw)
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function isSafeHeaderValue(val) {
  return typeof val === 'string' && val.length > 0 && val.length <= 80 && !/[\r\n\0]/.test(val);
}

function readSafeObjectLiteralHeaders(jsText, varName, depth = 0) {
  if (!varName || depth > 2) return {};
  const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const objMatch = jsText.match(
    new RegExp(`(?:const|let|var|,)\\s*${escaped}\\s*=\\s*\\{([^{}]{1,500})\\}`)
  );
  if (!objMatch) return {};
  const body = objMatch[1];
  const out = {};

  // Resolve simple 1-level object spreads (`...baseObj`) without eval.
  const spreadRe = /\.\.\.([A-Za-z_$][A-Za-z0-9_$]{0,24})/g;
  let sm;
  while ((sm = spreadRe.exec(body)) !== null) {
    Object.assign(out, readSafeObjectLiteralHeaders(jsText, sm[1], depth + 1));
  }

  const pairRe = /["'](x-[a-z0-9-]{1,40})["']\s*:\s*["']([^"'\r\n]{1,120})["']/gi;
  let m;
  while ((m = pairRe.exec(body)) !== null) {
    const key = m[1].toLowerCase();
    const val = decodeSafeJsHeaderValue(m[2]);
    if (MOVIEBOX_H5_HEADER_NAME_RE.test(key) && isSafeHeaderValue(val)) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Safely extracts H5 playback gate headers (`x-*`) from MovieBox's videoPlayPage JS bundle
 * without evaluating remote code. Supports both direct `Object.entries(xS)` and ternary
 * spread form `const s = o ? DS : Ng; for (const [i, a] of Object.entries(s))`.
 */
export function extractH5PlayHeadersFromBundle(jsText = '') {
  if (typeof jsText !== 'string' || !jsText || jsText.length > MOVIEBOX_H5_MAX_BUNDLE_CHARS) {
    return null;
  }

  const parsed = {};
  const playIdx = jsText.indexOf('/wefeed-h5api-bff/subject/play');
  if (playIdx >= 0) {
    const windowSlice = jsText.slice(playIdx, Math.min(jsText.length, playIdx + 480));
    const refMatch = windowSlice.match(/Object\.entries\(([A-Za-z_$][A-Za-z0-9_$]{0,24})\)/);
    if (refMatch) {
      let targetVar = refMatch[1];
      const escapedTarget = targetVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const ternaryMatch = windowSlice.match(
        new RegExp(`(?:const|let|var)\\s+${escapedTarget}\\s*=\\s*[A-Za-z_$][A-Za-z0-9_$]{0,24}\\s*\\?\\s*([A-Za-z_$][A-Za-z0-9_$]{0,24})\\s*:\\s*([A-Za-z_$][A-Za-z0-9_$]{0,24})`)
      );
      if (ternaryMatch) {
        targetVar = ternaryMatch[1];
      }
      Object.assign(parsed, readSafeObjectLiteralHeaders(jsText, targetVar));
    }
  }

  const noRiskMatch = jsText.match(
    /["'](X-No-High-Risk-Restrict)["']\s*,\s*[A-Za-z_$][A-Za-z0-9_$]{0,24}\s*=\s*["']([01])["']/
  );
  if (noRiskMatch) {
    parsed['X-No-High-Risk-Restrict'] = noRiskMatch[2];
  }

  const xKeys = Object.keys(parsed).filter((k) => k !== 'X-No-High-Risk-Restrict');
  return xKeys.length > 0 ? parsed : null;
}

function isAllowedH5BundleUrl(rawUrl = '') {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && u.hostname === 'h5-static.aoneroom.com' && MOVIEBOX_H5_BUNDLE_PATH_RE.test(u.pathname);
  } catch {
    return false;
  }
}

function getCachedH5PlayHeaders(memoryCache) {
  const fromMem = memoryCache?.get?.(MOVIEBOX_H5_PLAY_HEADERS_CACHE_KEY);
  if (fromMem && typeof fromMem === 'object' && Object.keys(fromMem).length > 0) {
    return fromMem;
  }
  if (Date.now() < fallbackPlayHeadersExpiresAt) {
    return fallbackPlayHeaders;
  }
  return MOVIEBOX_H5_DEFAULT_PLAY_HEADERS;
}

function setCachedH5PlayHeaders(memoryCache, headers) {
  const frozen = Object.freeze({
    'X-No-High-Risk-Restrict': '0',
    ...headers,
  });
  fallbackPlayHeaders = frozen;
  fallbackPlayHeadersExpiresAt = Date.now() + MOVIEBOX_H5_PLAY_HEADERS_TTL_MS;
  memoryCache?.set?.(MOVIEBOX_H5_PLAY_HEADERS_CACHE_KEY, frozen, MOVIEBOX_H5_PLAY_HEADERS_TTL_MS);
  return frozen;
}

function playHeadersEqual(a = {}, b = {}) {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k, i) => k === keysB[i] && a[k] === b[k]);
}

async function fetchTextWithTimeout(url, headers, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) return '';
    return await res.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function refreshH5PlayHeaders({
  origin = MOVIEBOX_H5_DEFAULT_ORIGIN,
  playerReferer = '',
  memoryCache = null,
  fetchImpl = fetch,
  timeoutMs = 6000,
} = {}) {
  const cacheKeyObj = memoryCache || null;
  const inflight = cacheKeyObj ? inflightPlayHeadersByCache.get(cacheKeyObj) : null;
  if (inflight) return inflight;

  const task = (async () => {
    const pageUrl = normalizeMovieBoxReferer(playerReferer) || `${origin || MOVIEBOX_H5_DEFAULT_ORIGIN}/`;
    const html = await fetchTextWithTimeout(
      pageUrl,
      {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      fetchImpl,
      timeoutMs
    );
    if (!html) return null;

    const scriptMatches = [...html.matchAll(/src=["'](https:\/\/h5-static\.aoneroom\.com\/spa\/videoPlayPage\/assets\/index\.[a-zA-Z0-9_-]+\.js)["']/g)];
    const bundleUrl = scriptMatches.map((m) => m[1]).find((u) => isAllowedH5BundleUrl(u));
    if (!bundleUrl) return null;

    const jsText = await fetchTextWithTimeout(bundleUrl, { 'User-Agent': 'Mozilla/5.0' }, fetchImpl, timeoutMs);
    const extracted = extractH5PlayHeadersFromBundle(jsText);
    if (!extracted) return null;

    return setCachedH5PlayHeaders(memoryCache, extracted);
  })().finally(() => {
    if (cacheKeyObj) inflightPlayHeadersByCache.delete(cacheKeyObj);
  });

  if (cacheKeyObj) inflightPlayHeadersByCache.set(cacheKeyObj, task);
  return task;
}

function buildH5Headers(extra = {}) {
  return {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    Referer: `${MOVIEBOX_H5_DEFAULT_ORIGIN}/`,
    Origin: MOVIEBOX_H5_DEFAULT_ORIGIN,
    'X-Client-Info': '{"timezone":"Asia/Dhaka"}',
    'X-Request-Lang': 'en',
    'X-No-High-Risk-Restrict': '0',
    ...extra,
  };
}

async function h5Request({
  endpoint,
  method = 'GET',
  params = null,
  bodyObj = null,
  token = '',
  referer = '',
  origin = '',
  playHeaders = null,
  fetchImpl = fetch,
  timeoutMs = 6000,
}) {
  const effectiveOrigin = origin || MOVIEBOX_H5_DEFAULT_ORIGIN;
  const effectiveHost = resolveH5Host(effectiveOrigin) || 'moviebox.ph';
  const extraHeaders = MOVIEBOX_H5_PLAY_HEADER_ENDPOINTS.has(endpoint)
    ? { ...(playHeaders || MOVIEBOX_H5_DEFAULT_PLAY_HEADERS) }
    : {};
  if (token) extraHeaders.Authorization = `Bearer ${token}`;
  extraHeaders.Referer = referer || `${effectiveOrigin}/`;
  extraHeaders.Origin = effectiveOrigin;

  let lastResult = { status: 0, headers: new Headers(), json: null };
  for (const baseUrl of MOVIEBOX_H5_BASE_URLS) {
    const url = new URL(`${baseUrl}${endpoint}`);
    // Dynamic playerOrigin host (e.g., mzfi.me) carries the full catalog, whereas hardcoded
    // moviebox.ph returns a heavily stripped/DMCA-filtered subset.
    url.searchParams.set('host', effectiveHost);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url.toString(), {
        method,
        headers: buildH5Headers(extraHeaders),
        body: method === 'POST' ? JSON.stringify(bodyObj || {}) : undefined,
        signal: controller.signal,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      lastResult = { status: res.status, headers: res.headers, json };
      if (res.status > 0 && res.status < 500 && res.status !== 429) {
        return lastResult;
      }
    } catch {
      lastResult = { status: 0, headers: new Headers(), json: null };
    } finally {
      clearTimeout(timer);
    }
  }
  return lastResult;
}

function parseH5TokenFromHeaders(headers) {
  const rawXUser = headers?.get?.('x-user') || '';
  if (rawXUser) {
    try {
      const parsed = JSON.parse(rawXUser);
      if (parsed?.token) return String(parsed.token);
    } catch {
      // Ignore invalid JSON x-user header
    }
  }
  const setCookie = headers?.get?.('set-cookie') || '';
  const match = setCookie.match(/(?:^|,\s*|;\s*)token=([^;,\s]+)/);
  return match?.[1] || '';
}

async function getH5Session({
  memoryCache = null,
  kvCache = null,
  fetchImpl = fetch,
  timeoutMs = 8500,
  forceRefresh = false,
} = {}) {
  if (!forceRefresh && memoryCache) {
    const cachedToken = memoryCache.get(MOVIEBOX_H5_TOKEN_CACHE_KEY);
    const cachedOrigin = memoryCache.get(MOVIEBOX_H5_DOMAIN_CACHE_KEY);
    if (cachedToken && cachedOrigin) {
      return { token: cachedToken, playerOrigin: cachedOrigin };
    }
    const existingInflight = inflightH5SessionByCache.get(memoryCache);
    if (existingInflight) return existingInflight;
  }

  const work = (async () => {
    let kvCachedOrigin = '';
    if (!forceRefresh && kvCache) {
      try {
        kvCachedOrigin = (await kvCache.get(MOVIEBOX_H5_DOMAIN_CACHE_KEY)) || '';
        if (kvCachedOrigin && memoryCache) {
          memoryCache.set(MOVIEBOX_H5_DOMAIN_CACHE_KEY, kvCachedOrigin, MOVIEBOX_H5_DOMAIN_TTL_MS);
        }
      } catch {
        // Ignore KV error
      }
    }

    // /media-player/get-domain returns both x-user bearer token and player origin in ~53 bytes,
    // avoiding the 378KB /home feed payload that intermittently times out from cloud relays.
    const domRes = await h5Request({
      endpoint: '/media-player/get-domain',
      method: 'GET',
      fetchImpl,
      timeoutMs: Math.min(timeoutMs, 6000),
    });
    let token = parseH5TokenFromHeaders(domRes.headers);
    let lastStatus = domRes.status;

    if (!token) {
      const homeRes = await h5Request({
        endpoint: '/home',
        method: 'GET',
        fetchImpl,
        timeoutMs,
      });
      token = parseH5TokenFromHeaders(homeRes.headers);
      lastStatus = homeRes.status || lastStatus;
    }
    if (!token) return { token: '', playerOrigin: '', status: lastStatus };

    let playerOrigin = memoryCache?.get(MOVIEBOX_H5_DOMAIN_CACHE_KEY) || kvCachedOrigin || '';
    if (forceRefresh || !playerOrigin) {
      let originRes = domRes;
      if (typeof originRes.json?.data !== 'string') {
        originRes = await h5Request({
          endpoint: '/media-player/get-domain',
          method: 'GET',
          token,
          fetchImpl,
          timeoutMs: Math.min(timeoutMs, 2500),
        });
      }
      const rawDomain = typeof originRes.json?.data === 'string' ? originRes.json.data.trim() : '';
      try {
        const parsed = rawDomain ? new URL(rawDomain) : null;
        playerOrigin = parsed?.protocol === 'https:' ? parsed.origin : MOVIEBOX_H5_DEFAULT_ORIGIN;
      } catch {
        playerOrigin = MOVIEBOX_H5_DEFAULT_ORIGIN;
      }
      memoryCache?.set(MOVIEBOX_H5_DOMAIN_CACHE_KEY, playerOrigin, MOVIEBOX_H5_DOMAIN_TTL_MS);
      if (kvCache) {
        kvCache
          .put(MOVIEBOX_H5_DOMAIN_CACHE_KEY, playerOrigin, { expirationTtl: 6 * 60 * 60 })
          .catch(() => {});
      }
    }

    memoryCache?.set(MOVIEBOX_H5_TOKEN_CACHE_KEY, token, MOVIEBOX_H5_TTL_MS);
    return { token, playerOrigin, status: 200 };
  })();

  if (memoryCache && !forceRefresh) {
    inflightH5SessionByCache.set(memoryCache, work);
  }
  try {
    return await work;
  } finally {
    if (memoryCache && inflightH5SessionByCache.get(memoryCache) === work) {
      inflightH5SessionByCache.delete(memoryCache);
    }
  }
}

export async function probeMovieBoxGateways({ fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const results = {};
  let anyOk = false;

  await Promise.all([
    ...MOVIEBOX_GATEWAYS.map(async (gatewayUrl) => {
      const host = new URL(gatewayUrl).host;
      const loginRes = await movieBoxRequest({
        gatewayUrl,
        method: 'POST',
        endpoint: '/wefeed-mobile-bff/user-api/visitor-login',
        bodyObj: {},
        fetchImpl,
        timeoutMs,
      });
      const entry = {
        gateway: host,
        loginStatus: loginRes.status,
        loginCode: loginRes.json?.code ?? null,
        searchStatus: null,
        searchItems: 0,
      };
      const token = loginRes.json?.data?.token;
      if (loginRes.status === 200 && token) {
        const searchRes = await movieBoxRequest({
          gatewayUrl,
          method: 'POST',
          endpoint: '/wefeed-mobile-bff/subject-api/search',
          bodyObj: { keyword: 'Inception', page: 1, perPage: 3, subjectType: 1 },
          token,
          fetchImpl,
          timeoutMs,
        });
        entry.searchStatus = searchRes.status;
        entry.searchItems = Array.isArray(searchRes.json?.data?.items)
          ? searchRes.json.data.items.length
          : 0;
        if (searchRes.status === 200 && entry.searchItems > 0) {
          anyOk = true;
        }
      }
      results[host] = entry;
    }),
    (async () => {
      const session = await getH5Session({ fetchImpl, timeoutMs });
      const entry = {
        gateway: 'h5-api.aoneroom.com',
        loginStatus: session?.token ? 200 : session?.status || 0,
        playerOrigin: session?.playerOrigin || null,
        searchStatus: null,
        searchItems: 0,
      };
      if (session?.token) {
        const searchRes = await h5Request({
          endpoint: '/subject/search',
          method: 'POST',
          bodyObj: { keyword: 'Inception', page: 1, perPage: 3, subjectType: 1 },
          token: session.token,
          origin: session.playerOrigin,
          referer: `${session.playerOrigin}/`,
          fetchImpl,
          timeoutMs,
        });
        entry.searchStatus = searchRes.status;
        entry.searchItems = Array.isArray(searchRes.json?.data?.items)
          ? searchRes.json.data.items.length
          : 0;
        if (searchRes.status === 200 && entry.searchItems > 0) {
          anyOk = true;
        }
      }
      results['h5-api.aoneroom.com'] = entry;
    })(),
  ]);

  return { ok: anyOk, results };
}

function isH5AuthError(res) {
  const code = Number(res?.json?.code ?? 0);
  return res?.status === 401 || code === 401 || code === 403;
}

function buildH5SearchKeywords(titles = []) {
  const out = [];
  for (const t of titles) {
    const clean = String(t || '').trim();
    if (clean && !out.includes(clean)) out.push(clean);
    const colonBase = clean.split(':')[0]?.trim();
    if (colonBase && colonBase.length >= 4 && !out.includes(colonBase)) {
      out.push(colonBase);
    }
  }
  return out.slice(0, 3);
}

async function resolveMovieBoxH5({
  titles = [],
  year = '',
  mediaType = 'movie',
  season = 1,
  episode = 1,
  subjectId: explicitSubjectId = '',
  detailPath: explicitDetailPath = '',
  memoryCache = null,
  kvCache = null,
  fetchImpl = fetch,
  proxyUrls = true,
}) {
  const hasExplicitTarget =
    MOVIEBOX_SUBJECT_ID_RE.test(String(explicitSubjectId || '')) &&
    MOVIEBOX_DETAIL_PATH_RE.test(String(explicitDetailPath || ''));

  if (!hasExplicitTarget && (!Array.isArray(titles) || titles.length === 0)) {
    return { sources: [], subtitles: [], dubs: [] };
  }

  let session = await getH5Session({ memoryCache, kvCache, fetchImpl });
  if (!session?.token) {
    return { sources: [], subtitles: [], dubs: [] };
  }

  const expectedType = mediaType === 'tv' ? 2 : 1;
  let candidates = [];
  let searchedH5 = false;

  if (hasExplicitTarget) {
    candidates = [{ subjectId: String(explicitSubjectId), detailPath: String(explicitDetailPath) }];
  } else {
    const searchKeywords = buildH5SearchKeywords(titles);
    for (const kw of searchKeywords) {
      for (const st of [expectedType, 0]) {
        let searchRes = await h5Request({
          endpoint: '/subject/search',
          method: 'POST',
          bodyObj: { keyword: kw, page: 1, perPage: 50, subjectType: st },
          token: session.token,
          origin: session.playerOrigin,
          referer: `${session.playerOrigin}/`,
          fetchImpl,
          timeoutMs: 8000,
        });
        if (isH5AuthError(searchRes)) {
          session = await getH5Session({ memoryCache, kvCache, fetchImpl, forceRefresh: true });
          if (!session?.token) return { sources: [], subtitles: [], dubs: [] };
          searchRes = await h5Request({
            endpoint: '/subject/search',
            method: 'POST',
            bodyObj: { keyword: kw, page: 1, perPage: 50, subjectType: st },
            token: session.token,
            origin: session.playerOrigin,
            referer: `${session.playerOrigin}/`,
            fetchImpl,
            timeoutMs: 8000,
          });
        }
        if (searchRes.status !== 200) break;
        searchedH5 = true;
        const items = searchRes.json?.data?.items || [];
        candidates = rankMovieBoxSubjects(items, { titles, year, mediaType, season, maxResults: 4 });
        if (candidates.length > 0 || items.length > 0) break;
      }
      if (candidates.length > 0) break;
    }
  }

  if (candidates.length === 0) {
    return { sources: [], subtitles: [], dubs: [], gateway: 'h5-api.aoneroom.com', searchedH5 };
  }

  const playSe = mediaType === 'tv' ? season : 0;
  const playEp = mediaType === 'tv' ? episode : 0;
  let activePlayHeaders = getCachedH5PlayHeaders(memoryCache);
  let refreshedPlayHeaders = false;

  for (const candidate of candidates) {
    const sid = String(candidate.subjectId);
    const dp = String(candidate.detailPath || '');
    const playerReferer = `${session.playerOrigin}/spa/videoPlayPage/movies/${encodeURIComponent(dp || sid)}?id=${encodeURIComponent(sid)}&type=/movie/detail&detailSe=${playSe}&detailEp=${playEp}&lang=en`;

    // Prefer /subject/play with seep=all (required since 2026-12-30; without it MovieBox H5
    // returns the 23s notice clip on both /subject/play and /subject/download), and fall back
    // to /subject/download only if /subject/play returns no playable streams.
    const fetchH5Streams = async (endpoint) => {
      const extraParams =
        endpoint === '/subject/play'
          ? { seep: 'all', streamSignType: '1', 'supportCodecs[h264]': '1' }
          : {};
      let res = await h5Request({
        endpoint,
        method: 'GET',
        params: { subjectId: sid, se: playSe, ep: playEp, detailPath: dp, ...extraParams },
        token: session.token,
        referer: playerReferer,
        origin: session.playerOrigin,
        playHeaders: activePlayHeaders,
        fetchImpl,
        timeoutMs: 8000,
      });
      if (isH5AuthError(res)) {
        session = await getH5Session({ memoryCache, kvCache, fetchImpl, forceRefresh: true });
        if (!session?.token) return null;
        res = await h5Request({
          endpoint,
          method: 'GET',
          params: { subjectId: sid, se: playSe, ep: playEp, detailPath: dp, ...extraParams },
          token: session.token,
          referer: playerReferer,
          origin: session.playerOrigin,
          playHeaders: activePlayHeaders,
          fetchImpl,
          timeoutMs: 8000,
        });
      }
      return res;
    };

    const resolveFromEndpoints = async () => {
      let streams = [];
      let captions = [];
      let found = [];
      let saw200 = false;

      const playRes = await fetchH5Streams('/subject/play');
      if (playRes?.status === 200) {
        saw200 = true;
        streams = Array.isArray(playRes.json?.data?.streams) ? playRes.json.data.streams : [];
        captions = [];
        found = extractStreamsFromSubjectData({
          playStreams: streams,
          mediaType,
          season,
          episode,
          proxyUrls,
          referer: playerReferer,
        });
      }

      if (found.length === 0) {
        const dlRes = await fetchH5Streams('/subject/download');
        if (dlRes?.status === 200) {
          saw200 = true;
          streams = Array.isArray(dlRes.json?.data?.downloads) ? dlRes.json.data.downloads : [];
          captions = Array.isArray(dlRes.json?.data?.captions) ? dlRes.json.data.captions : [];
          found = extractStreamsFromSubjectData({
            playStreams: streams,
            mediaType,
            season,
            episode,
            proxyUrls,
            referer: playerReferer,
          });
        }
      }

      return { playStreams: streams, inlineCaptions: captions, sources: found, saw200 };
    };

    let { playStreams, inlineCaptions, sources, saw200 } = await resolveFromEndpoints();

    // Auto-heal when MovieBox rotates its H5 gate headers inside videoPlayPage/assets/index.*.js
    if (sources.length === 0 && saw200 && !refreshedPlayHeaders) {
      refreshedPlayHeaders = true;
      const updated = await refreshH5PlayHeaders({
        origin: session.playerOrigin,
        playerReferer,
        memoryCache,
        fetchImpl,
      });
      if (updated && !playHeadersEqual(updated, activePlayHeaders)) {
        activePlayHeaders = updated;
        ({ playStreams, inlineCaptions, sources } = await resolveFromEndpoints());
      }
    }
    if (sources.length === 0) continue;

    const refStream = playStreams.find((st) => isPlayableDirectMediaUrl(st?.url)) || playStreams[0];
    const [capRes, detailRes] = await Promise.all([
      inlineCaptions.length === 0 && refStream?.id
        ? h5Request({
            endpoint: '/subject/caption',
            method: 'GET',
            params: {
              format: refStream.format || 'MP4',
              id: refStream.id,
              subjectId: sid,
              detailPath: dp,
            },
            token: session.token,
            referer: playerReferer,
            origin: session.playerOrigin,
            fetchImpl,
            timeoutMs: 6000,
          }).catch(() => null)
        : Promise.resolve(null),
      dp
        ? h5Request({
            endpoint: '/detail',
            method: 'GET',
            params: { detailPath: dp },
            token: session.token,
            referer: playerReferer,
            origin: session.playerOrigin,
            fetchImpl,
            timeoutMs: 8000,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const rawCaptions = inlineCaptions.length > 0 ? inlineCaptions : capRes?.json?.data?.captions || [];
    const subtitles = normalizeMovieBoxSubtitles(rawCaptions, {
      proxyUrls,
      referer: playerReferer,
    });
    const dubs = normalizeMovieBoxDubs(detailRes?.json?.data?.subject?.dubs || []);

    return {
      sources,
      subtitles,
      dubs,
      subjectId: sid,
      detailPath: dp,
      gateway: 'h5-api.aoneroom.com',
      ...(proxyUrls ? {} : { referer: playerReferer }),
    };
  }

  return { sources: [], subtitles: [], dubs: [], gateway: 'h5-api.aoneroom.com', searchedH5 };
}

async function resolveMovieBoxMobile({
  titles = [],
  year = '',
  mediaType = 'movie',
  season = 1,
  episode = 1,
  subjectId: explicitSubjectId = '',
  memoryCache = null,
  kvCache = null,
  fetchImpl = fetch,
  proxyUrls = true,
}) {
  for (const gatewayUrl of MOVIEBOX_GATEWAYS) {
    let token = await getGuestToken({ gatewayUrl, memoryCache, kvCache, fetchImpl });
    if (!token) continue;

    let candidates = explicitSubjectId
      ? [{ subjectId: String(explicitSubjectId) }]
      : [];

    if (candidates.length === 0) {
      let searchRes = await movieBoxRequest({
        gatewayUrl,
        method: 'POST',
        endpoint: '/wefeed-mobile-bff/subject-api/search',
        bodyObj: {
          keyword: titles[0],
          page: 1,
          perPage: 8,
          subjectType: mediaType === 'tv' ? 2 : 1,
        },
        token,
        fetchImpl,
      });

      if (searchRes.status === 401) {
        token = await getGuestToken({
          gatewayUrl,
          memoryCache,
          kvCache,
          fetchImpl,
          forceRefresh: true,
        });
        if (!token) continue;
        searchRes = await movieBoxRequest({
          gatewayUrl,
          method: 'POST',
          endpoint: '/wefeed-mobile-bff/subject-api/search',
          bodyObj: {
            keyword: titles[0],
            page: 1,
            perPage: 8,
            subjectType: mediaType === 'tv' ? 2 : 1,
          },
          token,
          fetchImpl,
        });
      }

      if (searchRes.status === 403 || searchRes.status === 440 || searchRes.status === 0) {
        continue;
      }

      candidates = rankMovieBoxSubjects(searchRes.json?.data?.items || [], {
        titles,
        year,
        mediaType,
        maxResults: 2,
      });
      if (candidates.length === 0) {
        break;
      }
    }

    for (const candidate of candidates) {
      const sid = String(candidate.subjectId);
      const [detailRes, r2Res, playV2Res] = await Promise.all([
        movieBoxRequest({
          gatewayUrl,
          method: 'GET',
          endpoint: '/wefeed-mobile-bff/subject-api/get',
          params: { subjectId: sid },
          token,
          fetchImpl,
        }),
        movieBoxRequest({
          gatewayUrl,
          method: 'GET',
          endpoint: '/wefeed-mobile-bff/subject-api/resource/v2',
          params: {
            subjectId: sid,
            page: 1,
            perPage: 20,
            all: 0,
            startPosition: 1,
            endPosition: 1,
            pagerMode: 2,
            resolution: 0,
            isVip: 'true',
            ...(mediaType === 'tv' ? { se: season, epFrom: episode, epTo: episode } : {}),
          },
          token,
          fetchImpl,
        }),
        movieBoxRequest({
          gatewayUrl,
          method: 'GET',
          endpoint: '/wefeed-mobile-bff/subject-api/play-info/v2',
          params: mediaType === 'tv' ? { subjectId: sid, se: season, ep: episode } : { subjectId: sid },
          token,
          fetchImpl,
        }),
      ]);

      const detectors = detailRes.json?.data?.resourceDetectors || [];
      const r2List = r2Res.json?.data?.list || [];
      const playStreams =
        playV2Res.json?.data?.streams || playV2Res.json?.data?.streamList || [];

      const sources = extractStreamsFromSubjectData({
        detectors,
        r2List,
        playStreams,
        mediaType,
        season,
        episode,
        proxyUrls,
      });

      if (sources.length === 0) {
        continue;
      }

      const resourceId = String(
        detectors[0]?.resourceId || r2List[0]?.resourceId || sid
      );
      const capRes = await movieBoxRequest({
        gatewayUrl,
        method: 'GET',
        endpoint: '/wefeed-mobile-bff/subject-api/get-ext-captions',
        params: { resourceId, subjectId: sid, episode: mediaType === 'tv' ? episode : 1 },
        token,
        fetchImpl,
      }).catch(() => null);

      const rawSubs = [
        ...(Array.isArray(playV2Res.json?.data?.subTitleList) ? playV2Res.json.data.subTitleList : []),
        ...(Array.isArray(capRes?.json?.data?.extCaptions) ? capRes.json.data.extCaptions : []),
      ];

      const subtitles = normalizeMovieBoxSubtitles(rawSubs, { proxyUrls });
      return { sources, subtitles, subjectId: sid, gateway: new URL(gatewayUrl).host };
    }

    break;
  }

  return { sources: [], subtitles: [] };
}

export async function resolveMovieBoxDirect({
  titles = [],
  year = '',
  mediaType = 'movie',
  season = 1,
  episode = 1,
  subjectId: explicitSubjectId = '',
  detailPath: explicitDetailPath = '',
  memoryCache = null,
  kvCache = null,
  fetchImpl = fetch,
  proxyUrls = true,
}) {
  if (!explicitSubjectId && (!Array.isArray(titles) || titles.length === 0)) {
    return { sources: [], subtitles: [], dubs: [] };
  }

  const opts = {
    titles,
    year,
    mediaType,
    season,
    episode,
    subjectId: explicitSubjectId,
    detailPath: explicitDetailPath,
    memoryCache,
    kvCache,
    fetchImpl,
    proxyUrls,
  };

  // Prefer H5 when unpinned or when explicit detailPath is supplied (1-hop dub switch).
  // Keep Mobile BFF first only when explicitSubjectId is supplied without detailPath.
  const resolvers =
    explicitSubjectId && !explicitDetailPath
      ? [resolveMovieBoxMobile, resolveMovieBoxH5]
      : [resolveMovieBoxH5, resolveMovieBoxMobile];

  for (const resolver of resolvers) {
    const result = await resolver(opts);
    if (result?.sources?.length) {
      return result;
    }
    // Mobile BFF returns only 23s notice clips for TV series; skip wasted gateways once H5 searched cleanly.
    if (mediaType === 'tv' && !explicitSubjectId && result?.searchedH5) {
      break;
    }
  }

  return { sources: [], subtitles: [], dubs: [] };
}

export async function resolveMovieBoxForTmdb({
  mediaType,
  id,
  season = 1,
  episode = 1,
  subjectId = '',
  detailPath = '',
  forceRefresh = false,
  tmdbFetch,
  memoryCache,
  kvCache,
  secrets = {},
  fetchImpl = fetch,
}) {
  const safeSubjectId = MOVIEBOX_SUBJECT_ID_RE.test(String(subjectId || '')) ? String(subjectId) : '';
  const safeDetailPath = MOVIEBOX_DETAIL_PATH_RE.test(String(detailPath || '')) ? String(detailPath) : '';

  if (!tmdbFetch) return { sources: [], subtitles: [], dubs: [] };
  const tmdbCacheKey = `moviebox:tmdb-meta:${mediaType}:${id}`;
  let meta = forceRefresh ? null : memoryCache?.get(tmdbCacheKey) || null;
  if (!meta) {
    const tmdbPath = mediaType === 'tv' ? `tv/${id}?language=en-US` : `movie/${id}?language=en-US`;
    const target = new URL(`https://api.themoviedb.org/3/${tmdbPath}`);
    const headers = { Accept: 'application/json' };
    if (secrets.TMDB_ACCESS_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${secrets.TMDB_ACCESS_TOKEN.trim()}`;
    } else if (secrets.VITE_TMDB_API_KEY?.trim()) {
      target.searchParams.set('api_key', secrets.VITE_TMDB_API_KEY.trim());
    } else {
      return { sources: [], subtitles: [], dubs: [] };
    }
    const res = await tmdbFetch(target, headers).catch(() => null);
    if (!res || res.status < 200 || res.status >= 300) {
      return { sources: [], subtitles: [], dubs: [] };
    }
    const parsed = JSON.parse(res.text || 'null');
    if (!parsed) return { sources: [], subtitles: [], dubs: [] };
    meta = {
      titles: Array.from(
        new Set(
          [parsed.title, parsed.name, parsed.original_title, parsed.original_name].filter(Boolean)
        )
      ),
      year: (parsed.release_date || parsed.first_air_date || '').slice(0, 4),
    };
    memoryCache?.set(tmdbCacheKey, meta, 60 * 60 * 1000);
  }

  if (!meta?.titles?.length) return { sources: [], subtitles: [], dubs: [] };

  const externalMovieBoxUrl = secrets.MOVIEBOX_API_URL?.trim();
  if (externalMovieBoxUrl) {
    const extResult = await resolveFromExternalMovieBoxApi({
      apiBaseUrl: externalMovieBoxUrl,
      relaySecret: secrets.MOVIEBOX_RELAY_SECRET?.trim() || '',
      titles: meta.titles,
      year: meta.year,
      mediaType,
      season,
      episode,
      subjectId: safeSubjectId,
      detailPath: safeDetailPath,
      forceRefresh,
      fetchImpl,
    });
    if (extResult?.sources?.length) {
      return extResult;
    }
    // Avoid futile Cloudflare Worker direct calls to MovieBox if relay already ran in Worker
    if (!secrets.MOVIEBOX_DIRECT_FALLBACK) {
      return { sources: [], subtitles: [], dubs: [] };
    }
  }

  return resolveMovieBoxDirect({
    titles: meta.titles,
    year: meta.year,
    mediaType,
    season,
    episode,
    subjectId: safeSubjectId,
    detailPath: safeDetailPath,
    memoryCache,
    kvCache,
    fetchImpl,
    proxyUrls: true,
  });
}
