import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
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
  getStreamingStatus,
  resolveStreamingSources,
} from '../services/streamingService';
import VideoPlayer from './VideoPlayer';

export default function TrailerPlayer({ target, region = 'US', onClose }) {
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
  const [selectedEmbedProvider, setSelectedEmbedProvider] = useState('vidsrc');
  const embedStageRef = useRef(null);
  const [embedFullscreen, setEmbedFullscreen] = useState(false);
  const [embedPseudoFullscreen, setEmbedPseudoFullscreen] = useState(false);
  const isEmbedFullscreen = embedFullscreen || embedPseudoFullscreen;

  const [activeSeason, setActiveSeason] = useState(target?.season || 1);
  const [activeEpisode, setActiveEpisode] = useState(target?.episode || 1);
  const [episodes, setEpisodes] = useState(target?.episodes || []);

  // Sync season/episode when target changes
  useEffect(() => {
    setActiveSeason(target?.season || 1);
    setActiveEpisode(target?.episode || 1);
    setEpisodes(Array.isArray(target?.episodes) ? target.episodes : []);
    setSelectedEmbedProvider('vidsrc');
    setEmbedPseudoFullscreen(false);
    setEmbedFullscreen(false);
    setPlaybackMode(target?.preferredMode === 'trailer' ? 'trailer' : 'stream');
  }, [target?.id, target?.mediaType, target?.season, target?.episode, target?.preferredMode]);

  useEffect(() => {
    if (!target) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && embedPseudoFullscreen) {
        setEmbedPseudoFullscreen(false);
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [target, onClose, embedPseudoFullscreen]);

  useEffect(() => {
    const syncFullscreen = () => {
      setEmbedFullscreen(Boolean(
        document.fullscreenElement ||
        document.webkitFullscreenElement
      ));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  const toggleEmbedFullscreen = async () => {
    const stage = embedStageRef.current;
    if (!stage) return;
    if (embedPseudoFullscreen) {
      setEmbedPseudoFullscreen(false);
      return;
    }
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } else if (stage.requestFullscreen) {
        await stage.requestFullscreen();
      } else if (stage.webkitRequestFullscreen) {
        stage.webkitRequestFullscreen();
      } else {
        setEmbedPseudoFullscreen(true);
      }
    } catch {
      // CSS fullscreen fallback for mobile browsers that reject element fullscreen.
      setEmbedPseudoFullscreen(true);
    }
  };

  // Fetch TMDB title metadata + season episodes (when TV)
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

  // Ensure TV episode list is loaded for Next/Previous Episode navigation
  useEffect(() => {
    if (!target || target.mediaType !== 'tv') return undefined;
    if (Array.isArray(target.episodes) && target.episodes.length > 0 && activeSeason === (target.season || 1)) {
      setEpisodes(target.episodes);
      return undefined;
    }
    const controller = new AbortController();
    getSeasonDetails(target.id, activeSeason, { signal: controller.signal })
      .then((season) => {
        setEpisodes(Array.isArray(season?.episodes) ? season.episodes : []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [target?.id, target?.mediaType, target?.season, target?.episodes, activeSeason]);

  // Dynamically retrieve playable streaming sources when title/episode changes
  useEffect(() => {
    if (!target) return undefined;
    const controller = new AbortController();
    setStreamLoading(true);

    resolveStreamingSources({
      mediaType: target.mediaType,
      id: target.id,
      season: target.mediaType === 'tv' ? activeSeason : undefined,
      episode: target.mediaType === 'tv' ? activeEpisode : undefined,
      signal: controller.signal,
      forceRefresh: retryTick > 0,
    })
      .then((authorizedStream) => {
        setStreamData(authorizedStream);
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
            error: 'Unable to retrieve stream sources.',
          });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setStreamLoading(false);
      });

    return () => controller.abort();
  }, [target?.id, target?.mediaType, target?.preferredMode, activeSeason, activeEpisode, retryTick]);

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
      ? [{ id: 'vidsrc', name: streamData.provider || 'VidSrc', url: streamData.embedUrl }]
      : [];
  }, [streamData]);

  const activeEmbedProvider =
    embedProviders.find((provider) => provider.id === selectedEmbedProvider) ||
    embedProviders[0] ||
    null;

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
  const playerTarget = {
    ...target,
    season: target.mediaType === 'tv' ? activeSeason : undefined,
    episode: target.mediaType === 'tv' ? activeEpisode : undefined,
  };

  const isBusy = loading || streamLoading;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 sm:bg-black/90 backdrop-blur-md p-0 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Player and watch options for ${target.title}`}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-5xl min-h-full sm:min-h-0 sm:max-h-[94dvh] rounded-none sm:rounded-2xl bg-[#141414] border-0 sm:border sm:border-white/15 shadow-2xl overflow-y-auto sm:overflow-hidden animate-modal-enter my-auto"
      >
        {/* Header */}
        <div className="sticky top-0 z-20 px-3 sm:px-5 py-3 sm:py-4 bg-[#080808] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[#E50914] font-bold uppercase tracking-wider">
              {target.mediaType === 'tv' ? <Tv className="w-3.5 h-3.5" /> : <Film className="w-3.5 h-3.5" />}
              <span>
                {streamData?.authorized && playbackMode === 'stream'
                  ? `${activeEmbedProvider?.name || streamData.provider || 'VidSrc'} Playback`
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
            {target.mediaType === 'tv' && (prevEpisodeObj || nextEpisodeObj) && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!prevEpisodeObj}
                  onClick={() => prevEpisodeObj && setActiveEpisode(prevEpisodeObj.episode_number)}
                  aria-label="Previous episode"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-white transition cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Prev</span>
                </button>
                <button
                  type="button"
                  disabled={!nextEpisodeObj}
                  onClick={() => nextEpisodeObj && setActiveEpisode(nextEpisodeObj.episode_number)}
                  aria-label="Next episode"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-[#E50914] disabled:opacity-40 disabled:pointer-events-none text-xs font-semibold text-white transition cursor-pointer"
                >
                  <span className="hidden sm:inline">Next Ep</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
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

        {/* Stage */}
        {activeEmbedProvider?.url && streamData?.authorized && playbackMode === 'stream' && !isBusy && !error ? (
          <div className="bg-black">
            {embedProviders.length > 1 && (
              <div className="flex items-center gap-2 px-3 py-2 bg-[#080808] border-y border-white/10 overflow-x-auto no-scrollbar">
                <span className="shrink-0 text-[10px] sm:text-xs uppercase tracking-wider text-[#808080]">Servers</span>
                {embedProviders.map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    onClick={() => setSelectedEmbedProvider(provider.id)}
                    aria-pressed={activeEmbedProvider.id === provider.id}
                    className={`shrink-0 rounded-md px-3 py-2 min-h-10 text-xs font-semibold transition ${
                      activeEmbedProvider.id === provider.id
                        ? 'bg-[#E50914] text-white'
                        : 'bg-white/10 text-[#B3B3B3] hover:text-white'
                    }`}
                  >
                    {provider.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    const current = embedProviders.findIndex((p) => p.id === activeEmbedProvider.id);
                    const next = embedProviders[(current + 1) % embedProviders.length];
                    if (next) setSelectedEmbedProvider(next.id);
                  }}
                  className="shrink-0 ml-auto rounded-md px-3 py-2 min-h-10 bg-white/10 hover:bg-white/20 text-xs font-semibold text-white"
                >
                  Next server
                </button>
              </div>
            )}
            <div
              ref={embedStageRef}
              className={`cinova-embed-stage relative w-full aspect-video bg-black ${
                embedFullscreen ? 'is-fullscreen' : ''
              }`}
            >
              <iframe
                key={activeEmbedProvider.url}
                src={activeEmbedProvider.url}
                title={`${details?.title || target.title} ${target.mediaType === 'tv' ? `Season ${activeSeason} Episode ${activeEpisode}` : ''} — ${activeEmbedProvider.name}`}
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                loading="eager"
                onError={() => {
                  const currentIndex = embedProviders.findIndex((provider) => provider.id === activeEmbedProvider.id);
                  const nextProvider = embedProviders[currentIndex + 1];
                  if (nextProvider) setSelectedEmbedProvider(nextProvider.id);
                }}
                className="absolute inset-0 w-full h-full bg-black border-0"
              />
              <button
                type="button"
                onClick={toggleEmbedFullscreen}
                aria-label={isEmbedFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="absolute right-3 bottom-3 z-10 rounded-lg bg-black/75 hover:bg-[#E50914] text-white p-2.5 min-w-11 min-h-11 flex items-center justify-center border border-white/20"
              >
                {isEmbedFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
              </button>
            </div>
            {embedProviders.length > 1 && (
              <p className="px-3 py-2 text-[10px] sm:text-xs text-[#777] bg-[#080808]">
                If the selected provider reports that no servers are available, switch to another server above.
              </p>
            )}
          </div>
        ) : streamData?.authorized && playbackMode === 'stream' && !isBusy && !error ? (
          <VideoPlayer
            target={playerTarget}
            sources={streamData.sources}
            subtitles={streamData.subtitles}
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
                ? () => setActiveEpisode(nextEpisodeObj.episode_number)
                : undefined
            }
            onFallbackToTrailer={
              youtubeVideos.length > 0 ? () => setPlaybackMode('trailer') : undefined
            }
          />
        ) : (
          <div className="bg-black aspect-video w-full relative">
            {isBusy ? (
              <div className="w-full h-full skeleton-shimmer flex flex-col items-center justify-center gap-2.5 p-6 text-center">
                <Loader2 className="w-9 h-9 text-[#E50914] animate-spin" />
                <span className="text-sm font-medium text-[#E5E5E5]">
                  Connecting to {streamStatus?.provider || 'VidSrc'}...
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
            ) : activeVideo ? (
              <iframe
                key={activeVideo.key}
                src={`https://www.youtube-nocookie.com/embed/${activeVideo.key}?autoplay=1&rel=0&modestbranding=1`}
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
        )}

        {/* Episode Quick Switcher + Video Switcher + Watch Providers + Policy Notice */}
        <div className="p-3 sm:p-6 space-y-4 sm:space-y-5 bg-[#141414] safe-bottom">
          {target.mediaType === 'tv' && episodes.length > 0 && (
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#808080] mb-2">
                Season {activeSeason} Episodes
              </p>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {episodes.map((ep) => {
                  const selected = ep.episode_number === activeEpisode;
                  return (
                    <button
                      key={ep.id || ep.episode_number}
                      type="button"
                      onClick={() => setActiveEpisode(ep.episode_number)}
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
                rel="noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white shrink-0 transition"
              >
                Open Provider Links
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>

          {/* Transparent capability status */}
          <div className="flex items-start justify-between gap-3 text-[11px] text-[#808080]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[#46D369] shrink-0 mt-0.5" />
              <p>
                {streamData?.error
                  ? streamData.error
                  : streamStatus?.reason ||
                    'VidSrc is active as the primary server, with VidLink available as the secondary server.'}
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
    </div>
  );
}
