import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Star } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import { RowSkeleton } from './LoadingSkeleton';

export default function TopTenRow({
  title = 'Top 10 Trending Today',
  items = [],
  loading = false,
  onOpenDetails,
}) {
  const scrollerRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  if (loading && items.length === 0) {
    return <RowSkeleton count={6} variant="top10" />;
  }

  const topTen = (items || []).slice(0, 10);
  if (topTen.length === 0) return null;

  const updateScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 12);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 12);
  };

  const scrollByAmount = (dir) => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = Math.max(300, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: dir === 'left' ? -distance : distance, behavior: 'smooth' });
  };

  return (
    <section className="relative py-5 sm:py-7 group/top10" aria-label={title}>
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14 mb-4 flex items-baseline justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="px-2 py-0.5 rounded bg-[#E50914] text-[11px] font-black uppercase tracking-wider text-white">
            TOP 10
          </span>
          <h2 className="text-base sm:text-xl font-bold text-white tracking-tight">
            {title}
          </h2>
        </div>
        <span className="hidden sm:inline text-xs text-[#808080]">
          Based on live TMDB daily trending
        </span>
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label="Scroll Top 10 left"
            className="hidden md:flex absolute left-2 top-1/2 -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/85 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/top10:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={updateScroll}
          className="flex gap-4 sm:gap-6 overflow-x-auto no-scrollbar scroll-smooth px-4 sm:px-8 lg:px-14 pb-2"
        >
          {topTen.map((item, idx) => {
            const rank = idx + 1;
            const posterUrl = getImageUrl(item.posterPath, IMAGE_SIZES.posterSm);
            return (
              <button
                key={`${item.mediaType}-${item.id}`}
                type="button"
                onClick={() => onOpenDetails(item)}
                aria-label={`Rank ${rank}: ${item.title}`}
                className="group relative shrink-0 flex items-end pl-10 sm:pl-14 pr-1 py-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-lg"
              >
                {/* Oversized outlined SVG rank number */}
                <svg
                  viewBox={rank === 10 ? '0 0 135 160' : '0 0 95 160'}
                  className="absolute left-0 bottom-1 h-[155px] sm:h-[195px] w-auto pointer-events-none select-none transition-transform duration-300 group-hover:scale-105"
                  aria-hidden="true"
                >
                  <text
                    x="4"
                    y="148"
                    fill="#080808"
                    stroke="#6B6B6B"
                    strokeWidth="4"
                    fontSize="152"
                    fontWeight="900"
                    fontFamily="Inter, Arial, sans-serif"
                    letterSpacing="-10"
                  >
                    {rank}
                  </text>
                </svg>

                {/* Overlapping poster */}
                <div className="relative z-10 w-[124px] sm:w-[152px] aspect-[2/3] rounded-lg overflow-hidden bg-[#181818] border border-white/15 shadow-2xl transition-transform duration-300 group-hover:-translate-y-1.5 group-hover:border-white/40">
                  {posterUrl ? (
                    <img
                      src={posterUrl}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-2 text-center text-xs text-[#B3B3B3]">
                      {item.title}
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
                  <div className="absolute bottom-2 left-2 right-2">
                    <p className="text-xs font-bold text-white truncate">{item.title}</p>
                    <div className="flex items-center gap-1.5 text-[10px] text-[#B3B3B3]">
                      {item.voteAverage > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[#46D369] font-semibold">
                          <Star className="w-2.5 h-2.5 fill-current" />
                          {item.voteAverage.toFixed(1)}
                        </span>
                      )}
                      <span className="uppercase">{item.mediaType === 'tv' ? 'Series' : 'Film'}</span>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label="Scroll Top 10 right"
            className="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/85 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/top10:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </section>
  );
}
