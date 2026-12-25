import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2 } from 'lucide-react';
import Navbar from './components/Navbar';
import MobileBottomNav from './components/MobileBottomNav';
import {
  detectLegacyCinovaAndroidApp,
  getCinovaAppUpdateState,
  installAppUpdateFetchGuard,
  LATEST_ANDROID_APP_VERSION,
  openDownloadPageInBrowser,
} from './utils/appVersion';
import Hero from './components/Hero';
import TopTenRow from './components/TopTenRow';
import MovieRow from './components/MovieRow';
import ContinueWatchingRow from './components/ContinueWatchingRow';
import RecentlyWatchedRow from './components/RecentlyWatchedRow';
import Footer from './components/Footer';
import ErrorState from './components/ErrorState';
import ToastHost from './components/ToastHost';
import {
  GenreChipExplorer,
  MobileCategoryRail,
  SegmentedTabToggle,
  TopRatedRankedSection,
} from './components/HomeRedesignSections';
import { GridSkeleton } from './components/LoadingSkeleton';
import { useUserLibrary } from './hooks/useUserLibrary';
import { prefersReducedMotion, useOverlayLifecycle, useOverlayPresence } from './hooks/useOverlayLifecycle';
import { useEasterEgg } from './easter-eggs/hooks/useEasterEgg';

const EasterEggHost = lazy(() => import('./easter-eggs/EasterEggHost'));
const MovieDetailsModal = lazy(() => import('./components/MovieDetailsModal'));
const PersonDetailsModal = lazy(() => import('./components/PersonDetailsModal'));
const TrailerPlayer = lazy(() => import('./components/TrailerPlayer'));
const SearchPage = lazy(() => import('./components/SearchPage'));
const MyListPage = lazy(() => import('./components/MyListPage'));
const HistoryPage = lazy(() => import('./components/HistoryPage'));
const DownloadAppPage = lazy(() => import('./components/DownloadAppPage'));
const AuthModal = lazy(() => import('./components/AuthModal'));
const AccountSecurityModal = lazy(() => import('./components/AccountSecurityModal'));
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
  SITE_URL,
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
  'koreanDramas',
  'animeSeries',
];

