import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Check, Film, Play, Plus, Star, Tv } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import MovieHoverPreview from './MovieHoverPreview';
import { usePressFeedback } from '../hooks/usePressFeedback';

export default function MovieCard({
  item,
  genreMap = {},
  saved = false,
  liked = false,
  onPlayTrailer,
  onToggleSave,
  onToggleLike,
  onOpenDetails,
  layout = 'carousel',
  variant = 'poster',
  staggerIndex = null,
  eager = false,
}) {
  const cardRef = useRef(null);
  const imgRef = useRef(null);
  const hoverTimerRef = useRef(null);
  const closeTimerRef = useRef(null);

  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [previewRect, setPreviewRect] = useState(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const { pressProps } = usePressFeedback();

  const isLandscape = variant === 'landscape' || variant === 'upcoming';
  const rawPosterUrl = isLandscape
    ? getImageUrl(item.backdropPath || item.posterPath, item.backdropPath ? IMAGE_SIZES.backdropMd : IMAGE_SIZES.posterMd)
    : getImageUrl(item.posterPath, IMAGE_SIZES.posterSm);

  const setImgElementRef = useCallback((el) => {
    imgRef.current = el;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    }
  }, []);

  useEffect(() => {
    setImgError(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [rawPosterUrl]);

  useEffect(() => {
    const mq = window.matchMedia('(hover: hover) and (pointer: fine) and (min-width: 1024px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(hoverTimerRef.current);
      clearTimeout(closeTimerRef.current);
    };
  }, []);

  const posterUrl = !imgError ? rawPosterUrl : null;
  const genres = (item.genreIds || []).map((id) => genreMap[id]).filter(Boolean);

  const handleMouseEnter = () => {
    if (!isDesktop) return;
    clearTimeout(closeTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      if (cardRef.current) {
        setPreviewRect(cardRef.current.getBoundingClientRect());
      }
    }, 320);
  };

  const handleMouseLeave = () => {
    clearTimeout(hoverTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setPreviewRect(null);
    }, 120);
  };

  const sizeClass =
    layout === 'grid'
      ? 'w-full'
      : isLandscape
      ? 'shrink-0 w-[272px] sm:w-[300px]'
      : 'shrink-0 w-[142px] sm:w-[174px] lg:w-[192px]';

  const staggerStyle =
    Number.isFinite(staggerIndex) && staggerIndex >= 0 && staggerIndex < 8
      ? { '--stagger-delay': `${staggerIndex * 45}ms` }
      : undefined;

  return (
    <>
      <article
        ref={cardRef}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        style={staggerStyle}
        className={`group relative ${sizeClass} select-none ${staggerStyle ? 'animate-cinova-stagger' : ''}`}
      >
        <div
          {...pressProps}
          onClick={() => {
            setPreviewRect(null);
            onOpenDetails(item);
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setPreviewRect(null);
              onOpenDetails(item);
            }
          }}
          aria-label={`${item.title}${item.year ? ` (${item.year})` : ''}`}
          style={{ contain: 'layout style' }}
          className={`cinova-card-frame cinova-press-card relative ${
            isLandscape ? 'aspect-video' : 'aspect-[2/3]'
          } w-full rounded-[14px] overflow-hidden bg-[#1C1C1E] border border-white/[0.12] md:group-hover:border-white/30 shadow-md cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]`}
        >
          {posterUrl ? (
            <>
              {!imgLoaded && (
                <div className="absolute inset-0 skeleton-shimmer pointer-events-none" />
              )}
              <img
                ref={setImgElementRef}
                src={posterUrl}
                alt={item.title}
                data-loaded={imgLoaded ? 'true' : 'false'}
                loading={eager && staggerIndex !== null && staggerIndex < 6 ? 'eager' : 'lazy'}
                decoding="async"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
                className="cinova-card-media cinova-card-img relative z-[1] w-full h-full object-cover"
              />
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-[#202026] to-[#111115]">
              {item.mediaType === 'tv' ? (
                <Tv className="w-8 h-8 text-[#8E8E98] mb-2" />
              ) : (
                <Film className="w-8 h-8 text-[#8E8E98] mb-2" />
              )}
              <span className="text-xs font-semibold text-[#B4B4BC] line-clamp-3">
                {item.title}
              </span>
            </div>
          )}

          {/* Subtle bottom gradient for metadata readability */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20 opacity-85" />

          {/* Top-left badge: Coming year OR Rating pill (solid translucent avoids 140+ GPU blur passes) */}
          {variant === 'upcoming' ? (
            <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/78 text-[11px] font-semibold uppercase tracking-wider text-white">
              COMING {item.year || 'SOON'}
            </span>
          ) : item.voteAverage > 0 ? (
            <span className="absolute top-2 left-2 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/78 text-[11px] font-semibold text-white">
              <Star className="w-3 h-3 fill-[#FBBF24] text-[#FBBF24]" />
              {item.voteAverage.toFixed(1)}
            </span>
          ) : (
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/78 text-[10px] font-semibold uppercase tracking-wider text-white">
              {item.mediaType === 'tv' ? 'TV' : 'Movie'}
            </span>
          )}

          {/* Top-right save button on mobile/tablet (and landscape cards) */}
          {variant !== 'upcoming' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(item);
              }}
              aria-label={saved ? 'Remove from My List' : 'Add to My List'}
              className={`lg:hidden absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center border transition cursor-pointer ${
                saved
                  ? 'bg-white text-[#0B0B0D] border-white'
                  : 'bg-black/65 text-white border-white/25'
              }`}
            >
              {saved ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Touch-friendly trailer trigger on mobile/tablet */}
          {variant !== 'upcoming' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlayTrailer(item);
              }}
              aria-label={`Play trailer for ${item.title}`}
              className="lg:hidden absolute bottom-2 right-2 w-7 h-7 rounded-full bg-[#E50914] text-white flex items-center justify-center shadow"
            >
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            </button>
          )}
        </div>

        {/* Clean footer metadata below poster */}
        {variant === 'upcoming' ? (
          <div className="mt-2.5 flex items-center justify-between gap-2.5">
            <div className="min-w-0">
              <h3
                style={{ fontFamily: 'var(--font-display)' }}
                className="text-sm font-semibold text-white truncate"
              >
                {item.title}
              </h3>
              <p className="text-xs text-[#A1A1AA] truncate mt-0.5">
                {genres[0] || (item.mediaType === 'tv' ? 'TV Series' : 'Movie')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleSave(item)}
              aria-label={saved ? `Remove reminder for ${item.title}` : `Remind me about ${item.title}`}
              className={`shrink-0 h-9 px-3 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                saved
                  ? 'bg-white text-[#0B0B0D] border-white'
                  : 'border-white/20 text-[#F4F4F5] hover:bg-white/10'
              }`}
            >
              {saved ? <Check className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
              <span>{saved ? 'Saved' : 'Remind me'}</span>
            </button>
          </div>
          ) : (
          <div className="mt-2 px-0.5">
            <h3
              style={{ fontFamily: 'var(--font-display)' }}
              className="text-sm font-semibold text-white truncate"
            >
              {item.title}
            </h3>
            <div className="flex items-center gap-1 text-xs text-[rgba(235,235,245,0.62)] mt-0.5 truncate">
              {item.voteAverage > 0 && (
                <span className="inline-flex items-center gap-0.5 font-semibold text-[#FFD60A]">
                  <Star className="w-3 h-3 fill-current" />
                  {item.voteAverage.toFixed(1)}
                </span>
              )}
              {item.voteAverage > 0 && item.year && <span>·</span>}
              {item.year && <span>{item.year}</span>}
              {item.year && genres.length > 0 && <span>·</span>}
              {genres.length > 0 && <span className="truncate">{genres[0]}</span>}
            </div>
          </div>
        )}
      </article>

      {previewRect && (
        <MovieHoverPreview
          item={item}
          anchorRect={previewRect}
          genres={genres}
          saved={saved}
          liked={liked}
          onPlayTrailer={(t) => {
            setPreviewRect(null);
            onPlayTrailer(t);
          }}
          onToggleSave={onToggleSave}
          onToggleLike={onToggleLike}
          onOpenDetails={(t) => {
            setPreviewRect(null);
            onOpenDetails(t);
          }}
          onMouseEnter={() => clearTimeout(closeTimerRef.current)}
          onMouseLeave={handleMouseLeave}
        />
      )}
    </>
  );
}
