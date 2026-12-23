import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Calendar,
  Check,
  Clock,
  ExternalLink,
  Film,
  Play,
  Plus,
  Star,
  ThumbsUp,
  Tv,
  Users,
  X,
} from 'lucide-react';
import {
  formatRuntime,
  getImageUrl,
  getSeasonDetails,
  getTitleDetails,
  IMAGE_SIZES,
} from '../services/tmdbService';
import { getPlaybackProgress } from '../services/storageService';
import { resolveStreamingSources } from '../services/streamingService';
import { ModalSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';
import { useOverlayLifecycle } from '../hooks/useOverlayLifecycle';

export default function MovieDetailsModal({
  target,
  open = true,
  phase = 'enter',
  region = 'US',
  isSaved,
  isLiked,
  getEpisodeProgress,
  isEpisodeWatched,
  onToggleSave,
  onToggleLike,
  onPlayTrailer,
  onSelectTitle,
  onSelectPerson,
  onClose,
}) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);

  const [selectedSeason, setSelectedSeason] = useState(1);
  const [seasonData, setSeasonData] = useState(null);
  const [seasonLoading, setSeasonLoading] = useState(false);
  const dialogRef = useRef(null);

  const { dataPhase } = useOverlayLifecycle({
    open: Boolean(target) && open,
    phase,
    onClose,
    dialogRef,
  });

  // Fetch title details
  useEffect(() => {
    if (!target) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setDetails(null);
    setSeasonData(null);

    getTitleDetails(target.mediaType, target.id, { signal: controller.signal })
      .then((data) => {
        setDetails(data);
        const regularSeasons = (data.seasons || []).filter((s) => s.season_number > 0);
        if (regularSeasons.length > 0) {
          setSelectedSeason(regularSeasons[0].season_number);
        } else if (data.seasons?.length > 0) {
          setSelectedSeason(data.seasons[0].season_number);
        } else {
          setSelectedSeason(1);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Could not load title details.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [target?.id, target?.mediaType, retryTick]);

  // Fetch season episodes for TV shows
  useEffect(() => {
    if (!details || details.mediaType !== 'tv') return undefined;
    const controller = new AbortController();
    setSeasonLoading(true);

    getSeasonDetails(details.id, selectedSeason, { signal: controller.signal })
      .then((data) => setSeasonData(data))
      .catch((err) => {
        if (err?.name !== 'AbortError') setSeasonData(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSeasonLoading(false);
      });

    return () => controller.abort();
  }, [details?.id, details?.mediaType, selectedSeason]);

  // Warm stream cache in the background while user views title details
  useEffect(() => {
    if (!target?.id || !target?.mediaType) return undefined;
    const controller = new AbortController();
    resolveStreamingSources({
      mediaType: target.mediaType,
      id: target.id,
      season: target.mediaType === 'tv' ? selectedSeason : undefined,
      episode: target.mediaType === 'tv' ? 1 : undefined,
      signal: controller.signal,
    }).catch(() => {});
    return () => controller.abort();
  }, [target?.id, target?.mediaType, selectedSeason]);

  const regularSeasons = useMemo(
    () => (details?.seasons || []).filter((s) => s.season_number >= 0),
    [details]
  );

  const directors = useMemo(
    () => (details?.crew || []).filter((c) => c.job === 'Director').slice(0, 4),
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

  if (!target) return null;

  const activeItem = details || target;
  const saved = isSaved?.(activeItem);
  const liked = isLiked?.(activeItem);
  const backdropUrl = getImageUrl(activeItem.backdropPath || activeItem.posterPath, IMAGE_SIZES.backdropLg);
  const firstEpisodeNumber = seasonData?.episodes?.[0]?.episode_number || 1;

  const handlePlayPrimary = () => {
    if (!details) return;
    if (details.mediaType === 'tv') {
      const firstEp = seasonData?.episodes?.[0];
      onPlayTrailer({
        ...details,
        season: selectedSeason,
        episode: firstEp?.episode_number || 1,
        episodeTitle: firstEp?.name || '',
        episodes: seasonData?.episodes || [],
        preferredMode: 'stream',
      });
      return;
    }
    onPlayTrailer({ ...details, preferredMode: 'stream' });
  };

  const handlePlayEpisode = (ep) => {
    if (!details) return;
    onPlayTrailer({
      ...details,
      season: selectedSeason,
      episode: ep.episode_number,
      episodeTitle: ep.name || '',
      episodes: seasonData?.episodes || [],
      preferredMode: 'stream',
    });
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-2 sm:p-6 md:p-10 cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label={`${activeItem.title} details`}
      onClick={() => {
        if (dataPhase !== 'exit') onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl rounded-3xl bg-[#141418] border border-white/15 shadow-[0_30px_90px_rgba(0,0,0,0.9)] overflow-hidden my-auto cinova-overlay-panel"
      >
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="absolute top-4 right-4 z-30 w-9 h-9 rounded-full bg-[#0B0B0D]/85 hover:bg-[#E50914] border border-white/20 text-white flex items-center justify-center transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {loading ? (
          <ModalSkeleton />
        ) : error ? (
          <ErrorState
            title="Unable to load title details"
            message={error}
            onRetry={() => setRetryTick((t) => t + 1)}
          />
        ) : details ? (
          <div>
            {/* Backdrop Banner */}
            <div className="relative h-60 sm:h-80 md:h-[380px] w-full bg-[#080808]">
              {backdropUrl ? (
                <img
                  src={backdropUrl}
                  alt={details.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-[#141414]">
                  {details.mediaType === 'tv' ? (
                    <Tv className="w-14 h-14 text-[#808080]" />
                  ) : (
                    <Film className="w-14 h-14 text-[#808080]" />
                  )}
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#141418] via-[#141418]/45 to-black/30" />

              <div className="absolute bottom-5 left-5 right-5 sm:left-8 sm:right-8">
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#E50914] text-[10px] font-extrabold uppercase tracking-wider text-white">
                    {details.mediaType === 'tv' ? 'TV Series' : 'Movie'}
                  </span>
                  {details.certification && (
                    <span className="px-2 py-0.5 rounded border border-white/30 bg-black/50 text-[11px] font-semibold text-white">
                      {details.certification}
                    </span>
                  )}
                  {details.status && (
                    <span className="px-2 py-0.5 rounded bg-black/50 text-[11px] text-[#B4B4BC]">
                      {details.status}
                    </span>
                  )}
                </div>

                <h2
                  style={{ fontFamily: 'var(--font-display)' }}
                  className="text-2xl sm:text-4xl font-bold text-white tracking-tight drop-shadow-md"
                >
                  {details.title}
                </h2>
                {details.tagline && (
                  <p className="text-xs sm:text-sm italic text-[#B3B3B3] mt-1">
                    {details.tagline}
                  </p>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="px-5 sm:px-8 pb-8 pt-4 space-y-8">
              {/* Primary Actions & Meta */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handlePlayPrimary}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] text-white font-bold text-sm transition shadow cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {details.mediaType === 'tv'
                      ? `Play S${selectedSeason} E${firstEpisodeNumber}`
                      : 'Play Movie'}
                  </button>

                  {details.officialTrailer && (
                    <button
                      type="button"
                      onClick={() =>
                        onPlayTrailer({ ...details, preferredMode: 'trailer' })
                      }
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-white/10 hover:bg-white/20 text-white font-semibold text-sm border border-white/20 transition cursor-pointer"
                    >
                      <Film className="w-4 h-4" />
                      Trailer
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onToggleSave(details)}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold border transition cursor-pointer ${
                      saved
                        ? 'bg-white text-[#080808] border-white'
                        : 'bg-white/10 text-white border-white/20 hover:border-white/50'
                    }`}
                  >
                    {saved ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    {saved ? 'In My List' : 'My List'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleLike(details)}
                    aria-label={liked ? 'Unlike title' : 'Like title'}
                    className={`p-2.5 rounded-md border transition cursor-pointer ${
                      liked
                        ? 'bg-[#E50914]/20 border-[#E50914] text-[#E50914]'
                        : 'bg-white/10 border-white/20 text-white hover:border-white/50'
                    }`}
                  >
                    <ThumbsUp className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm text-[#B3B3B3]">
                  {details.voteAverage > 0 && (
                    <span className="inline-flex items-center gap-1 font-bold text-[#46D369]">
                      <Star className="w-4 h-4 fill-current" />
                      {details.voteAverage.toFixed(1)}
                      <span className="text-[#808080] font-normal">
                        ({details.voteCount?.toLocaleString()})
                      </span>
                    </span>
                  )}
                  {details.releaseDate && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-[#808080]" />
                      {details.releaseDate}
                    </span>
                  )}
                  {details.runtime && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-[#808080]" />
                      {formatRuntime(details.runtime)}
                    </span>
                  )}
                  {details.numberOfSeasons && (
                    <span>
                      {details.numberOfSeasons} Season{details.numberOfSeasons > 1 ? 's' : ''}
                      {details.numberOfEpisodes ? ` · ${details.numberOfEpisodes} Episodes` : ''}
                    </span>
                  )}
                </div>
              </div>

              {/* Overview & Genres */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-3">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-[#808080]">
                    Synopsis
                  </h3>
                  <p className="text-sm sm:text-base text-[#E5E5E5] leading-relaxed">
                    {details.overview || 'No synopsis is currently available for this title.'}
                  </p>
                </div>

                <div className="space-y-4 text-sm">
                  {details.genres?.length > 0 && (
                    <div>
                      <span className="block text-xs font-bold uppercase tracking-wider text-[#808080] mb-1.5">
                        Genres
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {details.genres.map((g) => (
                          <span
                            key={g.id}
                            className="px-2.5 py-1 rounded-full bg-white/10 text-xs text-white border border-white/10"
                          >
                            {g.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {directors.length > 0 && (
                    <div>
                      <span className="block text-xs font-bold uppercase tracking-wider text-[#808080] mb-1.5">
                        Director{directors.length > 1 ? 's' : ''}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {directors.map((dir) => (
                          <button
                            key={dir.id}
                            type="button"
                            onClick={() => onSelectPerson?.(dir)}
                            className="px-2.5 py-1 rounded-full bg-white/10 hover:bg-[#E50914] text-xs text-white border border-white/10 transition cursor-pointer"
                          >
                            {dir.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Lawful Watch Providers */}
                  {regionalProviders &&
                    (regionalProviders.flatrate?.length ||
                      regionalProviders.rent?.length ||
                      regionalProviders.buy?.length) && (
                      <div>
                        <span className="block text-xs font-bold uppercase tracking-wider text-[#808080] mb-2">
                          Where to Watch ({region})
                        </span>
                        <div className="flex flex-wrap gap-2 mb-2">
                          {(
                            regionalProviders.flatrate ||
                            regionalProviders.rent ||
                            regionalProviders.buy ||
                            []
                          )
                            .slice(0, 5)
                            .map((p) => {
                              const logo = getImageUrl(p.logo_path, IMAGE_SIZES.logo);
                              return (
                                <div
                                  key={p.provider_id}
                                  title={p.provider_name}
                                  className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#141414] border border-white/10"
                                >
                                  {logo && (
                                    <img
                                      src={logo}
                                      alt={p.provider_name}
                                      className="w-5 h-5 rounded"
                                    />
                                  )}
                                  <span className="text-[11px] text-[#E5E5E5]">
                                    {p.provider_name}
                                  </span>
                                </div>
                              );
                            })}
                        </div>
                        {regionalProviders.link && (
                          <a
                            href={regionalProviders.link}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-[#E50914] hover:underline"
                          >
                            View all lawful providers on TMDB / JustWatch
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}
                </div>
              </div>

              {/* Cast */}
              {details.cast?.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <Users className="w-4 h-4 text-[#E50914]" />
                    <h3 className="text-sm font-bold uppercase tracking-wider text-white">
                      Top Cast
                    </h3>
                  </div>
                  <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
                    {details.cast.slice(0, 12).map((person) => {
                      const avatar = getImageUrl(person.profile_path, IMAGE_SIZES.profile);
                      return (
                        <button
                          key={`${person.id}-${person.character}`}
                          type="button"
                          onClick={() => onSelectPerson?.(person)}
                          className="group/cast text-left shrink-0 w-24 sm:w-28 rounded-lg bg-[#141414] border border-white/10 hover:border-[#E50914]/60 overflow-hidden transition cursor-pointer"
                        >
                          <div className="aspect-[3/4] bg-[#222222] flex items-center justify-center overflow-hidden">
                            {avatar ? (
                              <img
                                src={avatar}
                                alt={person.name}
                                loading="lazy"
                                className="w-full h-full object-cover transition-transform duration-300 group-hover/cast:scale-105"
                              />
                            ) : (
                              <span className="text-sm font-bold text-[#808080]">
                                {person.name
                                  .split(' ')
                                  .map((n) => n[0])
                                  .slice(0, 2)
                                  .join('')}
                              </span>
                            )}
                          </div>
                          <div className="p-2">
                            <p className="text-xs font-semibold text-white truncate group-hover/cast:text-[#E50914] transition-colors">
                              {person.name}
                            </p>
                            {person.character && (
                              <p className="text-[11px] text-[#808080] truncate">
                                {person.character}
                              </p>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TV Seasons & Episodes */}
              {details.mediaType === 'tv' && regularSeasons.length > 0 && (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <h3 className="text-base sm:text-lg font-bold text-white">
                      Episodes
                    </h3>
                    <select
                      value={selectedSeason}
                      onChange={(e) => setSelectedSeason(Number(e.target.value))}
                      aria-label="Select season"
                      className="rounded-md bg-[#141414] border border-white/20 px-3 py-1.5 text-sm text-white focus:outline-none focus:border-[#E50914]"
                    >
                      {regularSeasons.map((s) => (
                        <option key={s.id || s.season_number} value={s.season_number}>
                          {s.name} ({s.episode_count} episodes)
                        </option>
                      ))}
                    </select>
                  </div>

                  {seasonLoading ? (
                    <div className="space-y-3">
                      {Array.from({ length: 3 }).map((_, idx) => (
                        <div key={idx} className="h-24 rounded-lg skeleton-shimmer" />
                      ))}
                    </div>
                  ) : seasonData?.episodes?.length > 0 ? (
                    <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                      {seasonData.episodes.map((ep) => {
                        const still = getImageUrl(ep.still_path, IMAGE_SIZES.still);
                        const progress = getEpisodeProgress
                          ? getEpisodeProgress(details, {
                              season: selectedSeason,
                              episode: ep.episode_number,
                            })
                          : getPlaybackProgress(details, {
                              season: selectedSeason,
                              episode: ep.episode_number,
                            });
                        const watched = isEpisodeWatched
                          ? isEpisodeWatched(details, {
                              season: selectedSeason,
                              episode: ep.episode_number,
                            })
                          : Boolean(progress?.completed);
                        const progressPct =
                          watched
                            ? 100
                            : progress?.duration > 0
                            ? Math.min(100, Math.round((progress.currentTime / progress.duration) * 100))
                            : 0;

                        return (
                          <div
                            key={ep.id}
                            onClick={() => handlePlayEpisode(ep)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handlePlayEpisode(ep);
                              }
                            }}
                            className="group/ep flex flex-col sm:flex-row gap-3 sm:gap-4 p-3 rounded-xl bg-[#141414] border border-white/10 hover:border-[#E50914]/60 hover:bg-[#1b1b1b] transition cursor-pointer"
                          >
                            <div className="relative w-full sm:w-40 aspect-video rounded-lg bg-[#222222] overflow-hidden shrink-0">
                              {still ? (
                                <img
                                  src={still}
                                  alt={ep.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-xs text-[#808080]">
                                  Episode {ep.episode_number}
                                </div>
                              )}
                              <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover/ep:opacity-100 transition-opacity">
                                <span className="w-9 h-9 rounded-full bg-[#E50914] text-white flex items-center justify-center shadow-lg">
                                  <Play className="w-4 h-4 fill-current ml-0.5" />
                                </span>
                              </div>
                              {progressPct > 0 && (
                                <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                                  <div
                                    className="h-full bg-[#E50914]"
                                    style={{ width: `${progressPct}%` }}
                                  />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <h4 className="text-sm font-bold text-white truncate group-hover/ep:text-[#E50914] transition-colors">
                                  {ep.episode_number}. {ep.name}
                                </h4>
                                <div className="flex items-center gap-2 shrink-0">
                                  {watched && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#46D369]/15 border border-[#46D369]/30 text-[10px] font-bold text-[#46D369]">
                                      <Check className="w-2.5 h-2.5" />
                                      Watched
                                    </span>
                                  )}
                                  {ep.runtime && (
                                    <span className="text-xs text-[#808080]">
                                      {ep.runtime}m
                                    </span>
                                  )}
                                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 text-[11px] font-semibold text-white group-hover/ep:bg-[#E50914] transition-colors">
                                    <Play className="w-2.5 h-2.5 fill-current" />
                                    Play
                                  </span>
                                </div>
                              </div>
                              {ep.air_date && (
                                <p className="text-[11px] text-[#808080] mt-0.5">
                                  Aired {ep.air_date}
                                  {progressPct > 0 ? ` · ${progressPct}% watched` : ''}
                                </p>
                              )}
                              {ep.overview && (
                                <p className="text-xs text-[#B3B3B3] line-clamp-2 mt-1.5 leading-relaxed">
                                  {ep.overview}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-sm text-[#808080]">No episode details available for this season.</p>
                  )}
                </div>
              )}

              {/* Similar & Recommended */}
              {(details.recommendations?.length > 0 || details.similar?.length > 0) && (
                <div className="space-y-6">
                  {details.recommendations?.length > 0 && (
                    <RelatedGrid
                      heading="Recommended Next"
                      items={details.recommendations.slice(0, 6)}
                      onSelect={onSelectTitle}
                    />
                  )}
                  {details.similar?.length > 0 && (
                    <RelatedGrid
                      heading="More Like This"
                      items={details.similar.slice(0, 6)}
                      onSelect={onSelectTitle}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}

function RelatedGrid({ heading, items, onSelect }) {
  return (
    <div>
      <h3 className="text-base sm:text-lg font-bold text-white mb-3">{heading}</h3>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        {items.map((item) => {
          const thumb = getImageUrl(
            item.backdropPath || item.posterPath,
            item.backdropPath ? IMAGE_SIZES.backdropMd : IMAGE_SIZES.posterSm
          );
          return (
            <button
              key={`${item.mediaType}-${item.id}`}
              type="button"
              onClick={() => onSelect(item)}
              className="group text-left rounded-xl bg-[#141414] border border-white/10 hover:border-white/30 overflow-hidden transition cursor-pointer"
            >
              <div className="relative aspect-video bg-[#222222] overflow-hidden">
                {thumb ? (
                  <img
                    src={thumb}
                    alt={item.title}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#808080]">
                    No Image
                  </div>
                )}
                {item.voteAverage > 0 && (
                  <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold text-[#46D369]">
                    ★ {item.voteAverage.toFixed(1)}
                  </span>
                )}
              </div>
              <div className="p-2.5">
                <p className="text-xs sm:text-sm font-semibold text-white truncate">
                  {item.title}
                </p>
                <p className="text-[11px] text-[#808080] mt-0.5">
                  {item.year || 'N/A'} · {item.mediaType === 'tv' ? 'Series' : 'Movie'}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
