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
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14 mb-3 flex items-baseline justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Clock className="w-4 h-4 text-[#E50914]" />
          <h2 className="text-base sm:text-xl font-bold text-white tracking-tight">
            Recently Watched
          </h2>
        </div>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-semibold text-[#B3B3B3] hover:text-white transition cursor-pointer"
          >
            View All History →
          </button>
        )}
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label="Scroll Recently Watched left"
            className="hidden md:flex absolute left-2 top-[42%] -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/85 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/rw:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={updateScroll}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth px-4 sm:px-8 lg:px-14 pb-2"
        >
          {items.slice(0, 16).map((entry) => {
            const artUrl = getImageUrl(
              entry.stillPath || entry.backdropPath || entry.posterPath,
              entry.stillPath ? IMAGE_SIZES.still : entry.backdropPath ? IMAGE_SIZES.backdropMd : IMAGE_SIZES.posterMd
            );
            const key =
              entry.mediaType === 'tv'
                ? `rw-${entry.mediaType}-${entry.id}-s${entry.season || 1}e${entry.episode || 1}`
                : `rw-${entry.mediaType}-${entry.id}`;

            return (
              <article
                key={key}
                className="group/card relative shrink-0 w-[200px] sm:w-[232px] rounded-xl bg-[#181818] border border-white/10 hover:border-white/30 overflow-hidden transition"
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
                  className="relative aspect-video w-full bg-[#101010] cursor-pointer overflow-hidden"
                >
                  {artUrl ? (
                    <img
                      src={artUrl}
                      alt={entry.title}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-300 group-hover/card:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#808080]">
                      {entry.mediaType === 'tv' ? <Tv className="w-7 h-7" /> : <Film className="w-7 h-7" />}
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/25" />
                  {entry.mediaType === 'tv' && (
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-[10px] font-bold uppercase text-white">
                      S{entry.season || 1} E{entry.episode || 1}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlay(entry);
                    }}
                    aria-label={`Play ${entry.title}`}
                    className="absolute bottom-2 right-2 w-8 h-8 rounded-full bg-[#E50914] hover:bg-[#F40612] text-white flex items-center justify-center shadow-lg transition cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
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
                  className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/75 hover:bg-[#E50914] border border-white/20 text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100 transition cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>

                <div className="p-2.5">
                  <h3 className="text-xs font-bold text-white truncate">{entry.title}</h3>
                  <p className="text-[11px] text-[#808080] truncate mt-0.5">
                    {entry.mediaType === 'tv' && entry.episodeTitle
                      ? `${entry.episodeTitle} · `
                      : ''}
                    {formatRelativeTime(entry.lastWatchedAt)}
                  </p>
                </div>
              </article>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label="Scroll Recently Watched right"
            className="hidden md:flex absolute right-2 top-[42%] -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/85 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/rw:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </section>
  );
}
