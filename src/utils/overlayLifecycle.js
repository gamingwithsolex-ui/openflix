import {
  MOTION_DURATIONS_MS,
  MOTION_GESTURE,
  projectScrollEndpoint,
} from '../../shared/motionTokens.mjs';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

const docStates = new WeakMap();

function getDoc(doc) {
  if (doc) return doc;
  return typeof document !== 'undefined' ? document : null;
}

function getDocState(doc) {
  let state = docStates.get(doc);
  if (!state) {
    state = {
      scrollLockCount: 0,
      prevBodyOverflow: '',
      inertCount: 0,
      inertTarget: null,
      prevAriaHidden: null,
      prevInert: false,
      stack: [],
    };
    docStates.set(doc, state);
  }
  return state;
}

/**
 * Returns visible, enabled, non-inert focusable elements inside `container`.
 */
export function getFocusableElements(container) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const candidates = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (!el) return false;
    if (el.disabled) return false;
    if (el.hasAttribute?.('hidden') || el.hasAttribute?.('inert')) return false;
    if (typeof el.getAttribute === 'function') {
      const tabIndex = el.getAttribute('tabindex');
      if (tabIndex === '-1') return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
    }
    if (typeof el.closest === 'function') {
      if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
    }
    // Check layout visibility when running in a real browser
    if (typeof el.getClientRects === 'function') {
      const hasOffsetParent = 'offsetParent' in el ? el.offsetParent !== null : false;
      const isFixed =
        typeof window !== 'undefined' &&
        typeof window.getComputedStyle === 'function' &&
        el.nodeType === 1 &&
        window.getComputedStyle(el).position === 'fixed';
      if (!hasOffsetParent && !isFixed && el.getClientRects().length === 0) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Reference-counted body scroll lock. Safe across nested or rapidly reopened overlays.
 */
export function lockBodyScroll(doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc?.body?.style) return () => {};
  const state = getDocState(targetDoc);
  if (state.scrollLockCount === 0) {
    state.prevBodyOverflow = targetDoc.body.style.overflow || '';
    targetDoc.body.style.overflow = 'hidden';
  }
  state.scrollLockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    unlockBodyScroll(targetDoc);
  };
}

export function unlockBodyScroll(doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc?.body?.style) return;
  const state = getDocState(targetDoc);
  if (state.scrollLockCount <= 0) return;
  state.scrollLockCount -= 1;
  if (state.scrollLockCount === 0) {
    targetDoc.body.style.overflow = state.prevBodyOverflow;
    state.prevBodyOverflow = '';
  }
}

export function getBodyScrollLockCount(doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc) return 0;
  return getDocState(targetDoc).scrollLockCount;
}

function acquireInert(doc, target) {
  if (!target) return;
  const state = getDocState(doc);
  if (state.inertCount === 0) {
    state.inertTarget = target;
    state.prevInert = Boolean(target.inert);
    state.prevAriaHidden =
      typeof target.getAttribute === 'function' ? target.getAttribute('aria-hidden') : null;
    target.inert = true;
    if (typeof target.setAttribute === 'function') {
      target.setAttribute('aria-hidden', 'true');
    }
  }
  state.inertCount += 1;
}

function releaseInert(doc) {
  const state = getDocState(doc);
  if (state.inertCount <= 0) return;
  state.inertCount -= 1;
  if (state.inertCount === 0 && state.inertTarget) {
    const target = state.inertTarget;
    target.inert = state.prevInert;
    if (state.prevAriaHidden === null) {
      target.removeAttribute?.('aria-hidden');
    } else {
      target.setAttribute?.('aria-hidden', state.prevAriaHidden);
    }
    state.inertTarget = null;
    state.prevAriaHidden = null;
    state.prevInert = false;
  }
}

/**
 * Registers an overlay in the per-document stack, optionally holding `#root` inert.
 * Returns an idempotent unregister function.
 */
