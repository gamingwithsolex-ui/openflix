import React, { useEffect, useRef, useState } from 'react';
import { Check, Film, Loader2, Play, RefreshCw, X } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import { useOverlayLifecycle, useOverlayPresence } from '../hooks/useOverlayLifecycle';

function useIsMobileSheet() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia('(max-width: 1023px)');
    const onChange = (e) => setIsMobile(e.matches);
    setIsMobile(mql.matches);
    if (mql.addEventListener) {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    mql.addListener?.(onChange);
    return () => mql.removeListener?.(onChange);
  }, []);

  return isMobile;
}

export default function EpisodeNavigatorPanel({
  open,
  onClose,
  seasons = [],
  selectedSeason,
  onSelectSeason,
  episodes = [],
  loading = false,
  error = null,
  onRetrySeason,
  activeSeason,
  activeEpisode,
  onSelectEpisode,
  getEpisodeProgress,
  isEpisodeWatched,
  target,
}) {
  const isMobileSheet = useIsMobileSheet();
  const presence = useOverlayPresence(open);
  const sheetRef = useRef(null);

  const { dataPhase } = useOverlayLifecycle({
    open: presence.open && isMobileSheet,
    phase: presence.phase,
    onClose,
    lockScroll: false,
    managesInert: false,
    trapFocus: isMobileSheet,
    dialogRef: sheetRef,
  });

  if (!presence.mounted) return null;

  const panelPhase = isMobileSheet ? dataPhase : presence.open ? 'enter' : 'exit';

  const orderedSeasons = [...(Array.isArray(seasons) ? seasons : [])]
    .filter((s) => s && Number.isInteger(Number(s.season_number)) && Number(s.season_number) >= 0)
    .sort((a, b) => {
      // Show regular seasons (1..N) first, then Season 0 Specials at the end
      if (a.season_number === 0) return 1;
      if (b.season_number === 0) return -1;
      return a.season_number - b.season_number;
    });

  return (
    <>
      {/* Mobile backdrop */}
      <div
        onClick={() => {
          if (panelPhase !== 'exit') onClose();
        }}
        data-phase={panelPhase}
        className="lg:hidden fixed inset-0 z-30 cinova-overlay-backdrop"
        aria-hidden="true"
      />

      <aside
        ref={sheetRef}
        data-phase={panelPhase}
        role={isMobileSheet ? 'dialog' : undefined}
        aria-modal={isMobileSheet ? 'true' : undefined}
        aria-hidden={panelPhase === 'exit' ? 'true' : undefined}
        aria-label="Season and episode navigator"
        className="fixed inset-x-0 bottom-0 z-40 max-h-[78dvh] rounded-t-2xl bg-[#141414] border-t border-white/15 shadow-2xl flex flex-col cinova-sheet-mobile-only lg:static lg:z-auto lg:w-88 xl:w-96 lg:max-h-full lg:rounded-none lg:border-t-0 lg:border-l lg:border-white/10 shrink-0"
      >
        {/* Header & Season Selector */}
        <div className="p-3.5 sm:p-4 bg-[#080808] border-b border-white/10 flex flex-col gap-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              Season & Episodes
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close episodes panel"
              className="p-1.5 rounded-full bg-white/10 hover:bg-[#E50914] text-white transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {orderedSeasons.length > 0 && (
            <select
              value={selectedSeason}
              onChange={(e) => onSelectSeason(Number(e.target.value))}
              aria-label="Select season"
              className="w-full rounded-lg bg-[#181818] border border-white/15 px-3 py-2 text-xs sm:text-sm font-semibold text-white focus:outline-none focus:border-[#E50914]"
            >
              {orderedSeasons.map((s) => (
                <option key={s.id || s.season_number} value={s.season_number}>
                  {s.season_number === 0 ? `${s.name || 'Specials'} (Season 0)` : s.name || `Season ${s.season_number}`}
                  {s.episode_count ? ` · ${s.episode_count} episodes` : ''}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Episode List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 safe-bottom">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#B3B3B3]">
              <Loader2 className="w-6 h-6 text-[#E50914] animate-spin" />
              <span>Loading season episodes...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-[#181818] border border-white/10 p-4 text-center space-y-2">
              <p className="text-xs text-[#B3B3B3]">{error}</p>
              {onRetrySeason && (
                <button
                  type="button"
                  onClick={onRetrySeason}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          ) : episodes.length === 0 ? (
            <div className="rounded-xl bg-[#181818] border border-white/10 p-6 text-center text-xs text-[#808080]">
              No episode metadata is currently available for this season.
            </div>
          ) : (
            episodes.map((ep) => {
              const isCurrent =
                Number(selectedSeason) === Number(activeSeason) &&
                Number(ep.episode_number) === Number(activeEpisode);
              const progress = getEpisodeProgress?.(target, {
                season: selectedSeason,
                episode: ep.episode_number,
              });
              const watched = isEpisodeWatched
                ? isEpisodeWatched(target, {
                    season: selectedSeason,
                    episode: ep.episode_number,
                  })
                : Boolean(progress?.completed);
              const pct = watched
                ? 100
                : progress?.duration > 0
                ? Math.min(99, Math.round((progress.currentTime / progress.duration) * 100))
                : 0;
              const still = getImageUrl(ep.still_path, IMAGE_SIZES.still);

              return (
                <button
                  key={ep.id || `${selectedSeason}-${ep.episode_number}`}
                  type="button"
                  onClick={() => onSelectEpisode(selectedSeason, ep)}
                  className={`w-full text-left rounded-xl p-2.5 border transition flex gap-3 cursor-pointer ${
                    isCurrent
                      ? 'bg-[#E50914]/15 border-[#E50914]'
                      : 'bg-[#181818] border-white/10 hover:border-white/30 hover:bg-[#1f1f1f]'
                  }`}
                >
                  <div className="relative w-28 sm:w-32 aspect-video rounded-lg overflow-hidden bg-[#101010] shrink-0">
                    {still ? (
                      <img
                        src={still}
                        alt={ep.name || `Episode ${ep.episode_number}`}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#808080]">
                        <Film className="w-5 h-5" />
                      </div>
                    )}

                    <div className="absolute inset-0 bg-black/30 flex items-center justify-center">
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center ${
                          isCurrent ? 'bg-[#E50914] text-white' : 'bg-black/70 text-white'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </span>
                    </div>

                    {pct > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25">
                        <div
                          className={`h-full ${watched ? 'bg-[#46D369]' : 'bg-[#E50914]'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-bold text-[#E50914]">
                        E{ep.episode_number}
                        {ep.runtime ? ` · ${ep.runtime}m` : ''}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {isCurrent && (
                          <span className="px-1.5 py-0.5 rounded bg-[#E50914] text-[9px] font-extrabold uppercase text-white">
                            Playing
                          </span>
                        )}
                        {watched && (
                          <span
                            title="Watched"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#46D369]/15 text-[9px] font-bold text-[#46D369]"
                          >
                            <Check className="w-2.5 h-2.5" />
                            Watched
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs font-bold text-white truncate mt-0.5">
                      {ep.name || `Episode ${ep.episode_number}`}
                    </p>
                    {ep.overview && (
                      <p className="text-[11px] text-[#B3B3B3] line-clamp-2 mt-1 leading-snug">
                        {ep.overview}
                      </p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>
    </>
  );
}
