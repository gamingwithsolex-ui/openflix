import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearPendingSync,
  clearUserLibraryStorage,
  dismissFromContinueWatching,
  enqueuePendingSync,
  getAllPlaybackProgress,
  getContinueWatchingItems,
  getLikedIds,
  getMyList,
  getPendingSync,
  getPreferences,
  getRecentlyWatched,
  getStorageOwner,
  itemKey,
  progressKey,
  recordRecentlyWatched,
  removeFromMyList,
  removeRecentlyWatchedItem,
  savePlaybackProgress,
  savePreferences,
  setAllPlaybackProgress,
  setMyList,
  setRecentlyWatched,
  setStorageOwner,
  toggleLikedId,
  toggleMyList,
} from '../services/storageService';
import {
  addAccountWatchlist,
  deleteAccountHistoryItem,
  dismissAccountContinue,
  fetchAccountState,
  fetchAuthMe,
  loginAccount,
  logoutAccount,
  recordAccountHistory,
  registerAccount,
  removeAccountWatchlist,
  saveAccountPreferences,
  saveAccountProgress,
  syncAccountBatch,
} from '../services/accountService';

const REMOTE_PROGRESS_THROTTLE_MS = 20000;

function isNetworkOrOfflineError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return !err?.status;
}

export function useUserLibrary() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('idle');

  const [myList, setMyListState] = useState(() => getMyList());
  const [likedIds, setLikedIds] = useState(() => getLikedIds());
  const [preferences, setPreferences] = useState(() => getPreferences());
  const [progressMap, setProgressMap] = useState(() => getAllPlaybackProgress());
  const [recentlyWatched, setRecentlyWatchedState] = useState(() => getRecentlyWatched());

  const lastRemoteProgressSaveRef = useRef(0);

  const resetLocalAccountState = useCallback(() => {
    const empty = clearUserLibraryStorage();
    setMyListState(empty.myList);
    setLikedIds(empty.likedIds);
    setProgressMap(empty.progressMap);
    setRecentlyWatchedState(empty.recentlyWatched);
    setPreferences(empty.preferences);
  }, []);

  const applyServerState = useCallback((state, ownerUserId = null) => {
    if (!state) return;
    if (ownerUserId) {
      setStorageOwner(ownerUserId);
    }
    if (Array.isArray(state.watchlist)) {
      setMyListState(setMyList(state.watchlist));
    }
    if (state.progressMap && typeof state.progressMap === 'object') {
      setProgressMap(setAllPlaybackProgress(state.progressMap));
    }
    if (Array.isArray(state.recentlyWatched)) {
      setRecentlyWatchedState(setRecentlyWatched(state.recentlyWatched));
    }
    if (state.preferences) {
      setPreferences(savePreferences(state.preferences));
    }
  }, []);

  const flushPendingSync = useCallback(async (ownerUserId = null) => {
    const cachedOwner = getStorageOwner();
    if (ownerUserId && cachedOwner && cachedOwner !== ownerUserId) {
      resetLocalAccountState();
      return;
    }

    const pending = getPendingSync();
    const hasPending =
      pending.watchlistAdds.length > 0 ||
      pending.watchlistRemoves.length > 0 ||
      pending.progress.length > 0 ||
      pending.history.length > 0 ||
      Boolean(pending.preferences);

    if (!hasPending) return;
    setSyncStatus('syncing');
    try {
      for (const rem of pending.watchlistRemoves) {
        await removeAccountWatchlist(rem).catch(() => {});
      }
      const nextState = await syncAccountBatch({
        watchlist: pending.watchlistAdds,
        progress: pending.progress,
        history: pending.history,
        preferences: pending.preferences,
      });
      clearPendingSync();
      applyServerState(nextState, ownerUserId || nextState?.user?.id || null);
      setSyncStatus('idle');
    } catch (err) {
      setSyncStatus(isNetworkOrOfflineError(err) ? 'offline' : 'error');
    }
  }, [applyServerState, resetLocalAccountState]);

  // Bootstrap session & account state on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const me = await fetchAuthMe();
        if (!active) return;
        const cachedOwner = getStorageOwner();
        if (me?.authenticated && me.user) {
          if (cachedOwner && cachedOwner !== me.user.id) {
            resetLocalAccountState();
          }
          setUser(me.user);
          await flushPendingSync(me.user.id);
          const state = await fetchAccountState();
          if (active) applyServerState(state, me.user.id);
        } else if (cachedOwner) {
          // Clear previously signed-in account data so anonymous/next users never see it
          resetLocalAccountState();
        }
      } catch {
        // Stay gracefully in local/offline mode if server is unreachable
      } finally {
        if (active) setAuthLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [applyServerState, flushPendingSync, resetLocalAccountState]);

  // Automatically flush queued offline updates when connectivity returns
  useEffect(() => {
    const handleOnline = () => {
      if (user) {
        flushPendingSync(user.id);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [user, flushPendingSync]);

  const continueWatching = useMemo(
    () => getContinueWatchingItems(progressMap),
    [progressMap]
  );

  const myListKeys = useMemo(() => new Set(myList.map(itemKey)), [myList]);
  const likedSet = useMemo(() => new Set(likedIds), [likedIds]);

  const isSaved = useCallback(
    (item) => (item?.id ? myListKeys.has(itemKey(item)) : false),
    [myListKeys]
  );

  const isLiked = useCallback(
    (item) => (item?.id ? likedSet.has(itemKey(item)) : false),
    [likedSet]
  );

  const getEpisodeProgress = useCallback(
    (item, options = {}) => {
      if (!item?.id) return null;
      return progressMap[progressKey(item, options)] || null;
    },
    [progressMap]
  );

  const isEpisodeWatched = useCallback(
    (item, options = {}) => {
      const entry = getEpisodeProgress(item, options);
      if (!entry) return false;
      if (entry.completed) return true;
      return entry.duration > 60 && entry.currentTime / entry.duration >= 0.92;
    },
    [getEpisodeProgress]
  );

  const onToggleSave = useCallback(
    async (item) => {
      if (!item?.id) return;
      const wasSaved = myListKeys.has(itemKey(item));
      const nextLocal = toggleMyList(item);
      setMyListState(nextLocal);

      if (!user) return;
      try {
        const res = wasSaved
          ? await removeAccountWatchlist(item)
          : await addAccountWatchlist(item);
        if (Array.isArray(res?.items)) {
          setMyListState(setMyList(res.items));
        }
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync(
            wasSaved ? { watchlistRemove: item } : { watchlistAdd: item }
          );
          setSyncStatus('offline');
        }
      }
    },
    [myListKeys, user]
  );

  const onRemoveSaved = useCallback(
    async (item) => {
      if (!item?.id) return;
      setMyListState(removeFromMyList(item));
      if (!user) return;
      try {
        const res = await removeAccountWatchlist(item);
        if (Array.isArray(res?.items)) {
          setMyListState(setMyList(res.items));
        }
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync({ watchlistRemove: item });
          setSyncStatus('offline');
        }
      }
    },
    [user]
  );

  const onToggleLike = useCallback((item) => {
    setLikedIds(toggleLikedId(item));
  }, []);

  const onUpdatePreferences = useCallback(
    async (partial) => {
      const next = savePreferences(partial);
      setPreferences(next);
      if (!user) return;
      try {
        const res = await saveAccountPreferences(next);
        if (res?.preferences) {
          setPreferences(savePreferences(res.preferences));
        }
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync({ preferences: next });
          setSyncStatus('offline');
        }
      }
    },
    [user]
  );

  const saveProgress = useCallback(
    async (item, progressData = {}, options = {}, { force = false } = {}) => {
      if (!item?.id) return null;
      const saved = savePlaybackProgress(item, progressData, options);
      if (!saved) return null;
      setProgressMap(getAllPlaybackProgress());

      if (!user) return saved;
      const now = Date.now();
      if (!force && now - lastRemoteProgressSaveRef.current < REMOTE_PROGRESS_THROTTLE_MS) {
        return saved;
      }
      lastRemoteProgressSaveRef.current = now;

      try {
        await saveAccountProgress(saved);
        setSyncStatus('idle');
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync({ progress: saved });
          setSyncStatus('offline');
        }
      }
      return saved;
    },
    [user]
  );

  const dismissContinue = useCallback(
    async (item, options = {}) => {
      if (!item?.id) return;
      const nextMap = dismissFromContinueWatching(item, options);
      setProgressMap(nextMap);

      if (!user) return;
      try {
        await dismissAccountContinue({ ...item, ...options });
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          setSyncStatus('offline');
        }
      }
    },
    [user]
  );

  const recordWatchStart = useCallback(
    async (item, options = {}) => {
      if (!item?.id) return;
      const nextList = recordRecentlyWatched(item, options);
      setRecentlyWatchedState(nextList);

      if (!user) return;
      const payload = {
        ...item,
        season: item.mediaType === 'tv' ? Number(options.season ?? item.season ?? 1) : undefined,
        episode: item.mediaType === 'tv' ? Number(options.episode ?? item.episode ?? 1) : undefined,
        episodeTitle: options.episodeTitle || item.episodeTitle || '',
        stillPath: options.stillPath || item.stillPath || null,
        lastWatchedAt: Date.now(),
      };
      try {
        const res = await recordAccountHistory(payload);
        if (Array.isArray(res?.items)) {
          setRecentlyWatchedState(setRecentlyWatched(res.items));
        }
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync({ history: payload });
          setSyncStatus('offline');
        }
      }
    },
    [user]
  );

  const removeHistoryItem = useCallback(
    async (entry) => {
      if (!entry?.id) return;
      setRecentlyWatchedState(removeRecentlyWatchedItem(entry));
      if (!user) return;
      try {
        await deleteAccountHistoryItem(entry);
      } catch (err) {
        if (isNetworkOrOfflineError(err)) {
          setSyncStatus('offline');
        }
      }
    },
    [user]
  );

  const mergeGuestStateIntoAccount = useCallback(async (userId) => {
    const guestWatchlist = getMyList();
    const guestProgress = Object.values(getAllPlaybackProgress());
    const guestHistory = getRecentlyWatched();
    const guestPrefs = getPreferences();

    const synced = await syncAccountBatch({
      watchlist: guestWatchlist,
      progress: guestProgress,
      history: guestHistory,
      preferences: guestPrefs,
    });
    clearPendingSync();
    applyServerState(synced, userId);
  }, [applyServerState]);

  const login = useCallback(
    async (credentials) => {
      const res = await loginAccount(credentials);
      // Never push local browser history into an existing account on sign-in;
      // always replace local cache strictly with this account's D1 state.
      resetLocalAccountState();
      setUser(res.user);
      const state = await fetchAccountState();
      applyServerState(state, res.user.id);
      return res.user;
    },
    [applyServerState, resetLocalAccountState]
  );

  const register = useCallback(
    async (payload) => {
      const prevOwner = getStorageOwner();
      const res = await registerAccount(payload);
      setUser(res.user);
      if (prevOwner && prevOwner !== res.user.id) {
        resetLocalAccountState();
        const state = await fetchAccountState();
        applyServerState(state, res.user.id);
      } else {
        await mergeGuestStateIntoAccount(res.user.id);
      }
      return res.user;
    },
    [applyServerState, mergeGuestStateIntoAccount, resetLocalAccountState]
  );

  const logout = useCallback(async () => {
    await logoutAccount().catch(() => {});
    setUser(null);
    resetLocalAccountState();
  }, [resetLocalAccountState]);

  return {
    user,
    authLoading,
    syncStatus,
    login,
    register,
    logout,
    myList,
    likedIds,
    preferences,
    continueWatching,
    recentlyWatched,
    progressMap,
    isSaved,
    isLiked,
    getEpisodeProgress,
    isEpisodeWatched,
    toggleSave: onToggleSave,
    removeSaved: onRemoveSaved,
    toggleLike: onToggleLike,
    updatePreferences: onUpdatePreferences,
    saveProgress,
    dismissContinue,
    recordWatchStart,
    removeHistoryItem,
  };
}
