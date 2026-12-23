import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  captureActiveElement,
  computeReleaseVelocityPxPerSec,
  getFocusableElements,
  getOverlayExitDurationMs,
  isTopOverlay,
  lockBodyScroll,
  registerOverlay,
  restoreFocus,
  shouldDismissSheet,
} from '../utils/overlayLifecycle';

const INTERACTIVE_DRAG_BLOCKLIST = 'input, textarea, select, button, a, label, [role="button"]';

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Keeps an overlay mounted during its exit animation so token-driven exits play cleanly.
 * If `value` becomes truthy again mid-exit, cancels the unmount timer and flips back to `enter`
 * so the CSS transition reverses smoothly from its current position.
 */
export function useOverlayPresence(value, { exitMs } = {}) {
  const isOpen = Boolean(value);
  const [renderedValue, setRenderedValue] = useState(value || null);
  const [phase, setPhase] = useState(isOpen ? 'enter' : 'exit');
  const [entered, setEntered] = useState(false);
  const timerRef = useRef(null);
  const rafRef = useRef(null);
  const wasMountedRef = useRef(isOpen);

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (isOpen) {
      const reopeningMidExit = wasMountedRef.current && phase === 'exit';
      wasMountedRef.current = true;
      setRenderedValue(value);
      setPhase('enter');
      if (reopeningMidExit) {
        // Jump straight back to 'enter' so CSS reverses smoothly from current frame
        setEntered(true);
        return undefined;
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setEntered(true);
      });
      return undefined;
    }

    setEntered(false);
    setPhase('exit');
    const duration =
      typeof exitMs === 'number' ? exitMs : getOverlayExitDurationMs(prefersReducedMotion());
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      wasMountedRef.current = false;
      setRenderedValue(null);
    }, duration);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isOpen, value, exitMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const mounted = Boolean(isOpen || renderedValue);
  const effectivePhase = isOpen ? (entered ? 'enter' : 'starting') : 'exit';

  return {
    mounted,
    open: isOpen,
    phase: effectivePhase,
    logicalPhase: isOpen ? 'enter' : phase,
    value: isOpen ? value : renderedValue,
  };
}

/**
 * Shared modal/overlay lifecycle:
 * - Reference-counted body scroll lock
 * - Per-document overlay stack + `#root` inert handling
 * - Focus trap (Tab / Shift+Tab) when topmost
 * - Escape close (topmost only, or custom `onEscape` for layered overlays like TrailerPlayer)
 * - Safe focus capture on open and focus return on close/unmount
 */
