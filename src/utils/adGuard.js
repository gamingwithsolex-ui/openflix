/**
 * Non-sandboxed runtime click-ad, popunder, and top-navigation hijack protection
 * for third-party video embeds where iframe `sandbox` blocks playback.
 */

export function installPlayerAdGuard({
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  getIframeElement = () => null,
  onBlocked = null,
} = {}) {
  if (!win || !doc) return () => {};

  const originalWindowOpen = win.open;
  let lastIframeFocusAt = 0;
  let awaitingPopupReturn = false;

  // Suppress any popup calls on the host window while the player is active.
  try {
    win.open = function blockedPlayerPopup(..._args) {
      onBlocked?.('popup');
      return null;
    };
  } catch {
    // Ignore non-writable window.open in strict environments
  }

  // Block cross-origin top-frame navigation hijacks in Chromium Navigation API browsers.
  const nav = win.navigation;
  const handleNavigate = (event) => {
    try {
      if (!event?.cancelable || event.navigationType === 'traverse') return;
      const destRaw = event.destination?.url;
      if (!destRaw) return;
      const destUrl = new URL(destRaw, win.location?.href);
      if (win.location?.origin && destUrl.origin !== win.location.origin) {
        event.preventDefault();
        onBlocked?.('top-redirect', destUrl.hostname);
      }
    } catch {
      // Ignore URL parse issues
    }
  };
  nav?.addEventListener?.('navigate', handleNavigate);

  // Fallback hijack guard for browsers without Navigation API when focus is on or just left the embed iframe.
  const handleBeforeUnload = (event) => {
    const iframeEl = getIframeElement?.();
    const recentlyInteractedWithEmbed =
      (iframeEl && doc.activeElement === iframeEl) ||
      Date.now() - lastIframeFocusAt < 10000;
    if (!nav && recentlyInteractedWithEmbed) {
      event.preventDefault();
      event.returnValue = '';
      onBlocked?.('top-redirect');
    }
  };
  win.addEventListener('beforeunload', handleBeforeUnload);

  // Detect popunder / external tab focus theft immediately after clicking inside the embed iframe.
  const handleWindowBlur = () => {
    const iframeEl = getIframeElement?.();
    if (iframeEl && doc.activeElement === iframeEl) {
      lastIframeFocusAt = Date.now();
      awaitingPopupReturn = true;
    }
  };

  const handleVisibilityChange = () => {
    const withinTapWindow = Date.now() - lastIframeFocusAt < 2500;
    if (doc.visibilityState === 'hidden' && awaitingPopupReturn && withinTapWindow) {
      onBlocked?.('popup-tab');
    } else if (doc.visibilityState === 'visible' && awaitingPopupReturn) {
      awaitingPopupReturn = false;
      if (withinTapWindow) {
        onBlocked?.('popup-return');
      }
    }
  };

  const handleWindowFocus = () => {
    if (awaitingPopupReturn) {
      awaitingPopupReturn = false;
      if (Date.now() - lastIframeFocusAt < 2500) {
        onBlocked?.('popup-return');
      }
    }
  };

  win.addEventListener('blur', handleWindowBlur);
  win.addEventListener('focus', handleWindowFocus);
  doc.addEventListener('visibilitychange', handleVisibilityChange);

  return () => {
    try {
      win.open = originalWindowOpen;
    } catch {
      // Ignore restore errors
    }
    nav?.removeEventListener?.('navigate', handleNavigate);
    win.removeEventListener('beforeunload', handleBeforeUnload);
    win.removeEventListener('blur', handleWindowBlur);
    win.removeEventListener('focus', handleWindowFocus);
    doc.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}
