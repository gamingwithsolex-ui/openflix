import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import TopTenRow from './components/TopTenRow';
import MovieRow from './components/MovieRow';
import MovieDetailsModal from './components/MovieDetailsModal';
import TrailerPlayer from './components/TrailerPlayer';
import SearchPage from './components/SearchPage';
import MyListPage from './components/MyListPage';
import Footer from './components/Footer';
import ErrorState from './components/ErrorState';
import { useUserLibrary } from './hooks/useUserLibrary';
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
  const [activeTab, setActiveTab] = useState('home');
  const [previousTab, setPreviousTab] = useState('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [genreMap, setGenreMap] = useState({});
  const [catalog, setCatalog] = useState(createInitialState);
  const [recommended, setRecommended] = useState({ items: [], loading: true, error: null });

  const [detailsTarget, setDetailsTarget] = useState(null);
  const [trailerTarget, setTrailerTarget] = useState(null);
  const [readNotifIds, setReadNotifIds] = useState(() => getReadNotifications());
  const requestedExtraKeysRef = useRef(new Set());

  const {
    myList,
    likedIds,
    preferences,
    isSaved,
    isLiked,
    toggleSave,
    removeSaved,
    toggleLike,
    updatePreferences,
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
      .then(({ byId }) => setGenreMap(byId))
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
  }, [myList.length, likedIds.length]);

  const handleNavigate = useCallback(
    (tab) => {
      if (tab !== 'search') {
        setPreviousTab(tab);
      }
      setActiveTab(tab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    []
  );

  const handleSearchChange = useCallback(
    (value) => {
      setSearchQuery(value);
      if (value.trim()) {
        if (activeTab !== 'search') {
          setPreviousTab(activeTab);
          setActiveTab('search');
        }
      } else if (activeTab === 'search') {
        setActiveTab(previousTab || 'home');
      }
    },
    [activeTab, previousTab]
  );

  const handleSearchSubmit = useCallback(() => {
    if (activeTab !== 'search') {
      setPreviousTab(activeTab);
      setActiveTab('search');
    }
  }, [activeTab]);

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
        .then(({ byId }) => setGenreMap(byId))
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
    onOpenDetails: setDetailsTarget,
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
        notifications={notifications}
        unreadCount={unreadCount}
        onMarkNotificationsRead={handleMarkNotificationsRead}
        onSelectTitle={setDetailsTarget}
        preferences={preferences}
        onUpdatePreferences={updatePreferences}
      />

      {activeTab === 'search' ? (
        <SearchPage
          query={searchQuery}
          onQueryChange={setSearchQuery}
          trendingSuggestions={catalog.trendingAll.items}
          catalogPool={catalogPool}
          {...sharedCardProps}
        />
      ) : activeTab === 'mylist' ? (
        <MyListPage
          items={myList}
          onRemoveSaved={removeSaved}
          onExploreHome={() => handleNavigate('home')}
          {...sharedCardProps}
        />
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
                onOpenDetails={setDetailsTarget}
              />

              <div className="-mt-6 sm:-mt-10 relative z-20 space-y-1 sm:space-y-2 pb-6">
                {activeTab === 'home' && (
                  <>
                    {myList.length > 0 && (
                      <MovieRow
                        title="My List"
                        subtitle={`${myList.length} saved`}
                        items={myList}
                        {...sharedCardProps}
                      />
                    )}
                    <TopTenRow
                      title="Top 10 Trending Today"
                      items={catalog.trendingAll.items}
                      loading={catalog.trendingAll.loading}
                      onOpenDetails={setDetailsTarget}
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
                      onOpenDetails={setDetailsTarget}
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

      <Footer />

      {detailsTarget && (
        <MovieDetailsModal
          target={detailsTarget}
          region={preferences?.region || 'US'}
          isSaved={isSaved}
          isLiked={isLiked}
          onToggleSave={toggleSave}
          onToggleLike={toggleLike}
          onPlayTrailer={(item) => {
            setDetailsTarget(null);
            setTrailerTarget(item);
          }}
          onSelectTitle={(nextItem) => setDetailsTarget(nextItem)}
          onClose={() => setDetailsTarget(null)}
        />
      )}

      {trailerTarget && (
        <TrailerPlayer
          target={trailerTarget}
          region={preferences?.region || 'US'}
          onClose={() => setTrailerTarget(null)}
        />
      )}
    </div>
  );
}
