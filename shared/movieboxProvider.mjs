const MOVIEBOX_GATEWAYS = [
  'https://apig.inmoviebox.com',
  'https://api5.aoneroom.com',
];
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

function normalizeTitle(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const DUB_TAG_RE = /\[(hindi|tamil|telugu|dubbed|malayalam|kannada)\]/i;

export function rankMovieBoxSubjects(items, { titles = [], year = '', mediaType = 'movie', maxResults = 3 } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const expectedType = mediaType === 'tv' ? 2 : 1;
  const normTargets = titles.map(normalizeTitle).filter(Boolean);
  const targetYear = /^\d{4}/.test(String(year || '')) ? Number(String(year).slice(0, 4)) : 0;

  const scored = [];
  for (const item of items) {
    if (!item?.subjectId) continue;
    let score = 0;
    const itemType = Number(item.subjectType || 0);
    if (itemType === expectedType) score += 40;
    else if (itemType !== 0 && itemType !== expectedType) score -= 50;

    const rawTitle = String(item.title || '');
    const normItem = normalizeTitle(rawTitle);
    if (normTargets.includes(normItem)) score += 60;
    else if (normTargets.some((t) => normItem.startsWith(t) || t.startsWith(normItem))) score += 20;

    if (!DUB_TAG_RE.test(rawTitle)) {
      score += 20;
    } else {
      score -= 40;
    }

    const itemYear = /^\d{4}/.test(String(item.releaseDate || ''))
      ? Number(String(item.releaseDate).slice(0, 4))
      : 0;
    if (targetYear && itemYear) {
      const diff = Math.abs(targetYear - itemYear);
      if (diff === 0) score += 30;
      else if (diff === 1) score += 15;
      else if (diff > 3) score -= 25;
    }

    if (item.hasResource === true) score += 25;
    else if (item.hasResource === false) score -= 15;

    if (score >= 40) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults).map((entry) => entry.item);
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
    res === 1080 ? 40 : res === 720 ? 35 : res === 480 ? 25 : res === 2160 ? 20 : res === 360 ? 15 : 10;
  // Universal browser codecs (H.264 / HLS) outrank HEVC by a large margin
  return (isHevc ? 0 : 100) + resScore;
}

function buildProxiedStreamUrl(rawUrl, signCookie = '') {
  const params = new URLSearchParams({ u: rawUrl });
  if (signCookie) params.set('ck', signCookie);
  return `/api/streams/media?${params.toString()}`;
}

function buildProxiedSubtitleUrl(rawUrl) {
  const params = new URLSearchParams({ u: rawUrl });
  return `/api/streams/subtitle?${params.toString()}`;
}

export function extractStreamsFromSubjectData({
  detectors = [],
  r2List = [],
  playStreams = [],
  mediaType = 'movie',
  season = 1,
  episode = 1,
  proxyUrls = true,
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
        resolution: st.resolutions || st.quality,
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
      url: proxyUrls ? buildProxiedStreamUrl(cand.url, cand.signCookie) : cand.url,
      signCookie: proxyUrls ? undefined : cand.signCookie || '',
      type: isHls ? 'application/vnd.apple.mpegurl' : 'video/mp4',
      codec: isHevc ? 'hevc' : 'h264',
      rank: parseQualityRank(resNum, isHevc ? 'hevc' : 'h264'),
    });
  }

  deduped.sort((a, b) => b.rank - a.rank);

  // Only keep HEVC fallbacks if there are no browser-universal H.264/HLS sources
  const h264Sources = deduped.filter((s) => s.codec !== 'hevc');
  const finalSources = (h264Sources.length > 0 ? h264Sources : deduped).map(
    ({ label, url, signCookie, type, codec }) =>
      proxyUrls
        ? { label, url, type, codec }
        : { label, url, signCookie, type, codec }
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
  fetchImpl = fetch,
}) {
  const cleanBase = apiBaseUrl.replace(/\/+$/, '');
  const title = titles[0] || '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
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
    const rRes = await fetchImpl(`${cleanBase}/resolve?${resolveParams.toString()}`, {
      headers: reqHeaders,
      signal: controller.signal,
    }).catch(() => null);

    if (rRes?.ok) {
      const rJson = await rRes.json().catch(() => null);
      const rawSources = Array.isArray(rJson?.sources) ? rJson.sources : [];
      const sources = rawSources
        .filter((s) => isPlayableDirectMediaUrl(s?.url))
        .map((s) => ({
          label: String(s.label || 'Auto'),
          url: buildProxiedStreamUrl(s.url, s.signCookie || ''),
          type: String(
            s.type || (s.url.toLowerCase().includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4')
          ),
          codec: String(s.codec || (/hevc|265|hev1/i.test(s.url) ? 'hevc' : 'h264')),
        }));
      if (sources.length > 0) {
        const rawSubs = Array.isArray(rJson?.subtitles) ? rJson.subtitles : [];
        const subtitles = rawSubs
          .filter((t) => isAllowedMovieBoxMediaUrl(t?.url || t?.src))
          .map((t) => ({
            lang: String(t.lang || t.lan || 'en'),
            label: String(t.label || t.lanName || t.lang || 'Subtitles'),
            src: buildProxiedSubtitleUrl(t.url || t.src),
          }));
        return { sources, subtitles, subjectId: String(rJson?.subjectId || '') };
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

export async function probeMovieBoxGateways({ fetchImpl = fetch, timeoutMs = 6000 } = {}) {
  const results = {};
  let anyOk = false;

  await Promise.all(
    MOVIEBOX_GATEWAYS.map(async (gatewayUrl) => {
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
    })
  );

  return { ok: anyOk, results };
}

export async function resolveMovieBoxDirect({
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
  if (!explicitSubjectId && (!Array.isArray(titles) || titles.length === 0)) {
    return { sources: [], subtitles: [] };
  }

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
        return { sources: [], subtitles: [], gateway: new URL(gatewayUrl).host };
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

        const seenSubs = new Set();
        const subtitles = [];
        for (const sub of rawSubs) {
          const subUrl = sub?.url;
          if (!subUrl || seenSubs.has(subUrl) || !isAllowedMovieBoxMediaUrl(subUrl)) continue;
          seenSubs.add(subUrl);
          subtitles.push(
            proxyUrls
              ? {
                  lang: String(sub.lan || sub.lang || 'en'),
                  label: String(sub.lanName || sub.label || sub.lan || 'Subtitles'),
                  src: buildProxiedSubtitleUrl(subUrl),
                }
              : {
                  lang: String(sub.lan || sub.lang || 'en'),
                  label: String(sub.lanName || sub.label || sub.lan || 'Subtitles'),
                  url: subUrl,
                }
          );
        }

        return { sources, subtitles, subjectId: sid, gateway: new URL(gatewayUrl).host };
      }

    return { sources: [], subtitles: [], subjectId: String(candidates[0].subjectId), gateway: new URL(gatewayUrl).host };
  }

  return { sources: [], subtitles: [] };
}

export async function resolveMovieBoxForTmdb({
  mediaType,
  id,
  season = 1,
  episode = 1,
  tmdbFetch,
  memoryCache,
  kvCache,
  secrets = {},
  fetchImpl = fetch,
}) {
  if (!tmdbFetch) return { sources: [], subtitles: [] };
  const tmdbCacheKey = `moviebox:tmdb-meta:${mediaType}:${id}`;
  let meta = memoryCache?.get(tmdbCacheKey) || null;
  if (!meta) {
    const tmdbPath = mediaType === 'tv' ? `tv/${id}?language=en-US` : `movie/${id}?language=en-US`;
    const target = new URL(`https://api.themoviedb.org/3/${tmdbPath}`);
    const headers = { Accept: 'application/json' };
    if (secrets.TMDB_ACCESS_TOKEN?.trim()) {
      headers.Authorization = `Bearer ${secrets.TMDB_ACCESS_TOKEN.trim()}`;
    } else if (secrets.VITE_TMDB_API_KEY?.trim()) {
      target.searchParams.set('api_key', secrets.VITE_TMDB_API_KEY.trim());
    } else {
      return { sources: [], subtitles: [] };
    }
    const res = await tmdbFetch(target, headers).catch(() => null);
    if (!res || res.status < 200 || res.status >= 300) {
      return { sources: [], subtitles: [] };
    }
    const parsed = JSON.parse(res.text || 'null');
    if (!parsed) return { sources: [], subtitles: [] };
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

  if (!meta?.titles?.length) return { sources: [], subtitles: [] };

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
      fetchImpl,
    });
    if (extResult?.sources?.length) {
      return extResult;
    }
    // Avoid futile Cloudflare Worker direct calls to MovieBox if relay already ran in Worker
    if (!secrets.MOVIEBOX_DIRECT_FALLBACK) {
      return { sources: [], subtitles: [] };
    }
  }

  return resolveMovieBoxDirect({
    titles: meta.titles,
    year: meta.year,
    mediaType,
    season,
    episode,
    memoryCache,
    kvCache,
    fetchImpl,
    proxyUrls: true,
  });
}
