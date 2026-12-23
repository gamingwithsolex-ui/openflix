import { MOTION_GESTURE } from '../../shared/motionTokens.mjs';

/**
 * Optional feature-detected haptic confirmation helper (no iOS hacks).
 * Intended ONLY for confirmed watchlist changes and sheet dismissals (10ms).
 */
export function triggerHapticConfirm(
  durationMs = MOTION_GESTURE.hapticConfirmMs,
  nav = typeof navigator !== 'undefined' ? navigator : null
) {
  if (!nav || typeof nav.vibrate !== 'function') return false;
  try {
    return Boolean(nav.vibrate(durationMs));
  } catch {
    return false;
  }
}
