import React, { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Info, Play, Plus, Star } from 'lucide-react';
import {
  formatRuntime,
  getImageUrl,
  getTitleDetails,
  IMAGE_SIZES,
} from '../services/tmdbService';
import { getStreamingStatus } from '../services/streamingService';
import { HeroSkeleton } from './LoadingSkeleton';

export default function Hero({
  items = [],
  genreMap = {},
  loading = false,
  isSaved,
  onToggleSave,
  onPlayTrailer,
  onOpenDetails,
}) {
  const featuredList = items.filter((i) => i.backdropPath).slice(0, 5);
  const [activeIndex, setActiveIndex] = useState(0);
  const [enriched, setEnriched] = useState(null);
  const [backdropError, setBackdropError] = useState(false);
  const [backdropLoaded, setBackdropLoaded] = useState(false);
  const [streamEnabled, setStreamEnabled] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getStreamingStatus(controller.signal)
      .then((s) => setStreamEnabled(Boolean(s?.playbackAuthorized)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const currentItem = featuredList[activeIndex] || featuredList[0] || null;

  useEffect(() => {
    setActiveIndex(0);
  }, [items]);

  useEffect(() => {
    setBackdropError(false);
    setBackdropLoaded(false);
  }, [currentItem?.id]);

  // Preload next slide backdrop for smooth transitions
  useEffect(() => {
    if (featuredList.length <= 1) return;
    const nextItem = featuredList[(activeIndex + 1) % featuredList.length];
    const nextUrl = getImageUrl(nextItem?.backdropPath, IMAGE_SIZES.backdropLg);
    if (nextUrl) {
      const img = new Image();
      img.src = nextUrl;
    }
  }, [activeIndex, featuredList]);

  useEffect(() => {
    if (featuredList.length <= 1) return undefined;
    const timer = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % featuredList.length);
    }, 9000);
    return () => clearInterval(timer);
  }, [featuredList.length]);

  useEffect(() => {
    if (!currentItem) {
      setEnriched(null);
      return undefined;
    }
    const controller = new AbortController();
    setEnriched(null);
    getTitleDetails(currentItem.mediaType, currentItem.id, { signal: controller.signal })
      .then((details) => setEnriched(details))
      .catch(() => {});
    return () => controller.abort();
  }, [currentItem?.id, currentItem?.mediaType]);

  if (loading && !currentItem) {
    return <HeroSkeleton />;
  }

  if (!currentItem) return null;

  const display = enriched && enriched.id === currentItem.id ? enriched : currentItem;
  const backdropUrl = !backdropError
    ? getImageUrl(display.backdropPath, IMAGE_SIZES.backdropLg)
    : getImageUrl(display.posterPath, IMAGE_SIZES.backdropMd);
  const saved = isSaved?.(display);

  const genres =
    display.genres?.length > 0
      ? display.genres.slice(0, 3).map((g) => g.name)
      : (display.genreIds || [])
          .slice(0, 3)
          .map((id) => genreMap[id])
          .filter(Boolean);

  const durationLabel =
    display.mediaType === 'tv'
      ? display.numberOfSeasons
        ? `${display.numberOfSeasons} Season${display.numberOfSeasons > 1 ? 's' : ''}`
        : 'TV Series'
      : formatRuntime(display.runtime);

  return (
    <section
      className="relative w-full h-[76vh] min-h-[520px] max-h-[860px] bg-[#080808] overflow-hidden select-none"
      aria-label="Featured title"
    >
      {/* Full-bleed responsive backdrop */}
      {backdropUrl && (
        <img
          key={backdropUrl}
          src={backdropUrl}
          alt={display.title}
          fetchPriority="high"
          decoding="async"
          onLoad={() => setBackdropLoaded(true)}
          onError={() => setBackdropError(true)}
          className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-700 ${
            backdropLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Cinematic gradients for crisp readability */}
      <div className="absolute inset-0 bg-gradient-to-r from-[#080808] via-[#080808]/75 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-[#141414] via-[#141414]/25 to-[#080808]/60" />

      {/* Content overlay */}
      <div className="relative z-10 max-w-[1440px] mx-auto h-full flex flex-col justify-end px-4 sm:px-8 lg:px-14 pb-14 sm:pb-20 pt-24">
        <div className="max-w-2xl">
          {/* Spotlight badge */}
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/15 mb-3 sm:mb-4">
            <span className="w-2 h-2 rounded-full bg-[#E50914]" />
            <span className="text-[11px] sm:text-xs font-semibold uppercase tracking-widest text-white">
              Featured {display.mediaType === 'tv' ? 'Series' : 'Film'}
            </span>
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.06] mb-3 sm:mb-4 drop-shadow-lg">
            {display.title}
          </h1>

          {/* Metadata pills */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs sm:text-sm text-[#B3B3B3] mb-3 sm:mb-4">
            {display.voteAverage > 0 && (
              <span className="inline-flex items-center gap-1 font-bold text-[#46D369]">
                <Star className="w-3.5 h-3.5 fill-current" />
                {display.voteAverage.toFixed(1)}
              </span>
            )}
            {display.year && <span className="font-medium text-white">{display.year}</span>}
            {display.certification && (
              <span className="px-1.5 py-0.5 text-[11px] font-semibold border border-white/30 rounded text-white/90">
                {display.certification}
              </span>
            )}
            {durationLabel && <span>{durationLabel}</span>}
            {genres.length > 0 && (
              <span className="hidden sm:inline text-[#B3B3B3]">
                {genres.join(' · ')}
              </span>
            )}
          </div>

          {genres.length > 0 && (
            <div className="flex sm:hidden flex-wrap gap-1.5 mb-3">
              {genres.map((g) => (
                <span
                  key={g}
                  className="px-2 py-0.5 rounded bg-white/10 text-[11px] text-[#B3B3B3]"
                >
                  {g}
                </span>
              ))}
            </div>
          )}

          {display.overview && (
            <p className="text-sm sm:text-base text-[#E5E5E5] line-clamp-3 leading-relaxed mb-5 sm:mb-7 max-w-xl drop-shadow">
              {display.overview}
            </p>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={() => onPlayTrailer({ ...display, preferredMode: 'stream' })}
              className="inline-flex items-center gap-2 px-5 sm:px-7 py-2.5 sm:py-3 rounded-md bg-[#E50914] hover:bg-[#F40612] text-white font-bold text-sm sm:text-base shadow-lg shadow-[#E50914]/25 transition transform active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
              {streamEnabled ? 'Play Now' : 'Watch Trailer'}
            </button>

            <button
              type="button"
              onClick={() => onOpenDetails(display)}
              className="inline-flex items-center gap-2 px-5 sm:px-6 py-2.5 sm:py-3 rounded-md bg-white/15 hover:bg-white/25 backdrop-blur-md text-white font-semibold text-sm sm:text-base border border-white/15 transition cursor-pointer"
            >
              <Info className="w-4 h-4 sm:w-5 sm:h-5" />
              More Info
            </button>

            <button
              type="button"
              onClick={() => onToggleSave(display)}
              aria-label={saved ? 'Remove from My List' : 'Add to My List'}
              className={`inline-flex items-center gap-2 px-4 py-2.5 sm:py-3 rounded-md backdrop-blur-md font-semibold text-sm transition border cursor-pointer ${
                saved
                  ? 'bg-white text-[#080808] border-white hover:bg-white/90'
                  : 'bg-[#181818]/80 text-white border-white/25 hover:border-white/60'
              }`}
            >
              {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span className="hidden sm:inline">{saved ? 'In My List' : 'My List'}</span>
            </button>
          </div>
        </div>

        {/* Slide pagination controls */}
        {featuredList.length > 1 && (
          <div className="mt-6 sm:mt-0 sm:absolute sm:right-8 lg:right-14 sm:bottom-16 flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setActiveIndex((prev) => (prev - 1 + featuredList.length) % featuredList.length)
              }
              aria-label="Previous featured title"
              className="p-1.5 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 text-white/80 hover:text-white transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5">
              {featuredList.map((f, idx) => (
                <button
                  key={`${f.mediaType}-${f.id}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={`Show featured slide ${idx + 1}`}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    idx === activeIndex ? 'w-6 bg-[#E50914]' : 'w-2 bg-white/35 hover:bg-white/60'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setActiveIndex((prev) => (prev + 1) % featuredList.length)}
              aria-label="Next featured title"
              className="p-1.5 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 text-white/80 hover:text-white transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
