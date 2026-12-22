/**
 * Pure crypto/signing and URL-guard functions extracted from `shared/movieboxProvider.mjs`.
 * Zero `fetch`/cache/async dependencies so it can be gated and ported cleanly.
 */

const MOVIEBOX_SECRET_B64 = '76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O';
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
  'b164fbfb4347792950bdfbfb563d9d9',
];
const utf8Encoder = new TextEncoder();

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Uint32Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
);

function md5BytesRaw(input) {
  const bytes = input instanceof Uint8Array ? input : utf8Encoder.encode(String(input ?? ''));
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

/**
 * @param {string} input
 * @returns {string}
 */
export function md5Hex(input) {
  return Array.from(md5BytesRaw(input))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/**
 * @param {string} keyB64
 * @param {string} message
 * @returns {string}
 */
export function hmacMd5FromBase64Key(keyB64, message) {
  const keyBytes = base64ToBytes(keyB64);
  const blockSize = 64;
  const normKey = keyBytes.length > blockSize ? md5BytesRaw(keyBytes) : keyBytes;
  const oPad = new Uint8Array(blockSize);
  const iPad = new Uint8Array(blockSize);
  oPad.fill(0x5c);
  iPad.fill(0x36);
  for (let i = 0; i < normKey.length; i += 1) {
    oPad[i] ^= normKey[i];
    iPad[i] ^= normKey[i];
  }
  const msgBytes = utf8Encoder.encode(String(message ?? ''));
  const innerInput = new Uint8Array(blockSize + msgBytes.length);
  innerInput.set(iPad, 0);
  innerInput.set(msgBytes, blockSize);
  const innerHash = md5BytesRaw(innerInput);
  const outerInput = new Uint8Array(blockSize + innerHash.length);
  outerInput.set(oPad, 0);
  outerInput.set(innerHash, blockSize);
  return bytesToBase64(md5BytesRaw(outerInput));
}

/**
 * @param {number} nowMs
 * @returns {string}
 */
export function generateMovieBoxClientToken(nowMs) {
  const ts = String(nowMs);
  const reversed = ts.split('').reverse().join('');
  return `${ts},${md5Hex(reversed)}`;
}

/**
 * @param {string} method
 * @param {string} requestUrl
 * @param {string} bodyStr
 * @param {number} timestamp
 * @returns {string}
 */
export function generateMovieBoxSignature(method, requestUrl, bodyStr = '', timestamp = 0) {
  const parsed = new URL(requestUrl);
  const sortedParams = Array.from(parsed.searchParams.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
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
  const sigB64 = hmacMd5FromBase64Key(MOVIEBOX_SECRET_B64, canonical);
  return `${timestamp}|2|${sigB64}`;
}

/**
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedMovieBoxMediaUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_MEDIA_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
  } catch {
    return false;
  }
}

/**
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isTrapStreamUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return true;
  const lower = rawUrl.toLowerCase();
  if (TRAP_URL_FRAGMENTS.some((frag) => lower.includes(frag))) return true;
  return lower.includes('macdn.aoneroom.com') && lower.includes('/other/');
}

/**
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isPlayableDirectMediaUrl(rawUrl) {
  if (!isAllowedMovieBoxMediaUrl(rawUrl) || isTrapStreamUrl(rawUrl)) return false;
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    return pathname.endsWith('.mp4') || pathname.endsWith('.m3u8') || pathname.includes('/resource/');
  } catch {
    return false;
  }
}
