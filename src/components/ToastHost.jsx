import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Info, RotateCcw, WifiOff, X } from 'lucide-react';
import { useOverlayPresence } from '../hooks/useOverlayLifecycle';

const AUTO_DISMISS_MS = 2800;

/**
 * Single accessible toast notification (one at a time, merged if repeated).
 * Errors stay visible until dismissed or resolved via Retry.
 */
export default function ToastHost({ toast, onDismiss }) {
  const presence = useOverlayPresence(toast);
  const current = presence.value;
  const isPersistent = current?.tone === 'error' || Boolean(current?.sticky);

  useEffect(() => {
    if (!toast || isPersistent) return undefined;
    const ms = typeof toast.durationMs === 'number' ? toast.durationMs : AUTO_DISMISS_MS;
    const timer = setTimeout(() => onDismiss?.(), ms);
    return () => clearTimeout(timer);
  }, [toast, isPersistent, onDismiss]);

  if (!presence.mounted || !current) return null;

  const isError = current.tone === 'error';
  const isOffline = current.tone === 'offline';
  const isSuccess = current.tone === 'success';

  const Icon = isError
    ? AlertCircle
    : isOffline
    ? WifiOff
    : isSuccess
    ? CheckCircle2
    : Info;

  const iconColor = isError
    ? 'text-[#FF453A]'
    : isOffline
    ? 'text-amber-400'
    : isSuccess
    ? 'text-[#46D369]'
    : 'text-white/80';

  const node = (
    <div
      data-phase={presence.phase}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
      className="cinova-toast fixed left-1/2 z-[60] max-w-[calc(100vw-24px)] w-max min-w-[240px] rounded-2xl bg-[#1C1C1E]/95 backdrop-blur-xl border border-white/15 shadow-2xl px-3.5 py-2.5 flex items-center gap-2.5 text-xs sm:text-sm text-white"
    >
      <Icon className={`w-4 h-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <span className="font-medium leading-snug">{current.message}</span>

      {typeof current.onRetry === 'function' && (
        <button
          type="button"
          onClick={() => {
            const retryFn = current.onRetry;
            onDismiss?.();
            retryFn();
          }}
          className="cinova-press-btn ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-xs font-semibold text-white shrink-0 cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" />
          Retry
        </button>
      )}

      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="cinova-press-icon p-1 rounded-full text-white/60 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}
