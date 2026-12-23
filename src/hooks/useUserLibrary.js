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
  changeAccountPassword,
  createAppAuthTicket,
  deleteAccountHistoryItem,
  dismissAccountContinue,
  exchangeFirebaseToken,
  fetchAccountState,
  fetchAuthMe,
  loginAccount,
  logoutAccount,
  recordAccountHistory,
  redeemAppAuthTicket,
  regenerateAccountRecoveryCodes,
  registerAccount,
  removeAccountWatchlist,
  resetPasswordWithRecovery,
  revokeOtherAccountSessions,
  saveAccountPreferences,
  saveAccountProgress,
  syncAccountBatch,
} from '../services/accountService';
import {
  buildAppReturnIntentUrl,
  firebaseChangeUserPassword,
  firebaseConsumeRedirectResult,
  firebaseGetActiveIdToken,
  firebaseReauthenticateWithPassword,
  firebaseReloadAndGetIdToken,
  firebaseResendVerificationEmail,
  firebaseSendPasswordReset,
  firebaseSignInWithEmail,
  firebaseSignInWithGoogle,
  firebaseSignOutUser,
  firebaseSignUpWithEmail,
  getRuntimeFirebaseConfig,
  isEmbeddedAndroidWebView,
  isFirebaseAuthConfigured,
  setRuntimeFirebaseConfig,
} from '../services/firebaseClient';
import { triggerHapticConfirm } from '../utils/haptics';
import { createWatchlistSequencer, rollbackWatchlistItem } from '../utils/watchlistQueue';

const REMOTE_PROGRESS_THROTTLE_MS = 20000;

function isNetworkOrOfflineError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return !err?.status;
}

