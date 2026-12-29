/**
 * Pure presentation helpers for VideoPlayer (Phase 4).
 * Zero streaming/HLS/API logic lives here.
 */

/**
 * Detects whether programmatic HTMLMediaElement.volume changes are respected.
 * iOS Safari and iPadOS ignore `video.volume` writes and require hardware volume keys.
 */
export function supportsProgrammaticVolume(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return true;
  const ua = String(nav.userAgent || '');
  const platform = String(nav.platform || '');
  const maxTouchPoints = Number(nav.maxTouchPoints || 0);
  const isIosDevice = /iPad|iPhone|iPod/i.test(ua);
  const isIpadOsDesktopUa = platform === 'MacIntel' && maxTouchPoints > 1;
  return !(isIosDevice || isIpadOsDesktopUa);
}

/**
 * Determines whether the player control bar may auto-hide after inactivity.
 * Never hides while paused, scrubbing, keyboard-focused inside controls, or with a menu open.
 */
export function shouldHidePlayerControls({
  isPlaying = false,
  isScrubbing = false,
  isKeyboardFocused = false,
  isMenuOpen = false,
} = {}) {
  return Boolean(isPlaying) && !isScrubbing && !isKeyboardFocused && !isMenuOpen;
}

/**
 * Resolves the single active visual status overlay state driven by real media events.
 * Priority: error -> switching -> initial-load -> buffering -> seeking -> idle
 */
export function resolvePlayerOverlayState({
  errorMsg = null,
  unsupportedFormat = false,
  audioSwitching = false,
  qualitySwitching = false,
  initialLoading = false,
  showBufferingSpinner = false,
  showSeekingSpinner = false,
} = {}) {
  if (errorMsg || unsupportedFormat) return 'error';
  if (audioSwitching || qualitySwitching) return 'switching';
  if (initialLoading) return 'initial-load';
  if (showBufferingSpinner) return 'buffering';
  if (showSeekingSpinner) return 'seeking';
  return 'idle';
}

/**
 * Computes clamped seek time from a pointer clientX over a track rect.
 */
export function computeSeekTimeFromPointer({ clientX, rectLeft, rectWidth, duration }) {
  if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(rectWidth) || rectWidth <= 0) {
    return 0;
  }
  const ratio = Math.max(0, Math.min(1, (clientX - rectLeft) / rectWidth));
  return ratio * duration;
}

/**
 * Video aspect / fit modes matching native Android PlayerActivity options.
 * Default is `best-fit` (preserves full frame without cropping).
 */
export const VIDEO_FIT_MODES = Object.freeze([
  Object.freeze({ id: 'best-fit', label: 'Best Fit', objectFitClass: 'object-contain' }),
  Object.freeze({ id: 'fit-screen', label: 'Fit Screen', objectFitClass: 'object-cover' }),
  Object.freeze({ id: 'fill', label: 'Fill', objectFitClass: 'object-fill' }),
  Object.freeze({ id: 'none', label: 'None', objectFitClass: 'object-none' }),
]);

/**
 * Resolves the Tailwind object-fit class for a given video fit mode ID.
 */
export function resolveVideoFitClass(mode) {
  const match = VIDEO_FIT_MODES.find((item) => item.id === mode);
  return match ? match.objectFitClass : 'object-contain';
}
