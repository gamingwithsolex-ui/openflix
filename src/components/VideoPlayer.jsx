import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward,
  Sliders,
  Subtitles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  clearPlaybackProgress,
  getPlaybackProgress,
  savePlaybackProgress,
} from '../services/storageService';
import {
  enterLandscapeFullscreen,
  getFullscreenElement,
  lockLandscapeOrientation,
  unlockOrientation,
} from '../utils/mobileFullscreen';
import { MOTION_DELAYS_MS } from '../../shared/motionTokens.mjs';
import {
  computeSeekTimeFromPointer,
  resolvePlayerOverlayState,
  resolveVideoFitClass,
  shouldHidePlayerControls,
  supportsProgrammaticVolume,
  VIDEO_FIT_MODES,
} from '../utils/playerPresentation';

function isHlsSource(source) {
  if (!source) return false;
  const type = (source.type || '').toLowerCase();
  const url = (source.url || '').toLowerCase();
  return type.includes('mpegurl') || url.includes('.m3u8');
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const BUFFER_STALL_STEPDOWN_MS = 8000;
const BUFFER_STALL_FAILOVER_MS = 20000;

export function pickPreferredSourceIndex(sources = []) {
  if (!Array.isArray(sources) || sources.length <= 1) return 0;
  const idx720 = sources.findIndex((s) => /\b720p\b/i.test(String(s?.label || '')));
  if (idx720 >= 0) return idx720;
  const idx1080 = sources.findIndex((s) => /\b1080p\b/i.test(String(s?.label || '')));
  if (idx1080 >= 0) return idx1080;
  const idx480 = sources.findIndex((s) => /\b480p\b/i.test(String(s?.label || '')));
  if (idx480 >= 0) return idx480;
  const idxNon4k = sources.findIndex((s) => !/\b2160p|4k\b/i.test(String(s?.label || '')));
  return idxNon4k >= 0 ? idxNon4k : 0;
}

export default function VideoPlayer({
  target,
  sources = [],
  subtitles = [],
  audioDubs = [],
  activeAudioDubId = '',
  audioSwitching = false,
  onSelectAudioDub,
  posterUrl = null,
  initialPosition = 0,
  hasNextEpisode = false,
  nextEpisodeLabel = '',
  onNextEpisode,
  onSaveProgress,
  onWatchStart,
  onPlaybackEnded,
  onProviderError,
  onFallbackToTrailer,
  onFullscreenChange,
  onBack,
}) {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const seekBarRef = useRef(null);
  const lastSavedRef = useRef(0);
  const watchRecordedRef = useRef(false);
  const hideTimerRef = useRef(null);
  const bufferingTimerRef = useRef(null);
  const seekingTimerRef = useRef(null);
  const flashTimerRef = useRef(null);
  const persistProgressRef = useRef(null);
  const pendingSeekRef = useRef(0);
  const pendingResumePlayRef = useRef(false);
  const lastPointerRef = useRef({ x: -1, y: -1 });
  const pointerTypeRef = useRef('mouse');
  const wasControlsHiddenOnDownRef = useRef(false);
  const controlsInteractingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const prevTargetKeyRef = useRef('');

  const canControlVolume = useMemo(() => supportsProgrammaticVolume(), []);

  const [selectedIndex, setSelectedIndex] = useState(() => pickPreferredSourceIndex(sources));
  const [qualityNotice, setQualityNotice] = useState('');
  const [selectedSubtitle, setSelectedSubtitle] = useState(
    subtitles.length > 0 ? subtitles[0].lang : 'off'
  );
  const [audioTracks, setAudioTracks] = useState([]);
  const [activeAudioId, setActiveAudioId] = useState('');
  const [hlsLevels, setHlsLevels] = useState([]);
  const [activeHlsLevel, setActiveHlsLevel] = useState(-1);

  const [loading, setLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isEnded, setIsEnded] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [videoFitMode, setVideoFitMode] = useState('best-fit');
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hasCanPlay, setHasCanPlay] = useState(false);
  const [showBufferingSpinner, setShowBufferingSpinner] = useState(false);
  const [showSeekingSpinner, setShowSeekingSpinner] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const [hoverSeek, setHoverSeek] = useState({ visible: false, time: 0, pct: 0 });
  const [playPauseFlash, setPlayPauseFlash] = useState(null);

  const [errorMsg, setErrorMsg] = useState(null);
  const [unsupportedFormat, setUnsupportedFormat] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [resumedFrom, setResumedFrom] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  const effectiveFullscreen = isFullscreen || pseudoFullscreen;

  const episodeContext = useMemo(
    () => ({ season: target?.season, episode: target?.episode }),
    [target?.season, target?.episode]
  );

  // Reset state on title/episode change; preserve playback position when switching audio dub sources
  useEffect(() => {
    const targetKey = `${target?.id || ''}:${target?.season ?? ''}:${target?.episode ?? ''}`;
    const isNewTarget = prevTargetKeyRef.current !== targetKey;
    prevTargetKeyRef.current = targetKey;

    if (isNewTarget) {
      setSelectedIndex(pickPreferredSourceIndex(sources));
      setQualityNotice('');
      pendingSeekRef.current = 0;
      pendingResumePlayRef.current = false;
      setSelectedSubtitle(subtitles.length > 0 ? subtitles[0].lang : 'off');
      setCurrentTime(0);
      setDuration(0);
      setBufferedPct(0);
      setIsEnded(false);
      watchRecordedRef.current = false;
      lastSavedRef.current = 0;
      return;
    }

    const vid = videoRef.current;
    if (vid && Number.isFinite(vid.currentTime) && vid.currentTime > 1) {
      pendingSeekRef.current = vid.currentTime;
    }
    if (vid) {
      pendingResumePlayRef.current = !vid.paused;
    }
    setSelectedIndex(pickPreferredSourceIndex(sources));
    if (subtitles.length > 0 && selectedSubtitle !== 'off' && !subtitles.some((s) => s.lang === selectedSubtitle)) {
      setSelectedSubtitle(subtitles[0].lang);
    }
  }, [target?.id, target?.season, target?.episode, sources, subtitles]);

  const activeSource = sources[selectedIndex] || sources[0] || null;

  const switchSourceQuality = useCallback(
    (nextIndex, notice = '') => {
      if (nextIndex < 0 || nextIndex >= sources.length || nextIndex === selectedIndex) return;
      const vid = videoRef.current;
      if (vid && Number.isFinite(vid.currentTime) && vid.currentTime > 1) {
        pendingSeekRef.current = vid.currentTime;
      }
      pendingResumePlayRef.current = Boolean((vid && !vid.paused) || notice);
      if (notice) setQualityNotice(notice);
      setSelectedIndex(nextIndex);
    },
    [selectedIndex, sources.length]
  );

  // Auto-dismiss temporary quality switch indicator
  useEffect(() => {
    if (!qualityNotice) return undefined;
    const t = setTimeout(() => setQualityNotice(''), 4500);
    return () => clearTimeout(t);
  }, [qualityNotice]);

  const handleSourceFailure = useCallback(
    (msg) => {
      if (selectedIndex + 1 < sources.length) {
        setSelectedIndex(selectedIndex + 1);
        return;
      }
      setLoading(false);
      setErrorMsg(msg);
      onProviderError?.(msg);
    },
    [selectedIndex, sources.length, onProviderError]
  );

  // Wait up to 20s for initial moov/startup before failing over cleanly, or step down after 8s mid-playback stall
  useEffect(() => {
    if (
      !loading ||
      errorMsg ||
      unsupportedFormat ||
      isHlsSource(activeSource) ||
      (duration > 0 && videoRef.current?.paused)
    ) {
      return undefined;
    }

    const isHighResInitial = /\b(?:2160|1080)p\b/i.test(String(activeSource?.label || ''));
    if ((duration > 0 || isHighResInitial) && selectedIndex + 1 < sources.length) {
      const stepDownTimer = setTimeout(() => {
        const nextIdx =
          duration === 0
            ? sources.findIndex((s, i) => i > selectedIndex && !/\b(?:2160|1080)p\b/i.test(String(s?.label || '')))
            : -1;
        const resolvedIdx = nextIdx >= 0 ? nextIdx : selectedIndex + 1;
        const nextSrc = sources[resolvedIdx];
        switchSourceQuality(
          resolvedIdx,
          `Switched to ${nextSrc?.label || 'lower quality'} for faster buffering`
        );
      }, BUFFER_STALL_STEPDOWN_MS);
      return () => clearTimeout(stepDownTimer);
    }

    const timeoutMs = duration > 0 ? 10000 : BUFFER_STALL_FAILOVER_MS;
    const failoverTimer = setTimeout(() => {
      setLoading(false);
      const msg = 'Stream buffering took too long. Switching to the next server...';
      setErrorMsg(msg);
      onProviderError?.(msg);
    }, timeoutMs);
    return () => clearTimeout(failoverTimer);
  }, [
    loading,
    errorMsg,
    unsupportedFormat,
    activeSource,
    selectedIndex,
    sources,
    duration,
    switchSourceQuality,
    onProviderError,
  ]);

  const clearBufferingIndicator = useCallback(() => {
    clearTimeout(bufferingTimerRef.current);
    bufferingTimerRef.current = null;
    setShowBufferingSpinner(false);
  }, []);

  const startBufferingTimer = useCallback(() => {
    if (bufferingTimerRef.current) return;
    bufferingTimerRef.current = setTimeout(() => {
      bufferingTimerRef.current = null;
      setShowBufferingSpinner(true);
    }, MOTION_DELAYS_MS.playerBufferingSpinner);
  }, []);

  const clearSeekingIndicator = useCallback(() => {
    clearTimeout(seekingTimerRef.current);
    seekingTimerRef.current = null;
    setShowSeekingSpinner(false);
  }, []);

  const startSeekingTimer = useCallback(() => {
    if (seekingTimerRef.current) return;
    seekingTimerRef.current = setTimeout(() => {
      seekingTimerRef.current = null;
      setShowSeekingSpinner(true);
    }, 150);
  }, []);

  const triggerPlayPauseFlash = useCallback((type) => {
    clearTimeout(flashTimerRef.current);
    setPlayPauseFlash({ id: Date.now(), type });
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      setPlayPauseFlash(null);
    }, Math.min(360, MOTION_DELAYS_MS.playerPlayPauseFlashMax));
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
    if (
      shouldHidePlayerControls({
        isPlaying,
        isScrubbing: isScrubbingRef.current,
        isKeyboardFocused: controlsInteractingRef.current,
      })
    ) {
      hideTimerRef.current = setTimeout(() => {
        if (
          shouldHidePlayerControls({
            isPlaying: true,
            isScrubbing: isScrubbingRef.current,
            isKeyboardFocused: controlsInteractingRef.current,
          })
        ) {
          setControlsVisible(false);
        }
      }, MOTION_DELAYS_MS.playerControlsHide);
    }
  }, [isPlaying]);

  const hideControlsNow = useCallback(() => {
    if (controlsInteractingRef.current || isScrubbingRef.current) return;
    clearTimeout(hideTimerRef.current);
    if (isPlaying) {
      setControlsVisible(false);
    }
  }, [isPlaying]);

  const handleControlFocus = useCallback(() => {
    controlsInteractingRef.current = true;
    clearTimeout(hideTimerRef.current);
    setControlsVisible(true);
  }, []);

  const handleControlBlur = useCallback(
    (e) => {
      if (e?.currentTarget && e?.relatedTarget && e.currentTarget.contains(e.relatedTarget)) {
        return;
      }
      controlsInteractingRef.current = false;
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  // Clear every presentation timer on unmount
  useEffect(() => {
    return () => {
      clearTimeout(hideTimerRef.current);
      clearTimeout(bufferingTimerRef.current);
      clearTimeout(seekingTimerRef.current);
      clearTimeout(flashTimerRef.current);
    };
  }, []);

  const handlePointerMove = useCallback(
    (e) => {
      if (e.clientX === lastPointerRef.current.x && e.clientY === lastPointerRef.current.y) {
        return;
      }
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
      scheduleHideControls();
    },
    [scheduleHideControls]
  );

  useEffect(() => {
    scheduleHideControls();
    return () => clearTimeout(hideTimerRef.current);
  }, [isPlaying, scheduleHideControls]);

  // Attach source via Hls.js (for .m3u8) or native <video> src with full cleanup
  useEffect(() => {
    setErrorMsg(null);
    setUnsupportedFormat(false);
    setLoading(true);
    setHasCanPlay(false);
    clearBufferingIndicator();
    clearSeekingIndicator();
    setIsPlaying(false);
    setIsEnded(false);
    setResumedFrom(null);
    setHlsLevels([]);
    setActiveHlsLevel(-1);
    setAudioTracks([]);
    setActiveAudioId('');

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (!activeSource?.url) {
      setLoading(false);
      setErrorMsg('No playable video source URL was provided.');
      return undefined;
    }

    const video = videoRef.current;
    if (!video) return undefined;

    if (isHlsSource(activeSource)) {
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: true });
        hlsRef.current = hls;
        let recoveredMedia = false;

        hls.loadSource(activeSource.url);
        hls.attachMedia(video);

        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          setLoading(false);
          if (Array.isArray(data?.levels) && data.levels.length > 1) {
            setHlsLevels(
              data.levels.map((lvl, idx) => ({
                index: idx,
                label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
              }))
            );
          }
        });

        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_evt, data) => {
          const tracks = Array.isArray(data?.audioTracks) ? data.audioTracks : [];
          if (tracks.length > 0) {
            setAudioTracks(
              tracks.map((t, idx) => ({
                id: String(idx),
                label: t.name || t.lang || `Track ${idx + 1}`,
                isHls: true,
              }))
            );
            setActiveAudioId(String(hls.audioTrack >= 0 ? hls.audioTrack : 0));
          }
        });

        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (!data?.fatal) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            handleSourceFailure('Network error while loading the HLS stream.');
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
            recoveredMedia = true;
            hls.recoverMediaError();
          } else {
            hls.destroy();
            hlsRef.current = null;
            handleSourceFailure('Unable to play this HLS stream.');
          }
        });

        return () => {
          hls.destroy();
          hlsRef.current = null;
        };
      }

      const canPlayNativeHls =
        video.canPlayType('application/vnd.apple.mpegurl') !== '' ||
        video.canPlayType('application/x-mpegURL') !== '';
      if (canPlayNativeHls) {
        video.src = activeSource.url;
        return () => {
          video.pause();
          video.removeAttribute('src');
          video.load();
        };
      }

      setLoading(false);
      setUnsupportedFormat(true);
      setErrorMsg('HLS (.m3u8) playback is not supported in this browser.');
      return undefined;
    }

    const isUnsupportedHevc =
      activeSource.codec === 'hevc' &&
      video.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') === '' &&
      video.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') === '';
    if (isUnsupportedHevc || (activeSource.type && video.canPlayType(activeSource.type) === '')) {
      if (selectedIndex + 1 < sources.length) {
        setSelectedIndex(selectedIndex + 1);
      } else {
        setLoading(false);
        setUnsupportedFormat(true);
        const msg = `Unsupported media format (${activeSource.codec === 'hevc' ? 'HEVC' : activeSource.type}) in this browser.`;
        setErrorMsg(msg);
        onProviderError?.(msg);
      }
      return undefined;
    }

    video.src = activeSource.url;
    return () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [activeSource?.url, activeSource?.type, target?.id, target?.season, target?.episode, reloadKey]);

  // Sync subtitle tracks with HTML5 TextTrack API
  useEffect(() => {
    const video = videoRef.current;
    if (!video?.textTracks) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      const track = video.textTracks[i];
      track.mode =
        selectedSubtitle !== 'off' && track.language === selectedSubtitle
          ? 'showing'
          : 'hidden';
    }
  }, [selectedSubtitle, activeSource?.url]);

  // Sync volume & playback rate
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = volume;
    video.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
  }, [playbackRate]);

  // Track fullscreen changes and enforce mobile landscape orientation
  useEffect(() => {
    const video = videoRef.current;
    const onFsChange = () => {
      const active = Boolean(
        getFullscreenElement(document) || video?.webkitDisplayingFullscreen
      );
      setIsFullscreen(active);
      if (active) {
        lockLandscapeOrientation();
      } else {
        unlockOrientation();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    video?.addEventListener('webkitbeginfullscreen', onFsChange);
    video?.addEventListener('webkitendfullscreen', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      video?.removeEventListener('webkitbeginfullscreen', onFsChange);
      video?.removeEventListener('webkitendfullscreen', onFsChange);
      unlockOrientation();
    };
  }, []);

  useEffect(() => {
    onFullscreenChange?.(pseudoFullscreen);
  }, [pseudoFullscreen, onFullscreenChange]);

  useEffect(() => {
    if (!pseudoFullscreen) return undefined;
    const onEscape = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPseudoFullscreen(false);
        unlockOrientation();
      }
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [pseudoFullscreen]);

  const persistProgress = useCallback(
    (force = false, explicitCompleted = false) => {
      const video = videoRef.current;
      if (!video || !target?.id || !Number.isFinite(video.currentTime)) return;
      const now = Date.now();
      if (!force && !explicitCompleted && now - lastSavedRef.current < 20000) return;
      lastSavedRef.current = now;

      const totalDuration = Number.isFinite(video.duration) ? video.duration : 0;
      const completed =
        explicitCompleted || (totalDuration > 60 && video.currentTime / totalDuration >= 0.92);

      if (completed || video.currentTime >= 5) {
        if (onSaveProgress) {
          onSaveProgress(
            { currentTime: video.currentTime, duration: totalDuration, completed },
            force || completed
          );
        } else if (completed) {
          clearPlaybackProgress(target, episodeContext);
        } else {
          savePlaybackProgress(
            target,
            { currentTime: video.currentTime, duration: totalDuration, completed: false },
            episodeContext
          );
        }
      }
    },
    [target, episodeContext, onSaveProgress]
  );

  persistProgressRef.current = persistProgress;

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistProgressRef.current?.(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      persistProgressRef.current?.(true);
    };
  }, []);

  const togglePlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video || errorMsg) return;
    setIsEnded(false);
    try {
      if (video.paused || video.ended) {
        triggerPlayPauseFlash('play');
        await video.play();
      } else {
        triggerPlayPauseFlash('pause');
        video.pause();
      }
    } catch {
      // Autoplay or user gesture block ignored
    }
  }, [errorMsg, triggerPlayPauseFlash]);

  const seekTo = useCallback((nextTime) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    const clamped = Math.max(0, Math.min(nextTime, video.duration));
    video.currentTime = clamped;
    setCurrentTime(clamped);
    setIsEnded(false);
  }, []);

  const skipBy = useCallback(
    (delta) => {
      const video = videoRef.current;
      if (!video) return;
      seekTo(video.currentTime + delta);
    },
    [seekTo]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    const video = videoRef.current;
    if (!el) return;
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      unlockOrientation();
      return;
    }
    const mode = await enterLandscapeFullscreen(el, { fallbackVideo: video });
    if (mode === 'pseudo') {
      setPseudoFullscreen(true);
    }
  }, [pseudoFullscreen]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    if (!video) return;
    setLoading(false);
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);

    // Populate native browser audio tracks when not managed by Hls.js
    if (!hlsRef.current && video.audioTracks && video.audioTracks.length > 0) {
      const tracks = [];
      for (let i = 0; i < video.audioTracks.length; i++) {
        const t = video.audioTracks[i];
        tracks.push({
          id: t.id || String(i),
          label: t.label || t.language || `Track ${i + 1}`,
          isHls: false,
        });
        if (t.enabled) setActiveAudioId(t.id || String(i));
      }
      setAudioTracks(tracks);
    }

    const pendingSeek = pendingSeekRef.current;
    const shouldResumePlay = pendingResumePlayRef.current;
    pendingSeekRef.current = 0;
    pendingResumePlayRef.current = false;

    if (pendingSeek > 1 && (!Number.isFinite(video.duration) || pendingSeek < video.duration * 0.98)) {
      video.currentTime = pendingSeek;
      setCurrentTime(pendingSeek);
      if (shouldResumePlay) {
        video.play().catch(() => {});
      }
      return;
    }

    const saved = getPlaybackProgress(target, episodeContext);
    const resumeTime =
      initialPosition > 5
        ? initialPosition
        : saved && !saved.completed && saved.currentTime > 5
        ? saved.currentTime
        : 0;
    if (
      resumeTime > 5 &&
      (!Number.isFinite(video.duration) || resumeTime < video.duration * 0.92)
    ) {
      video.currentTime = resumeTime;
      setCurrentTime(resumeTime);
      setResumedFrom(resumeTime);
    }
    if (shouldResumePlay) {
      video.play().catch(() => {});
    }
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime || 0);
    if (Number.isFinite(video.duration) && video.duration > 0) {
      setDuration(video.duration);
      if (video.buffered && video.buffered.length > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        setBufferedPct(Math.min(100, (end / video.duration) * 100));
      }
    }
    persistProgress(false);
  };

  const handleAudioChange = (trackId) => {
    if (hlsRef.current) {
      hlsRef.current.audioTrack = Number(trackId);
      setActiveAudioId(trackId);
      return;
    }

    const video = videoRef.current;
    if (!video?.audioTracks) return;
    for (let i = 0; i < video.audioTracks.length; i++) {
      const t = video.audioTracks[i];
      const id = t.id || String(i);
      t.enabled = id === trackId;
    }
    setActiveAudioId(trackId);
  };

  const handleHlsLevelChange = (levelIndex) => {
    if (!hlsRef.current) return;
    hlsRef.current.currentLevel = Number(levelIndex);
    setActiveHlsLevel(Number(levelIndex));
  };

  const handleKeyDown = (e) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) return;
    if (e.key === ' ' || e.key.toLowerCase() === 'k') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      skipBy(-10);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      skipBy(10);
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      setIsMuted((m) => !m);
    } else if (e.key.toLowerCase() === 'f') {
      e.preventDefault();
      toggleFullscreen();
    }
  };

  const hasAudioDubs = Array.isArray(audioDubs) && audioDubs.length > 1 && typeof onSelectAudioDub === 'function';
  const hasAudioTracks = audioTracks.length > 1;
  const hasAudioSelector = hasAudioDubs || hasAudioTracks;
  const selectedAudioValue = hasAudioDubs
    ? activeAudioDubId || audioDubs[0]?.subjectId || ''
    : activeAudioId;

  const handleUnifiedAudioChange = (value) => {
    if (hasAudioDubs) {
      const dub = audioDubs.find((d) => d.subjectId === value);
      if (dub) {
        const vid = videoRef.current;
        if (vid && Number.isFinite(vid.currentTime) && vid.currentTime > 1) {
          pendingSeekRef.current = vid.currentTime;
        }
        pendingResumePlayRef.current = Boolean(vid && !vid.paused);
        setQualityNotice(`Switching audio to ${dub.label}...`);
        onSelectAudioDub(dub);
      }
      return;
    }
    handleAudioChange(value);
  };

  const displayTime = isScrubbing ? scrubTime : currentTime;
  const progressPct = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const overlayState = resolvePlayerOverlayState({
    errorMsg,
    unsupportedFormat,
    audioSwitching,
    qualitySwitching: Boolean(qualityNotice && qualityNotice.toLowerCase().includes('switching')),
    initialLoading: !hasCanPlay && loading,
    showBufferingSpinner,
    showSeekingSpinner,
  });

  const updateSeekPreview = (clientX) => {
    const rect = seekBarRef.current?.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || duration <= 0) return null;
    const nextTime = computeSeekTimeFromPointer({
      clientX,
      rectLeft: rect.left,
      rectWidth: rect.width,
      duration,
    });
    const pct = Math.max(0, Math.min(100, (nextTime / duration) * 100));
    setHoverSeek({ visible: true, time: nextTime, pct });
    return nextTime;
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={handlePointerMove}
      onMouseLeave={hideControlsNow}
      className={`cinova-video-stage w-full bg-black flex flex-col focus:outline-none select-none ${pseudoFullscreen ? 'is-fullscreen' : ''} ${effectiveFullscreen ? 'h-[100dvh] max-h-[100dvh]' : ''} ${isPlaying && !controlsVisible ? 'cursor-none' : ''}`}
    >
      <div className={`relative aspect-video w-full bg-black overflow-hidden group/player ${effectiveFullscreen ? 'flex-1 min-h-0 h-full w-full aspect-auto' : ''}`}>
        {posterUrl && !isPlaying && currentTime === 0 && !errorMsg && (
          <img
            src={posterUrl}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-50"
          />
        )}
        {!unsupportedFormat && activeSource?.url && !errorMsg && (
          <video
            ref={videoRef}
            playsInline
            preload="auto"
            crossOrigin="anonymous"
            onPointerDown={(e) => {
              pointerTypeRef.current = e.pointerType || 'mouse';
              wasControlsHiddenOnDownRef.current = !controlsVisible;
            }}
            onTouchStart={() => {
              pointerTypeRef.current = 'touch';
              wasControlsHiddenOnDownRef.current = !controlsVisible;
            }}
            onClick={() => {
              const wasHidden = wasControlsHiddenOnDownRef.current;
              wasControlsHiddenOnDownRef.current = false;
              if (isPlaying && wasHidden) {
                scheduleHideControls();
                return;
              }
              if (pointerTypeRef.current === 'touch' && isPlaying) {
                if (controlsVisible) hideControlsNow();
                else scheduleHideControls();
                return;
              }
              togglePlay();
            }}
            onDoubleClick={toggleFullscreen}
            onLoadStart={() => {
              setLoading(true);
              setHasCanPlay(false);
            }}
            onWaiting={() => {
              setLoading(true);
              if (hasCanPlay) startBufferingTimer();
            }}
            onStalled={() => {
              if (hasCanPlay) startBufferingTimer();
            }}
            onSeeking={() => {
              startSeekingTimer();
            }}
            onSeeked={() => {
              clearSeekingIndicator();
            }}
            onCanPlay={() => {
              setLoading(false);
              setHasCanPlay(true);
              clearBufferingIndicator();
              clearSeekingIndicator();
            }}
            onPlaying={() => {
              setIsPlaying(true);
              setLoading(false);
              setHasCanPlay(true);
              clearBufferingIndicator();
              clearSeekingIndicator();
              scheduleHideControls();
            }}
            onPlay={() => {
              setIsPlaying(true);
              setIsEnded(false);
              if (!watchRecordedRef.current) {
                watchRecordedRef.current = true;
                onWatchStart?.();
              }
            }}
            onPause={() => {
              setIsPlaying(false);
              persistProgress(true);
            }}
            onLoadedMetadata={handleLoadedMetadata}
            onLoadedData={() => {
              const vid = videoRef.current;
              if (vid && !hlsRef.current && vid.videoWidth === 0 && vid.videoHeight === 0) {
                handleSourceFailure('Video codec is unsupported by this browser.');
              }
            }}
            onTimeUpdate={handleTimeUpdate}
            onProgress={handleTimeUpdate}
            onEnded={() => {
              setIsPlaying(false);
              setIsEnded(true);
              persistProgress(true, true);
              setResumedFrom(null);
              onPlaybackEnded?.();
            }}
            onError={() => {
              if (!hlsRef.current) {
                handleSourceFailure('Playback failed while loading this stream source.');
              }
            }}
            className={`w-full h-full bg-black cursor-pointer ${resolveVideoFitClass(videoFitMode)}`}
          >
            {subtitles
              .filter((sub) => selectedSubtitle !== 'off' && sub.lang === selectedSubtitle)
              .map((sub) => (
                <track
                  key={`${sub.lang}-${sub.src}`}
                  kind="subtitles"
                  src={sub.src}
                  srcLang={sub.lang}
                  label={sub.label}
                  default
                />
              ))}
          </video>
        )}

        {/* Distinct Media Status Overlays (initial-load / buffering / seeking / switching) */}
        {overlayState === 'initial-load' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/45">
            <Loader2 className="w-10 h-10 text-[#E50914] animate-spin mb-2" />
            <span className="text-xs sm:text-sm text-[#E5E5E5] font-medium">
              Loading stream...
            </span>
          </div>
        )}

        {overlayState === 'buffering' && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/25">
            <Loader2 className="w-9 h-9 text-white animate-spin mb-1.5" />
            <span className="text-xs text-[#E5E5E5] font-medium">
              Buffering...
            </span>
          </div>
        )}

        {overlayState === 'seeking' && (
          <div className="pointer-events-none absolute top-3 right-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/70 border border-white/15 text-[11px] text-white">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Seeking...</span>
          </div>
        )}

        {overlayState === 'switching' && (
          <div className="pointer-events-none absolute top-3 left-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/75 border border-white/15 text-xs text-white font-medium">
            <Loader2 className="w-3.5 h-3.5 text-[#E50914] animate-spin" />
            <span>{audioSwitching ? 'Switching audio language...' : qualityNotice}</span>
          </div>
        )}

        {/* Brief non-blocking centered play/pause flash (<400ms) */}
        {playPauseFlash && !errorMsg && (
          <div
            key={playPauseFlash.id}
            aria-hidden="true"
            className="cinova-player-flash pointer-events-none absolute inset-0 z-10 m-auto w-16 h-16 rounded-full bg-black/55 border border-white/20 text-white flex items-center justify-center"
          >
            {playPauseFlash.type === 'play' ? (
              <Play className="w-7 h-7 fill-current ml-0.5" />
            ) : (
              <Pause className="w-7 h-7 fill-current" />
            )}
          </div>
        )}

        {/* Center Apple TV x Netflix White Circular Play Trigger when Paused */}
        {overlayState === 'idle' && !loading && !isPlaying && !isEnded && !errorMsg && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Play video"
            className="cinova-press-icon absolute inset-0 z-20 m-auto w-[72px] h-[72px] sm:w-[88px] sm:h-[88px] rounded-full bg-white hover:bg-white/92 text-black flex items-center justify-center shadow-2xl transition cursor-pointer"
          >
            <Play className="w-7 h-7 sm:w-9 sm:h-9 fill-current ml-1" />
          </button>
        )}

        {/* Up Next Overlay on Episode End (only when parent isn't rendering its own progression overlay) */}
        {isEnded && hasNextEpisode && onNextEpisode && !onPlaybackEnded && !errorMsg && (
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center z-20">
            <p className="text-xs font-bold uppercase tracking-widest text-[#E50914] mb-1">
              Up Next
            </p>
            {nextEpisodeLabel && (
              <p className="text-base sm:text-xl font-bold text-white mb-4">
                {nextEpisodeLabel}
              </p>
            )}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onNextEpisode}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white cursor-pointer"
              >
                <SkipForward className="w-4 h-4 fill-current" />
                Play Next Episode
              </button>
              <button
                type="button"
                onClick={() => {
                  seekTo(0);
                  togglePlay();
                }}
                className="px-4 py-2.5 rounded-md bg-white/10 hover:bg-white/20 text-sm font-semibold text-white cursor-pointer"
              >
                Replay
              </button>
            </div>
          </div>
        )}

        {/* Resume / Auto-Quality Switch Indicator */}
        {(qualityNotice || resumedFrom) && !errorMsg && (
          <div
            className={`pointer-events-none absolute top-3 left-3 px-2.5 py-1 rounded bg-black/75 border border-white/15 text-[11px] text-white transition-opacity duration-300 ${
              qualityNotice || controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {qualityNotice || `Resumed from ${formatTime(resumedFrom)}`}
          </div>
        )}

        {/* Custom Bottom Overlay Controls (150ms fade in, 300ms fade out after 3s idle) */}
        {!errorMsg && !unsupportedFormat && (
          <div
            data-visible={controlsVisible || !isPlaying || isScrubbing ? 'true' : 'false'}
            onFocusCapture={handleControlFocus}
            onBlurCapture={handleControlBlur}
            className="cinova-player-controls pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-2.5 sm:px-5 pt-6 sm:pt-10 pb-2 sm:pb-3"
          >
            {/* Progress / Seek Bar (44px touch target, scaleY thicken, zero-easing thumb, preview time) */}
            <div
              ref={seekBarRef}
              data-scrubbing={isScrubbing ? 'true' : 'false'}
              onPointerMove={(e) => {
                if (isScrubbing) {
                  const next = updateSeekPreview(e.clientX);
                  if (next !== null) setScrubTime(next);
                } else if (e.pointerType === 'mouse') {
                  updateSeekPreview(e.clientX);
                }
              }}
              onPointerLeave={() => {
                if (!isScrubbing) {
                  setHoverSeek((prev) => (prev.visible ? { ...prev, visible: false } : prev));
                }
              }}
              className={`cinova-seek-root relative w-full min-h-[44px] h-11 flex items-center mb-0.5 ${
                controlsVisible || !isPlaying || isScrubbing ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {duration > 0 && (
                <div
                  data-visible={hoverSeek.visible || isScrubbing ? 'true' : 'false'}
                  style={{ left: `${isScrubbing ? progressPct : hoverSeek.pct}%` }}
                  className="cinova-seek-preview absolute -top-5 px-2 py-0.5 rounded bg-black/85 border border-white/15 text-[11px] font-semibold text-white tabular-nums whitespace-nowrap"
                >
                  {formatTime(isScrubbing ? scrubTime : hoverSeek.time)}
                </div>
              )}

              <div className="cinova-seek-track absolute inset-x-0 h-[8px] rounded-full bg-white/20 overflow-hidden">
                <div
                  className="h-full bg-white/[0.28] rounded-full"
                  style={{ width: `${bufferedPct}%` }}
                />
                <div
                  className="cinova-seek-fill h-full bg-white rounded-full absolute top-0 left-0"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <span
                aria-hidden="true"
                style={{ left: `${progressPct}%` }}
                className="cinova-seek-thumb pointer-events-none absolute top-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-md"
              />

              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.5}
                value={displayTime}
                onPointerDown={(e) => {
                  isScrubbingRef.current = true;
                  setIsScrubbing(true);
                  clearTimeout(hideTimerRef.current);
                  setControlsVisible(true);
                  const next = updateSeekPreview(e.clientX);
                  setScrubTime(next !== null ? next : currentTime);
                }}
                onPointerUp={() => {
                  if (isScrubbingRef.current) {
                    isScrubbingRef.current = false;
                    setIsScrubbing(false);
                    setHoverSeek((prev) => ({ ...prev, visible: false }));
                    scheduleHideControls();
                  }
                }}
                onPointerCancel={() => {
                  isScrubbingRef.current = false;
                  setIsScrubbing(false);
                  setHoverSeek((prev) => ({ ...prev, visible: false }));
                  scheduleHideControls();
                }}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setScrubTime(val);
                  seekTo(val);
                }}
                aria-label="Seek video position"
                className="relative z-10 w-full h-11 opacity-0 cursor-pointer"
              />
            </div>

            {/* Control Row */}
            <div
              className={`flex items-center justify-between gap-1 sm:gap-2 min-w-0 text-xs text-white ${
                controlsVisible || !isPlaying || isScrubbing ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-0.5 sm:gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="cinova-press-icon p-2 shrink-0 rounded-md hover:bg-white/15 transition cursor-pointer"
                >
                  <span key={isPlaying ? 'pause' : 'play'} className="cinova-player-icon-swap inline-flex">
                    {isPlaying ? (
                      <Pause className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => skipBy(-10)}
                  aria-label="Rewind 10 seconds"
                  className="cinova-press-icon p-2 shrink-0 rounded-md hover:bg-white/15 transition cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => skipBy(10)}
                  aria-label="Forward 10 seconds"
                  className="cinova-press-icon p-2 shrink-0 rounded-md hover:bg-white/15 transition cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>

                {/* Volume Controls (volume slider hidden on iOS where browser ignores video.volume) */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
                    className="cinova-press-icon p-2 rounded-md hover:bg-white/15 transition cursor-pointer"
                  >
                    <span
                      key={isMuted || volume === 0 ? 'muted' : 'unmuted'}
                      className="cinova-player-icon-swap inline-flex"
                    >
                      {isMuted || volume === 0 ? (
                        <VolumeX className="w-4 h-4 text-[#E50914]" />
                      ) : (
                        <Volume2 className="w-4 h-4" />
                      )}
                    </span>
                  </button>
                  {canControlVolume && (
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={isMuted ? 0 : volume}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setVolume(val);
                        setIsMuted(val === 0);
                      }}
                      aria-label="Volume"
                      className="hidden sm:block w-16 md:w-20 accent-[#E50914] cursor-pointer"
                    />
                  )}
                </div>

                <span className="text-[11px] sm:text-xs font-semibold text-[rgba(235,235,245,0.72)] tabular-nums whitespace-nowrap shrink-0 ml-1">
                  {formatTime(displayTime)} / {duration > 0 ? `-${formatTime(Math.max(0, duration - displayTime))}` : '0:00'}
                </span>
              </div>

              <div className="flex items-center gap-1 sm:gap-2 shrink-0">
                {hasNextEpisode && onNextEpisode && (
                  <button
                    type="button"
                    onClick={onNextEpisode}
                    aria-label="Play next episode"
                    className="cinova-press-btn inline-flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded bg-white/15 hover:bg-[#E50914] text-white font-semibold transition cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Next Ep</span>
                  </button>
                )}

                {hasAudioSelector && (
                  <select
                    value={selectedAudioValue}
                    disabled={audioSwitching}
                    onFocus={handleControlFocus}
                    onBlur={handleControlBlur}
                    onChange={(e) => handleUnifiedAudioChange(e.target.value)}
                    aria-label="Audio language"
                    className={`${
                      effectiveFullscreen ? 'block' : 'hidden sm:block'
                    } rounded-full bg-white/[0.12] border border-white/[0.16] px-3 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-white/50 disabled:opacity-50 max-w-[164px] whitespace-nowrap shrink-0`}
                  >
                    {(hasAudioDubs ? audioDubs : audioTracks).map((item) => {
                      const val = hasAudioDubs ? item.subjectId : item.id;
                      return (
                        <option key={val} value={val}>
                          {item.label}
                        </option>
                      );
                    })}
                  </select>
                )}

                <select
                  value={videoFitMode}
                  onFocus={handleControlFocus}
                  onBlur={handleControlBlur}
                  onChange={(e) => setVideoFitMode(e.target.value)}
                  aria-label="Video fit mode"
                  className={`${
                    effectiveFullscreen ? 'block' : 'hidden sm:block'
                  } rounded-full bg-white/[0.12] border border-white/[0.16] px-2.5 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-white/50 shrink-0`}
                >
                  {VIDEO_FIT_MODES.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.label}
                    </option>
                  ))}
                </select>

                <select
                  value={playbackRate}
                  onFocus={handleControlFocus}
                  onBlur={handleControlBlur}
                  onChange={(e) => setPlaybackRate(Number(e.target.value))}
                  aria-label="Playback speed"
                  className="rounded-full bg-white/[0.12] border border-white/[0.16] px-2.5 py-1 text-[11px] font-semibold text-white focus:outline-none focus:border-white/50 shrink-0"
                >
                  {SPEEDS.map((spd) => (
                    <option key={spd} value={spd}>
                      {spd}x
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  aria-label={effectiveFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  className="cinova-press-icon p-2 shrink-0 rounded-md hover:bg-white/15 transition cursor-pointer"
                >
                  <span
                    key={effectiveFullscreen ? 'exit-fs' : 'enter-fs'}
                    className="cinova-player-icon-swap inline-flex"
                  >
                    {effectiveFullscreen ? (
                      <Minimize2 className="w-4 h-4" />
                    ) : (
                      <Maximize2 className="w-4 h-4" />
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Error Overlay */}
        {errorMsg && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0d0d0d] z-20">
            <AlertTriangle className="w-10 h-10 text-[#E50914] mb-3" />
            <p className="text-base font-bold text-white mb-1">
              {unsupportedFormat ? 'Unsupported Stream Format' : 'Playback Error'}
            </p>
            <p className="text-xs sm:text-sm text-[#B3B3B3] max-w-md mb-5">
              {errorMsg}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {!unsupportedFormat && (
                <button
                  type="button"
                  onClick={() => setReloadKey((k) => k + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-semibold text-white cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Stream
                </button>
              )}
              {onFallbackToTrailer && (
                <button
                  type="button"
                  onClick={onFallbackToTrailer}
                  className="cinova-press-btn px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                >
                  Watch Official Trailer Instead
                </button>
              )}
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="cinova-press-btn px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                >
                  Back
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Player Track Utility Bar: hidden in fullscreen for unobstructed playback */}
      {!effectiveFullscreen && (
        <div className="px-3 sm:px-4 py-2.5 bg-[#0d0d0d] border-t border-white/10 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-[#B3B3B3]">
            <span>Screen:</span>
            <select
              value={videoFitMode}
              onChange={(e) => setVideoFitMode(e.target.value)}
              aria-label="Screen fit mode"
              className="rounded bg-[#181818] border border-white/15 px-2 py-1 text-white focus:outline-none focus:border-[#E50914]"
            >
              {VIDEO_FIT_MODES.map((mode) => (
                <option key={mode.id} value={mode.id}>
                  {mode.label}
                </option>
              ))}
            </select>
          </label>

          {sources.length > 1 && (
            <label className="inline-flex items-center gap-1.5 text-[#B3B3B3]">
              <span>Source:</span>
              <select
                value={selectedIndex}
                onChange={(e) => switchSourceQuality(Number(e.target.value))}
                className="rounded bg-[#181818] border border-white/15 px-2 py-1 text-white focus:outline-none focus:border-[#E50914]"
              >
                {sources.map((s, idx) => (
                  <option key={`${s.url}-${idx}`} value={idx}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {hlsLevels.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-[#B3B3B3]">
              <Sliders className="w-3.5 h-3.5 text-[#E50914]" />
              <select
                value={activeHlsLevel}
                onChange={(e) => handleHlsLevelChange(e.target.value)}
                aria-label="Stream quality"
                className="rounded bg-[#181818] border border-white/15 px-2 py-1 text-white focus:outline-none focus:border-[#E50914]"
              >
                <option value={-1}>Quality: Auto</option>
                {hlsLevels.map((lvl) => (
                  <option key={lvl.index} value={lvl.index}>
                    {lvl.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {subtitles.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-[#B3B3B3]">
              <Subtitles className="w-3.5 h-3.5 text-[#E50914]" />
              <select
                value={selectedSubtitle}
                onChange={(e) => setSelectedSubtitle(e.target.value)}
                aria-label="Subtitle language"
                className="rounded bg-[#181818] border border-white/15 px-2 py-1 text-white focus:outline-none focus:border-[#E50914]"
              >
                <option value="off">Subtitles: Off</option>
                {subtitles.map((sub) => (
                  <option key={sub.lang} value={sub.lang}>
                    {sub.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          {hasAudioSelector && (
            <label className="inline-flex items-center gap-1.5 text-[#B3B3B3]">
              <Volume2 className="w-3.5 h-3.5 text-[#E50914]" />
              <select
                value={selectedAudioValue}
                disabled={audioSwitching}
                onChange={(e) => handleUnifiedAudioChange(e.target.value)}
                aria-label="Audio track"
                className="rounded bg-[#181818] border border-white/15 px-2 py-1 text-white focus:outline-none focus:border-[#E50914] disabled:opacity-50"
              >
                {(hasAudioDubs ? audioDubs : audioTracks).map((item) => {
                  const val = hasAudioDubs ? item.subjectId : item.id;
                  return (
                    <option key={val} value={val}>
                      {item.label}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
      )}
    </div>
  );
}