export function useUserLibrary() {
  const [user, setUser] = useState(null);
  const [firebaseConfig, setFirebaseConfig] = useState(() => getRuntimeFirebaseConfig());
  const [authLoading, setAuthLoading] = useState(true);
  const [syncStatus, setSyncStatus] = useState('idle');
  const [appHandoffState, setAppHandoffState] = useState(null);
  const [pendingAppRecoveryCodes, setPendingAppRecoveryCodes] = useState([]);

  const [myList, setMyListState] = useState(() => getMyList());
  const [likedIds, setLikedIds] = useState(() => getLikedIds());
  const [preferences, setPreferences] = useState(() => getPreferences());
  const [progressMap, setProgressMap] = useState(() => getAllPlaybackProgress());
  const [recentlyWatched, setRecentlyWatchedState] = useState(() => getRecentlyWatched());

  const lastRemoteProgressSaveRef = useRef(0);
  const watchlistSeqRef = useRef(null);
  if (!watchlistSeqRef.current) {
    watchlistSeqRef.current = createWatchlistSequencer();
  }
  const [toast, setToast] = useState(null);

  const showToast = useCallback((nextToast) => {
    if (!nextToast?.message) return;
    setToast({
      id: Date.now() + Math.random(),
      tone: 'info',
      ...nextToast,
    });
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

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

  const completeSignInSession = useCallback(
    async (res, { allowGuestMerge = false } = {}) => {
      const prevOwner = getStorageOwner();
      if (!allowGuestMerge || (prevOwner && prevOwner !== res.user.id)) {
        resetLocalAccountState();
        setUser(res.user);
        const state = await fetchAccountState();
        applyServerState(state, res.user.id);
      } else {
        setUser(res.user);
        await mergeGuestStateIntoAccount(res.user.id);
      }
      return res;
    },
    [applyServerState, mergeGuestStateIntoAccount, resetLocalAccountState]
  );

  // Bootstrap session, handle Chrome-to-APK Google auth handoff, & sync state on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const searchParams =
          typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
        const appAuthTicket = searchParams?.get('app_auth_ticket')?.trim() || '';
        const isAppGoogleLogin =
          searchParams?.get('app_google_login') === '1' && !isEmbeddedAndroidWebView();

        const me = await fetchAuthMe();
        if (!active) return;
        if (me?.firebase) {
          setRuntimeFirebaseConfig(me.firebase);
          setFirebaseConfig(getRuntimeFirebaseConfig());
        }

        // Case 1: CinovaApp WebView returning from Chrome with a single-use Google login ticket
        if (appAuthTicket) {
          try {
            const cleanUrl = `${window.location.pathname}${window.location.hash || ''}` || '/';
            window.history.replaceState(null, '', cleanUrl);
          } catch {
            // Ignore history replacement errors
          }
          const redeemed = await redeemAppAuthTicket({ ticket: appAuthTicket }).catch((err) => ({
            error: err?.message || 'Unable to finish Google Sign-In.',
          }));
          if (redeemed?.user && active) {
            await completeSignInSession(redeemed, {
              allowGuestMerge: Boolean(redeemed.isNewAccount),
            });
            if (Array.isArray(redeemed.recoveryCodes) && redeemed.recoveryCodes.length > 0) {
              setPendingAppRecoveryCodes(redeemed.recoveryCodes);
            }
            return;
          }
        }

        // Case 2: Chrome opened by CinovaApp (?app_google_login=1) to run Google OAuth & bounce back
        if (isAppGoogleLogin && me?.firebase && isFirebaseAuthConfigured(getRuntimeFirebaseConfig())) {
          setAppHandoffState({ status: 'checking', message: 'Connecting to Google Sign-In...' });
          const redirectCred = await firebaseConsumeRedirectResult().catch(() => null);
          const activeCred = redirectCred?.idToken
            ? redirectCred
            : await firebaseGetActiveIdToken().catch(() => null);

          if (redirectCred?.idToken && active) {
            try {
              const ticketRes = await createAppAuthTicket({
                idToken: redirectCred.idToken,
                displayName: redirectCred.displayName,
              });
              const intentUrl = buildAppReturnIntentUrl(ticketRes.ticket);
              setAppHandoffState({
                status: 'ready',
                intentUrl,
                email: redirectCred.email || '',
              });
              try {
                window.sessionStorage.removeItem('cinova_app_oauth_started');
              } catch {
                // Ignore storage error
              }
              window.location.href = intentUrl;
              return;
            } catch (err) {
              if (active) {
                setAppHandoffState({
                  status: 'error',
                  message: err?.message || 'Unable to generate sign-in link for CINOVA App.',
                });
              }
              return;
            }
          }

          let alreadyAttempted = false;
          try {
            alreadyAttempted = window.sessionStorage.getItem('cinova_app_oauth_started') === '1';
          } catch {
            alreadyAttempted = false;
          }

          if (activeCred?.idToken && active) {
            setAppHandoffState({
              status: 'choose',
              email: activeCred.email || '',
              displayName: activeCred.displayName || '',
              idToken: activeCred.idToken,
            });
            return;
          }

          if (!alreadyAttempted) {
            try {
              window.sessionStorage.setItem('cinova_app_oauth_started', '1');
            } catch {
              // Ignore storage error
            }
            setAppHandoffState({ status: 'redirecting', message: 'Opening Google Sign-In...' });
            await firebaseSignInWithGoogle({ preferRedirect: true }).catch((err) => {
              if (active) {
                setAppHandoffState({
                  status: 'error',
                  message: err?.message || 'Unable to start Google Sign-In.',
                });
              }
            });
            return;
          }

          setAppHandoffState({
            status: 'prompt',
            message: 'Tap below to sign in with Google and return to CINOVA.',
          });
          return;
        }

        if (me?.firebase) {
          const redirectCred = await firebaseConsumeRedirectResult().catch(() => null);
          if (redirectCred?.idToken && active) {
            const fbSession = await exchangeFirebaseToken({
              idToken: redirectCred.idToken,
              displayName: redirectCred.displayName,
            }).catch(() => null);
            if (fbSession?.user && active) {
              await completeSignInSession(fbSession, {
                allowGuestMerge: Boolean(fbSession.isNewAccount),
              });
              return;
            }
          }
        }

        const cachedOwner = getStorageOwner();
        if (me?.authenticated && me.user) {
          if (cachedOwner && cachedOwner !== me.user.id) {
            resetLocalAccountState();
          }
          let resolvedUser = me.user;
          // Auto-hydrate Google profile photo for existing sessions created prior to avatar support
          if (!resolvedUser.avatarUrl && resolvedUser.authProvider === 'firebase' && me?.firebase) {
            const activeCred = await firebaseGetActiveIdToken().catch(() => null);
            if (activeCred?.idToken && activeCred?.photoURL) {
              const refreshed = await exchangeFirebaseToken({ idToken: activeCred.idToken }).catch(
                () => null
              );
              if (refreshed?.user) {
                resolvedUser = refreshed.user;
              } else {
                resolvedUser = { ...resolvedUser, avatarUrl: activeCred.photoURL };
              }
            }
          }
          if (!active) return;
          setUser(resolvedUser);
          await flushPendingSync(resolvedUser.id);
          const state = await fetchAccountState();
          if (active) {
            applyServerState(state, resolvedUser.id);
            if (state?.user?.avatarUrl || resolvedUser.avatarUrl) {
              setUser((prev) =>
                prev
                  ? {
                      ...prev,
                      ...(state?.user || {}),
                      avatarUrl: state?.user?.avatarUrl || resolvedUser.avatarUrl || null,
                    }
                  : resolvedUser
              );
            }
          }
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
  }, [applyServerState, completeSignInSession, flushPendingSync, resetLocalAccountState]);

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
      const key = itemKey(item);
      const wasSaved = myListKeys.has(key);
      const seq = watchlistSeqRef.current.next(key);
      const nextLocal = toggleMyList(item);
      setMyListState(nextLocal);

      if (!user) {
        triggerHapticConfirm();
        showToast({
          tone: 'success',
          message: wasSaved ? `Removed "${item.title}" from My List` : `Added "${item.title}" to My List`,
        });
        return;
      }

      try {
        const res = wasSaved
          ? await removeAccountWatchlist(item)
          : await addAccountWatchlist(item);
        if (!watchlistSeqRef.current.isLatest(key, seq)) return;
        if (Array.isArray(res?.items)) {
          setMyListState(setMyList(res.items));
        }
        triggerHapticConfirm();
        showToast({
          tone: 'success',
          message: wasSaved ? `Removed "${item.title}" from My List` : `Added "${item.title}" to My List`,
        });
      } catch (err) {
        if (!watchlistSeqRef.current.isLatest(key, seq)) return;
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync(
            wasSaved ? { watchlistRemove: item } : { watchlistAdd: item }
          );
          setSyncStatus('offline');
          showToast({
            tone: 'offline',
            message: 'Offline — watchlist change queued to sync',
          });
          return;
        }
        // Server rejected mutation: roll back optimistic state & offer Retry
        const rolledBack = rollbackWatchlistItem(getMyList(), item, wasSaved, itemKey);
        setMyListState(setMyList(rolledBack));
        showToast({
          tone: 'error',
          sticky: true,
          message: err?.message || `Couldn't update "${item.title}" in My List.`,
          onRetry: () => onToggleSave(item),
        });
      }
    },
    [myListKeys, user, showToast]
  );

  const onRemoveSaved = useCallback(
    async (item) => {
      if (!item?.id) return;
      const key = itemKey(item);
      const wasSaved = myListKeys.has(key);
      const seq = watchlistSeqRef.current.next(key);
      setMyListState(removeFromMyList(item));
      if (!user) {
        triggerHapticConfirm();
        showToast({
          tone: 'success',
          message: `Removed "${item.title}" from My List`,
        });
        return;
      }
      try {
        const res = await removeAccountWatchlist(item);
        if (!watchlistSeqRef.current.isLatest(key, seq)) return;
        if (Array.isArray(res?.items)) {
          setMyListState(setMyList(res.items));
        }
        triggerHapticConfirm();
        showToast({
          tone: 'success',
          message: `Removed "${item.title}" from My List`,
        });
      } catch (err) {
        if (!watchlistSeqRef.current.isLatest(key, seq)) return;
        if (isNetworkOrOfflineError(err)) {
          enqueuePendingSync({ watchlistRemove: item });
          setSyncStatus('offline');
          showToast({
            tone: 'offline',
            message: 'Offline — removal queued to sync',
          });
          return;
        }
        const rolledBack = rollbackWatchlistItem(getMyList(), item, wasSaved, itemKey);
        setMyListState(setMyList(rolledBack));
        showToast({
          tone: 'error',
          sticky: true,
          message: err?.message || `Couldn't remove "${item.title}" from My List.`,
          onRetry: () => onRemoveSaved(item),
        });
      }
    },
    [myListKeys, user, showToast]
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

  const login = useCallback(
    async (credentials) => {
      const identifier = String(credentials?.identifier || '').trim();
      const password = String(credentials?.password || '');
      const canTryFirebase = isFirebaseAuthConfigured(firebaseConfig) && identifier.includes('@');
      if (canTryFirebase) {
        try {
          const fb = await firebaseSignInWithEmail({ email: identifier, password });
          const res = await exchangeFirebaseToken({ idToken: fb.idToken });
          await completeSignInSession(res, { allowGuestMerge: false });
          return { ...res, verificationPending: !fb.emailVerified };
        } catch (err) {
          // Fall back to D1 login for legacy/offline-recovered passwords
          const fallbackCodes = new Set([
            'auth/invalid-credential',
            'auth/user-not-found',
            'auth/wrong-password',
          ]);
          if (!fallbackCodes.has(err?.code)) {
            throw err;
          }
        }
      }
      const res = await loginAccount({ identifier, password });
      await completeSignInSession(res, { allowGuestMerge: false });
      return res;
    },
    [completeSignInSession, firebaseConfig]
  );

  const register = useCallback(
    async (payload) => {
      const identifier = String(payload?.identifier || '').trim();
      const password = String(payload?.password || '');
      const displayName = String(payload?.displayName || '').trim();
      if (isFirebaseAuthConfigured(firebaseConfig) && identifier.includes('@')) {
        const fb = await firebaseSignUpWithEmail({
          email: identifier,
          password,
          displayName,
        });
        const res = await exchangeFirebaseToken({ idToken: fb.idToken, displayName });
        await completeSignInSession(res, { allowGuestMerge: true });
        return {
          ...res,
          verificationSent: fb.verificationSent,
        };
      }
      const res = await registerAccount(payload);
      await completeSignInSession(res, { allowGuestMerge: true });
      return res;
    },
    [completeSignInSession, firebaseConfig]
  );

  const loginWithGoogle = useCallback(
    async ({ preferRedirect = false } = {}) => {
      const fb = await firebaseSignInWithGoogle({ preferRedirect });
      if (fb?.redirected) {
        return { redirected: true };
      }
      const res = await exchangeFirebaseToken({
        idToken: fb.idToken,
        displayName: fb.displayName,
      });
      await completeSignInSession(res, { allowGuestMerge: Boolean(res?.isNewAccount) });
      return res;
    },
    [completeSignInSession]
  );

  const sendPasswordReset = useCallback(
    async (email) => {
      if (!isFirebaseAuthConfigured(firebaseConfig)) {
        throw new Error('Email password reset is unavailable until Firebase Auth is configured. Use a Backup Recovery Code below.');
      }
      return firebaseSendPasswordReset(email);
    },
    [firebaseConfig]
  );

  const resetWithRecoveryCode = useCallback(
    async ({ identifier, recoveryCode, newPassword }) => {
      const res = await resetPasswordWithRecovery({ identifier, recoveryCode, newPassword });
      await completeSignInSession(res, { allowGuestMerge: false });
      return res;
    },
    [completeSignInSession]
  );

  const refreshAccountUser = useCallback(async () => {
    if (isFirebaseAuthConfigured(firebaseConfig)) {
      const idToken = await firebaseReloadAndGetIdToken().catch(() => null);
      if (idToken) {
        const res = await exchangeFirebaseToken({ idToken });
        if (res?.user) {
          setUser(res.user);
          return res.user;
        }
      }
    }
    const me = await fetchAuthMe();
    if (me?.authenticated && me.user) {
      setUser(me.user);
      return me.user;
    }
    return null;
  }, [firebaseConfig]);

  const resendVerificationEmail = useCallback(async () => {
    return firebaseResendVerificationEmail();
  }, []);

  const changePassword = useCallback(
    async ({ currentPassword, newPassword }) => {
      if (user?.authProvider === 'firebase' && isFirebaseAuthConfigured(firebaseConfig)) {
        const idToken = await firebaseChangeUserPassword({ currentPassword, newPassword });
        await exchangeFirebaseToken({ idToken });
        await revokeOtherAccountSessions();
        return refreshAccountUser();
      }
      const res = await changeAccountPassword({ currentPassword, newPassword });
      if (res?.user) setUser(res.user);
      return res?.user || null;
    },
    [firebaseConfig, refreshAccountUser, user?.authProvider]
  );

  const regenerateRecoveryCodes = useCallback(
    async ({ currentPassword = '' } = {}) => {
      let idToken = '';
      if (user?.authProvider === 'firebase' && isFirebaseAuthConfigured(firebaseConfig)) {
        if (currentPassword) {
          idToken = (await firebaseReauthenticateWithPassword(currentPassword)) || '';
        } else {
          idToken = (await firebaseReloadAndGetIdToken().catch(() => '')) || '';
        }
      }
      const res = await regenerateAccountRecoveryCodes({ idToken, currentPassword });
      if (typeof res?.recoveryCodesRemaining === 'number') {
        setUser((prev) =>
          prev ? { ...prev, recoveryCodesRemaining: res.recoveryCodesRemaining } : prev
        );
      }
      return res?.recoveryCodes || [];
    },
    [firebaseConfig, user?.authProvider]
  );

  const continueChromeAppGoogleHandoff = useCallback(async ({ switchAccount = false } = {}) => {
    if (!switchAccount && appHandoffState?.idToken) {
      setAppHandoffState({ status: 'checking', message: 'Preparing return link to CINOVA App...' });
      try {
        const ticketRes = await createAppAuthTicket({
          idToken: appHandoffState.idToken,
          displayName: appHandoffState.displayName || '',
        });
        const intentUrl = buildAppReturnIntentUrl(ticketRes.ticket);
        setAppHandoffState({
          status: 'ready',
          intentUrl,
          email: appHandoffState.email || '',
        });
        window.location.href = intentUrl;
        return;
      } catch (err) {
        setAppHandoffState({
          status: 'error',
          message: err?.message || 'Unable to mint sign-in ticket.',
        });
        return;
      }
    }

    setAppHandoffState({ status: 'redirecting', message: 'Opening Google Account Picker...' });
    await firebaseSignInWithGoogle({ preferRedirect: true }).catch((err) => {
      setAppHandoffState({
        status: 'error',
        message: err?.message || 'Unable to start Google Sign-In.',
      });
    });
  }, [appHandoffState]);

  const dismissChromeAppHandoff = useCallback(() => {
    setAppHandoffState(null);
    try {
      window.sessionStorage.removeItem('cinova_app_oauth_started');
      const cleanUrl = `${window.location.pathname}${window.location.hash || ''}` || '/';
      window.history.replaceState(null, '', cleanUrl);
    } catch {
      // Ignore navigation cleanup error
    }
  }, []);

  const clearPendingAppRecoveryCodes = useCallback(() => {
    setPendingAppRecoveryCodes([]);
  }, []);

  const revokeOtherSessions = useCallback(async () => {
    return revokeOtherAccountSessions();
  }, []);

  const logout = useCallback(async () => {
    await Promise.allSettled([logoutAccount(), firebaseSignOutUser()]);
    setUser(null);
    resetLocalAccountState();
  }, [resetLocalAccountState]);

  return {
    user,
    firebaseConfig,
    authLoading,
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
    toast,
    showToast,
    dismissToast,
  };
}
