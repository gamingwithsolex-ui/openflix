import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import TopTenRow from './components/TopTenRow';
import MovieRow from './components/MovieRow';
import ContinueWatchingRow from './components/ContinueWatchingRow';
import RecentlyWatchedRow from './components/RecentlyWatchedRow';
import Footer from './components/Footer';
import ErrorState from './components/ErrorState';
import { GridSkeleton } from './components/LoadingSkeleton';
import { useUserLibrary } from './hooks/useUserLibrary';

const MovieDetailsModal = lazy(() => import('./components/MovieDetailsModal'));
const PersonDetailsModal = lazy(() => import('./components/PersonDetailsModal'));
const TrailerPlayer = lazy(() => import('./components/TrailerPlayer'));
const SearchPage = lazy(() => import('./components/SearchPage'));
const MyListPage = lazy(() => import('./components/MyListPage'));
const HistoryPage = lazy(() => import('./components/HistoryPage'));
const AuthModal = lazy(() => import('./components/AuthModal'));
import {
  discoverTitles,
  getAnimeSeries,
  getGenreMaps,
  getKoreanDramas,
  getNowPlayingMovies,
  getPopularMovies,
  getPopularTv,
  getRecommendationsForUser,
  getTopRatedMovies,
  getTopRatedTv,
  getTrendingAll,
  getTrendingMovies,
  getTrendingTv,
  getUpcomingMovies,
} from './services/tmdbService';
import {
  getReadNotifications,
  markNotificationsRead,
} from './services/storageService';
import {
  applySeoMetadata,
  getPathForTab,
  getPathForTitle,
  getSeoMetaForRoute,
  parseInitialLocation,
} from './utils/seo';

const CATALOG_KEYS = [
  'trendingAll',
  'trendingMovies',
  'trendingTv',
  'popularMovies',
  'popularTv',
  'topRatedMovies',
  'topRatedTv',
  'upcomingMovies',
  'nowPlaying',
  'actionMovies',
  'sciFiMovies',
  'thrillerMovies',
  'comedyMovies',
  'koreanDramas',
  'animeSeries',
  'tvSciFi',
];

const TAB_EXTRA_KEYS = {
  kdrama: ['kdramaTopRated', 'kdramaRomance', 'kdramaThriller', 'koreanMovies'],
  anime: ['animeTopRated', 'animeAction', 'animeMovies', 'animeSciFi'],
};

function createInitialState() {
  const state = {};
  for (const key of CATALOG_KEYS) {
    state[key] = { items: [], loading: true, error: null };
  }
  for (const keys of Object.values(TAB_EXTRA_KEYS)) {
    for (const key of keys) {
      state[key] = { items: [], loading: false, error: null };
    }
  }
  return state;
}

