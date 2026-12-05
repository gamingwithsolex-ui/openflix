/**
 * Helpers for entering fullscreen in landscape orientation on mobile devices
 * while gracefully falling back when ScreenOrientation.lock or Fullscreen API is unsupported.
 */

export function isMobileViewport(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return false;
  try {
    if (win.matchMedia?.('(pointer: coarse)')?.matches) return true;
    const ua = win.navigator?.userAgent || '';
    if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
      return true;
    }
    return Number(win.innerWidth || 0) > 0 && Number(win.innerWidth) <= 1024;
  } catch {
    return false;
  }
}

export async function lockLandscapeOrientation(win = typeof window !== 'undefined' ? window : null) {
  if (!win || !isMobileViewport(win)) return false;
  const orientation = win.screen?.orientation;
  if (!orientation || typeof orientation.lock !== 'function') return false;
  try {
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}

export function unlockOrientation(win = typeof window !== 'undefined' ? window : null) {
  const orientation = win?.screen?.orientation;
  if (!orientation || typeof orientation.unlock !== 'function') return false;
  try {
    orientation.unlock();
    return true;
  } catch {
    return false;
  }
}

export function getFullscreenElement(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return null;
  return doc.fullscreenElement || doc.webkitFullscreenElement || null;
}

export async function exitLandscapeFullscreen({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
} = {}) {
  try {
    if (doc?.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (doc?.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore fullscreen exit rejection
  } finally {
    unlockOrientation(win);
  }
}

/**
 * Enters fullscreen on `element` (or native video fullscreen on iOS) and requests
 * landscape orientation on mobile viewports. Returns 'native', 'pseudo', or 'exited'.
 */
export async function enterLandscapeFullscreen(
  element,
  {
    fallbackVideo = null,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
  } = {}
) {
  if (!element) return 'pseudo';

  if (getFullscreenElement(doc)) {
    await exitLandscapeFullscreen({ doc, win });
    return 'exited';
  }

  let enteredNative = false;
  try {
    if (typeof element.requestFullscreen === 'function') {
      await element.requestFullscreen();
      enteredNative = true;
    } else if (typeof element.webkitRequestFullscreen === 'function') {
      element.webkitRequestFullscreen();
      enteredNative = true;
    } else if (fallbackVideo && typeof fallbackVideo.webkitEnterFullscreen === 'function') {
      fallbackVideo.webkitEnterFullscreen();
      enteredNative = true;
    }
  } catch {
    enteredNative = false;
  }

  await lockLandscapeOrientation(win);
  return enteredNative ? 'native' : 'pseudo';
}