const TAB_EXTRA_KEYS = {
  movies: ['sciFiMovies', 'thrillerMovies', 'comedyMovies'],
  tv: ['tvSciFi'],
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
  const [accountSecurityOpen, setAccountSecurityOpen] = useState(false);
  const [popularMediaTab, setPopularMediaTab] = useState('movies');
  const [topRatedMediaTab, setTopRatedMediaTab] = useState('movies');
  const [selectedGenreKey, setSelectedGenreKey] = useState('actionMovies');
  const [readNotifIds, setReadNotifIds] = useState(() => getReadNotifications());
  const [appUpdateState, setAppUpdateState] = useState(() => getCinovaAppUpdateState());
  const [forcedUpdatePayload, setForcedUpdatePayload] = useState(null);
  const [manualBrowserCopied, setManualBrowserCopied] = useState(false);
  const {
    activeId: activeEasterEggId,
    tryTrigger: tryTriggerEasterEgg,
    closeEasterEgg,
  } = useEasterEgg();
  const requestedExtraKeysRef = useRef(new Set());
  const scrollPositionsRef = useRef(new Map());
  const routeAnimateRef = useRef(false);

  const isLegacyUpdateBlocked =
    Boolean(forcedUpdatePayload) || appUpdateState.isLegacy || detectLegacyCinovaAndroidApp();

  useEffect(() => {
    const state = getCinovaAppUpdateState();
    setAppUpdateState(state);
    const uninstallFetchGuard = installAppUpdateFetchGuard({
      onUpdateRequired: (payload) => {
        setForcedUpdatePayload(payload || { updateRequired: true });
      },
    });

    const controller = new AbortController();
    fetch('/api/app/version', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.client?.isBlocked) {
          setForcedUpdatePayload(data.client);
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
      uninstallFetchGuard();
    };
  }, []);

  const {
    user,
    firebaseConfig,
    syncStatus,
    appHandoffState,
    continueChromeAppGoogleHandoff,
    dismissChromeAppHandoff,
    pendingAppRecoveryCodes,
    clearPendingAppRecoveryCodes,
    login,
    register,
    loginWithGoogle,
    sendPasswordReset,
    resetWithRecoveryCode,
    refreshAccountUser,
    resendVerificationEmail,
    changePassword,
    regenerateRecoveryCodes,
    revokeOtherSessions,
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
    toast,
    dismissToast,
  } = useUserLibrary();

  const detailsPresence = useOverlayPresence(!isLegacyUpdateBlocked ? detailsTarget : null);
  const personPresence = useOverlayPresence(!isLegacyUpdateBlocked ? personTarget : null);
  const trailerPresence = useOverlayPresence(!isLegacyUpdateBlocked ? trailerTarget : null);
  const authPresence = useOverlayPresence(
    !isLegacyUpdateBlocked && (authOpen || pendingAppRecoveryCodes.length > 0)
  );
  const accountSecurityPresence = useOverlayPresence(
    !isLegacyUpdateBlocked && accountSecurityOpen && user ? user : null
  );
  const appHandoffPresence = useOverlayPresence(appHandoffState);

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

  // Initial catalog bootstrap (skipped when an older Android app version is blocked)
  useEffect(() => {
    if (isLegacyUpdateBlocked) return undefined;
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
  }, [isLegacyUpdateBlocked, loadSection, sectionFetchers]);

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
      const targetKey = `${window.location.pathname}${window.location.search}`;
      // Back/forward never waits for animation; restore saved scroll position if recorded
      routeAnimateRef.current = false;
      setActiveTab(next.tab);
      setSearchQuery(next.query);
      setTrailerTarget(null);
      setPersonTarget(null);
      setDetailsTarget(
        next.titleRoute ? { mediaType: next.titleRoute.mediaType, id: next.titleRoute.id } : null
      );
      const savedScroll = scrollPositionsRef.current.get(targetKey);
      if (typeof savedScroll === 'number') {
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedScroll, behavior: 'auto' });
        });
      }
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
    const currentKey = `${window.location.pathname}${window.location.search}`;
    scrollPositionsRef.current.set(currentKey, window.scrollY || 0);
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
      const currentKey = `${window.location.pathname}${window.location.search}`;
      scrollPositionsRef.current.set(currentKey, window.scrollY || 0);

      const applyRoute = () => {
        setDetailsTarget(null);
        setPersonTarget(null);
        setTrailerTarget(null);
        setAuthOpen(false);
        setAccountSecurityOpen(false);
        if (tab !== 'search') {
          setPreviousTab(tab);
        }
        setActiveTab(tab);
        const nextPath = getPathForTab(tab, tab === 'search' ? searchQuery : '');
        if (`${window.location.pathname}${window.location.search}` !== nextPath) {
          window.history.pushState(null, '', nextPath);
        }
        window.scrollTo({ top: 0, behavior: tab === 'download' ? 'auto' : 'smooth' });
      };

      const canViewTransition =
        typeof document !== 'undefined' &&
        typeof document.startViewTransition === 'function' &&
        !prefersReducedMotion();

      if (canViewTransition && tab !== activeTab) {
        routeAnimateRef.current = false;
        try {
          document.startViewTransition(applyRoute);
          return;
        } catch {
          // Instant fallback: route state always wins
        }
      }

      routeAnimateRef.current = tab !== activeTab && !prefersReducedMotion();
      applyRoute();
    },
    [activeTab, searchQuery]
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
    if (tryTriggerEasterEgg(searchQuery, { force: true })) {
      return;
    }
    setDetailsTarget(null);
    setPersonTarget(null);
    setTrailerTarget(null);
    if (activeTab !== 'search') {
      setPreviousTab(activeTab);
      setActiveTab('search');
      window.history.pushState(null, '', getPathForTab('search', searchQuery));
    }
  }, [activeTab, searchQuery, tryTriggerEasterEgg]);

  // Keep /download out of any in-app Android WebView by handing off directly to Chrome
  useEffect(() => {
    if (activeTab !== 'download') return;
    const state = getCinovaAppUpdateState();
    if (!state.isApp && typeof window?.CinovaApp?.openInBrowser !== 'function') return;
    const res = openDownloadPageInBrowser({
      downloadUrl: `${SITE_URL}/download`,
      apkUrl: `${SITE_URL}/cinova.apk`,
    });
    if (res === 'external-bridge' || res === 'external-apk' || state.isLegacy) {
      handleNavigate('home');
    }
  }, [activeTab, handleNavigate]);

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

  const renderRow = (key, title, subtitle, extraProps = {}) => (
    <MovieRow
      key={key}
      title={title}
      subtitle={subtitle}
      items={catalog[key].items}
      loading={catalog[key].loading}
      error={catalog[key].error}
      onRetry={() => loadSection(key, sectionFetchers[key])}
      {...extraProps}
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
    <div className="min-h-screen bg-black text-white flex flex-col">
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
        onOpenAccountSecurity={() => setAccountSecurityOpen(true)}
        onLogout={logout}
      />

      {isLegacyUpdateBlocked && activeTab !== 'download' ? (
        <main
          role="dialog"
          aria-modal="true"
          aria-label="App update required"
          data-testid="force-update-gate"
          className="fixed inset-x-0 bottom-0 top-16 sm:top-[70px] z-40 flex items-center justify-center px-4 py-8 bg-gradient-to-b from-[#160507] via-[#0B0B0D] to-black overflow-y-auto"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#141418]/95 border border-[#E50914]/50 p-6 sm:p-8 text-center shadow-2xl animate-modal-enter">
            <img
              src="/cinova-logo.png"
              alt="CINOVA"
              className="h-8 w-auto mx-auto mb-3 object-contain"
            />
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E50914]/15 border border-[#E50914]/45 text-[#ff8a90] text-[11px] font-bold uppercase tracking-wider mb-4">
              <Download className="w-3.5 h-3.5" />
              Update Required
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white mb-2">
              {appUpdateState.currentVersion || forcedUpdatePayload?.currentVersion
                ? `Update v${appUpdateState.currentVersion || forcedUpdatePayload?.currentVersion} → CINOVA v${LATEST_ANDROID_APP_VERSION}`
                : `Update to Latest CINOVA v${LATEST_ANDROID_APP_VERSION}`}
            </h1>
            <p className="text-sm text-[#B8B8C2] leading-relaxed mb-6">
              This older version of the CINOVA app can no longer continue. Update to the latest available version (v{LATEST_ANDROID_APP_VERSION}) to keep watching.
            </p>
            <div className="space-y-3">
              <a
                href="/download"
                onClick={(e) => {
                  e.preventDefault();
                  openDownloadPageInBrowser({
                    downloadUrl: `${SITE_URL}/download`,
                    apkUrl: `${SITE_URL}/cinova.apk`,
                    onInAppNavigate: handleNavigate,
                    onLegacyWebViewManualOpen: (targetUrl) => {
                      navigator.clipboard?.writeText?.(targetUrl).catch(() => {});
                      setManualBrowserCopied(true);
                    },
                  });
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#E50914] hover:bg-[#F40612] text-white text-sm font-bold shadow-md transition"
              >
                <Download className="w-4 h-4" />
                {manualBrowserCopied
                  ? 'Link Copied — Open Chrome & Paste'
                  : `Update to v${LATEST_ANDROID_APP_VERSION} in Chrome`}
              </a>
              <a
                href="/cinova.apk"
                download={`CINOVA-v${LATEST_ANDROID_APP_VERSION}.apk`}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-semibold transition"
              >
                Download APK Directly
              </a>
            </div>
            <p className="mt-4 text-[11px] text-[#8E8E99] break-all">
              Or open in Chrome: {SITE_URL}/download
            </p>
          </div>
        </main>
      ) : activeTab === 'search' ? (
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
            onTriggerEasterEgg={tryTriggerEasterEgg}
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
      ) : activeTab === 'download' ? (
        <Suspense
          fallback={
            <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
              <GridSkeleton />
            </main>
          }
        >
          <DownloadAppPage onNavigate={handleNavigate} />
        </Suspense>
      ) : (
        <main
          key={activeTab}
          data-route-animate={routeAnimateRef.current ? 'true' : 'false'}
          className="cinova-route-stage flex-1 pt-[68px] md:pt-0"
        >
          <MobileCategoryRail activeTab={activeTab} onNavigate={handleNavigate} />
          {allMajorFailed ? (
            <div className="pt-10 md:pt-24">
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
                activeTab={activeTab}
                genreMap={genreMap}
                loading={heroLoading}
                isSaved={isSaved}
                onToggleSave={toggleSave}
                onPlayTrailer={setTrailerTarget}
                onOpenDetails={openTitleDetails}
              />

              <div className="mt-3 sm:-mt-14 relative z-20 space-y-1 sm:space-y-3 pb-6 sm:pb-10">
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
                        headerRight={
                          <button
                            type="button"
                            onClick={() => handleNavigate('mylist')}
                            className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
                          >
                            See all →
                          </button>
                        }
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
                      title="Trending Today"
                      items={catalog.trendingAll.items}
                      loading={catalog.trendingAll.loading}
                      onOpenDetails={openTitleDetails}
                    />
                    {renderRow('trendingAll', 'Trending Now', 'Movies & Series', {
                      headerRight: (
                        <button
                          type="button"
                          onClick={() => handleNavigate('trending')}
                          className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
                        >
                          See all →
                        </button>
                      ),
                    })}
                    {renderRow(
                      popularMediaTab === 'tv' ? 'popularTv' : 'popularMovies',
                      'Popular',
                      undefined,
                      {
                        headerRight: (
                          <SegmentedTabToggle
                            value={popularMediaTab}
                            onChange={setPopularMediaTab}
                            ariaLabel="Popular media type"
                          />
                        ),
                      }
                    )}
                    <TopRatedRankedSection
                      activeMediaTab={topRatedMediaTab}
                      onMediaTabChange={setTopRatedMediaTab}
                      moviesSection={catalog.topRatedMovies}
                      tvSection={catalog.topRatedTv}
                      genreMap={genreMap}
                      onRetryMovies={() =>
                        loadSection('topRatedMovies', sectionFetchers.topRatedMovies)
                      }
                      onRetryTv={() =>
                        loadSection('topRatedTv', sectionFetchers.topRatedTv)
                      }
                      onOpenDetails={openTitleDetails}
                    />
                    {renderRow('upcomingMovies', 'Coming Soon', 'Upcoming releases', {
                      cardVariant: 'upcoming',
                      headerRight: (
                        <button
                          type="button"
                          onClick={() => handleNavigate('movies')}
                          className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
                        >
                          See all →
                        </button>
                      ),
                    })}
                    <GenreChipExplorer
                      selectedKey={selectedGenreKey}
                      onSelectKey={(nextKey) => {
                        setSelectedGenreKey(nextKey);
                        if (!requestedExtraKeysRef.current.has(nextKey) && catalog[nextKey]?.items?.length === 0) {
                          requestedExtraKeysRef.current.add(nextKey);
                          loadSection(nextKey, sectionFetchers[nextKey]).then((ok) => {
                            if (!ok) requestedExtraKeysRef.current.delete(nextKey);
                          });
                        }
                      }}
                      catalog={catalog}
                      onRetry={(key) => loadSection(key, sectionFetchers[key])}
                      sharedCardProps={sharedCardProps}
                    />
                    {renderRow('koreanDramas', 'Korean Dramas', undefined, {
                      cardVariant: 'landscape',
                      headerRight: (
                        <button
                          type="button"
                          onClick={() => handleNavigate('kdrama')}
                          className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
                        >
                          See all →
                        </button>
                      ),
                    })}
                    {renderRow('animeSeries', 'Anime', undefined, {
                      headerRight: (
                        <button
                          type="button"
                          onClick={() => handleNavigate('anime')}
                          className="text-xs sm:text-[13px] font-medium text-[#A1A1AA] hover:text-white transition cursor-pointer"
                        >
                          See all →
                        </button>
                      ),
                    })}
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

      <MobileBottomNav
        activeTab={activeTab}
        onNavigate={handleNavigate}
        myListCount={myList.length}
        hidden={
          isLegacyUpdateBlocked ||
          Boolean(detailsTarget || personTarget || trailerTarget || authOpen || accountSecurityOpen)
        }
      />

      <Suspense
        fallback={
          !isLegacyUpdateBlocked && (detailsTarget || personTarget || trailerTarget || authOpen) ? (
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
        {detailsPresence.mounted && detailsPresence.value && (
          <MovieDetailsModal
            target={detailsPresence.value}
            open={detailsPresence.open}
            phase={detailsPresence.phase}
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

        {personPresence.mounted && personPresence.value && (
          <PersonDetailsModal
            person={personPresence.value}
            open={personPresence.open}
            phase={personPresence.phase}
            onSelectTitle={(nextItem) => openTitleDetails(nextItem)}
            onClose={() => {
              setPersonTarget(null);
              if (!detailsTarget) syncPathToActiveTab();
            }}
          />
        )}

        {trailerPresence.mounted && trailerPresence.value && (
          <TrailerPlayer
            target={trailerPresence.value}
            open={trailerPresence.open}
            phase={trailerPresence.phase}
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

        {authPresence.mounted && (
          <AuthModal
            open={authPresence.open}
            phase={authPresence.phase}
            firebaseConfig={firebaseConfig}
            initialRecoveryCodes={pendingAppRecoveryCodes}
            initialIdentifier={user?.email || user?.identifier || ''}
            onLogin={login}
            onRegister={register}
            onGoogleLogin={loginWithGoogle}
            onSendPasswordReset={sendPasswordReset}
            onResetWithRecoveryCode={resetWithRecoveryCode}
            onClose={() => {
              setAuthOpen(false);
              clearPendingAppRecoveryCodes();
            }}
          />
        )}

        {appHandoffPresence.mounted && appHandoffPresence.value && (
          <AppHandoffDialog
            handoffState={appHandoffPresence.value}
            open={appHandoffPresence.open}
            phase={appHandoffPresence.phase}
            onContinue={continueChromeAppGoogleHandoff}
            onDismiss={dismissChromeAppHandoff}
          />
        )}

        {accountSecurityPresence.mounted && accountSecurityPresence.value && (
          <AccountSecurityModal
            user={accountSecurityPresence.value}
            open={accountSecurityPresence.open}
            phase={accountSecurityPresence.phase}
            firebaseConfig={firebaseConfig}
            onResendVerification={resendVerificationEmail}
            onRefreshUser={refreshAccountUser}
            onChangePassword={changePassword}
            onRegenerateRecoveryCodes={regenerateRecoveryCodes}
            onRevokeOtherSessions={revokeOtherSessions}
            onClose={() => setAccountSecurityOpen(false)}
          />
        )}
      </Suspense>

      <ToastHost toast={toast} onDismiss={dismissToast} />

      <Suspense fallback={null}>
        <EasterEggHost
          activeId={activeEasterEggId}
          onClose={() => closeEasterEgg()}
          onOpenMovie={openTitleDetails}
          onContinueRegularSearch={() => {
            setDetailsTarget(null);
            setPersonTarget(null);
            setTrailerTarget(null);
            if (activeTab !== 'search') {
              setPreviousTab(activeTab);
              setActiveTab('search');
            }
          }}
        />
      </Suspense>
    </div>
  );
}

function AppHandoffDialog({ handoffState, open, phase, onContinue, onDismiss }) {
  const dialogRef = useRef(null);
  const { dataPhase } = useOverlayLifecycle({
    open,
    phase,
    onClose: onDismiss,
    dialogRef,
  });

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label="CINOVA App Google Sign-In"
      onClick={() => {
        if (dataPhase !== 'exit') onDismiss();
      }}
    >
      <div
        ref={dialogRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 shadow-2xl p-6 text-center space-y-4 cinova-overlay-panel"
      >
        <img
          src="/cinova-logo.png"
          alt="CINOVA"
          className="h-7 w-auto mx-auto object-contain"
        />
        <h2 className="text-lg font-bold text-white">
          {handoffState.status === 'ready'
            ? 'Google Sign-In Complete'
            : 'Sign In to CINOVA App'}
        </h2>
        <p className="text-xs text-[#B3B3B3] leading-relaxed">
          {handoffState.status === 'ready'
            ? `Signed in${handoffState.email ? ` as ${handoffState.email}` : ''}. Tap below if the CINOVA app does not open automatically.`
            : handoffState.status === 'choose'
            ? `Continue with your signed-in Google account (${handoffState.email || handoffState.displayName || 'Google'}) or switch accounts.`
            : handoffState.message || 'Connecting your Google account...'}
        </p>

        {handoffState.status === 'ready' && handoffState.intentUrl && (
          <a
            href={handoffState.intentUrl}
            className="w-full inline-flex items-center justify-center py-2.5 px-4 rounded-lg bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white transition"
          >
            Open CINOVA App
          </a>
        )}

        {handoffState.status === 'choose' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onContinue({ switchAccount: false })}
              className="w-full py-2.5 px-4 rounded-lg bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white transition cursor-pointer"
            >
              Continue as {handoffState.email || 'Google User'}
            </button>
            <button
              type="button"
              onClick={() => onContinue({ switchAccount: true })}
              className="w-full py-2 px-4 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition cursor-pointer"
            >
              Use Another Google Account
            </button>
          </div>
        )}

        {(handoffState.status === 'prompt' || handoffState.status === 'error') && (
          <button
            type="button"
            onClick={() => onContinue({ switchAccount: true })}
            className="w-full py-2.5 px-4 rounded-lg bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white transition cursor-pointer"
          >
            Continue with Google
          </button>
        )}

        {(handoffState.status === 'checking' || handoffState.status === 'redirecting') && (
          <div className="flex justify-center py-2">
            <Loader2 className="w-6 h-6 text-[#E50914] animate-spin" />
          </div>
        )}

        <button
          type="button"
          onClick={onDismiss}
          className="text-xs text-[#808080] hover:text-white underline cursor-pointer"
        >
          Stay in Chrome Instead
        </button>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
