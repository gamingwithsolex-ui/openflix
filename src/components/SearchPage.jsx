import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Search, Sparkles, Tag, User, WifiOff, X } from 'lucide-react';
import { useDebounce } from '../hooks/useDebounce';
import { MOTION_DELAYS_MS } from '../../shared/motionTokens.mjs';
import {
  discoverByGenre,
  findClosestMatches,
  getImageUrl,
  IMAGE_SIZES,
  searchSmart,
} from '../services/tmdbService';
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
  onTriggerEasterEgg,
  trendingSuggestions = [],
  catalogPool = [],
  genreMap = {},
  genres = { movie: [], tv: [] },
  isSaved,
  isLiked,
  onPlayTrailer,
  onToggleSave,
  onToggleLike,
  onOpenDetails,
  onOpenPerson,
}) {
  const debouncedQuery = useDebounce(query, 350);
  const [filterType, setFilterType] = useState('all');
  const [results, setResults] = useState([]);
  const [people, setPeople] = useState([]);
  const [matchedGenres, setMatchedGenres] = useState([]);
  const [activeGenre, setActiveGenre] = useState(null);
  const [genreTitles, setGenreTitles] = useState([]);
  const [totalResults, setTotalResults] = useState(0);
  const [closestMatches, setClosestMatches] = useState([]);
  const [suggestedTitle, setSuggestedTitle] = useState('');
  const [loading, setLoading] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const [isOffline, setIsOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [error, setError] = useState(null);
  const [recentSearches, setRecentSearches] = useState(() => getRecentSearches());
  const [retryTick, setRetryTick] = useState(0);
  const inputRef = useRef(null);
  const requestIdRef = useRef(0);
  const spinnerTimerRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Delay loading indicator by 200ms so fast responses never flicker skeletons
  useEffect(() => {
    clearTimeout(spinnerTimerRef.current);
    if (loading) {
      spinnerTimerRef.current = setTimeout(() => {
        spinnerTimerRef.current = null;
        setShowSpinner(true);
      }, MOTION_DELAYS_MS.searchSpinner);
    } else {
      setShowSpinner(false);
    }
    return () => clearTimeout(spinnerTimerRef.current);
  }, [loading]);

  // Reset active genre chip when user edits search query
  useEffect(() => {
    setActiveGenre(null);
    setGenreTitles([]);
  }, [debouncedQuery]);

  // Intercept exact secret phrases after a brief pause so typing never hijacks partial titles
  useEffect(() => {
    if (!onTriggerEasterEgg) return undefined;
    const trimmed = debouncedQuery.trim();
    if (!trimmed) return undefined;
    const t = setTimeout(() => {
      onTriggerEasterEgg(trimmed);
    }, 300);
    return () => clearTimeout(t);
  }, [debouncedQuery, onTriggerEasterEgg]);

  // Smart search across movies, TV shows, people (actors/directors), and genres
  useEffect(() => {
    if (activeGenre) return undefined;
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setResults([]);
      setPeople([]);
      setMatchedGenres([]);
      setTotalResults(0);
      setClosestMatches([]);
      setSuggestedTitle('');
      setError(null);
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);
    setError(null);
    setClosestMatches([]);
    setSuggestedTitle('');

    const apiFilter = filterType === 'person' || filterType === 'movie' || filterType === 'tv' ? filterType : 'all';

    searchSmart(trimmed, { genres, filter: apiFilter, signal: controller.signal })
      .then(async (res) => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        setResults(res.results);
        setPeople(res.people);
        setMatchedGenres(res.matchedGenres);
        setTotalResults(res.totalResults);

        const hasAny =
          res.results.length > 0 || res.people.length > 0 || res.matchedGenres.length > 0;
        if (hasAny) {
          setRecentSearches(addRecentSearch(trimmed));
          return;
        }

        if (apiFilter === 'all' || apiFilter === 'movie' || apiFilter === 'tv') {
          const fallback = await findClosestMatches(trimmed, {
            localPool: catalogPool.length > 0 ? catalogPool : trendingSuggestions,
            signal: controller.signal,
          });
          if (controller.signal.aborted || requestId !== requestIdRef.current) return;
          const filteredFallback =
            apiFilter === 'movie' || apiFilter === 'tv'
              ? (fallback.matches || []).filter((m) => m.mediaType === apiFilter)
              : fallback.matches || [];
          setClosestMatches(filteredFallback);
          setSuggestedTitle(filteredFallback[0]?.title || '');
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError' && requestId === requestIdRef.current) {
          setError(err?.message || 'Search failed. Please try again.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && requestId === requestIdRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, filterType, activeGenre, retryTick, genres]);

  // Discover titles when a genre pill is selected
  useEffect(() => {
    if (!activeGenre) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    discoverByGenre(activeGenre, { signal: controller.signal })
      .then((items) => setGenreTitles(items))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Unable to load titles for this genre.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [activeGenre]);

  const activeTitleSource = activeGenre
    ? genreTitles
    : results.length > 0
    ? results
    : closestMatches;

  const filteredTitles = useMemo(() => {
    if (filterType === 'person' || filterType === 'genre') return [];
    if (filterType === 'all') return activeTitleSource;
    return activeTitleSource.filter((r) => r.mediaType === filterType);
  }, [activeTitleSource, filterType]);

  const visiblePeople = useMemo(() => {
    if (filterType === 'movie' || filterType === 'tv' || filterType === 'genre') return [];
    return people;
  }, [people, filterType]);

  const isShowingClosest =
    !activeGenre && results.length === 0 && people.length === 0 && closestMatches.length > 0;

  const popularGenres = useMemo(() => {
    const merged = [...(genres.movie || []), ...(genres.tv || [])];
    const seen = new Set();
    return merged
      .filter((g) => {
        if (seen.has(g.id)) return false;
        seen.add(g.id);
        return true;
      })
      .slice(0, 10);
  }, [genres]);

  return (
    <main className="min-h-screen pt-24 pb-24 md:pb-16 max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14">
      <div className="max-w-3xl mb-8">
        <h1
          style={{ fontFamily: 'var(--font-display)' }}
          className="text-2xl sm:text-4xl font-bold text-white tracking-tight mb-4"
        >
          Discover Movies, Series, People &amp; Genres
        </h1>
        <div className="relative flex items-center rounded-2xl bg-[#141418] border border-white/15 focus-within:border-[#E50914] transition px-4 py-3.5 shadow-lg">
          <Search className="w-5 h-5 text-[#808080] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onTriggerEasterEgg) {
                const triggered = onTriggerEasterEgg(e.currentTarget.value, { force: true });
                if (triggered) e.preventDefault();
              }
            }}
            placeholder="Search titles, actors, directors, or genres..."
            aria-label="Search movies, TV shows, actors, directors, and genres"
            autoFocus
            className="ml-3 w-full bg-transparent text-base text-white placeholder-[#808080] focus:outline-none"
          />
          <button
            type="button"
            data-visible={Boolean(query || activeGenre) ? 'true' : 'false'}
            onClick={() => {
              setActiveGenre(null);
              setGenreTitles([]);
              onQueryChange('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search query"
            tabIndex={query || activeGenre ? 0 : -1}
            className="cinova-search-clear cinova-press-icon p-1.5 rounded-full text-[#808080] hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Empty Query (unless a genre chip was clicked): Recent Searches, Genres & Trending */}
      {!debouncedQuery.trim() && !activeGenre ? (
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

          {popularGenres.length > 0 && (
            <section>
              <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-[#B3B3B3] mb-3">
                <Tag className="w-4 h-4 text-[#E50914]" />
                Browse by Genre
              </h2>
              <div className="flex flex-wrap gap-2">
                {popularGenres.map((genre) => (
                  <button
                    key={genre.id}
                    type="button"
                    onClick={() => {
                      setFilterType('all');
                      setActiveGenre({ id: genre.id, name: genre.name, mediaTypes: ['movie', 'tv'] });
                    }}
                    className="px-3.5 py-1.5 rounded-full bg-[#181818] hover:bg-[#E50914] border border-white/15 hover:border-[#E50914] text-xs sm:text-sm font-semibold text-white transition cursor-pointer"
                  >
                    {genre.name}
                  </button>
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
          {activeGenre && (
            <div className="mb-5 flex items-center justify-between gap-3 rounded-xl bg-[#181818] border border-white/10 px-4 py-3">
              <div className="flex items-center gap-2 text-sm text-white font-semibold">
                <Tag className="w-4 h-4 text-[#E50914]" />
                Genre: {activeGenre.name}
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveGenre(null);
                  setGenreTitles([]);
                }}
                className="text-xs font-semibold text-[#B3B3B3] hover:text-white cursor-pointer"
              >
                Clear Genre Filter
              </button>
            </div>
          )}

          {/* Filter Tabs & Result Summary */}
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: 'All' },
                { id: 'movie', label: 'Movies' },
                { id: 'tv', label: 'TV Shows' },
                { id: 'person', label: `People (${people.length})` },
                ...(matchedGenres.length > 0
                  ? [{ id: 'genre', label: `Genres (${matchedGenres.length})` }]
                  : []),
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                    filterType === tab.id
                      ? 'bg-[#F4F4F5] border-transparent text-[#0B0B0D]'
                      : 'bg-[#141418] border-white/15 text-[#D4D4D8] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {!loading && !error && !activeGenre && (
              <p className="text-xs text-[#808080]">
                {isShowingClosest
                  ? `Showing ${filteredTitles.length} closest match${filteredTitles.length === 1 ? '' : 'es'} for "${debouncedQuery}"`
                  : `Showing ${filteredTitles.length + visiblePeople.length} results${totalResults > 0 ? ` (${totalResults.toLocaleString()} total)` : ''} for "${debouncedQuery}"`}
              </p>
            )}
          </div>

          {!loading && !error && isShowingClosest && filteredTitles.length > 0 && (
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

          {isOffline && (
            <div
              role="status"
              aria-live="polite"
              className="mb-5 rounded-xl bg-amber-500/10 border border-amber-400/35 px-4 py-3 flex items-center justify-between gap-3 text-xs sm:text-sm text-amber-100"
            >
              <span className="inline-flex items-center gap-2">
                <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
                You appear to be offline. Results may be unavailable until you reconnect.
              </span>
              <button
                type="button"
                onClick={() => setRetryTick((t) => t + 1)}
                className="cinova-press-btn px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white shrink-0 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {showSpinner && filteredTitles.length === 0 && visiblePeople.length === 0 ? (
            <GridSkeleton />
          ) : error && !isOffline ? (
            <ErrorState
              title="Search encountered an error"
              message={error}
              onRetry={() => setRetryTick((t) => t + 1)}
            />
          ) : (
            <div
              className="cinova-search-results space-y-8"
              data-stale={loading && (filteredTitles.length > 0 || visiblePeople.length > 0) ? 'true' : 'false'}
              aria-busy={loading}
            >
              {/* Matched Genres */}
              {matchedGenres.length > 0 && (filterType === 'all' || filterType === 'genre') && !activeGenre && (
                <section>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#B3B3B3] mb-3">
                    Matching Genres
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    {matchedGenres.map((genre) => (
                      <button
                        key={genre.id}
                        type="button"
                        onClick={() => {
                          setFilterType('all');
                          setActiveGenre(genre);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#181818] hover:bg-[#E50914] border border-white/15 hover:border-[#E50914] text-xs sm:text-sm font-semibold text-white transition cursor-pointer"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        Explore {genre.name}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Matched People (Actors, Directors, Crew) */}
              {visiblePeople.length > 0 && (
                <section>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-[#B3B3B3] mb-3">
                    Actors, Directors & People
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                    {visiblePeople.map((person) => {
                      const avatar = getImageUrl(person.profilePath, IMAGE_SIZES.profile);
                      return (
                        <button
                          key={`person-${person.id}`}
                          type="button"
                          onClick={() => onOpenPerson?.(person)}
                          className="group text-left rounded-xl bg-[#181818] border border-white/10 hover:border-[#E50914]/60 overflow-hidden transition cursor-pointer"
                        >
                          <div className="aspect-[3/4] bg-[#222222] overflow-hidden flex items-center justify-center">
                            {avatar ? (
                              <img
                                src={avatar}
                                alt={person.name}
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            ) : (
                              <User className="w-10 h-10 text-[#808080]" />
                            )}
                          </div>
                          <div className="p-2.5">
                            <p className="text-xs sm:text-sm font-bold text-white truncate">
                              {person.name}
                            </p>
                            <p className="text-[11px] text-[#E50914] font-semibold truncate">
                              {person.knownForDepartment}
                            </p>
                            {person.knownFor?.length > 0 && (
                              <p className="text-[11px] text-[#808080] truncate mt-0.5">
                                {person.knownFor.slice(0, 2).map((k) => k.title).join(', ')}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Matched Movies & TV Shows */}
              {filteredTitles.length > 0 ? (
                <section>
                  {(visiblePeople.length > 0 || matchedGenres.length > 0) && (
                    <h2 className="text-sm font-bold uppercase tracking-wider text-[#B3B3B3] mb-3">
                      Movies & Series
                    </h2>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
                    {filteredTitles.map((item) => (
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
              ) : (
                visiblePeople.length === 0 &&
                (filterType !== 'genre' || matchedGenres.length === 0) && (
                  <div className="rounded-2xl bg-[#181818] border border-white/10 p-10 text-center">
                    <Search className="w-10 h-10 text-[#808080] mx-auto mb-3" />
                    <h3 className="text-lg font-bold text-white mb-1">No matching results found</h3>
                    <p className="text-sm text-[#B3B3B3] max-w-md mx-auto mb-5">
                      We couldn't find any matching movies, TV shows, people, or genres for "{debouncedQuery}".
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setFilterType('all');
                        setActiveGenre(null);
                        onQueryChange('');
                      }}
                      className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-sm font-semibold text-white transition cursor-pointer"
                    >
                      Reset Search
                    </button>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
