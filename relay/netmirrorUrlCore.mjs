/**
 * Pure URL-validation and rewriting helpers extracted from `relay/netmirrorProxy.mjs`.
 * HTML/CSS/JS regex rewriting stays in JS (dynamic backreferences/lookaheads + string-copy cost).
 */

export const NETMIRROR_MOUNT_PREFIX = '/netmirror';
export const NETMIRROR_UPSTREAM_ORIGIN = 'https://netmirror.live';

/**
 * @param {string} requestUrl
 * @param {string} mountPrefix
 * @param {string} upstreamOrigin
 * @returns {string | null}
 */
export function resolveNetMirrorTargetUrlString(
  requestUrl,
  mountPrefix = NETMIRROR_MOUNT_PREFIX,
  upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN
) {
  let parsedRequest;
  try {
    parsedRequest = new URL(String(requestUrl || '/'), 'http://127.0.0.1');
  } catch {
    return null;
  }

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
  return target.toString();
}

/**
 * @param {string} rawValue
 * @param {string} mountPrefix
 * @param {string} upstreamOrigin
 * @returns {string}
 */
export function rewriteNetMirrorUrlValue(
  rawValue,
  mountPrefix = NETMIRROR_MOUNT_PREFIX,
  upstreamOrigin = NETMIRROR_UPSTREAM_ORIGIN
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