export default function App() {
  const [activeTab, setActiveTab] = useState(() => parseInitialLocation().tab);
  const [previousTab, setPreviousTab] = useState('home');
  const [searchQuery, setSearchQuery] = useState(() => parseInitialLocation().query);
  const [genreMap, setGenreMap] = useState({});
  const [genreLists, setGenreLists] = useState({ movie: [], tv: [] });
  const [catalog, setCatalog] = useState(createInitialState);
  const [recommended, setRecommended] = useState({ items: [], loading: true, error: null });

  const [detailsTarget, setDetailsTarget] = useState(() => {
    const initial = parseInitialLocation();
    return initial.titleRoute
      ? { mediaType: initial.titleRoute.mediaType, id: initial.titleRoute.id }
      : null;
  });
  const [personTarget, setPersonTarget] = useState(null);
  const [trailerTarget, setTrailerTarget] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [readNotifIds, setReadNotifIds] = useState(() => getReadNotifications());
  const requestedExtraKeysRef = useRef(new Set());

  const {
    user,
    syncStatus,
    login,
    register,
    logout,
    myList,
    likedIds,
    preferences,
    continueWatching,
    recentlyWatched,
    isSaved,
    isLiked,
    getEpisodeProgress,
    isEpisodeWatched,
    toggleSave,
    removeSaved,
    toggleLike,
    updatePreferences,
    saveProgress,
    dismissContinue,
    recordWatchStart,
    removeHistoryItem,
  } = useUserLibrary();

  const loadSection = useCallback((key, fetcher, signal) => {
    setCatalog((prev) => ({
      ...prev,
      [key]: { ...prev[key], loading: true, error: null },
    }));
    return fetcher({ signal })
      .then((items) => {
        setCatalog((prev) => ({
          ...prev,
          [key]: { items, loading: false, error: null },
        }));
        return true;
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return false;
        setCatalog((prev) => ({
          ...prev,
          [key]: {
            items: prev[key]?.items || [],
            loading: false,
            error: err?.message || 'Unable to load this section.',
          },
        }));
        return false;
      });
  }, []);

  const sectionFetchers = useMemo(
    () => ({
      trendingAll: (opts) => getTrendingAll('day', opts),
      trendingMovies: (opts) => getTrendingMovies('day', opts),
      trendingTv: (opts) => getTrendingTv('day', opts),
      popularMovies: (opts) => getPopularMovies(1, opts),
      popularTv: (opts) => getPopularTv(1, opts),
      topRatedMovies: (opts) => getTopRatedMovies(1, opts),
      topRatedTv: (opts) => getTopRatedTv(1, opts),
      upcomingMovies: (opts) => getUpcomingMovies(1, opts),
      nowPlaying: (opts) => getNowPlayingMovies(1, opts),
      actionMovies: (opts) => discoverTitles('movie', { with_genres: '28' }, opts),
      sciFiMovies: (opts) => discoverTitles('movie', { with_genres: '878' }, opts),
      thrillerMovies: (opts) => discoverTitles('movie', { with_genres: '53' }, opts),
      comedyMovies: (opts) => discoverTitles('movie', { with_genres: '35' }, opts),
      koreanDramas: (opts) => getKoreanDramas(opts),
      kdramaTopRated: (opts) =>
        discoverTitles(
          'tv',
          {
            with_original_language: 'ko',
            with_genres: '18',
            sort_by: 'vote_average.desc',
            'vote_count.gte': 100,
          },
          opts
        ),
      kdramaRomance: (opts) =>
        discoverTitles(
          'tv',
          { with_original_language: 'ko', with_genres: '35|10749', 'vote_count.gte': 15 },
          opts
        ),
      kdramaThriller: (opts) =>
        discoverTitles(
          'tv',
          { with_original_language: 'ko', with_genres: '9648|80', 'vote_count.gte': 15 },
          opts
        ),
      koreanMovies: (opts) =>
        discoverTitles(
          'movie',
          { with_original_language: 'ko', 'vote_count.gte': 50 },
          opts
        ),
      animeSeries: (opts) => getAnimeSeries(opts),
      animeTopRated: (opts) =>
        discoverTitles(
          'tv',
          {
            with_original_language: 'ja',
            with_genres: '16',
            sort_by: 'vote_average.desc',
            'vote_count.gte': 150,
          },
          opts
        ),
      animeAction: (opts) =>
        discoverTitles(
          'tv',
          { with_original_language: 'ja', with_genres: '16,10759', 'vote_count.gte': 30 },
          opts
        ),
      animeMovies: (opts) =>
        discoverTitles(
          'movie',
          { with_original_language: 'ja', with_genres: '16', 'vote_count.gte': 50 },
          opts
        ),
      animeSciFi: (opts) =>
        discoverTitles(
          'tv',
          { with_original_language: 'ja', with_genres: '16,10765', 'vote_count.gte': 30 },
          opts
        ),
      tvSciFi: (opts) => discoverTitles('tv', { with_genres: '10765' }, opts),
    }),
    []
  );

  // Initial catalog bootstrap
  useEffect(() => {
    const controller = new AbortController();

    getGenreMaps({ signal: controller.signal })
      .then(({ byId, movie, tv }) => {
        setGenreMap(byId);
        setGenreLists({ movie: movie || [], tv: tv || [] });
      })
      .catch(() => {});

    for (const key of CATALOG_KEYS) {
      loadSection(key, sectionFetchers[key], controller.signal);
    }

    return () => controller.abort();
  }, [loadSection, sectionFetchers]);

  // Lazy-load dedicated K-Drama and Anime tab rows on first visit
  useEffect(() => {
    const extraKeys = TAB_EXTRA_KEYS[activeTab];
    if (!extraKeys) return undefined;
    const keysToFetch = extraKeys.filter((k) => !requestedExtraKeysRef.current.has(k));
    if (keysToFetch.length === 0) return undefined;

    const controller = new AbortController();
    const completed = new Set();
    for (const key of keysToFetch) {
      requestedExtraKeysRef.current.add(key);
      loadSection(key, sectionFetchers[key], controller.signal).then((ok) => {
        if (ok) completed.add(key);
      });
    }

    return () => {
      controller.abort();
      for (const key of keysToFetch) {
        if (!completed.has(key)) {
          requestedExtraKeysRef.current.delete(key);
        }
      }
    };
  }, [activeTab, loadSection, sectionFetchers]);

  const myListSeedKey = useMemo(
    () =>
      myList
        .slice(0, 5)
        .map((item) => `${item.mediaType}-${item.id}`)
        .join(','),
    [myList]
  );

  // Personalized recommendations updated from My List
  useEffect(() => {
    const controller = new AbortController();
    setRecommended((prev) => ({ ...prev, loading: true, error: null }));

    getRecommendationsForUser(myList, { signal: controller.signal })
      .then((items) => setRecommended({ items, loading: false, error: null }))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setRecommended((prev) => ({
            ...prev,
            loading: false,
            error: err?.message || 'Unable to load recommendations.',
          }));
        }
      });

    return () => controller.abort();
  }, [myListSeedKey, likedIds.length]);

  useEffect(() => {
    const onPopState = () => {
      const next = parseInitialLocation();
      setActiveTab(next.tab);
      setSearchQuery(next.query);
      setTrailerTarget(null);
      setPersonTarget(null);
      setDetailsTarget(
        next.titleRoute ? { mediaType: next.titleRoute.mediaType, id: next.titleRoute.id } : null
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const syncPathToActiveTab = useCallback(
    (tab = activeTab, query = activeTab === 'search' ? searchQuery : '') => {
      const backPath = getPathForTab(tab, tab === 'search' ? query : '');
      if (`${window.location.pathname}${window.location.search}` !== backPath) {
        window.history.pushState(null, '', backPath);
      }
    },
    [activeTab, searchQuery]
  );

  const openTitleDetails = useCallback((item) => {
    setDetailsTarget(item);
    if (item?.id) {
      const nextPath = getPathForTitle(item.mediaType, item.id);
      if (window.location.pathname !== nextPath) {
        window.history.pushState(null, '', nextPath);
      }
    }
  }, []);

  const closeTitleDetails = useCallback(() => {
    setDetailsTarget(null);
    syncPathToActiveTab();
  }, [syncPathToActiveTab]);

  useEffect(() => {
    const meta = getSeoMetaForRoute(activeTab, {
      searchQuery,
      titleTarget: detailsTarget || trailerTarget,
    });
    applySeoMetadata(meta);
  }, [activeTab, searchQuery, detailsTarget, trailerTarget]);

  const handleNavigate = useCallback(
    (tab) => {
      setDetailsTarget(null);
      setPersonTarget(null);
      setTrailerTarget(null);
      setAuthOpen(false);
      if (tab !== 'search') {
        setPreviousTab(tab);
      }
      setActiveTab(tab);
      const nextPath = getPathForTab(tab, tab === 'search' ? searchQuery : '');
      if (`${window.location.pathname}${window.location.search}` !== nextPath) {
        window.history.pushState(null, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [searchQuery]
  );

  const handleSearchChange = useCallback(
    (value) => {
      setSearchQuery(value);
      if (value.trim()) {
        if (activeTab !== 'search') {
          setPreviousTab(activeTab);
          setActiveTab('search');
        }
        window.history.replaceState(null, '', getPathForTab('search', value));
      } else if (activeTab === 'search') {
        const fallbackTab = previousTab || 'home';
        setActiveTab(fallbackTab);
        window.history.replaceState(null, '', getPathForTab(fallbackTab));
      }
    },
    [activeTab, previousTab]
  );

  const handleSearchPageQueryChange = useCallback((value) => {
    setSearchQuery(value);
    window.history.replaceState(null, '', getPathForTab('search', value));
  }, []);

  const handleSearchSubmit = useCallback(() => {
    setDetailsTarget(null);
    setPersonTarget(null);
    setTrailerTarget(null);
    if (activeTab !== 'search') {
      setPreviousTab(activeTab);
      setActiveTab('search');
      window.history.pushState(null, '', getPathForTab('search', searchQuery));
    }
  }, [activeTab, searchQuery]);

  const notifications = useMemo(() => {
    const combined = [
      ...(catalog.nowPlaying.items || []).slice(0, 3),
      ...(catalog.upcomingMovies.items || []).slice(0, 3),
    ];
    const seen = new Set();
    return combined.filter((item) => {
      const k = `${item.mediaType}-${item.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [catalog.nowPlaying.items, catalog.upcomingMovies.items]);

  const unreadCount = useMemo(
    () =>
      notifications.filter((n) => !readNotifIds.includes(`${n.mediaType}-${n.id}`)).length,
    [notifications, readNotifIds]
  );

  const handleMarkNotificationsRead = useCallback(() => {
    const ids = notifications.map((n) => `${n.mediaType}-${n.id}`);
    setReadNotifIds(markNotificationsRead(ids));
  }, [notifications]);

  const allMajorFailed =
    !catalog.trendingAll.loading &&
    !catalog.popularMovies.loading &&
    catalog.trendingAll.items.length === 0 &&
    catalog.popularMovies.items.length === 0 &&
    (catalog.trendingAll.error || catalog.popularMovies.error);

  const retryRecommendations = useCallback(() => {
    setRecommended((prev) => ({ ...prev, loading: true, error: null }));
    return getRecommendationsForUser(myList)
      .then((items) => setRecommended({ items, loading: false, error: null }))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setRecommended((prev) => ({
            ...prev,
            loading: false,
            error: err?.message || 'Unable to load recommendations.',
          }));
        }
      });
  }, [myList]);

  const retryAll = () => {
    if (Object.keys(genreMap).length === 0) {
      getGenreMaps()
        .then(({ byId, movie, tv }) => {
          setGenreMap(byId);
          setGenreLists({ movie: movie || [], tv: tv || [] });
        })
        .catch(() => {});
    }
    for (const key of CATALOG_KEYS) {
      loadSection(key, sectionFetchers[key]);
    }
    if (recommended.items.length === 0) {
      retryRecommendations();
    }
  };

  const sharedCardProps = {
    genreMap,
    isSaved,
    isLiked,
    onPlayTrailer: setTrailerTarget,
    onToggleSave: toggleSave,
    onToggleLike: toggleLike,
    onOpenDetails: openTitleDetails,
  };

  const renderRow = (key, title, subtitle) => (
    <MovieRow
      key={key}
      title={title}
      subtitle={subtitle}
      items={catalog[key].items}
      loading={catalog[key].loading}
      error={catalog[key].error}
      onRetry={() => loadSection(key, sectionFetchers[key])}
      {...sharedCardProps}
    />
  );

  const heroItems =
    activeTab === 'movies'
      ? catalog.trendingMovies.items
      : activeTab === 'tv'
      ? catalog.trendingTv.items
      : activeTab === 'kdrama'
      ? catalog.koreanDramas.items
      : activeTab === 'anime'
      ? catalog.animeSeries.items
      : catalog.trendingAll.items;

  const heroLoading =
    activeTab === 'movies'
      ? catalog.trendingMovies.loading
      : activeTab === 'tv'
      ? catalog.trendingTv.loading
      : activeTab === 'kdrama'
      ? catalog.koreanDramas.loading
      : activeTab === 'anime'
      ? catalog.animeSeries.loading
      : catalog.trendingAll.loading;

  const catalogPool = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const section of Object.values(catalog)) {
      for (const item of section?.items || []) {
        const key = `${item.mediaType}-${item.id}`;
        if (!seen.has(key)) {
          seen.add(key);
          list.push(item);
        }
      }
    }
    return list;
  }, [catalog]);

  return (
    <div className="min-h-screen bg-[#141414] text-white flex flex-col">
      <Navbar
        activeTab={activeTab}
        onNavigate={handleNavigate}
        searchQuery={searchQuery}
        onSearchChange={handleSearchChange}
        onSearchSubmit={handleSearchSubmit}
        myListCount={myList.length}
        recentlyWatchedCount={recentlyWatched.length}
        notifications={notifications}
        unreadCount={unreadCount}
        onMarkNotificationsRead={handleMarkNotificationsRead}
        onSelectTitle={openTitleDetails}
        preferences={preferences}
        onUpdatePreferences={updatePreferences}
        user={user}
        syncStatus={syncStatus}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={logout}
      />

      {activeTab === 'search' ? (
        <Suspense
          fallback={
            <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
              <GridSkeleton />
            </main>
          }
        >
          <SearchPage
            query={searchQuery}
            onQueryChange={handleSearchPageQueryChange}
            trendingSuggestions={catalog.trendingAll.items}
            catalogPool={catalogPool}
            genres={genreLists}
            onOpenPerson={setPersonTarget}
            {...sharedCardProps}
          />
        </Suspense>
      ) : activeTab === 'mylist' ? (
        <Suspense
          fallback={
            <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
              <GridSkeleton />
            </main>
          }
        >
          <MyListPage
            items={myList}
            user={user}
            onRemoveSaved={removeSaved}
            onExploreHome={() => handleNavigate('home')}
            {...sharedCardProps}
          />
        </Suspense>
      ) : activeTab === 'history' ? (
        <Suspense
          fallback={
            <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
              <GridSkeleton />
            </main>
          }
        >
          <HistoryPage
            user={user}
            localItems={recentlyWatched}
            onPlay={(entry) =>
              setTrailerTarget({
                ...entry,
                preferredMode: 'stream',
              })
            }
            onOpenDetails={openTitleDetails}
            onRemove={removeHistoryItem}
            onExploreHome={() => handleNavigate('home')}
          />
        </Suspense>
      ) : (
        <main className="flex-1">
          {allMajorFailed ? (
            <div className="pt-24">
              <ErrorState
                title="Unable to reach TMDB catalog"
                message={
                  catalog.trendingAll.error ||
                  catalog.popularMovies.error ||
                  'Please verify your TMDB credentials and network connection.'
                }
                onRetry={retryAll}
              />
            </div>
          ) : (
            <>
              <Hero
                items={heroItems}
                genreMap={genreMap}
                loading={heroLoading}
                isSaved={isSaved}
                onToggleSave={toggleSave}
                onPlayTrailer={setTrailerTarget}
                onOpenDetails={openTitleDetails}
              />

              <div className="-mt-6 sm:-mt-10 relative z-20 space-y-1 sm:space-y-2 pb-6">
                {activeTab === 'home' && (
                  <>
                    <ContinueWatchingRow
                      items={continueWatching}
                      onResume={(entry) =>
                        setTrailerTarget({
                          ...entry,
                          resumeAt: entry.currentTime,
                          preferredMode: 'stream',
                        })
                      }
                      onRemove={dismissContinue}
                      onOpenDetails={openTitleDetails}
                    />
                    {myList.length > 0 && (
                      <MovieRow
                        title="My List"
                        subtitle={`${myList.length} saved`}
                        items={myList}
                        {...sharedCardProps}
                      />
                    )}
                    <RecentlyWatchedRow
                      items={recentlyWatched}
                      onPlay={(entry) =>
                        setTrailerTarget({
                          ...entry,
                          preferredMode: 'stream',
                        })
                      }
                      onOpenDetails={openTitleDetails}
                      onRemove={removeHistoryItem}
                      onViewAll={() => handleNavigate('history')}
                    />
                    <TopTenRow
                      title="Top 10 Trending Today"
                      items={catalog.trendingAll.items}
                      loading={catalog.trendingAll.loading}
                      onOpenDetails={openTitleDetails}
                    />
                    {renderRow('trendingAll', 'Trending Today', 'Movies & Series')}
                    {renderRow('popularMovies', 'Popular Movies')}
                    {renderRow('popularTv', 'Popular TV Shows')}
                    {renderRow('topRatedMovies', 'Top Rated Movies')}
                    {renderRow('topRatedTv', 'Top Rated TV Shows')}
                    {renderRow('upcomingMovies', 'Upcoming Movies', 'Coming soon to theaters')}
                    {renderRow('actionMovies', 'Action')}
                    {renderRow('sciFiMovies', 'Sci-Fi')}
                    {renderRow('thrillerMovies', 'Thriller')}
                    {renderRow('comedyMovies', 'Comedy')}
                    {renderRow('koreanDramas', 'Korean Dramas')}
                    {renderRow('animeSeries', 'Anime')}
                    <MovieRow
                      title="Recommended for You"
                      subtitle={
                        myList.length > 0 ? `Inspired by ${myList[0].title}` : 'Critically acclaimed picks'
                      }
                      items={recommended.items}
                      loading={recommended.loading}
                      error={recommended.error}
                      onRetry={retryRecommendations}
                      {...sharedCardProps}
                    />
                  </>
                )}

                {activeTab === 'movies' && (
                  <>
                    {renderRow('nowPlaying', 'Now Playing in Theaters')}
                    {renderRow('popularMovies', 'Popular Movies')}
                    {renderRow('topRatedMovies', 'Top Rated Movies')}
                    {renderRow('upcomingMovies', 'Upcoming Movies')}
                    {renderRow('actionMovies', 'Action')}
                    {renderRow('sciFiMovies', 'Sci-Fi')}
                    {renderRow('thrillerMovies', 'Thriller')}
                    {renderRow('comedyMovies', 'Comedy')}
                  </>
                )}

                {activeTab === 'tv' && (
                  <>
                    {renderRow('popularTv', 'Popular TV Shows')}
                    {renderRow('topRatedTv', 'Top Rated TV Shows')}
                    {renderRow('koreanDramas', 'Korean Dramas')}
                    {renderRow('animeSeries', 'Anime')}
                    {renderRow('tvSciFi', 'Sci-Fi & Fantasy Series')}
                  </>
                )}

                {activeTab === 'kdrama' && (
                  <>
                    {renderRow('koreanDramas', 'Popular K-Dramas', 'Trending Korean series')}
                    {renderRow('kdramaTopRated', 'Top Rated K-Dramas', 'Critically acclaimed')}
                    {renderRow('kdramaRomance', 'K-Drama Comedy & Romance')}
                    {renderRow('kdramaThriller', 'K-Drama Mystery & Crime')}
                    {renderRow('koreanMovies', 'Korean Movies')}
                  </>
                )}

                {activeTab === 'anime' && (
                  <>
                    {renderRow('animeSeries', 'Popular Anime Series', 'Trending Japanese animation')}
                    {renderRow('animeTopRated', 'Top Rated Anime', 'Highest rated series')}
                    {renderRow('animeAction', 'Action & Adventure Anime')}
                    {renderRow('animeSciFi', 'Sci-Fi & Fantasy Anime')}
                    {renderRow('animeMovies', 'Anime Movies')}
                  </>
                )}

                {activeTab === 'trending' && (
                  <>
                    <TopTenRow
                      title="Top 10 Trending Today"
                      items={catalog.trendingAll.items}
                      loading={catalog.trendingAll.loading}
                      onOpenDetails={openTitleDetails}
                    />
                    {renderRow('trendingMovies', 'Trending Movies Today')}
                    {renderRow('trendingTv', 'Trending TV Shows Today')}
                    {renderRow('upcomingMovies', 'Upcoming Releases')}
                  </>
                )}
              </div>
            </>
          )}
        </main>
      )}

      <Footer onNavigate={handleNavigate} />

      <Suspense
        fallback={
          detailsTarget || personTarget || trailerTarget || authOpen ? (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px]"
              aria-busy="true"
              aria-label="Loading"
            >
              <Loader2 className="w-8 h-8 text-[#E50914] animate-spin" />
            </div>
          ) : null
        }
      >
        {detailsTarget && (
          <MovieDetailsModal
            target={detailsTarget}
            region={preferences?.region || 'US'}
            isSaved={isSaved}
            isLiked={isLiked}
            getEpisodeProgress={getEpisodeProgress}
            isEpisodeWatched={isEpisodeWatched}
            onToggleSave={toggleSave}
            onToggleLike={toggleLike}
            onPlayTrailer={(item) => {
              setDetailsTarget(null);
              setTrailerTarget(item);
            }}
            onSelectTitle={(nextItem) => openTitleDetails(nextItem)}
            onSelectPerson={(person) => {
              setDetailsTarget(null);
              setPersonTarget(person);
            }}
            onClose={closeTitleDetails}
          />
        )}

        {personTarget && (
          <PersonDetailsModal
            person={personTarget}
            onSelectTitle={(nextItem) => openTitleDetails(nextItem)}
            onClose={() => {
              setPersonTarget(null);
              if (!detailsTarget) syncPathToActiveTab();
            }}
          />
        )}

        {trailerTarget && (
          <TrailerPlayer
            target={trailerTarget}
            region={preferences?.region || 'US'}
            preferences={preferences}
            getEpisodeProgress={getEpisodeProgress}
            isEpisodeWatched={isEpisodeWatched}
            onSaveProgress={saveProgress}
            onRecordWatchStart={recordWatchStart}
            onUpdatePreferences={updatePreferences}
            onClose={() => {
              setTrailerTarget(null);
              if (!detailsTarget) syncPathToActiveTab();
            }}
          />
        )}

        {authOpen && (
          <AuthModal
            onLogin={login}
            onRegister={register}
            onClose={() => setAuthOpen(false)}
          />
        )}
      </Suspense>
    </div>
  );
}
