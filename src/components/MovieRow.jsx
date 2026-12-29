import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import MovieCard from './MovieCard';
import { RowSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';

export default function MovieRow({
  title,
  subtitle,
  headerRight = null,
  cardVariant = 'poster',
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
  eager = false,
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
    <section
      className="relative py-4 sm:py-5 group/row"
      style={eager ? undefined : { contentVisibility: 'auto', containIntrinsicSize: 'auto 340px' }}
      aria-label={title}
    >
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-3.5 flex items-center justify-between gap-4">
        <div className="flex items-baseline gap-3 min-w-0">
          <h2
            style={{ fontFamily: 'var(--font-display)' }}
            className="text-lg sm:text-xl font-bold text-white tracking-tight truncate"
          >
            {title}
          </h2>
          {subtitle && (
            <span className="hidden sm:inline text-xs font-medium text-[#8E8E98]">
              {subtitle}
            </span>
          )}
        </div>
        {headerRight && <div className="shrink-0">{headerRight}</div>}
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {/* Left Navigation Arrow */}
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label={`Scroll ${title} left`}
            className="cinova-press-icon hidden md:flex absolute left-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#1C1C1E]/95 hover:bg-[#2C2C2E] border border-white/[0.14] text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {/* Carousel Track */}
        <div
          ref={scrollerRef}
          onScroll={updateScrollButtons}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth px-5 sm:px-8 lg:px-14 pb-2"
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
              variant={cardVariant}
              staggerIndex={idx}
              eager={eager}
            />
          ))}
        </div>

        {/* Right Navigation Arrow */}
        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label={`Scroll ${title} right`}
            className="cinova-press-icon hidden md:flex absolute right-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#1C1C1E]/95 hover:bg-[#2C2C2E] border border-white/[0.14] text-white items-center justify-center opacity-0 group-hover/row:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </section>
  );
}
