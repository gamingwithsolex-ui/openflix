import { useCallback, useEffect, useRef, useState } from 'react';

const MOVE_CANCEL_PX = 8;

/**
 * Scroll-safe tactile press hook for buttons and cards.
 * - Sets `pressed` immediately on `pointerdown` (100ms scale down via CSS token).
 * - Cancels press if pointer leaves, cancels, moves > 8px (scroll/drag), or window scrolls.
 * - Never activates when `disabled` is true.
 */
export function usePressFeedback({ disabled = false } = {}) {
  const [pressed, setPressed] = useState(false);
  const startRef = useRef(null);

  const cancel = useCallback(() => {
    startRef.current = null;
    setPressed(false);
  }, []);

  useEffect(() => {
    if (!pressed || typeof window === 'undefined') return undefined;
    const onScroll = () => cancel();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', onScroll, { capture: true });
  }, [pressed, cancel]);

  useEffect(() => {
    if (disabled && pressed) {
      cancel();
    }
  }, [disabled, pressed, cancel]);

  const onPointerDown = useCallback(
    (e) => {
      if (disabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      startRef.current = { x: e.clientX, y: e.clientY };
      setPressed(true);
    },
    [disabled]
  );

  const onPointerMove = useCallback(
    (e) => {
      const start = startRef.current;
      if (!start) return;
      const dx = Math.abs(e.clientX - start.x);
      const dy = Math.abs(e.clientY - start.y);
      if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
        cancel();
      }
    },
    [cancel]
  );

  return {
    pressed,
    pressProps: {
      'data-press-managed': 'true',
      'data-pressed': pressed ? 'true' : 'false',
      onPointerDown,
      onPointerMove,
      onPointerUp: cancel,
      onPointerLeave: cancel,
      onPointerCancel: cancel,
    },
  };
}