export function useOverlayLifecycle({
  open = true,
  phase = 'enter',
  onClose,
  onEscape,
  closeOnEscape = true,
  lockScroll = true,
  managesInert = true,
  trapFocus = true,
  restoreFocusOnClose = true,
  initialFocusRef,
  dialogRef,
} = {}) {
  const reactId = useId();
  const overlayId = `cinova-overlay-${reactId}`;
  const isActive = Boolean(open) && phase !== 'exit';
  const [entered, setEntered] = useState(false);

  const onCloseRef = useRef(onClose);
  const onEscapeRef = useRef(onEscape);
  const restoreFocusTargetRef = useRef(null);
  const wasActiveRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    onEscapeRef.current = onEscape;
  }, [onEscape]);

  // Trigger CSS transition from starting state to entered state on the frame after mount
  useEffect(() => {
    if (!isActive) {
      setEntered(false);
      return undefined;
    }
    if (phase === 'enter') {
      setEntered(true);
      return undefined;
    }
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, [isActive, phase]);

  // Capture trigger element synchronously before moving focus or making #root inert
  useLayoutEffect(() => {
    if (isActive && !wasActiveRef.current) {
      wasActiveRef.current = true;
      restoreFocusTargetRef.current = captureActiveElement(document);
    }
  }, [isActive]);

  // Reference-counted scroll lock, `#root` inert, stack registration, Escape & focus trap
  useEffect(() => {
    if (!isActive) return undefined;

    const releaseScroll = lockScroll ? lockBodyScroll(document) : () => {};
    const unregister = registerOverlay({
      id: overlayId,
      doc: document,
      managesInert,
    });

    // Move initial focus inside dialog once it mounts
    const focusRaf = requestAnimationFrame(() => {
      const container = dialogRef?.current;
      if (!container) return;
      if (container.contains(document.activeElement)) return;
      const explicit = initialFocusRef?.current;
      if (explicit && typeof explicit.focus === 'function') {
        explicit.focus({ preventScroll: true });
        return;
      }
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus({ preventScroll: true });
      } else {
        if (!container.hasAttribute('tabindex')) {
          container.setAttribute('tabindex', '-1');
        }
        container.focus({ preventScroll: true });
      }
    });

    const handleKeyDown = (e) => {
      if (!isTopOverlay(overlayId, document)) return;

      if (e.key === 'Escape') {
        if (typeof onEscapeRef.current === 'function') {
          const handled = onEscapeRef.current(e);
          if (handled !== false) {
            e.preventDefault();
          }
          return;
        }
        if (closeOnEscape && typeof onCloseRef.current === 'function') {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (e.key === 'Tab' && trapFocus) {
        const container = dialogRef?.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus?.({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(focusRaf);
      window.removeEventListener('keydown', handleKeyDown);
      // Release `#root` inert and body scroll lock BEFORE restoring focus;
      // browsers silently ignore .focus() on elements inside an inert subtree.
      unregister();
      releaseScroll();
      if (wasActiveRef.current) {
        wasActiveRef.current = false;
        if (restoreFocusOnClose) {
          const target = restoreFocusTargetRef.current;
          restoreFocusTargetRef.current = null;
          restoreFocus(target);
        }
      }
    };
  }, [isActive, overlayId, lockScroll, managesInert, trapFocus, closeOnEscape, restoreFocusOnClose, dialogRef, initialFocusRef]);

  const dataPhase = !isActive ? 'exit' : phase === 'starting' || !entered ? 'starting' : 'enter';

  return {
    overlayId,
    dataPhase,
    isActive,
  };
}

/**
 * 1:1 mobile bottom-sheet drag-to-dismiss hook using Apple's 0.998 scroll-deceleration projection.
 * Applies only where a mobile sheet already exists (`AuthModal`).
 */
export function useBottomSheetDrag({
  enabled = false,
  sheetRef,
  onDismiss,
} = {}) {
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  useEffect(() => {
    const sheet = sheetRef?.current;
    if (!enabled || !sheet || typeof window === 'undefined') return undefined;

    let pointerId = null;
    let startX = 0;
    let startY = 0;
    let currentDragY = 0;
    let dragging = false;
    let samples = [];

    const isMobileViewport = () =>
      typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 639px)').matches;

    const resetSheetVisual = () => {
      delete sheet.dataset.dragging;
      sheet.style.transform = '';
      pointerId = null;
      dragging = false;
      currentDragY = 0;
      samples = [];
    };

    const handlePointerDown = (e) => {
      if (!isMobileViewport() || prefersReducedMotion()) return;
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target;
      const inHandle = Boolean(target?.closest?.('[data-sheet-handle="true"]'));
      if (!inHandle && target?.closest?.(INTERACTIVE_DRAG_BLOCKLIST)) return;
      if (!inHandle && sheet.scrollTop > 0) return;

      pointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      currentDragY = 0;
      dragging = false;
      samples = [{ y: e.clientY, t: performance.now() }];
    };

    const handlePointerMove = (e) => {
      if (pointerId === null || e.pointerId !== pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      if (!dragging) {
        if (dy < 6) {
          if (Math.abs(dx) > 10 || dy < -8) {
            pointerId = null;
          }
          return;
        }
        if (Math.abs(dy) <= Math.abs(dx)) return;
        if (sheet.scrollTop > 0) {
          pointerId = null;
          return;
        }
        dragging = true;
        sheet.dataset.dragging = 'true';
        try {
          sheet.setPointerCapture?.(e.pointerId);
        } catch {
          // Ignore if synthetic event has no active pointer id
        }
      }

      if (e.cancelable) e.preventDefault();
      currentDragY = Math.max(0, dy);
      sheet.style.transform = `translate3d(0, ${currentDragY}px, 0)`;
      samples.push({ y: e.clientY, t: performance.now() });
      if (samples.length > 10) samples.shift();
    };

    const finishPointer = (e, cancelled = false) => {
      if (pointerId === null || (e.pointerId !== undefined && e.pointerId !== pointerId)) return;
      const wasDragging = dragging;
      const dragY = currentDragY;
      const velocityPxPerSec = computeReleaseVelocityPxPerSec(samples);
      const sheetHeight = sheet.getBoundingClientRect?.().height || sheet.offsetHeight || 0;

      if (wasDragging) {
        try {
          sheet.releasePointerCapture?.(e.pointerId);
        } catch {
          // Ignore
        }
      }

      resetSheetVisual();

      if (!wasDragging || cancelled) return;

      const { shouldDismiss } = shouldDismissSheet({
        dragY,
        velocityPxPerSec,
        sheetHeight,
      });

      if (shouldDismiss) {
        onDismissRef.current?.();
      }
    };

    const handlePointerUp = (e) => finishPointer(e, false);
    const handlePointerCancel = (e) => finishPointer(e, true);

    sheet.addEventListener('pointerdown', handlePointerDown);
    sheet.addEventListener('pointermove', handlePointerMove, { passive: false });
    sheet.addEventListener('pointerup', handlePointerUp);
    sheet.addEventListener('pointercancel', handlePointerCancel);

    return () => {
      sheet.removeEventListener('pointerdown', handlePointerDown);
      sheet.removeEventListener('pointermove', handlePointerMove);
      sheet.removeEventListener('pointerup', handlePointerUp);
      sheet.removeEventListener('pointercancel', handlePointerCancel);
      resetSheetVisual();
    };
  }, [enabled, sheetRef]);
}
