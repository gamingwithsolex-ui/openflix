import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Info, Play, Plus, Star } from 'lucide-react';
import {
  formatRuntime,
  getImageUrl,
  getTitleHeroMeta,
  IMAGE_SIZES,
} from '../services/tmdbService';
import { getStreamingStatus } from '../services/streamingService';
import {
  buildHeroCarouselSlides,
  handleSponsoredLinkClick,
} from '../config/sponsoredSlides';
import { HeroSkeleton } from './LoadingSkeleton';

function renderSponsoredHeadline(headline = '') {
  const trimmed = String(headline).trim();
  const lastSpace = trimmed.lastIndexOf(' ');
  if (lastSpace <= 0) {
    return (
      <span className="block text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight">
        {trimmed}
      </span>
    );
  }
  const lead = trimmed.slice(0, lastSpace);
  const punch = trimmed.slice(lastSpace + 1);
  return (
    <>
      <span className="block text-xl sm:text-2xl lg:text-[1.75rem] font-normal tracking-[0.06em] mb-0.5">
        {lead}
      </span>
      <span className="block text-4xl sm:text-5xl lg:text-[3.75rem] font-black tracking-tight leading-[0.94]">
        {punch}
      </span>
    </>
  );
}

export default function Hero({
  items = [],
  activeTab = 'home',
  genreMap = {},
  loading = false,
  isSaved,
  onToggleSave,
  onPlayTrailer,
  onOpenDetails,
}) {
  const featuredList = useMemo(
    () => buildHeroCarouselSlides(items, { activeTab }),
    [items, activeTab]
  );
  const [activeIndex, setActiveIndex] = useState(0);
  const [enriched, setEnriched] = useState(null);
  const [backdropError, setBackdropError] = useState(false);
  const [backdropLoaded, setBackdropLoaded] = useState(false);
  const [streamEnabled, setStreamEnabled] = useState(false);
  const touchStartRef = useRef(null);
  const backdropImgRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    getStreamingStatus(controller.signal)
      .then((s) => setStreamEnabled(Boolean(s?.playbackAuthorized)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const currentItem = featuredList[activeIndex] || featuredList[0] || null;
  const isSponsoredSlide = Boolean(currentItem?.isSponsored);

  const setBackdropImgElementRef = useCallback((el) => {
    backdropImgRef.current = el;
    if (el && el.complete && el.naturalWidth > 0) {
      setBackdropLoaded(true);
    }
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [items, activeTab]);

  useEffect(() => {
    setBackdropError(false);
    const el = backdropImgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setBackdropLoaded(true);
    } else {
      setBackdropLoaded(false);
    }
  }, [currentItem?.id, currentItem?.mediaType]);

  // Preload next slide backdrop for smooth transitions
  useEffect(() => {
    if (featuredList.length <= 1) return;
    const nextItem = featuredList[(activeIndex + 1) % featuredList.length];
    if (nextItem?.isSponsored) {
      const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 640;
      const sponsoredUrl = isMobileViewport
        ? nextItem.assets?.mobileArtworkSrc || nextItem.assets?.desktopArtworkSrc
        : nextItem.assets?.desktopArtworkSrc || nextItem.assets?.mobileArtworkSrc;
      if (sponsoredUrl) {
        const img = new Image();
        img.src = sponsoredUrl;
      }
      return;
    }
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
  }, [featuredList.length, activeIndex]);

  useEffect(() => {
    if (!currentItem || currentItem.isSponsored) {
      setEnriched(null);
      return undefined;
    }
    const controller = new AbortController();
    setEnriched(null);
    const timer = setTimeout(() => {
      getTitleHeroMeta(currentItem.mediaType, currentItem.id, { signal: controller.signal })
        .then((details) => {
          if (!controller.signal.aborted) setEnriched(details);
        })
        .catch(() => {});
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [currentItem?.id, currentItem?.mediaType, currentItem?.isSponsored]);

  const goPrevSlide = () => {
    if (featuredList.length <= 1) return;
    setActiveIndex((prev) => (prev - 1 + featuredList.length) % featuredList.length);
  };

  const goNextSlide = () => {
    if (featuredList.length <= 1) return;
    setActiveIndex((prev) => (prev + 1) % featuredList.length);
  };

  const finishSwipeGesture = (endX, endY) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || featuredList.length <= 1) return;
    const dx = endX - start.x;
    const dy = endY - start.y;
    if (Math.abs(dx) < 44 || Math.abs(dx) <= Math.abs(dy) * 1.15) return;
    if (dx < 0) {
      goNextSlide();
    } else {
      goPrevSlide();
    }
  };

  const handleTouchStart = (e) => {
    if (featuredList.length <= 1) return;
    const touch = e.touches?.[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e) => {
    const touch = e.changedTouches?.[0];
    if (!touch) return;
    finishSwipeGesture(touch.clientX, touch.clientY);
  };

  const handlePointerDown = (e) => {
    if (featuredList.length <= 1 || e.pointerType === 'mouse') return;
    touchStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e) => {
    if (e.pointerType === 'mouse') return;
    finishSwipeGesture(e.clientX, e.clientY);
  };

  const handleCarouselKeyDown = (e) => {
    if (featuredList.length <= 1) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goPrevSlide();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goNextSlide();
    }
  };

  if (loading && !currentItem) {
    return <HeroSkeleton />;
  }

  if (!currentItem) return null;

  const display =
    !isSponsoredSlide &&
    enriched &&
    enriched.id === currentItem.id &&
    enriched.mediaType === currentItem.mediaType
      ? enriched
      : currentItem;
  const backdropUrl = !isSponsoredSlide
    ? !backdropError
      ? getImageUrl(display.backdropPath, IMAGE_SIZES.backdropLg)
      : getImageUrl(display.posterPath, IMAGE_SIZES.backdropMd)
    : null;
  const saved = !isSponsoredSlide && isSaved?.(display);

  const genres = isSponsoredSlide
    ? []
    : display.genres?.length > 0
      ? display.genres.slice(0, 3).map((g) => g.name)
      : (display.genreIds || [])
          .slice(0, 3)
          .map((id) => genreMap[id])
          .filter(Boolean);

  const durationLabel = isSponsoredSlide
    ? ''
    : display.mediaType === 'tv'
      ? display.numberOfSeasons
        ? `${display.numberOfSeasons} Season${display.numberOfSeasons > 1 ? 's' : ''}`
        : 'TV Series'
      : formatRuntime(display.runtime);

  const sponsoredDesktopArt = currentItem.assets?.desktopArtworkSrc;
  const sponsoredMobileArt = currentItem.assets?.mobileArtworkSrc || sponsoredDesktopArt;

  return (
    <section
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onKeyDown={handleCarouselKeyDown}
      className="relative mx-0 mt-0 h-[540px] sm:h-[82vh] sm:min-h-[600px] sm:max-h-[880px] rounded-none bg-black overflow-hidden select-none"
      aria-label={isSponsoredSlide ? `Sponsored feature: ${currentItem.brandName}` : 'Featured title'}
      aria-roledescription="carousel"
    >
      {/* Full-bleed responsive artwork */}
      {isSponsoredSlide ? (
        <>
          <picture className="pointer-events-none">
            {sponsoredMobileArt && (
              <source media="(max-width: 639px)" srcSet={sponsoredMobileArt} />
            )}
            <img
              key={currentItem.id}
              src={sponsoredDesktopArt || sponsoredMobileArt}
              alt={currentItem.assets?.artworkAlt || `${currentItem.brandName} artwork`}
              fetchPriority="high"
              decoding="async"
              onLoad={() => setBackdropLoaded(true)}
              onError={() => setBackdropLoaded(true)}
              className={`absolute inset-0 w-full h-full object-cover object-bottom sm:object-right-bottom transition-opacity duration-700 cinova-hero-zoom ${
                backdropLoaded ? 'opacity-100' : 'opacity-90'
              }`}
            />
          </picture>
          {/* Subtle tablet/desktop left daylight veil so dark typography never drops contrast against hardware edge */}
          <div className="pointer-events-none hidden sm:block absolute inset-y-0 left-0 w-[56%] bg-gradient-to-r from-[#D5CEC4]/75 via-[#D5CEC4]/30 to-transparent" />
          {/* Subtle top navbar scrim so white header icons stay clear over light stone artwork */}
          <div className="pointer-events-none hidden sm:block absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-[#0B0B0D]/88 via-[#0B0B0D]/40 to-transparent" />
          {/* Natural bottom transition into Continue Watching section */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 sm:h-24 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/55 to-transparent" />
        </>
      ) : (
        <>
          {backdropUrl && (
            <img
              ref={setBackdropImgElementRef}
              key={backdropUrl}
              src={backdropUrl}
              alt={display.title}
              fetchPriority="high"
              decoding="async"
              onLoad={() => setBackdropLoaded(true)}
              onError={() => setBackdropError(true)}
              className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500 cinova-hero-zoom ${
                backdropLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
          {/* Cinematic OLED vertical + left gradients for crisp readability */}
          <div className="pointer-events-none hidden sm:block absolute inset-0 bg-gradient-to-r from-black/90 via-black/45 to-transparent" />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(180deg, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0) 34%, rgba(0,0,0,0) 38%, rgba(0,0,0,0.9) 80%, #000000 100%)',
            }}
          />
        </>
      )}

      {/* Slide Content Overlay + Shared Pagination */}
      <div className="relative z-10 max-w-[1440px] mx-auto h-full flex flex-col justify-end px-5 sm:px-8 lg:px-14 pb-5 sm:pb-16 pt-5 sm:pt-24">
        {isSponsoredSlide ? (
          <div
            key={`sponsored-${currentItem.id}`}
            data-sponsored-slide={currentItem.id}
            className="flex-1 flex flex-col justify-between min-h-0"
          >
            {/* Top-right SPONSORED pill */}
            <div className="flex justify-end animate-cinova-stagger" style={{ '--stagger-delay': '40ms' }}>
              <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#141414]/80 backdrop-blur-md border border-white/15 shadow-sm text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.22em] text-white">
                <span className="w-1.5 h-1.5 rounded-full bg-[#E50914]" aria-hidden="true" />
                {currentItem.badgeLabel}
              </span>
            </div>

            {/* Editorial Brand & Typography Lockup + Single Clickable Red CTA */}
            <div className="flex-1 flex flex-col items-center sm:items-start justify-between sm:justify-center text-center sm:text-left pt-1 sm:pt-0 pb-1 sm:pb-0">
              <div className="max-w-sm sm:max-w-lg">
                <div className="animate-cinova-stagger" style={{ '--stagger-delay': '90ms' }}>
                  {currentItem.assets?.logoSrc ? (
                    <img
                      src={currentItem.assets.logoSrc}
                      alt={`${currentItem.brandName} — ${currentItem.tagline}`}
                      width="640"
                      height="120"
                      decoding="async"
                      className="h-10 sm:h-12 lg:h-14 w-auto mx-auto sm:mx-0 object-contain mb-2.5 sm:mb-4 drop-shadow-[0_1px_1px_rgba(255,255,255,0.45)]"
                    />
                  ) : (
                    <p className="text-2xl sm:text-3xl font-black tracking-[0.2em] text-[#0D0D0D] mb-2">
                      {currentItem.brandName}
                    </p>
                  )}
                </div>

                <h1
                  style={{ fontFamily: 'var(--font-display)', '--stagger-delay': '150ms' }}
                  className="text-[#0D0D0D] uppercase mb-1.5 sm:mb-2.5 animate-cinova-stagger"
                >
                  {renderSponsoredHeadline(currentItem.headline)}
                </h1>

                {currentItem.description && (
                  <p
                    className="text-sm sm:text-base lg:text-lg font-medium text-[#222222] tracking-wide animate-cinova-stagger"
                    style={{ '--stagger-delay': '220ms' }}
                  >
                    {currentItem.description}
                  </p>
                )}
              </div>

              <a
                href={currentItem.destinationUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => handleSponsoredLinkClick(e, currentItem.destinationUrl)}
                aria-label={`${currentItem.ctaLabel} — Opens official ${currentItem.brandName} website`}
                style={{ '--stagger-delay': '280ms' }}
                className="cinova-press-btn animate-cinova-stagger cinova-shine-btn mt-auto sm:mt-6 self-center sm:self-start inline-flex items-center justify-center gap-2 px-6 sm:px-7 py-2.5 sm:py-3 rounded-md bg-[#E50914] hover:bg-[#F40612] text-white font-bold text-xs sm:text-base tracking-[0.12em] uppercase shadow-lg shadow-[#E50914]/30 cursor-pointer"
              >
                <span>{currentItem.ctaLabel}</span>
              </a>
            </div>
          </div>
        ) : (
          <div key={`hero-${currentItem.mediaType}-${currentItem.id}`} className="max-w-2xl pb-1 sm:pb-4">
            {/* Spotlight eyebrow matching redesign */}
            <div
              className="animate-cinova-stagger flex flex-wrap items-center gap-2 text-xs mb-2.5 sm:mb-3"
              style={{ '--stagger-delay': '40ms' }}
            >
              <span className="font-extrabold uppercase tracking-[0.12em] text-[#FF453A]">
                Trending {display.mediaType === 'tv' ? 'Series' : 'Film'}
              </span>
              {display.voteAverage > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-[rgba(235,235,245,0.72)]">
                  <Star className="w-3.5 h-3.5 fill-[#FFD60A] text-[#FFD60A]" />
                  {display.voteAverage.toFixed(1)}
                </span>
              )}
              {display.year && (
                <span className="font-semibold text-[rgba(235,235,245,0.72)]">
                  · {display.year}
                </span>
              )}
            </div>

            <h1
              style={{ fontFamily: 'var(--font-display)', '--stagger-delay': '100ms' }}
              className="animate-cinova-stagger text-[38px] sm:text-5xl lg:text-6xl font-extrabold tracking-[-0.03em] text-white leading-[1.04] mb-2.5 sm:mb-4 drop-shadow-lg line-clamp-2"
            >
              {display.title}
            </h1>

            {/* Metadata pills */}
            <div
              className="animate-cinova-stagger flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-[#D4D4D8] mb-3.5 sm:mb-4"
              style={{ '--stagger-delay': '160ms' }}
            >
              {display.voteAverage > 0 && (
                <span className="inline-flex items-center gap-1 font-bold text-[#FBBF24]">
                  <Star className="w-3.5 h-3.5 fill-current" />
                  {display.voteAverage.toFixed(1)}
                </span>
              )}
              {display.year && (
                <>
                  <span className="w-1 h-1 rounded-full bg-zinc-500" aria-hidden="true" />
                  <span className="font-medium text-white">{display.year}</span>
                </>
              )}
              {display.certification && (
                <>
                  <span className="w-1 h-1 rounded-full bg-zinc-500" aria-hidden="true" />
                  <span className="px-1.5 py-0.5 text-[11px] font-semibold border border-white/30 rounded text-white/90">
                    {display.certification}
                  </span>
                </>
              )}
              {durationLabel && (
                <>
                  <span className="hidden sm:inline-block w-1 h-1 rounded-full bg-zinc-500" aria-hidden="true" />
                  <span className="hidden sm:inline">{durationLabel}</span>
                </>
              )}
              {genres.length > 0 && (
                <>
                  <span className="w-1 h-1 rounded-full bg-zinc-500" aria-hidden="true" />
                  <span>{genres[0]}</span>
                  {genres.length > 1 && (
                    <span className="hidden sm:inline text-[#B4B4BC]">· {genres.slice(1).join(' · ')}</span>
                  )}
                </>
              )}
              <span className="w-1 h-1 rounded-full bg-zinc-500 sm:hidden" aria-hidden="true" />
              <span className="sm:hidden">{display.mediaType === 'tv' ? 'TV' : 'Movie'}</span>
            </div>

            {display.overview && (
              <p
                className="line-clamp-3 animate-cinova-stagger text-[15px] sm:text-base text-[rgba(235,235,245,0.72)] leading-[1.45] mb-4 sm:mb-7 max-w-xl"
                style={{ '--stagger-delay': '220ms' }}
              >
                {display.overview}
              </p>
            )}

            {/* Action buttons: Apple TV x Netflix white pill Play + circular glass + / i */}
            <div
              className="animate-cinova-stagger flex items-center gap-3"
              style={{ '--stagger-delay': '280ms' }}
            >
              <button
                type="button"
                onClick={() => onPlayTrailer({ ...display, preferredMode: 'stream' })}
                className="cinova-press-btn flex-1 sm:flex-none h-[50px] whitespace-nowrap inline-flex items-center justify-center gap-2 px-6 sm:px-8 rounded-full bg-white hover:bg-white/92 text-black font-bold text-[17px] sm:text-base shadow-lg cursor-pointer"
              >
                <Play className="w-[18px] h-[18px] fill-current shrink-0" />
                {streamEnabled ? 'Play' : 'Play trailer'}
              </button>

              <button
                type="button"
                onClick={() => onToggleSave(display)}
                aria-label={saved ? 'Remove from My List' : 'Add to My List'}
                className={`cinova-press-btn h-[50px] w-[50px] sm:w-auto sm:px-6 whitespace-nowrap inline-flex items-center justify-center gap-2 rounded-full backdrop-blur-md font-semibold text-sm transition border cursor-pointer shrink-0 ${
                  saved
                    ? 'bg-white text-black border-white hover:bg-white/90'
                    : 'bg-white/[0.12] text-white border-white/[0.16] hover:bg-white/[0.20]'
                }`}
              >
                {saved ? <Check className="w-5 h-5 shrink-0" /> : <Plus className="w-5 h-5 shrink-0" />}
                <span className="hidden sm:inline">{saved ? 'In My List' : 'My List'}</span>
              </button>

              <button
                type="button"
                onClick={() => onOpenDetails(display)}
                aria-label={`More info for ${display.title}`}
                className="cinova-press-btn h-[50px] w-[50px] sm:w-auto sm:px-6 whitespace-nowrap inline-flex items-center justify-center gap-2 rounded-full bg-white/[0.12] hover:bg-white/[0.20] backdrop-blur-md text-white font-semibold text-sm border border-white/[0.16] transition cursor-pointer shrink-0"
              >
                <Info className="w-5 h-5" />
                <span className="hidden sm:inline">More Info</span>
              </button>
            </div>
          </div>
        )}

        {/* Shared slide pagination controls */}
        {featuredList.length > 1 && (
          <div className="mt-4 sm:mt-0 sm:absolute sm:right-8 lg:right-14 sm:bottom-16 flex items-center justify-center sm:justify-start gap-2 sm:px-2.5 sm:py-1.5 sm:rounded-full sm:bg-[#141418]/75 sm:backdrop-blur-xl sm:border sm:border-white/15 sm:shadow-xl">
            <button
              type="button"
              onClick={goPrevSlide}
              aria-label="Previous featured slide"
              className="cinova-press-icon p-2 rounded-full bg-black/50 sm:bg-white/[0.06] hover:bg-black/80 sm:hover:bg-white/15 border border-white/15 sm:border-transparent text-white/80 hover:text-white transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 px-1">
              {featuredList.map((f, idx) => (
                <button
                  key={`${f.mediaType}-${f.id}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  aria-label={
                    f.isSponsored
                      ? `Show sponsored slide ${idx + 1}: ${f.brandName}`
                      : `Show featured slide ${idx + 1}`
                  }
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    idx === activeIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/40 hover:bg-white/70'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={goNextSlide}
              aria-label="Next featured title"
              className="cinova-press-icon p-2 rounded-full bg-black/50 sm:bg-white/[0.06] hover:bg-black/80 sm:hover:bg-white/15 border border-white/15 sm:border-transparent text-white/80 hover:text-white transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