export function registerOverlay({ id, doc, inertTarget = null, managesInert = false } = {}) {
  const targetDoc = getDoc(doc);
  if (!targetDoc || !id) return () => {};
  const state = getDocState(targetDoc);

  // Deduplicate if re-registered with same id
  state.stack = state.stack.filter((entry) => entry.id !== id);
  state.stack.push({ id, managesInert });

  const resolvedInertTarget =
    managesInert
      ? inertTarget ||
        (typeof targetDoc.getElementById === 'function'
          ? targetDoc.getElementById('root')
          : null)
      : null;

  if (managesInert && resolvedInertTarget) {
    acquireInert(targetDoc, resolvedInertTarget);
  }

  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    const current = getDocState(targetDoc);
    current.stack = current.stack.filter((entry) => entry.id !== id);
    if (managesInert && resolvedInertTarget) {
      releaseInert(targetDoc);
    }
  };
}

export function isTopOverlay(id, doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc || !id) return false;
  const { stack } = getDocState(targetDoc);
  return stack.length > 0 && stack[stack.length - 1].id === id;
}

export function getOverlayStack(doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc) return [];
  return getDocState(targetDoc).stack.map((entry) => entry.id);
}

export function getOverlayInertCount(doc) {
  const targetDoc = getDoc(doc);
  if (!targetDoc) return 0;
  return getDocState(targetDoc).inertCount;
}

export function captureActiveElement(doc) {
  const targetDoc = getDoc(doc);
  const el = targetDoc?.activeElement;
  if (!el || el === targetDoc?.body || el === targetDoc?.documentElement) {
    return null;
  }
  return el;
}

export function restoreFocus(el) {
  if (!el || typeof el.focus !== 'function') return false;
  if ('isConnected' in el && !el.isConnected) return false;
  try {
    el.focus({ preventScroll: true });
    return true;
  } catch {
    try {
      el.focus();
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Returns the exit duration matching CSS motion tokens (capped at 150ms for reduced motion).
 */
export function getOverlayExitDurationMs(reducedMotion = false) {
  return reducedMotion ? MOTION_DURATIONS_MS.reducedOpacityMax : MOTION_DURATIONS_MS.overlayOut;
}

/**
 * Determines whether a bottom-sheet drag release should dismiss using Apple's 0.998
 * scroll-deceleration projection formula:
 *   end = y + (v / 1000) * 0.998 / (1 - 0.998)
 */
export function shouldDismissSheet({
  dragY = 0,
  velocityPxPerSec = 0,
  sheetHeight = 0,
  dismissRatio = MOTION_GESTURE.sheetDismissRatio,
} = {}) {
  const clampedDrag = Math.max(0, Number.isFinite(dragY) ? dragY : 0);
  const velocity = Number.isFinite(velocityPxPerSec) ? velocityPxPerSec : 0;
  const height = Number.isFinite(sheetHeight) ? sheetHeight : 0;

  if (height <= 0) {
    return { shouldDismiss: false, projectedEndPx: clampedDrag };
  }

  const projectedEndPx = projectScrollEndpoint({
    position: clampedDrag,
    velocityPxPerSec: velocity,
    decelerationRate: MOTION_GESTURE.scrollDecelerationRate,
  });

  // Never dismiss if dragged nowhere and velocity isn't downward
  const hasDownwardIntent = clampedDrag > 0 || velocity > 0;
  const shouldDismiss = hasDownwardIntent && projectedEndPx > height * dismissRatio;
  return { shouldDismiss, projectedEndPx };
}

/**
 * Computes release velocity (px/s) from recent `{ y, t }` pointer samples.
 */
export function computeReleaseVelocityPxPerSec(samples = []) {
  if (!Array.isArray(samples) || samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  const cutoff = last.t - 120;
  let first = samples[0];
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    first = samples[i];
    if (samples[i].t <= cutoff) break;
  }
  const dt = last.t - first.t;
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return ((last.y - first.y) / dt) * 1000;
}
