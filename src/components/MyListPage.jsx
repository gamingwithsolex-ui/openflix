import React, { useMemo, useState } from 'react';
import { Bookmark, Compass, Trash2 } from 'lucide-react';
import MovieCard from './MovieCard';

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
    <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#E50914] mb-1">
            <Bookmark className="w-3.5 h-3.5" />
            Personal Watchlist
          </div>
          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight">
            My List
          </h1>
          <p className="text-sm text-[#B3B3B3] mt-1">
            {items.length} {items.length === 1 ? 'title' : 'titles'} {user ? 'synced with your CINOVA account' : 'saved locally in your browser'}
          </p>
        </div>

        {items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 bg-[#181818] border border-white/10 rounded-lg p-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'movie', label: 'Movies' },
                { id: 'tv', label: 'Series' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                    filter === tab.id
                      ? 'bg-[#E50914] text-white'
                      : 'text-[#B3B3B3] hover:text-white'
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
              className="rounded-lg bg-[#181818] border border-white/15 px-3 py-1.5 text-xs font-medium text-white focus:outline-none focus:border-[#E50914]"
            >
              <option value="recent">Recently Added</option>
              <option value="rating">Highest Rated</option>
              <option value="year">Release Year</option>
            </select>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl bg-[#181818] border border-white/10 px-6 py-16 text-center max-w-2xl mx-auto">
          <div className="w-16 h-16 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-5">
            <Bookmark className="w-7 h-7 text-[#E50914]" />
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-2">
            Your watchlist is empty
          </h2>
          <p className="text-sm text-[#B3B3B3] max-w-md mx-auto mb-6 leading-relaxed">
            Save movies and series from anywhere on CINOVA using the + My List button. They stay persisted right here across reloads.
          </p>
          <button
            type="button"
            onClick={onExploreHome}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white transition cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            Explore Featured Titles
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-xl bg-[#181818] border border-white/10 p-8 text-center">
          <p className="text-sm text-[#B3B3B3]">
            No {filter === 'movie' ? 'movies' : 'TV series'} in your list yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
          {visibleItems.map((item) => (
            <div key={`${item.mediaType}-${item.id}`} className="relative group/saved">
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
                onClick={() => onRemoveSaved(item)}
                aria-label={`Remove ${item.title} from My List`}
                title="Remove from My List"
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#808080] hover:text-[#E50914] transition cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
