import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Search, Sparkles, X } from 'lucide-react';
import { useDebounce } from '../hooks/useDebounce';
import { findClosestMatches, searchMulti } from '../services/tmdbService';
import {
  addRecentSearch,
  clearRecentSearches,
  getRecentSearches,
  removeRecentSearch,
} from '../services/storageService';
import MovieCard from './MovieCard';
import { GridSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';

export default function SearchPage({
  query,
  onQueryChange,
  trendingSuggestions = [],
  catalogPool = [],
  genreMap = {},
  isSaved,
  isLiked,
  onPlayTrailer,
  onToggleSave,
  onToggleLike,
  onOpenDetails,
}) {
  const debouncedQuery = useDebounce(query, 350);
  const [filterType, setFilterType] = useState('all');
  const [results, setResults] = useState([]);
  const [totalResults, setTotalResults] = useState(0);
  const [closestMatches, setClosestMatches] = useState([]);
  const [suggestedTitle, setSuggestedTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [recentSearches, setRecentSearches] = useState(() => getRecentSearches());
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setResults([]);
      setTotalResults(0);
      setClosestMatches([]);
      setSuggestedTitle('');
      setError(null);
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setClosestMatches([]);
    setSuggestedTitle('');

    searchMulti(trimmed, 1, { signal: controller.signal })
      .then(async (res) => {
        setResults(res.results);
        setTotalResults(res.totalResults);
        if (res.results.length > 0) {
          setRecentSearches(addRecentSearch(trimmed));
          return;
        }

        const fallback = await findClosestMatches(trimmed, {
          localPool: catalogPool.length > 0 ? catalogPool : trendingSuggestions,
          signal: controller.signal,
        });
        setClosestMatches(fallback.matches);
        setSuggestedTitle(fallback.suggestedTitle);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Search failed. Please try again.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, retryTick]);

  const filteredResults = useMemo(() => {
    const source = results.length > 0 ? results : closestMatches;
    if (filterType === 'all') return source;
    return source.filter((r) => r.mediaType === filterType);
  }, [results, closestMatches, filterType]);

  const activeSource = results.length > 0 ? results : closestMatches;
  const isShowingClosest = results.length === 0 && closestMatches.length > 0;

  return (
    <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
      {/* Search Header & Input */}
      <div className="max-w-3xl mb-8">
        <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight mb-4">
          Discover Movies & Series
        </h1>
        <div className="relative flex items-center rounded-xl bg-[#181818] border border-white/15 focus-within:border-[#E50914] transition px-4 py-3 shadow-lg">
          <Search className="w-5 h-5 text-[#808080] shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search by title, franchise, or keyword..."
            aria-label="Search movies and TV shows"
            autoFocus
            className="ml-3 w-full bg-transparent text-base text-white placeholder-[#808080] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="Clear search query"
              className="p-1 rounded-full text-[#808080] hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Empty Query: Recent Searches & Suggestions */}
      {!debouncedQuery.trim() ? (
        <div className="space-y-10">
          {recentSearches.length > 0 && (
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#B3B3B3]">
                  <Clock className="w-4 h-4 text-[#E50914]" />
                  Recent Searches
                </h2>
                <button
                  type="button"
                  onClick={() => setRecentSearches(clearRecentSearches())}
                  className="text-xs text-[#808080] hover:text-white transition cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <div
                    key={term}
                    className="inline-flex items-center rounded-full bg-[#181818] border border-white/15 hover:border-white/35 text-sm text-white overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onQueryChange(term)}
                      className="px-3.5 py-1.5 hover:bg-white/5 transition cursor-pointer"
                    >
                      {term}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRecentSearches(removeRecentSearch(term))}
                      aria-label={`Remove ${term} from recent searches`}
                      className="pr-2.5 pl-1 py-1.5 text-[#808080] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {trendingSuggestions.length > 0 && (
            <section>
              <h2 className="flex items-center gap-2 text-base sm:text-lg font-bold text-white mb-4">
                <Sparkles className="w-4 h-4 text-[#E50914]" />
                Trending Searches Today
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                {trendingSuggestions.slice(0, 12).map((item) => (
                  <MovieCard
                    key={`${item.mediaType}-${item.id}`}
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
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div>
          {/* Filter Tabs & Count */}
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-2">
              {[
                { id: 'all', label: `All (${activeSource.length})` },
                { id: 'movie', label: `Movies (${activeSource.filter((r) => r.mediaType === 'movie').length})` },
                { id: 'tv', label: `TV Shows (${activeSource.filter((r) => r.mediaType === 'tv').length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                    filterType === tab.id
                      ? 'bg-[#E50914] border-[#E50914] text-white'
                      : 'bg-[#181818] border-white/15 text-[#B3B3B3] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {!loading && !error && (
              <p className="text-xs text-[#808080]">
                {isShowingClosest
                  ? `Showing ${filteredResults.length} closest match${filteredResults.length === 1 ? '' : 'es'} for "${debouncedQuery}"`
                  : `Showing ${filteredResults.length} of ${totalResults.toLocaleString()} results for "${debouncedQuery}"`}
              </p>
            )}
          </div>

          {!loading && !error && isShowingClosest && (
            <div className="mb-5 rounded-xl bg-[#181818] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-[#B3B3B3]">
                No exact match found for <span className="text-white font-semibold">"{debouncedQuery}"</span>. Showing the closest matches instead.
              </p>
              {suggestedTitle && (
                <button
                  type="button"
                  onClick={() => onQueryChange(suggestedTitle)}
                  className="text-xs font-semibold text-white bg-[#E50914]/20 hover:bg-[#E50914]/35 border border-[#E50914]/40 rounded-full px-3 py-1 transition cursor-pointer"
                >
                  Did you mean: {suggestedTitle}?
                </button>
              )}
            </div>
          )}

          {loading ? (
            <GridSkeleton />
          ) : error ? (
            <ErrorState
              title="Search encountered an error"
              message={error}
              onRetry={() => setRetryTick((t) => t + 1)}
            />
          ) : filteredResults.length === 0 ? (
            <div className="rounded-2xl bg-[#181818] border border-white/10 p-10 text-center">
              <Search className="w-10 h-10 text-[#808080] mx-auto mb-3" />
              <h3 className="text-lg font-bold text-white mb-1">No matching titles found</h3>
              <p className="text-sm text-[#B3B3B3] max-w-md mx-auto mb-5">
                We couldn't find any {filterType === 'all' ? 'movies or TV shows' : filterType === 'movie' ? 'movies' : 'TV shows'} matching "{debouncedQuery}".
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilterType('all');
                  onQueryChange('');
                }}
                className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-sm font-semibold text-white transition cursor-pointer"
              >
                Reset Search
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
              {filteredResults.map((item) => (
                <MovieCard
                  key={`${item.mediaType}-${item.id}`}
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
              ))}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
