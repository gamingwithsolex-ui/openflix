import React, { useEffect, useRef, useState } from 'react';
import { Check, Film, Play, Plus, Star, Tv } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import MovieHoverPreview from './MovieHoverPreview';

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
  staggerIndex = null,
}) {
  const cardRef = useRef(null);
  const hoverTimerRef = useRef(null);
  const closeTimerRef = useRef(null);

  const [imgError, setImgError] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [previewRect, setPreviewRect] = useState(null);
  const [isDesktop, setIsDesktop] = useState(false);

  const rawPosterUrl = getImageUrl(item.posterPath, IMAGE_SIZES.posterSm);

  useEffect(() => {
    setImgError(false);
    setImgLoaded(false);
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
      : 'shrink-0 w-[144px] sm:w-[174px] lg:w-[192px]';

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
          className="relative aspect-[2/3] w-full rounded-lg overflow-hidden bg-[#181818] border border-white/10 transition-transform duration-300 group-hover:scale-[1.03] group-hover:border-white/25 shadow-md cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
        >
          {posterUrl ? (
            <>
              {!imgLoaded && <div className="absolute inset-0 skeleton-shimmer" />}
              <img
                src={posterUrl}
                alt={item.title}
                loading="lazy"
                decoding="async"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgError(true)}
                className={`w-full h-full object-cover transition-opacity duration-300 ${
                  imgLoaded ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-[#202020] to-[#111111]">
              {item.mediaType === 'tv' ? (
                <Tv className="w-8 h-8 text-[#808080] mb-2" />
              ) : (
                <Film className="w-8 h-8 text-[#808080] mb-2" />
              )}
              <span className="text-xs font-semibold text-[#B3B3B3] line-clamp-3">
                {item.title}
              </span>
            </div>
          )}

          {/* Subtle bottom gradient for metadata readability */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-90" />

          {/* Top-left media badge */}
          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm border border-white/10 text-[10px] font-bold uppercase tracking-wider text-white">
            {item.mediaType === 'tv' ? 'TV' : 'Movie'}
          </span>

          {/* Top-right rating pill */}
          {item.voteAverage > 0 && (
            <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[11px] font-bold text-[#46D369]">
              <Star className="w-2.5 h-2.5 fill-current" />
              {item.voteAverage.toFixed(1)}
            </span>
          )}

          {/* Touch-friendly quick actions on mobile/tablet */}
          <div className="lg:hidden absolute bottom-2 right-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlayTrailer(item);
              }}
              aria-label={`Play trailer for ${item.title}`}
              className="w-7 h-7 rounded-full bg-[#E50914] text-white flex items-center justify-center shadow"
            >
              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleSave(item);
              }}
              aria-label={saved ? 'Remove from My List' : 'Add to My List'}
              className={`w-7 h-7 rounded-full flex items-center justify-center border ${
                saved
                  ? 'bg-white text-[#080808] border-white'
                  : 'bg-black/75 text-white border-white/30'
              }`}
            >
              {saved ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Clean footer metadata below poster (no layout shift on hover) */}
        <div className="mt-2 px-0.5">
          <h3 className="text-xs sm:text-sm font-semibold text-white truncate">
            {item.title}
          </h3>
          <div className="flex items-center gap-1.5 text-[11px] text-[#808080] mt-0.5 truncate">
            {item.year && <span>{item.year}</span>}
            {item.year && genres.length > 0 && <span>·</span>}
            {genres.length > 0 && <span className="truncate">{genres[0]}</span>}
          </div>
        </div>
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
