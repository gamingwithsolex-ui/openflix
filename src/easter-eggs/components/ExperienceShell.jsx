import React, { useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOverlayLifecycle } from '../../hooks/useOverlayLifecycle';
import AudioController from './AudioController';

/**
 * Common full-screen shell for all six hidden Easter Egg experiences.
 * Reuses CINOVA's existing `useOverlayLifecycle` for:
 * - Reference-counted body scroll lock
 * - `#root` inert/aria-hidden background isolation
 * - Topmost Escape key handling
 * - Focus trap & safe focus restoration
 */
export default function ExperienceShell({
  id,
  title,
  theme,
  phase = 'enter',
  open = true,
  hasAmbientAudio = false,
  onClose,
  headerExtra = null,
  hideChrome = false,
  children,
}) {
  const shellRef = useRef(null);
  const closeBtnRef = useRef(null);

  useOverlayLifecycle({
    open,
    phase,
    onClose,
    closeOnEscape: true,
    lockScroll: true,
    managesInert: true,
    trapFocus: true,
    restoreFocusOnClose: true,
    initialFocusRef: closeBtnRef,
    dialogRef: shellRef,
  });

  const node = (
    <div
      ref={shellRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-ee-id={id}
      data-ee-theme={theme}
      data-phase={phase}
      className={`ee-shell ee-theme-${theme}`}
    >
      {!hideChrome && (
        <div className="ee-chrome">
          <div className="ee-chrome-left">{headerExtra}</div>
          <div className="ee-chrome-right">
            {hasAmbientAudio && <AudioController theme={theme} active={open} />}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="ee-control-btn ee-close-btn"
            >
              <X className="w-4 h-4" />
              <span className="hidden sm:inline">Esc</span>
            </button>
          </div>
        </div>
      )}
      {hideChrome && (
        <button
          ref={closeBtnRef}
          type="button"
          onClick={onClose}
          aria-label={`Close ${title}`}
          className="ee-sr-close"
        >
          Close
        </button>
      )}
      <div className="ee-stage">{children}</div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}
