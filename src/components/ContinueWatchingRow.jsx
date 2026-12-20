import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Info, Play, Tv, Film, X } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';

function formatResumeTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export default function ContinueWatchingRow({
  items = [],
  onResume,
  onRemove,
  onOpenDetails,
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
    <section className="relative py-4 sm:py-5 group/cw" aria-label="Continue Watching">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-3.5 flex items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <h2
            style={{ fontFamily: 'var(--font-display)' }}
            className="text-lg sm:text-xl font-bold text-white tracking-tight"
          >
            Continue Watching
          </h2>
          <span className="hidden sm:inline text-xs font-medium text-[#8E8E98]">
            Pick up right where you left off
          </span>
        </div>
      </div>

      <div className="relative max-w-[1440px] mx-auto">
        {canScrollLeft && (
          <button
            type="button"
            onClick={() => scrollByAmount('left')}
            aria-label="Scroll Continue Watching left"
            className="hidden md:flex absolute left-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#141418]/90 hover:bg-[#1E1E24] backdrop-blur-xl border border-white/15 text-white items-center justify-center opacity-0 group-hover/cw:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={updateScroll}
          className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar scroll-smooth px-5 sm:px-8 lg:px-14 pb-2"
        >
          {items.map((entry, idx) => {
            const artUrl = getImageUrl(
              entry.stillPath || entry.backdropPath || entry.posterPath,
              entry.stillPath ? IMAGE_SIZES.still : entry.backdropPath ? IMAGE_SIZES.backdropMd : IMAGE_SIZES.posterMd
            );
            const pct =
              entry.duration > 0
                ? Math.min(99, Math.max(4, Math.round((entry.currentTime / entry.duration) * 100)))
                : 12;
            const staggerDelay = `${Math.min(idx, 6) * 55}ms`;
            const key =
              entry.mediaType === 'tv'
                ? `${entry.mediaType}-${entry.id}-s${entry.season || 1}e${entry.episode || 1}`
                : `${entry.mediaType}-${entry.id}`;

            return (
              <article
                key={key}
                style={{ '--stagger-delay': staggerDelay }}
                className="animate-cinova-stagger group/card relative shrink-0 w-[272px] sm:w-[292px]"
              >
                <div
                  onClick={() => onResume(entry)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onResume(entry);
                    }
                  }}
                  aria-label={`Resume ${entry.title}${entry.mediaType === 'tv' ? ` Season ${entry.season} Episode ${entry.episode}` : ''}`}
                  className="relative aspect-video w-full rounded-2xl bg-[#141418] ring-1 ring-white/10 group-hover/card:ring-white/30 cursor-pointer overflow-hidden shadow-lg transition"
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
                      {entry.mediaType === 'tv' ? <Tv className="w-8 h-8" /> : <Film className="w-8 h-8" />}
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-black/25" />

                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="w-12 h-12 rounded-full bg-white/95 group-hover/card:bg-white text-[#0B0B0D] flex items-center justify-center shadow-xl transition transform group-hover/card:scale-110">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </div>

                  {entry.mediaType === 'tv' && (
                    <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-lg bg-black/65 backdrop-blur-sm text-[11px] font-semibold text-white">
                      S{entry.season || 1} · E{entry.episode || 1}
                    </span>
                  )}

                  <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                    <div
                      className="h-full bg-[#E50914] transition-all animate-cinova-progress"
                      style={{ width: `${pct}%`, '--stagger-delay': `${Math.min(idx, 6) * 65 + 180}ms` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(entry);
                  }}
                  aria-label={`Remove ${entry.title} from Continue Watching`}
                  title="Remove from Continue Watching"
                  className="absolute top-2.5 right-2.5 z-10 w-7 h-7 rounded-full bg-black/65 hover:bg-[#E50914] text-white flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover/card:opacity-100 transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>

                <div className="pt-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <h3
                      style={{ fontFamily: 'var(--font-display)' }}
                      className="text-sm sm:text-[15px] font-semibold text-white truncate"
                    >
                      {entry.title}
                    </h3>
                    <p className="text-xs text-[#A1A1AA] truncate mt-0.5">
                      {entry.mediaType === 'tv' && entry.episodeTitle
                        ? `${entry.episodeTitle} · `
                        : ''}
                      Resume at {formatResumeTime(entry.currentTime)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDetails(entry)}
                    aria-label={`Details for ${entry.title}`}
                    title="More Info"
                    className="p-1.5 rounded-full bg-white/[0.07] hover:bg-white/15 text-[#D4D4D8] hover:text-white shrink-0 transition cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        {canScrollRight && (
          <button
            type="button"
            onClick={() => scrollByAmount('right')}
            aria-label="Scroll Continue Watching right"
            className="hidden md:flex absolute right-3 top-[42%] -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#141418]/90 hover:bg-[#1E1E24] backdrop-blur-xl border border-white/15 text-white items-center justify-center opacity-0 group-hover/cw:opacity-100 transition shadow-2xl cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>
    </section>
  );
}
