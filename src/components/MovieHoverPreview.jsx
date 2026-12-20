import React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Film, Play, Plus, Star, ThumbsUp, Tv } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';

export default function MovieHoverPreview({
  item,
  anchorRect,
  genres = [],
  saved = false,
  liked = false,
  onPlayTrailer,
  onToggleSave,
  onToggleLike,
  onOpenDetails,
  onMouseEnter,
  onMouseLeave,
}) {
  if (!item || !anchorRect || typeof document === 'undefined') return null;

  const previewWidth = 300;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  // Center over card while clamping inside viewport margins
  let left = anchorRect.left + anchorRect.width / 2 - previewWidth / 2;
  left = Math.max(16, Math.min(left, viewportWidth - previewWidth - 16));

  let top = anchorRect.top - 24;
  if (top + 340 > viewportHeight - 16) {
    top = Math.max(16, viewportHeight - 356);
  }
  top = Math.max(76, top);

  const imageUrl = getImageUrl(
    item.backdropPath || item.posterPath,
    item.backdropPath ? IMAGE_SIZES.backdropMd : IMAGE_SIZES.posterMd
  );

  return createPortal(
    <div
      role="dialog"
      aria-label={`${item.title} preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ top: `${top}px`, left: `${left}px`, width: `${previewWidth}px` }}
      className="fixed z-50 rounded-2xl bg-[#141418]/98 backdrop-blur-xl border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.85)] overflow-hidden animate-modal-enter"
    >
      {/* Preview Image */}
      <div
        onClick={() => onOpenDetails(item)}
        className="relative h-40 w-full bg-[#101014] cursor-pointer overflow-hidden"
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={item.title}
            className="w-full h-full object-cover transition-transform duration-500 hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs text-[#8E8E98]">
            No Artwork
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#141418] via-transparent to-black/30" />

        <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/70 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider text-white border border-white/10">
          {item.mediaType === 'tv' ? <Tv className="w-3 h-3 text-[#E50914]" /> : <Film className="w-3 h-3 text-[#E50914]" />}
          {item.mediaType === 'tv' ? 'Series' : 'Movie'}
        </div>

        <h4
          style={{ fontFamily: 'var(--font-display)' }}
          className="absolute bottom-2.5 left-3 right-3 text-sm font-bold text-white line-clamp-1 drop-shadow"
        >
          {item.title}
        </h4>
      </div>

      {/* Controls & Metadata */}
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onPlayTrailer(item)}
              aria-label={`Play trailer for ${item.title}`}
              className="w-8 h-8 rounded-full bg-[#E50914] hover:bg-[#F40612] text-white flex items-center justify-center transition shadow cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current ml-0.5" />
            </button>

            <button
              type="button"
              onClick={() => onToggleSave(item)}
              aria-label={saved ? 'Remove from My List' : 'Add to My List'}
              title={saved ? 'Remove from My List' : 'Add to My List'}
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition cursor-pointer ${
                saved
                  ? 'bg-white text-[#080808] border-white'
                  : 'bg-[#262626] text-white border-white/30 hover:border-white'
              }`}
            >
              {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => onToggleLike(item)}
              aria-label={liked ? 'Remove like' : 'Like title'}
              title={liked ? 'Liked' : 'Like'}
              className={`w-8 h-8 rounded-full border flex items-center justify-center transition cursor-pointer ${
                liked
                  ? 'bg-[#E50914]/20 text-[#E50914] border-[#E50914]'
                  : 'bg-[#262626] text-white border-white/30 hover:border-white'
              }`}
            >
              <ThumbsUp className={`w-3.5 h-3.5 ${liked ? 'fill-current' : ''}`} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenDetails(item)}
            aria-label={`View details for ${item.title}`}
            title="More Info"
            className="w-8 h-8 rounded-full bg-[#262626] border border-white/30 hover:border-white text-white flex items-center justify-center transition cursor-pointer"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {item.voteAverage > 0 && (
            <span className="inline-flex items-center gap-1 font-bold text-[#FBBF24]">
              <Star className="w-3 h-3 fill-current" />
              {item.voteAverage.toFixed(1)}
            </span>
          )}
          {item.year && <span className="text-[#B3B3B3] font-medium">{item.year}</span>}
          {genres.length > 0 && (
            <span className="text-[#808080] truncate">{genres.slice(0, 2).join(' · ')}</span>
          )}
        </div>

        {item.overview && (
          <p className="text-xs text-[#B3B3B3] line-clamp-2 leading-relaxed">
            {item.overview}
          </p>
        )}
      </div>
    </div>,
    document.body
  );
}
