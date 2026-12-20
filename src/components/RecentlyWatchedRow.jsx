import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, Film, Play, Tv, X } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';

function formatRelativeTime(timestamp) {
  if (!timestamp) return '';
  const diffMin = Math.floor((Date.now() - timestamp) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export default function RecentlyWatchedRow({
  items = [],
  onPlay,
  onOpenDetails,
  onRemove,
  onViewAll,
}) {
  const scrollerRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  if (!items || items.length === 0) return null;

  const updateScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 12);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 12);
  };

  const scrollByAmount = (direction) => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(300, Math.round(el.clientWidth * 0.78));
    el.scrollBy({
      left: direction === 'left' ? -distance : distance,
      behavior: 'smooth',
    });
  };

  return (
    <section className="relative py-4 sm:py-5 group/rw" aria-label="Recently Watched">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-3.5 flex items-baseline justify-between gap-4">
        <h2
          style={{ fontFamily: 'var(--font-display)' }}
          className="text-lg sm:text-xl font-bold text-white tracking-tight"
        >
          Recently Watched
        </h2>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
          >
            History →
          </button>
        )}
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label="Scroll Recently Watched left"
            className="hidden md:flex absolute left-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#141418]/90 hover:bg-[#1E1E24] backdrop-blur-xl border border-white/15 text-white items-center justify-center opacity-0 group-hover/rw:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={updateScroll}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth px-5 sm:px-8 lg:px-14 pb-2"
        >
          {items.slice(0, 16).map((entry) => {
            const artUrl = getImageUrl(
              entry.posterPath || entry.stillPath || entry.backdropPath,
              entry.posterPath
                ? IMAGE_SIZES.posterSm
                : entry.stillPath
                ? IMAGE_SIZES.still
                : IMAGE_SIZES.backdropMd
            );
            const key =
              entry.mediaType === 'tv'
                ? `rw-${entry.mediaType}-${entry.id}-s${entry.season || 1}e${entry.episode || 1}`
                : `rw-${entry.mediaType}-${entry.id}`;

            return (
              <article
                key={key}
                className="group/card relative shrink-0 w-[244px] sm:w-[272px] h-[98px] p-2 rounded-2xl bg-[#141418] ring-1 ring-white/[0.07] hover:ring-white/25 flex items-center gap-3 transition"
              >
                <div
                  onClick={() => onOpenDetails(entry)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenDetails(entry);
                    }
                  }}
                  className="relative w-14 h-20 rounded-[10px] bg-[#1C1C22] cursor-pointer overflow-hidden shrink-0"
                >
                  {artUrl ? (
                    <img
                      src={artUrl}
                      alt={entry.title}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover/card:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#8E8E98]">
                      {entry.mediaType === 'tv' ? <Tv className="w-5 h-5" /> : <Film className="w-5 h-5" />}
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 pr-5">
                  <button
                    type="button"
                    onClick={() => onOpenDetails(entry)}
                    className="block w-full text-left cursor-pointer"
                  >
                    <h3
                      style={{ fontFamily: 'var(--font-display)' }}
                      className="text-sm font-semibold text-white truncate hover:text-[#E50914] transition"
                    >
                      {entry.title}
                    </h3>
                    <p className="text-[11px] text-[#A1A1AA] truncate mt-0.5">
                      Watched {formatRelativeTime(entry.lastWatchedAt)}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlay(entry)}
                    aria-label={`Play ${entry.title}`}
                    className="inline-flex items-center gap-1.5 mt-2 text-xs font-semibold text-[#F4F4F5] hover:text-[#E50914] transition cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Watch again</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(entry);
                  }}
                  aria-label={`Remove ${entry.title} from Recently Watched`}
                  title="Remove from Recently Watched"
                  className="absolute top-2 right-2 w-6 h-6 rounded-full bg-white/[0.06] hover:bg-[#E50914] text-[#A1A1AA] hover:text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100 transition cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </article>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label="Scroll Recently Watched right"
            className="hidden md:flex absolute right-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#141418]/90 hover:bg-[#1E1E24] backdrop-blur-xl border border-white/15 text-white items-center justify-center opacity-0 group-hover/rw:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </section>
  );
}
