import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Clapperboard, Film, MapPin, Star, Tv, User, X } from 'lucide-react';
import { getImageUrl, getPersonDetails, IMAGE_SIZES } from '../services/tmdbService';
import { ModalSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';
import { useOverlayLifecycle } from '../hooks/useOverlayLifecycle';

export default function PersonDetailsModal({
  person,
  open = true,
  phase = 'enter',
  onSelectTitle,
  onClose,
}) {
  const [details, setDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [creditTab, setCreditTab] = useState('all');
  const dialogRef = useRef(null);

  const { dataPhase } = useOverlayLifecycle({
    open: Boolean(person?.id) && open,
    phase,
    onClose,
    dialogRef,
  });

  useEffect(() => {
    if (!person?.id) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setDetails(null);

    getPersonDetails(person.id, { signal: controller.signal })
      .then((data) => {
        setDetails(data);
        if (data?.directingCredits?.length > 0 && data?.knownForDepartment === 'Directing') {
          setCreditTab('directing');
        } else {
          setCreditTab('all');
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || 'Unable to load person details.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [person?.id]);

  if (!person) return null;

  const active = details || person;
  const portrait = getImageUrl(active.profilePath, IMAGE_SIZES.posterMd);

  const visibleCredits = !details
    ? []
    : creditTab === 'directing'
    ? details.directingCredits
    : creditTab === 'acting'
    ? details.actingCredits
    : details.knownForDepartment === 'Directing' && details.directingCredits.length > 0
    ? [...details.directingCredits, ...details.actingCredits]
    : [...details.actingCredits, ...details.directingCredits, ...details.otherCrewCredits];

  const dedupedCredits = [];
  const seen = new Set();
  for (const c of visibleCredits) {
    const k = `${c.mediaType}-${c.id}`;
    if (!seen.has(k)) {
      seen.add(k);
      dedupedCredits.push(c);
    }
  }

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-2 sm:p-6 md:p-10 cinova-overlay-backdrop"
      data-phase={dataPhase}
      role="dialog"
      aria-modal="true"
      aria-hidden={dataPhase === 'exit' ? 'true' : undefined}
      aria-label={active.name}
      onClick={() => {
        if (dataPhase !== 'exit') onClose();
      }}
    >
      <div
        ref={dialogRef}
        data-phase={dataPhase}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl rounded-2xl bg-[#181818] border border-white/15 shadow-2xl overflow-hidden my-auto cinova-overlay-panel"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close person details"
          className="absolute top-4 right-4 z-30 w-9 h-9 rounded-full bg-[#080808]/85 hover:bg-[#E50914] border border-white/20 text-white flex items-center justify-center transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {loading ? (
          <ModalSkeleton />
        ) : error ? (
          <ErrorState title="Unable to load profile" message={error} onRetry={onClose} />
        ) : (
          <div className="p-5 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row gap-6 items-start">
              <div className="w-32 sm:w-44 aspect-[3/4] rounded-xl overflow-hidden bg-[#141414] border border-white/10 shrink-0 flex items-center justify-center">
                {portrait ? (
                  <img src={portrait} alt={active.name} className="w-full h-full object-cover" />
                ) : (
                  <User className="w-12 h-12 text-[#808080]" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-3">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-[#E50914] text-[11px] font-bold uppercase tracking-wider text-white">
                  <Clapperboard className="w-3 h-3" />
                  {active.knownForDepartment || 'Talent'}
                </span>
                <h2 className="text-2xl sm:text-4xl font-black text-white tracking-tight">
                  {active.name}
                </h2>
                <div className="flex flex-wrap gap-4 text-xs text-[#B3B3B3]">
                  {details?.birthday && (
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#808080]" />
                      Born {details.birthday}
                      {details.deathday ? ` — ${details.deathday}` : ''}
                    </span>
                  )}
                  {details?.placeOfBirth && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#808080]" />
                      {details.placeOfBirth}
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-[#E5E5E5] leading-relaxed line-clamp-6">
                  {details?.biography || 'No biography is currently available from TMDB.'}
                </p>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h3 className="text-base sm:text-lg font-bold text-white">Known Credits</h3>
                <div className="flex items-center gap-1.5 bg-[#141414] border border-white/10 rounded-lg p-1 text-xs">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'acting', label: `Acting (${details?.actingCredits?.length || 0})` },
                    { id: 'directing', label: `Directing (${details?.directingCredits?.length || 0})` },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCreditTab(tab.id)}
                      className={`px-3 py-1 rounded-md font-semibold transition cursor-pointer ${
                        creditTab === tab.id
                          ? 'bg-[#E50914] text-white'
                          : 'text-[#B3B3B3] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {dedupedCredits.length === 0 ? (
                <p className="text-sm text-[#808080]">No credits found for this category.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 sm:gap-4 max-h-[380px] overflow-y-auto pr-1">
                  {dedupedCredits.slice(0, 24).map((credit) => {
                    const thumb = getImageUrl(credit.posterPath || credit.backdropPath, IMAGE_SIZES.posterSm);
                    return (
                      <button
                        key={`${credit.mediaType}-${credit.id}`}
                        type="button"
                        onClick={() => {
                          onClose();
                          onSelectTitle(credit);
                        }}
                        className="group text-left rounded-xl bg-[#141414] border border-white/10 hover:border-[#E50914]/60 overflow-hidden transition cursor-pointer"
                      >
                        <div className="relative aspect-[2/3] bg-[#222222] overflow-hidden">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={credit.title}
                              loading="lazy"
                              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#808080]">
                              {credit.mediaType === 'tv' ? <Tv className="w-7 h-7" /> : <Film className="w-7 h-7" />}
                            </div>
                          )}
                          {credit.voteAverage > 0 && (
                            <span className="absolute top-2 right-2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-[#46D369]">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {credit.voteAverage.toFixed(1)}
                            </span>
                          )}
                        </div>
                        <div className="p-2.5">
                          <p className="text-xs font-bold text-white truncate">{credit.title}</p>
                          <p className="text-[11px] text-[#808080] truncate mt-0.5">
                            {credit.character || credit.job || (credit.year || 'N/A')}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
}
