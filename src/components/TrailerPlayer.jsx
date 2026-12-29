import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  RefreshCw,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import {
  getImageUrl,
  getSeasonDetails,
  getTitleDetails,
  IMAGE_SIZES,
} from '../services/tmdbService';
import {
  classifyVidsrcMessage,
  createServerFailoverWatchdog,
  getStreamingStatus,
  resolveStreamingSources,
} from '../services/streamingService';
import { resolveNextEpisodeTarget } from '../utils/episodeProgression';
import { installPlayerAdGuard } from '../utils/adGuard';
import {
  enterLandscapeFullscreen,
  exitLandscapeFullscreen,
  getFullscreenElement,
  lockLandscapeOrientation,
  unlockOrientation,
} from '../utils/mobileFullscreen';
import EpisodeNavigatorPanel from './EpisodeNavigatorPanel';
import VideoPlayer from './VideoPlayer';
import { useOverlayLifecycle } from '../hooks/useOverlayLifecycle';

const PROGRESS_INTERVAL_MS = 20000;

export default function TrailerPlayer({
  target,
  open = true,
  phase = 'enter',
  region = 'US',
  preferences = {},
  getEpisodeProgress,
  isEpisodeWatched,
  onSaveProgress,
  onRecordWatchStart,
  onUpdatePreferences,
  onClose,
}) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [streamLoading, setStreamLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedVideoKey, setSelectedVideoKey] = useState(null);
  const [streamStatus, setStreamStatus] = useState(null);
  const [streamData, setStreamData] = useState(null);
  const [playbackMode, setPlaybackMode] = useState(
    target?.preferredMode === 'trailer' ? 'trailer' : 'stream'
  );
  const [retryTick, setRetryTick] = useState(0);
  const [selectedEmbedProvider, setSelectedEmbedProvider] = useState('');
  const [providerNotice, setProviderNotice] = useState('');
  const [adBlockedCount, setAdBlockedCount] = useState(0);
  const [audioDubs, setAudioDubs] = useState([]);
  const [activeAudioDubId, setActiveAudioDubId] = useState('');
  const [audioSwitching, setAudioSwitching] = useState(false);
  const audioSwitchAbortRef = useRef(null);

  const embedStageRef = useRef(null);
  const embedIframeRef = useRef(null);
  const dialogRef = useRef(null);
  const serverWatchdogRef = useRef(null);
  const embedFsTimerRef = useRef(null);
  const [embedFsBtnVisible, setEmbedFsBtnVisible] = useState(true);
  const [embedFullscreen, setEmbedFullscreen] = useState(false);
  const [embedPseudoFullscreen, setEmbedPseudoFullscreen] = useState(false);
  const [videoPseudoFullscreen, setVideoPseudoFullscreen] = useState(false);
  const isEmbedFullscreen = embedFullscreen || embedPseudoFullscreen || videoPseudoFullscreen;

  const [activeSeason, setActiveSeason] = useState(target?.season ?? 1);
  const [activeEpisode, setActiveEpisode] = useState(target?.episode ?? 1);
  const [episodes, setEpisodes] = useState(target?.episodes || []);

  // Episode Navigator Panel state
  const [episodesPanelOpen, setEpisodesPanelOpen] = useState(false);
  const [navSeason, setNavSeason] = useState(target?.season ?? 1);
  const [navEpisodes, setNavEpisodes] = useState(target?.episodes || []);
  const [navLoading, setNavLoading] = useState(false);
  const [navError, setNavError] = useState(null);
  const [navRetryTick, setNavRetryTick] = useState(0);

  // Automatic Next Episode progression state
  const [upNextState, setUpNextState] = useState(null); // { nextEpisode, nextSeason, seasonEpisodes, isSeasonTransition, isSeriesFinale }
  const [upNextCountdown, setUpNextCountdown] = useState(null);

  // Track last known playback timestamp for provider switches & visibility saves
  const latestPositionRef = useRef({ currentTime: 0, duration: 0 });
  const lastRemoteSyncRef = useRef(0);

  const episodeContext = useMemo(
    () =>
      target?.mediaType === 'tv'
        ? {
            season: activeSeason,
            episode: activeEpisode,
            episodeTitle:
              episodes.find((ep) => ep.episode_number === activeEpisode)?.name ||
              target?.episodeTitle ||
              '',
            stillPath:
              episodes.find((ep) => ep.episode_number === activeEpisode)?.still_path ||
              target?.stillPath ||
              null,
          }
        : {},
    [target?.mediaType, target?.episodeTitle, target?.stillPath, activeSeason, activeEpisode, episodes]
  );

  const activeSavedProgress = useMemo(
    () => (target?.id ? getEpisodeProgress?.(target, episodeContext) : null),
    [target, episodeContext, getEpisodeProgress]
  );

  const initialResumeSeconds = useMemo(() => {
    if (target?.resumeAt > 5) return Math.floor(target.resumeAt);
    if (
      activeSavedProgress &&
      !activeSavedProgress.completed &&
      activeSavedProgress.currentTime > 5
    ) {
      return Math.floor(activeSavedProgress.currentTime);
    }
    return 0;
  }, [target?.resumeAt, activeSavedProgress]);

  // Sync season/episode when target changes
  useEffect(() => {
    const initialSeason = target?.season ?? 1;
    const initialEpisode = target?.episode ?? 1;
    setActiveSeason(initialSeason);
    setActiveEpisode(initialEpisode);
    setNavSeason(initialSeason);
    setEpisodes(Array.isArray(target?.episodes) ? target.episodes : []);
    setNavEpisodes(Array.isArray(target?.episodes) ? target.episodes : []);
    setSelectedEmbedProvider('');
    setProviderNotice('');
    setAdBlockedCount(0);
    setAudioDubs([]);
    setActiveAudioDubId('');
    setAudioSwitching(false);
    audioSwitchAbortRef.current?.abort();
    audioSwitchAbortRef.current = null;
    setEmbedPseudoFullscreen(false);
    setEmbedFullscreen(false);
    setVideoPseudoFullscreen(false);
    setUpNextState(null);
    setUpNextCountdown(null);
    latestPositionRef.current = { currentTime: initialResumeSeconds, duration: 0 };
    setPlaybackMode(target?.preferredMode === 'trailer' ? 'trailer' : 'stream');
  }, [target?.id, target?.mediaType, target?.season, target?.episode, target?.preferredMode]);

  const handleOverlayEscape = useCallback(() => {
    if (episodesPanelOpen) {
      setEpisodesPanelOpen(false);
    } else if (embedPseudoFullscreen) {
      setEmbedPseudoFullscreen(false);
    } else {
      onClose();
    }
    return true;
  }, [episodesPanelOpen, embedPseudoFullscreen, onClose]);

  const { dataPhase } = useOverlayLifecycle({
    open: Boolean(target) && open,
    phase,
    onClose,
    onEscape: handleOverlayEscape,
    dialogRef,
  });

  useEffect(() => {
    const syncFullscreen = () => {
      const fsActive = Boolean(getFullscreenElement(document));
      setEmbedFullscreen(fsActive);
      if (fsActive) {
        lockLandscapeOrientation();
      } else {
        unlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
      exitLandscapeFullscreen();
    };
  }, []);

  useEffect(() => {
    if (!target || playbackMode !== 'stream') return undefined;
    return installPlayerAdGuard({
      getIframeElement: () => embedIframeRef.current,
      onBlocked: (reason) => {
        setAdBlockedCount((count) => count + 1);
        if (reason === 'top-redirect') {
          setProviderNotice('Blocked an external redirect attempt from the stream player.');
        } else if (reason === 'popup' || reason === 'popup-tab' || reason === 'popup-return') {
          setProviderNotice(
            'External embed opened a popup/new-tab ad. Close the extra tab or switch to Server 3 for cleaner playback.'
          );
        }
      },
    });
  }, [target?.id, playbackMode]);

  const scheduleHideEmbedFsBtn = useCallback(() => {
    clearTimeout(embedFsTimerRef.current);
    setEmbedFsBtnVisible(true);
    embedFsTimerRef.current = setTimeout(() => {
      setEmbedFsBtnVisible(false);
    }, 2600);
  }, []);

  const toggleEmbedFullscreen = async () => {
    const stage = embedStageRef.current;
    if (!stage) return;
    if (embedPseudoFullscreen) {
      setEmbedPseudoFullscreen(false);
      unlockOrientation();
      return;
    }
    const mode = await enterLandscapeFullscreen(stage);
    if (mode === 'pseudo') {
      setEmbedPseudoFullscreen(true);
    }
  };

  // Fetch TMDB title metadata + streaming capability
  useEffect(() => {
    if (!target) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    Promise.all([
      getTitleDetails(target.mediaType, target.id, { signal: controller.signal }),
      getStreamingStatus(controller.signal),
    ])
      .then(([titleData, status]) => {
        setDetails(titleData);
        setStreamStatus(status);
        const yt = (titleData.videos || []).filter((v) => v.site === 'YouTube' && v.key);
        const initial = titleData.officialTrailer?.key || yt[0]?.key || null;
        setSelectedVideoKey(initial);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Unable to load title playback metadata.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [target?.id, target?.mediaType]);

  // Load active season episodes for Next/Prev Episode & metadata
  useEffect(() => {
    if (!target || target.mediaType !== 'tv') return undefined;
    if (
      Array.isArray(target.episodes) &&
      target.episodes.length > 0 &&
      activeSeason === (target.season ?? 1)
    ) {
      setEpisodes(target.episodes);
      return undefined;
    }
    const controller = new AbortController();
    getSeasonDetails(target.id, activeSeason, { signal: controller.signal })
      .then((season) => {
        const list = Array.isArray(season?.episodes) ? season.episodes : [];
        setEpisodes(list);
        if (navSeason === activeSeason) {
          setNavEpisodes(list);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [target?.id, target?.mediaType, target?.season, target?.episodes, activeSeason]);

  // Load selected season episodes inside Season & Episode Navigator
  useEffect(() => {
    if (!target || target.mediaType !== 'tv' || !episodesPanelOpen) return undefined;
    if (navSeason === activeSeason && episodes.length > 0) {
      setNavEpisodes(episodes);
      setNavLoading(false);
      setNavError(null);
      return undefined;
    }

    const controller = new AbortController();
    setNavLoading(true);
    setNavError(null);

    getSeasonDetails(target.id, navSeason, { signal: controller.signal })
      .then((season) => {
        setNavEpisodes(Array.isArray(season?.episodes) ? season.episodes : []);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setNavError(err?.message || 'Unable to load episodes for this season.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setNavLoading(false);
      });

    return () => controller.abort();
  }, [target?.id, target?.mediaType, episodesPanelOpen, navSeason, activeSeason, episodes, navRetryTick]);

  // Resolve streaming sources/providers when title, episode, or resume point changes
  useEffect(() => {
    if (!target) return undefined;
    const controller = new AbortController();
    setStreamLoading(true);
    setUpNextState(null);
    setUpNextCountdown(null);

    resolveStreamingSources({
      mediaType: target.mediaType,
      id: target.id,
      season: target.mediaType === 'tv' ? activeSeason : undefined,
      episode: target.mediaType === 'tv' ? activeEpisode : undefined,
      startAt: latestPositionRef.current.currentTime || initialResumeSeconds,
      signal: controller.signal,
      forceRefresh: retryTick > 0,
    })
      .then((authorizedStream) => {
        setStreamData(authorizedStream);
        setAudioDubs(Array.isArray(authorizedStream?.dubs) ? authorizedStream.dubs : []);
        setActiveAudioDubId(authorizedStream?.subjectId || '');
        setAudioSwitching(false);
        if (target.preferredMode === 'trailer') {
          setPlaybackMode('trailer');
        } else if (authorizedStream?.authorized) {
          setPlaybackMode('stream');
        } else {
          setPlaybackMode('trailer');
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setStreamData({
            authorized: false,
            sources: [],
            subtitles: [],
            providers: [],
            error: 'Unable to retrieve stream sources.',
          });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setStreamLoading(false);
      });

    return () => {
      controller.abort();
      audioSwitchAbortRef.current?.abort();
    };
  }, [target?.id, target?.mediaType, target?.preferredMode, activeSeason, activeEpisode, retryTick]);

  const handleSelectAudioDub = useCallback(
    async (dub) => {
      if (!target?.id || !dub?.subjectId || dub.subjectId === activeAudioDubId) return;
      audioSwitchAbortRef.current?.abort();
      const controller = new AbortController();
      audioSwitchAbortRef.current = controller;
      setAudioSwitching(true);
      try {
        const nextStream = await resolveStreamingSources({
          mediaType: target.mediaType,
          id: target.id,
          season: target.mediaType === 'tv' ? activeSeason : undefined,
          episode: target.mediaType === 'tv' ? activeEpisode : undefined,
          subjectId: dub.subjectId,
          detailPath: dub.detailPath,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (nextStream?.authorized && Array.isArray(nextStream.sources) && nextStream.sources.length > 0) {
          setStreamData((prev) => ({
            ...(prev || {}),
            ...nextStream,
            dubs:
              Array.isArray(nextStream.dubs) && nextStream.dubs.length > 1
                ? nextStream.dubs
                : audioDubs,
          }));
          setActiveAudioDubId(dub.subjectId);
          setProviderNotice('');
        } else {
          setProviderNotice(`Audio track "${dub.label}" is unavailable right now.`);
        }
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setProviderNotice(`Unable to switch audio to ${dub.label}.`);
        }
      } finally {
        if (!controller.signal.aborted) setAudioSwitching(false);
      }
    },
    [target?.id, target?.mediaType, activeSeason, activeEpisode, activeAudioDubId, audioDubs]
  );

  const activeItemMeta = useMemo(
    () => ({
      ...(details || target),
      id: target?.id,
      mediaType: target?.mediaType,
      title: details?.title || target?.title || 'Untitled',
      posterPath: details?.posterPath ?? target?.posterPath ?? null,
      backdropPath: details?.backdropPath ?? target?.backdropPath ?? null,
      releaseDate: details?.releaseDate || target?.releaseDate || '',
      year: details?.year || target?.year || '',
      voteAverage: details?.voteAverage ?? target?.voteAverage ?? 0,
    }),
    [details, target]
  );

  // Record Recently Watched when streaming starts or episode changes
  useEffect(() => {
    if (!target?.id || playbackMode !== 'stream' || !streamData?.authorized) return;
    onRecordWatchStart?.(activeItemMeta, episodeContext);
  }, [
    target?.id,
    target?.mediaType,
    activeSeason,
    activeEpisode,
    playbackMode,
    streamData?.authorized,
    details?.id,
  ]);

  const youtubeVideos = useMemo(
    () => (details?.videos || []).filter((v) => v.site === 'YouTube' && v.key).slice(0, 6),
    [details]
  );

  const regionalProviders = useMemo(() => {
    if (!details?.watchProvidersByRegion) return null;
    return (
      details.watchProvidersByRegion[region] ||
      details.watchProvidersByRegion.US ||
      Object.values(details.watchProvidersByRegion)[0] ||
      null
    );
  }, [details, region]);

  const embedProviders = useMemo(() => {
    if (Array.isArray(streamData?.providers) && streamData.providers.length) {
      return streamData.providers;
    }
    return streamData?.embedUrl
      ? [{ id: 'vidsrc', name: streamData.provider || 'Server 1', url: streamData.embedUrl }]
      : [];
  }, [streamData]);

  const activeEmbedProvider =
    embedProviders.find((provider) => provider.id === selectedEmbedProvider) ||
    embedProviders[0] ||
    null;

  useEffect(() => {
    scheduleHideEmbedFsBtn();
    return () => clearTimeout(embedFsTimerRef.current);
  }, [activeEmbedProvider?.id, isEmbedFullscreen, scheduleHideEmbedFsBtn]);

  const fallbackToNextProvider = useCallback(
    (reasonText = '') => {
      if (!embedProviders.length) return false;
      const currentIdx = embedProviders.findIndex((p) => p.id === activeEmbedProvider?.id);
      const next = embedProviders[currentIdx + 1];
      if (!next) return false;
      setSelectedEmbedProvider(next.id);
      setProviderNotice(
        reasonText
          ? `${reasonText} Switched automatically to ${next.name}.`
          : `Switched automatically to ${next.name}.`
      );
      return true;
    },
    [embedProviders, activeEmbedProvider?.id]
  );

  const vidsrcServerLabel = useMemo(
    () => embedProviders.find((p) => p.id === 'vidsrc')?.name || 'Server 2',
    [embedProviders]
  );
  const vidlinkServer = useMemo(
    () => embedProviders.find((p) => p.id === 'vidlink') || null,
    [embedProviders]
  );
  const nextFailoverServer = useMemo(() => {
    const idx = embedProviders.findIndex((p) => p.id === activeEmbedProvider?.id);
    return idx >= 0 ? embedProviders[idx + 1] || null : null;
  }, [embedProviders, activeEmbedProvider?.id]);

  // Only run blind boot/playback timers on iframe embeds that explicitly declare playback telemetry
  // so HTML5 <VideoPlayer> handles its own stall/error recovery and click-to-play embeds are not evicted.
  useEffect(() => {
    const isWatchdogProvider =
      activeEmbedProvider?.mode === 'iframe' &&
      Boolean(activeEmbedProvider?.supportsPlaybackEvents);
    if (
      !target?.id ||
      playbackMode !== 'stream' ||
      !isWatchdogProvider ||
      !nextFailoverServer
    ) {
      serverWatchdogRef.current?.dispose();
      serverWatchdogRef.current = null;
      return undefined;
    }

    const watchdog = createServerFailoverWatchdog({
      serverLabel: activeEmbedProvider.name || 'Server 1',
      onFailover: (reasonText) => {
        fallbackToNextProvider(reasonText);
      },
    });
    serverWatchdogRef.current = watchdog;

    const handleWindowBlur = () => {
      if (embedIframeRef.current && document.activeElement === embedIframeRef.current) {
        watchdog.markInteraction();
      }
    };
    if (embedIframeRef.current && document.activeElement === embedIframeRef.current) {
      watchdog.markInteraction();
    }
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      watchdog.dispose();
      if (serverWatchdogRef.current === watchdog) {
        serverWatchdogRef.current = null;
      }
    };
  }, [
    target?.id,
    playbackMode,
    activeEmbedProvider?.id,
    activeEmbedProvider?.name,
    activeEmbedProvider?.url,
    nextFailoverServer,
    fallbackToNextProvider,
  ]);

  const triggerUpNextProgression = useCallback(async () => {
    if (!target || target.mediaType !== 'tv') return;
    const result = await resolveNextEpisodeTarget({
      tvId: target.id,
      currentSeason: activeSeason,
      currentEpisode: activeEpisode,
      episodes,
      seasons: details?.seasons || [],
      fetchSeason: (tvId, seasonNum) => getSeasonDetails(tvId, seasonNum),
    });
    setUpNextState(result);
    if (result.nextEpisode && preferences?.autoplayNextEpisode !== false) {
      setUpNextCountdown(10);
    } else {
      setUpNextCountdown(null);
    }
  }, [target, activeSeason, activeEpisode, episodes, details?.seasons, preferences?.autoplayNextEpisode]);

  const playResolvedEpisode = useCallback(
    (nextSeason, ep, seasonEps = null) => {
      if (!ep) return;
      if (latestPositionRef.current.currentTime >= 5) {
        onSaveProgress?.(activeItemMeta, latestPositionRef.current, episodeContext, { force: true });
      }
      setUpNextState(null);
      setUpNextCountdown(null);
      latestPositionRef.current = { currentTime: 0, duration: 0 };
      if (Array.isArray(seasonEps) && seasonEps.length > 0) {
        setEpisodes(seasonEps);
      }
      setActiveSeason(Number(nextSeason));
      setActiveEpisode(Number(ep.episode_number));
      setNavSeason(Number(nextSeason));
    },
    [activeItemMeta, episodeContext, onSaveProgress]
  );

  // Up Next countdown timer
  useEffect(() => {
    if (!upNextState?.nextEpisode || upNextCountdown === null) return undefined;
    if (upNextCountdown <= 0) {
      playResolvedEpisode(
        upNextState.nextSeason,
        upNextState.nextEpisode,
        upNextState.seasonEpisodes
      );
      return undefined;
    }
    const timer = setTimeout(() => {
      setUpNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [upNextCountdown, upNextState, playResolvedEpisode]);

  // Listen to verified cross-origin postMessage events from VidLink & VidSrc
  useEffect(() => {
    if (!target?.id || playbackMode !== 'stream') return undefined;

    const EMBED_ORIGINS = new Set([
      'https://embed.vidrift.net',
      'https://vidprime.top',
      'https://www.viduki.net',
      'https://vidfast.pro',
      'https://vidfast.vc',
      'https://vidly.pro',
      'https://vidsrc.su',
    ]);

    const handleMessage = (event) => {
      if (embedIframeRef.current?.contentWindow && event.source !== embedIframeRef.current.contentWindow) {
        return;
      }
      if (EMBED_ORIGINS.has(event.origin)) {
        const verdict = classifyVidsrcMessage(
          event.data,
          activeEmbedProvider?.name || vidsrcServerLabel
        );
        if (verdict.kind === 'fail') {
          if (!serverWatchdogRef.current?.failNow(verdict.reason)) {
            fallbackToNextProvider(verdict.reason);
          }
        } else if (verdict.kind === 'buffering') {
          serverWatchdogRef.current?.markBuffering();
        } else if (verdict.kind === 'playing') {
          serverWatchdogRef.current?.markPlaying();
          if (verdict.currentTime > 0 || verdict.duration > 0) {
            latestPositionRef.current = {
              currentTime: verdict.currentTime,
              duration: verdict.duration || latestPositionRef.current.duration,
            };
          }
        } else if (verdict.kind === 'booted') {
          serverWatchdogRef.current?.markBooted({
            triggerPlaybackCheck: Boolean(verdict.triggerPlaybackCheck),
          });
        }
        return;
      }

      if (event.origin === 'https://vidlink.pro') {
        const msg = event.data;
        if (msg?.type === 'PLAYER_EVENT' && msg.data) {
          const {
            event: action,
            currentTime = 0,
            duration = 0,
            tmdbId,
          } = msg.data;
          if (tmdbId && Number(tmdbId) !== Number(target.id)) return;

          if (Number.isFinite(currentTime) && currentTime >= 0) {
            latestPositionRef.current = {
              currentTime,
              duration: Number.isFinite(duration) ? duration : latestPositionRef.current.duration,
            };
          }

          if (action === 'pause' || action === 'seeked') {
            onSaveProgress?.(activeItemMeta, latestPositionRef.current, episodeContext, {
              force: true,
            });
          } else if (action === 'timeupdate') {
            const now = Date.now();
            if (now - lastRemoteSyncRef.current >= PROGRESS_INTERVAL_MS && currentTime >= 5) {
              lastRemoteSyncRef.current = now;
              onSaveProgress?.(activeItemMeta, latestPositionRef.current, episodeContext, {
                force: false,
              });
            }
          } else if (action === 'ended') {
            onSaveProgress?.(
              activeItemMeta,
              {
                currentTime: duration || currentTime,
                duration: duration || currentTime,
                completed: true,
              },
              episodeContext,
              { force: true }
            );
            triggerUpNextProgression();
          }
        } else if (msg?.type === 'MEDIA_DATA' && msg.data) {
          const entry = msg.data[String(target.id)];
          if (entry?.progress?.watched) {
            latestPositionRef.current = {
              currentTime: Number(entry.progress.watched || 0),
              duration: Number(entry.progress.duration || 0),
            };
          }
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [
    target?.id,
    playbackMode,
    activeItemMeta,
    episodeContext,
    activeEmbedProvider?.name,
    vidsrcServerLabel,
    onSaveProgress,
    fallbackToNextProvider,
    triggerUpNextProgression,
  ]);

  // Save latest progress on visibility change or unmount (for iframe providers that report progress)
  useEffect(() => {
    const flushIframeProgress = () => {
      if (latestPositionRef.current.currentTime >= 5) {
        onSaveProgress?.(activeItemMeta, latestPositionRef.current, episodeContext, {
          force: true,
        });
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushIframeProgress();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      flushIframeProgress();
    };
  }, [activeItemMeta, episodeContext, onSaveProgress]);

  const currentEpisodeIndex = useMemo(
    () => episodes.findIndex((ep) => ep.episode_number === activeEpisode),
    [episodes, activeEpisode]
  );

  const currentEpisodeObj =
    currentEpisodeIndex >= 0 ? episodes[currentEpisodeIndex] : null;
  const prevEpisodeObj =
    currentEpisodeIndex > 0 ? episodes[currentEpisodeIndex - 1] : null;
  const nextEpisodeObj =
    currentEpisodeIndex >= 0 && currentEpisodeIndex < episodes.length - 1
      ? episodes[currentEpisodeIndex + 1]
      : null;

  if (!target) return null;

  const activeVideo =
    youtubeVideos.find((v) => v.key === selectedVideoKey) || youtubeVideos[0] || null;
  const playerTarget = useMemo(
    () => ({
      ...activeItemMeta,
      season: target?.mediaType === 'tv' ? activeSeason : undefined,
      episode: target?.mediaType === 'tv' ? activeEpisode : undefined,
      episodeTitle: currentEpisodeObj?.name || target?.episodeTitle || '',
      stillPath: currentEpisodeObj?.still_path || target?.stillPath || null,
    }),
    [
      activeItemMeta,
      target?.mediaType,
      target?.episodeTitle,
      target?.stillPath,
      activeSeason,
      activeEpisode,
      currentEpisodeObj?.name,
      currentEpisodeObj?.still_path,
    ]
  );

  const handleVideoSaveProgress = useCallback(
    (progressData, force) =>
      onSaveProgress?.(activeItemMeta, progressData, episodeContext, { force }),
    [onSaveProgress, activeItemMeta, episodeContext]
  );

  const handleVideoWatchStart = useCallback(
    () => onRecordWatchStart?.(activeItemMeta, episodeContext),
    [onRecordWatchStart, activeItemMeta, episodeContext]
  );

  const handleSelectProvider = (providerId) => {
    setProviderNotice('');
    setAdBlockedCount(0);
    setSelectedEmbedProvider(providerId);
    onUpdatePreferences?.({ preferredProvider: providerId });
    // Re-resolve if switching to VidLink with an updated runtime position
    if (providerId === 'vidlink' && latestPositionRef.current.currentTime > 5) {
      setRetryTick((t) => t + 1);
    }
  };

  const isBusy = loading || streamLoading;
  const usesHtml5Player =
    streamData?.authorized &&
    Array.isArray(streamData?.sources) &&
    streamData.sources.length > 0 &&
    activeEmbedProvider?.id === 'stream';

  const modalNode = (
    <div
      ref={dialogRef}
      data-phase={dataPhase}
      className="fixed inset-0 z-50 bg-[#141414] flex flex-col w-full h-[100dvh] overflow-hidden cinova-overlay-fullscreen"
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label={`Player and watch options for ${target.title}`}
    >
      <div
        className={`relative w-full h-full bg-[#141414] flex flex-col flex-1 min-h-0 ${
          isEmbedFullscreen ? 'overflow-visible' : 'overflow-hidden'
        }`}
      >
        {/* Header */}
        <div className="sticky top-0 z-20 px-3 sm:px-5 py-3 sm:py-4 bg-[#080808] border-b border-white/10 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#E50914] font-bold uppercase tracking-wider">
              {target.mediaType === 'tv' ? <Tv className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
              <span>
                {streamData?.authorized && playbackMode === 'stream'
                  ? `${activeEmbedProvider?.name || streamData.provider || 'Server 1'} Playback`
                  : 'Official Trailer & Viewing Options'}
              </span>
            </div>
            <h2 className="text-base sm:text-xl font-bold text-white truncate mt-0.5">
              {details?.title || target.title}
              {target.mediaType === 'tv' && (
                <span className="text-sm font-medium text-[#B3B3B3] ml-2">
                  S{activeSeason} · E{activeEpisode}
                  {currentEpisodeObj?.name ? ` — ${currentEpisodeObj.name}` : ''}
                </span>
              )}
            </h2>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {target.mediaType === 'tv' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setNavSeason(activeSeason);
                    setEpisodesPanelOpen((v) => !v);
                  }}
                  aria-expanded={episodesPanelOpen}
                  aria-label="Toggle episodes navigator"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition cursor-pointer ${
                    episodesPanelOpen
                      ? 'bg-[#E50914] border-[#E50914] text-white'
                      : 'bg-white/10 border-white/15 hover:bg-white/20 text-white'
                  }`}
                >
                  <ListVideo className="w-3.5 h-3.5" />
                  <span>Episodes</span>
                </button>

                {(prevEpisodeObj || nextEpisodeObj) && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!prevEpisodeObj}
                      onClick={() => prevEpisodeObj && playResolvedEpisode(activeSeason, prevEpisodeObj)}
                      aria-label="Previous episode"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={!nextEpisodeObj}
                      onClick={() => nextEpisodeObj && playResolvedEpisode(activeSeason, nextEpisodeObj)}
                      aria-label="Next episode"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-[#E50914] disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <span className="hidden sm:inline">Next Ep</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </>
            )}

            {streamData?.authorized && youtubeVideos.length > 0 && (
              <div className="flex items-center rounded-lg bg-[#141414] border border-white/15 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPlaybackMode('stream')}
                  className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                    playbackMode === 'stream'
                      ? 'bg-[#E50914] text-white'
                      : 'text-[#B3B3B3] hover:text-white'
                  }`}
                >
                  Full Stream
                </button>
                <button
                  type="button"
                  onClick={() => setPlaybackMode('trailer')}
                  className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                    playbackMode === 'trailer'
                      ? 'bg-[#E50914] text-white'
                      : 'text-[#B3B3B3] hover:text-white'
                  }`}
                >
                  Trailer
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-[#E50914] text-white flex items-center justify-center transition shrink-0 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Main Content Area: Player + Optional Episode Navigator Sidebar */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto">
          <div className="flex-1 min-w-0 flex flex-col">
            {/* Stage: mount stream player immediately once streamData finishes, without waiting on TMDB trailer metadata */}
            {(usesHtml5Player || activeEmbedProvider?.url) &&
            streamData?.authorized &&
            playbackMode === 'stream' &&
            !streamLoading ? (
              <div className="bg-black">
                {embedProviders.length > 0 && (
                  <div className="flex items-center gap-2 px-3 py-2 bg-[#080808] border-y border-white/10 overflow-x-auto no-scrollbar">
                    <span className="shrink-0 text-[10px] sm:text-xs uppercase tracking-wider text-[#808080]">
                      Servers
                    </span>
                    {embedProviders.map((provider) => (
                      <button
                        key={provider.id}
                        type="button"
                        onClick={() => handleSelectProvider(provider.id)}
                        aria-pressed={activeEmbedProvider?.id === provider.id}
                        className={`shrink-0 rounded-md px-3 py-1.5 min-h-9 text-xs font-semibold transition cursor-pointer ${
                          activeEmbedProvider?.id === provider.id
                            ? 'bg-[#E50914] text-white'
                            : 'bg-white/10 text-[#B3B3B3] hover:text-white'
                        }`}
                      >
                        {provider.name}
                      </button>
                    ))}
                    {embedProviders.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const current = embedProviders.findIndex(
                            (p) => p.id === activeEmbedProvider?.id
                          );
                          const next = embedProviders[(current + 1) % embedProviders.length];
                          if (next) handleSelectProvider(next.id);
                        }}
                        className="shrink-0 ml-auto rounded-md px-3 py-1.5 min-h-9 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                      >
                        Next server
                      </button>
                    )}
                  </div>
                )}

                {providerNotice && (
                  <div className="px-3 py-2 bg-[#E50914]/15 border-b border-[#E50914]/30 flex flex-wrap items-center justify-between gap-2 text-xs text-white">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-[#E50914] shrink-0" />
                      {providerNotice}
                      {adBlockedCount > 0 && (
                        <span className="ml-1 px-1.5 py-0.5 rounded bg-black/40 border border-white/15 text-[10px] text-[#E5E5E5]">
                          Ad-Shield ({adBlockedCount})
                        </span>
                      )}
                    </span>
                    <div className="flex items-center gap-2.5 ml-auto">
                      {activeEmbedProvider?.id !== vidlinkServer?.id && vidlinkServer && (
                        <button
                          type="button"
                          onClick={() => handleSelectProvider(vidlinkServer.id)}
                          className="px-2 py-1 rounded bg-[#E50914] hover:bg-[#F40612] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Switch to {vidlinkServer.name}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setProviderNotice('')}
                        className="text-[#B3B3B3] hover:text-white text-[11px] cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                {usesHtml5Player ? (
                  <div className="relative bg-black w-full">
                    <div className={isEmbedFullscreen ? 'w-full' : 'w-full max-w-[calc((max(100dvh,540px)-11rem)*16/9)] mx-auto'}>
                    <VideoPlayer
                      target={playerTarget}
                      onBack={onClose}
                      sources={streamData.sources}
                      subtitles={streamData.subtitles}
                      audioDubs={audioDubs}
                      activeAudioDubId={activeAudioDubId}
                      audioSwitching={audioSwitching}
                      onSelectAudioDub={handleSelectAudioDub}
                      initialPosition={initialResumeSeconds}
                      posterUrl={getImageUrl(
                        currentEpisodeObj?.still_path ||
                          details?.backdropPath ||
                          target.backdropPath ||
                          details?.posterPath,
                        IMAGE_SIZES.backdropLg
                      )}
                      hasNextEpisode={Boolean(nextEpisodeObj)}
                      nextEpisodeLabel={
                        nextEpisodeObj
                          ? `S${activeSeason} E${nextEpisodeObj.episode_number}: ${nextEpisodeObj.name}`
                          : ''
                      }
                      onNextEpisode={
                        nextEpisodeObj
                          ? () => playResolvedEpisode(activeSeason, nextEpisodeObj)
                          : undefined
                      }
                      onSaveProgress={handleVideoSaveProgress}
                      onWatchStart={handleVideoWatchStart}
                      onPlaybackEnded={triggerUpNextProgression}
                      onProviderError={(msg) => fallbackToNextProvider(msg)}
                      onFallbackToTrailer={
                        youtubeVideos.length > 0 ? () => setPlaybackMode('trailer') : undefined
                      }
                      onFullscreenChange={setVideoPseudoFullscreen}
                    />
                    </div>
                    {upNextState?.nextEpisode && (
                      <div className="absolute inset-0 z-20 bg-black/88 backdrop-blur-sm flex items-center justify-center p-4">
                        <div className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 p-5 space-y-4">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-widest text-[#E50914]">
                              {upNextState.isSeasonTransition
                                ? `Next Season · S${upNextState.nextSeason}`
                                : 'Up Next'}
                            </span>
                            {upNextCountdown !== null && (
                              <span className="text-xs text-[#B3B3B3]">
                                Playing in {upNextCountdown}s
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-bold text-white">
                            S{upNextState.nextSeason} · E{upNextState.nextEpisode.episode_number}:{' '}
                            {upNextState.nextEpisode.name}
                          </p>
                          <div className="flex gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                playResolvedEpisode(
                                  upNextState.nextSeason,
                                  upNextState.nextEpisode,
                                  upNextState.seasonEpisodes
                                )
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-bold text-white cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                              Play Now
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setUpNextState(null);
                                setUpNextCountdown(null);
                              }}
                              className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="bg-black w-full">
                    <div
                      ref={embedStageRef}
                      onMouseMove={scheduleHideEmbedFsBtn}
                      onTouchStart={scheduleHideEmbedFsBtn}
                      onMouseLeave={() => {
                        clearTimeout(embedFsTimerRef.current);
                        setEmbedFsBtnVisible(false);
                      }}
                      className={`cinova-embed-stage relative w-full aspect-video bg-black ${
                        isEmbedFullscreen ? 'is-fullscreen' : 'max-w-[calc((max(100dvh,540px)-11rem)*16/9)] mx-auto'
                      }`}
                    >
                      <iframe
                        ref={embedIframeRef}
                        key={activeEmbedProvider.url}
                        src={activeEmbedProvider.url}
                        title={`${details?.title || target.title} ${
                          target.mediaType === 'tv'
                            ? `Season ${activeSeason} Episode ${activeEpisode}`
                            : ''
                        } — ${activeEmbedProvider.name}`}
                        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                        allowFullScreen
                        sandbox={activeEmbedProvider.sandbox || undefined}
                        referrerPolicy="strict-origin-when-cross-origin"
                        loading="eager"
                        onLoad={() => {
                          if (activeEmbedProvider?.mode === 'iframe') {
                            serverWatchdogRef.current?.markBooted({
                              triggerPlaybackCheck: Boolean(activeEmbedProvider?.supportsPlaybackEvents),
                            });
                          }
                        }}
                        onError={() => {
                          const msg = `${activeEmbedProvider.name} failed to load.`;
                          if (!serverWatchdogRef.current?.failNow(msg)) {
                            fallbackToNextProvider(msg);
                          }
                        }}
                        className="absolute inset-0 w-full h-full bg-black border-0"
                      />

                      {/* Up Next Overlay on genuine episode completion */}
                      {upNextState && (
                        <div className="absolute inset-0 z-20 bg-black/88 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6">
                          {upNextState.nextEpisode ? (
                            <div className="w-full max-w-md rounded-2xl bg-[#181818] border border-white/15 p-4 sm:p-5 shadow-2xl space-y-4">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold uppercase tracking-widest text-[#E50914]">
                                  {upNextState.isSeasonTransition
                                    ? `Next Season · S${upNextState.nextSeason}`
                                    : 'Up Next'}
                                </span>
                                {upNextCountdown !== null && (
                                  <span className="text-xs font-semibold text-[#B3B3B3]">
                                    Playing in {upNextCountdown}s
                                  </span>
                                )}
                              </div>
                              <div className="flex gap-3 items-center">
                                {upNextState.nextEpisode.still_path && (
                                  <img
                                    src={getImageUrl(upNextState.nextEpisode.still_path, IMAGE_SIZES.still)}
                                    alt={upNextState.nextEpisode.name}
                                    className="w-28 aspect-video rounded-lg object-cover bg-[#101010] shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-white truncate">
                                    S{upNextState.nextSeason} · E{upNextState.nextEpisode.episode_number}:{' '}
                                    {upNextState.nextEpisode.name}
                                  </p>
                                  {upNextState.nextEpisode.overview && (
                                    <p className="text-xs text-[#B3B3B3] line-clamp-2 mt-1">
                                      {upNextState.nextEpisode.overview}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    playResolvedEpisode(
                                      upNextState.nextSeason,
                                      upNextState.nextEpisode,
                                      upNextState.seasonEpisodes
                                    )
                                  }
                                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-bold text-white cursor-pointer"
                                >
                                  <Play className="w-3.5 h-3.5 fill-current" />
                                  Play Now
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUpNextState(null);
                                    setUpNextCountdown(null);
                                  }}
                                  className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="text-center max-w-sm space-y-3">
                              <p className="text-sm font-bold text-white">
                                You have reached the latest available episode.
                              </p>
                              <button
                                type="button"
                                onClick={() => setUpNextState(null)}
                                className="px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={toggleEmbedFullscreen}
                        aria-label={isEmbedFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                        className={`absolute right-3 bottom-3 z-10 rounded-lg bg-black/75 hover:bg-[#E50914] text-white p-2.5 min-w-11 min-h-11 flex items-center justify-center border border-white/20 transition-opacity duration-300 ${
                          embedFsBtnVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
                        }`}
                      >
                        {isEmbedFullscreen ? (
                          <Minimize2 className="w-5 h-5" />
                        ) : (
                          <Maximize2 className="w-5 h-5" />
                        )}
                      </button>
                    </div>

                    <div className="px-3 py-2 text-[10px] sm:text-xs text-[#808080] bg-[#080808] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {activeEmbedProvider.id === 'vidlink'
                          ? `${activeEmbedProvider.name} supports timestamp resume & progress sync.`
                          : activeEmbedProvider.id === 'vidsrc'
                          ? `${activeEmbedProvider.name} is active; automatically switches to ${vidlinkServer?.name || 'Server 3'} if playback fails to load.`
                          : `${activeEmbedProvider.name} is active; switch anytime using the server selector above.`}
                      </span>
                      {initialResumeSeconds > 5 && activeEmbedProvider.id !== 'vidlink' && vidlinkServer && (
                        <button
                          type="button"
                          onClick={() => handleSelectProvider(vidlinkServer.id)}
                          className="text-[#E50914] hover:underline font-semibold cursor-pointer"
                        >
                          Resume at {Math.floor(initialResumeSeconds / 60)}m on {vidlinkServer.name} →
                        </button>
                      )}
                    </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="bg-black w-full">
              <div className="aspect-video w-full max-w-[calc((max(100dvh,540px)-11rem)*16/9)] mx-auto relative">
                {isBusy ? (
                  <div className="w-full h-full skeleton-shimmer flex flex-col items-center justify-center gap-2.5 p-6 text-center">
                    <Loader2 className="w-9 h-9 text-[#E50914] animate-spin" />
                    <span className="text-sm font-medium text-[#E5E5E5]">
                      Connecting to {streamStatus?.provider || 'Server 1'}...
                    </span>
                  </div>
                ) : error ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                    <p className="text-sm font-semibold text-white mb-1">Unable to load video</p>
                    <p className="text-xs text-[#808080] mb-4">{error}</p>
                    <button
                      type="button"
                      onClick={() => setRetryTick((t) => t + 1)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-semibold text-white cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry
                    </button>
                  </div>
                ) : activeVideo && /^[a-zA-Z0-9_-]{6,20}$/.test(String(activeVideo.key || '')) ? (
                  <iframe
                    key={activeVideo.key}
                    src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(activeVideo.key)}?autoplay=1&rel=0&modestbranding=1`}
                    title={activeVideo.name || `${target.title} Trailer`}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                    allowFullScreen
                    className="w-full h-full border-0"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-[#0d0d0d]">
                    <Film className="w-10 h-10 text-[#808080] mb-3" />
                    <p className="text-base font-bold text-white mb-1">
                      Stream & Trailer Unavailable
                    </p>
                    <p className="text-xs sm:text-sm text-[#B3B3B3] max-w-md mb-4">
                      {streamData?.reason ||
                        'No playable stream source or official trailer is currently available for this selection.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => setRetryTick((t) => t + 1)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Stream Lookup
                    </button>
                  </div>
                )}
              </div>
              </div>
            )}

            {/* Episode Quick Switcher + Video Switcher + Watch Providers + Capability Status */}
            <div className="p-3 sm:p-6 space-y-4 sm:space-y-5 bg-[#141414] safe-bottom">
              {target.mediaType === 'tv' && episodes.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#808080]">
                      Season {activeSeason} Episodes
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setNavSeason(activeSeason);
                        setEpisodesPanelOpen(true);
                      }}
                      className="text-xs font-semibold text-[#E50914] hover:underline cursor-pointer"
                    >
                      Open All Seasons & Episodes →
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {episodes.map((ep) => {
                      const selected = ep.episode_number === activeEpisode;
                      return (
                        <button
                          key={ep.id || ep.episode_number}
                          type="button"
                          onClick={() => playResolvedEpisode(activeSeason, ep)}
                          className={`shrink-0 px-3 py-1.5 rounded-md text-xs font-medium border transition cursor-pointer ${
                            selected
                              ? 'bg-[#E50914] border-[#E50914] text-white'
                              : 'bg-[#181818] border-white/15 text-[#B3B3B3] hover:text-white hover:border-white/40'
                          }`}
                        >
                          E{ep.episode_number}: {ep.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {youtubeVideos.length > 1 && playbackMode === 'trailer' && (
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#808080] mb-2">
                    Available Videos
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {youtubeVideos.map((vid) => {
                      const selected = vid.key === activeVideo?.key;
                      return (
                        <button
                          key={vid.id || vid.key}
                          type="button"
                          onClick={() => setSelectedVideoKey(vid.key)}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium border transition cursor-pointer ${
                            selected
                              ? 'bg-[#E50914] border-[#E50914] text-white'
                              : 'bg-[#181818] border-white/15 text-[#B3B3B3] hover:text-white hover:border-white/40'
                          }`}
                        >
                          {vid.type}: {vid.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Lawful Watch Providers */}
              <div className="rounded-xl bg-[#181818] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#B3B3B3]">
                    Lawful Viewing Providers ({region})
                  </p>
                  {regionalProviders &&
                  (regionalProviders.flatrate?.length ||
                    regionalProviders.rent?.length ||
                    regionalProviders.buy?.length) ? (
                    <div className="flex flex-wrap gap-2">
                      {(
                        regionalProviders.flatrate ||
                        regionalProviders.rent ||
                        regionalProviders.buy ||
                        []
                      )
                        .slice(0, 6)
                        .map((p) => {
                          const logo = getImageUrl(p.logo_path, IMAGE_SIZES.logo);
                          return (
                            <span
                              key={p.provider_id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#141414] border border-white/10 text-xs text-white"
                            >
                              {logo && <img src={logo} alt={p.provider_name} className="w-4 h-4 rounded" />}
                              {p.provider_name}
                            </span>
                          );
                        })}
                    </div>
                  ) : (
                    <p className="text-xs text-[#808080]">
                      No streaming or rental provider listings reported for {region}.
                    </p>
                  )}
                </div>

                {regionalProviders?.link && (
                  <a
                    href={regionalProviders.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white shrink-0 transition"
                  >
                    Open Provider Links
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {/* Capability status */}
              <div className="flex items-start justify-between gap-3 text-[11px] text-[#808080]">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#46D369] shrink-0 mt-0.5" />
                  <p>
                    {streamData?.error
                      ? streamData.error
                      : streamStatus?.reason ||
                        'Server 1 is active as the primary server, with Server 2 available as the secondary server.'}
                  </p>
                </div>
                {!streamData?.authorized && !streamLoading && (
                  <button
                    type="button"
                    onClick={() => setRetryTick((t) => t + 1)}
                    className="inline-flex items-center gap-1 text-[#B3B3B3] hover:text-white shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Stream
                  </button>
                )}
              </div>
            </div>
          </div>

          {target.mediaType === 'tv' && (
            <EpisodeNavigatorPanel
              open={episodesPanelOpen}
              onClose={() => setEpisodesPanelOpen(false)}
              seasons={details?.seasons || []}
              selectedSeason={navSeason}
              onSelectSeason={(s) => setNavSeason(s)}
              episodes={navEpisodes}
              loading={navLoading}
              error={navError}
              onRetrySeason={() => setNavRetryTick((t) => t + 1)}
              activeSeason={activeSeason}
              activeEpisode={activeEpisode}
              onSelectEpisode={(s, ep) => {
                playResolvedEpisode(s, ep, navEpisodes);
              }}
              getEpisodeProgress={getEpisodeProgress}
              isEpisodeWatched={isEpisodeWatched}
              target={activeItemMeta}
            />
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
