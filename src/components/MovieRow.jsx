import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import MovieCard from './MovieCard';
import { RowSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';

export default function MovieRow({
  title,
  subtitle,
  items = [],
  genreMap = {},
  loading = false,
  error = null,
  onRetry,
  isSaved,
  isLiked,
  onPlayTrailer,
  onToggleSave,
  onToggleLike,
  onOpenDetails,
}) {
  const scrollerRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  if (loading && items.length === 0) {
    return <RowSkeleton />;
  }

  if (error && items.length === 0) {
    return <ErrorState compact title={`Couldn't load ${title}`} message={error} onRetry={onRetry} />;
  }

  if (!items || items.length === 0) return null;

  const updateScrollButtons = () => {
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
    <section className="relative py-4 sm:py-5 group/row" aria-label={title}>
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14 mb-3 flex items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-3 min-w-0">
          <h2 className="text-base sm:text-xl font-bold text-white tracking-tight truncate">
            {title}
          </h2>
          {subtitle && (
            <span className="hidden sm:inline text-xs font-medium text-[#808080]">
              {subtitle}
            </span>
          )}
        </div>
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {/* Left Navigation Arrow */}
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label={`Scroll ${title} left`}
            className="hidden md:flex absolute left-2 top-[42%] -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/80 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        {/* Carousel Track */}
        <div
          ref={scrollerRef}
          onScroll={updateScrollButtons}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth px-4 sm:px-8 lg:px-14 pb-2"
        >
          {items.map((item, idx) => (
            <MovieCard
              key={`${item.mediaType}-${item.id}`}
              item={item}
              genreMap={genreMap}
              saved={isSaved?.(item)}
              liked={isLiked?.(item)}
              onPlayTrailer={onPlayTrailer}
              onToggleSave={onToggleSave}
              onToggleLike={onToggleLike}
              onOpenDetails={onOpenDetails}
              staggerIndex={idx}
            />
          ))}
        </div>

        {/* Right Navigation Arrow */}
        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label={`Scroll ${title} right`}
            className="hidden md:flex absolute right-2 top-[42%] -translate-y-1/2 z-20 w-10 h-20 rounded-lg bg-[#080808]/80 hover:bg-[#080808] border border-white/15 text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition-opacity shadow-xl cursor-pointer"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>
    </section>
  );
}
