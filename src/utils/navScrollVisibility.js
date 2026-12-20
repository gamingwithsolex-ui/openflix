/**
 * Determines whether the floating bottom navigation pill should be visible based on scroll direction.
 * Always shows near top of page or when scrolling up; hides when scrolling down past threshold.
 */
export function resolveScrollNavVisibility({
  currentY = 0,
  lastY = 0,
  currentlyVisible = true,
  topRevealY = 36,
  hideAfterY = 72,
  deltaThreshold = 10,
} = {}) {
  const safeY = Math.max(0, Number(currentY) || 0);
  const safeLastY = Math.max(0, Number(lastY) || 0);

  if (safeY <= topRevealY) {
    return { visible: true, nextLastY: safeY };
  }

  const delta = safeY - safeLastY;
  if (Math.abs(delta) < deltaThreshold) {
    return { visible: Boolean(currentlyVisible), nextLastY: safeLastY };
  }

  if (delta > 0 && safeY > hideAfterY) {
    return { visible: false, nextLastY: safeY };
  }

  if (delta < 0) {
    return { visible: true, nextLastY: safeY };
  }

  return { visible: Boolean(currentlyVisible), nextLastY: safeY };
}
