import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default function ErrorState({
  title = 'Unable to load titles',
  message = 'Something went wrong while connecting to our catalog service.',
  onRetry,
  compact = false,
}) {
  if (compact) {
    return (
      <div className="mx-4 sm:mx-8 lg:mx-14 my-4 rounded-xl border border-white/10 bg-[#181818] px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-[#E50914] shrink-0" />
          <div>
            <p className="text-sm font-semibold text-white">{title}</p>
            <p className="text-xs text-[#B3B3B3]">{message}</p>
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="cinova-press-btn inline-flex items-center gap-2 self-start sm:self-auto px-3.5 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-[340px] flex flex-col items-center justify-center text-center px-6 py-12">
      <div className="w-14 h-14 rounded-full bg-[#E50914]/15 border border-[#E50914]/30 flex items-center justify-center mb-4">
        <AlertTriangle className="w-7 h-7 text-[#E50914]" />
      </div>
      <h3 className="text-lg sm:text-xl font-bold text-white mb-2">{title}</h3>
      <p className="text-sm text-[#B3B3B3] max-w-md mb-6">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="cinova-press-btn inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] text-sm font-semibold text-white transition cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          Try Again
        </button>
      )}
    </div>
  );
}
