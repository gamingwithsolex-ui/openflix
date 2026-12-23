import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Compass, Trash2 } from 'lucide-react';
import MovieCard from './MovieCard';
import { getOverlayExitDurationMs } from '../utils/overlayLifecycle';
import { prefersReducedMotion } from '../hooks/useOverlayLifecycle';

export default function MyListPage({
  items = [],
  user = null,
  genreMap = {},
  isSaved,
  isLiked,
  onPlayTrailer,
  onToggleSave,
  onRemoveSaved,
  onToggleLike,
  onOpenDetails,
  onExploreHome,
}) {
  const [filter, setFilter] = useState('all');
  const [sortBy, setSortBy] = useState('recent');
  const [removingKeys, setRemovingKeys] = useState(() => new Set());
  const removeTimersRef = useRef(new Map());

  useEffect(() => {
    const timers = removeTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const handleAnimatedRemove = (item) => {
    const key = `${item.mediaType}-${item.id}`;
    if (removingKeys.has(key)) return;
    setRemovingKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    const delay = getOverlayExitDurationMs(prefersReducedMotion());
    const timer = setTimeout(() => {
      removeTimersRef.current.delete(key);
      setRemovingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      onRemoveSaved?.(item);
    }, delay);
    removeTimersRef.current.set(key, timer);
  };

  const visibleItems = useMemo(() => {
    const filtered =
      filter === 'all' ? items : items.filter((item) => item.mediaType === filter);
    return [...filtered].sort((a, b) => {
      if (sortBy === 'rating') return (b.voteAverage || 0) - (a.voteAverage || 0);
      if (sortBy === 'year') return Number(b.year || 0) - Number(a.year || 0);
      return (b.addedAt || 0) - (a.addedAt || 0);
    });
  }, [items, filter, sortBy]);

  return (
    <main className="min-h-screen pt-24 pb-24 md:pb-16 max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#E50914] mb-1.5">
            <Bookmark className="w-3.5 h-3.5" />
            Personal Watchlist
          </div>
          <h1
            style={{ fontFamily: 'var(--font-display)' }}
            className="text-2xl sm:text-4xl font-bold text-white tracking-tight"
          >
            My List
          </h1>
          <p className="text-sm text-[#A1A1AA] mt-1">
            {items.length} {items.length === 1 ? 'title' : 'titles'} {user ? 'synced with your CINOVA account' : 'saved locally in your browser'}
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 bg-[#17171B] border border-white/[0.08] rounded-full p-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'movie', label: 'Movies' },
                { id: 'tv', label: 'Series' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    filter === tab.id
                      ? 'bg-[#F4F4F5] text-[#0B0B0D]'
                      : 'text-[#D4D4D8] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort My List"
              className="rounded-full bg-[#141418] border border-white/15 px-4 py-2 text-xs font-medium text-white focus:outline-none focus:border-[#E50914]"
            >
              <option value="recent">Recently Added</option>
              <option value="rating">Highest Rated</option>
              <option value="year">Release Year</option>
            </select>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-3xl bg-[#141418] border border-white/[0.08] px-6 py-16 text-center max-w-2xl mx-auto">
          <div className="w-16 h-16 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto mb-5">
            <Bookmark className="w-7 h-7 text-[#E50914]" />
          </div>
          <h2
            style={{ fontFamily: 'var(--font-display)' }}
            className="text-xl sm:text-2xl font-bold text-white mb-2"
          >
            Your watchlist is empty
          </h2>
          <p className="text-sm text-[#A1A1AA] max-w-md mx-auto mb-6 leading-relaxed">
            Save movies and series from anywhere on CINOVA using the + My List button. They stay persisted right here across reloads.
          </p>
          <button
            type="button"
            onClick={onExploreHome}
            className="cinova-press-btn inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white shadow-[0_8px_24px_rgba(229,9,20,0.35)] transition cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            Explore Featured Titles
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl bg-[#141418] border border-white/[0.08] p-8 text-center">
          <p className="text-sm text-[#A1A1AA]">
            No {filter === 'movie' ? 'movies' : 'TV series'} in your list yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
          {visibleItems.map((item) => {
            const key = `${item.mediaType}-${item.id}`;
            const isRemoving = removingKeys.has(key);
            return (
              <div
                key={key}
                data-removing={isRemoving ? 'true' : 'false'}
                className="cinova-watchlist-item relative group/saved"
              >
                <MovieCard
                  layout="grid"
                  item={item}
                  genreMap={genreMap}
                  saved={isSaved?.(item)}
                  liked={isLiked?.(item)}
                  onPlayTrailer={onPlayTrailer}
                  onToggleSave={onToggleSave}
                  onToggleLike={onToggleLike}
                  onOpenDetails={onOpenDetails}
                />
                <button
                  type="button"
                  onClick={() => handleAnimatedRemove(item)}
                  aria-label={`Remove ${item.title} from My List`}
                  title="Remove from My List"
                  className="cinova-press-btn mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#808080] hover:text-[#E50914] transition cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
