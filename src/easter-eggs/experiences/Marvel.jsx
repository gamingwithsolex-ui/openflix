import React, { useMemo, useState } from 'react';
import { Calendar, Clock, Film, Search, Tv, X, ArrowUpRight } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../../services/tmdbService';
import { MCU_FILMS, MCU_PHASES, MCU_SERIES_REFERENCE } from '../data/mcuTimeline';

function formatReleaseDate(dateStr) {
  if (!dateStr) return 'TBA';
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function McuPosterCard({ film, orderMode, onSelect }) {
  const [imgFailed, setImgFailed] = useState(false);
  const posterUrl = film.posterPath && !imgFailed ? getImageUrl(film.posterPath, IMAGE_SIZES.poster) : '';
  const orderNumber = orderMode === 'chrono' ? film.chronoOrder : film.releaseOrder;

  return (
    <button
      type="button"
      onClick={() => onSelect(film)}
      className="ee-mcu-card group text-left"
    >
      <div className="ee-mcu-poster">
        {posterUrl ? (
          <img
            src={posterUrl}
            alt={film.title}
            loading="lazy"
            decoding="async"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#231214] to-[#0d0d10]">
            <Film className="w-7 h-7 text-red-500/80 mb-2" />
            <span className="text-xs font-semibold text-white/85">{film.title}</span>
          </div>
        )}
        <span className="ee-mcu-order-badge">#{orderNumber}</span>
        <span className="ee-mcu-phase-badge">P{film.phase}</span>
      </div>
      <div className="ee-mcu-card-body">
        <h3 className="ee-mcu-card-title">{film.title}</h3>
        <div className="ee-mcu-card-meta">
          <span>{film.year}</span>
          <span aria-hidden="true">·</span>
          <span>{orderMode === 'chrono' ? `Set ${film.timelineYear}` : formatReleaseDate(film.releaseDate)}</span>
        </div>
      </div>
    </button>
  );
}

export default function Marvel({ onClose, onOpenMovie, onContinueRegularSearch }) {
  const [contentKind, setContentKind] = useState('films'); // 'films' | 'series'
  const [orderMode, setOrderMode] = useState('release'); // 'release' | 'chrono'
  const [selectedPhase, setSelectedPhase] = useState('all'); // 'all' | 1..6
  const [filterQuery, setFilterQuery] = useState('');
  const [selectedFilm, setSelectedFilm] = useState(null);

  const visibleFilms = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const sorted = [...MCU_FILMS].sort((a, b) =>
      orderMode === 'chrono' ? a.chronoOrder - b.chronoOrder : a.releaseOrder - b.releaseOrder
    );
    return sorted.filter((f) => {
      if (selectedPhase !== 'all' && f.phase !== selectedPhase) return false;
      if (q && !f.title.toLowerCase().includes(q) && !String(f.year).includes(q)) return false;
      return true;
    });
  }, [orderMode, selectedPhase, filterQuery]);

  const visibleSeries = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return MCU_SERIES_REFERENCE.filter((s) => {
      if (selectedPhase !== 'all' && s.phase !== selectedPhase) return false;
      if (q && !s.title.toLowerCase().includes(q) && !String(s.year).includes(q)) return false;
      return true;
    });
  }, [selectedPhase, filterQuery]);

  const activePhaseMeta =
    selectedPhase === 'all'
      ? null
      : MCU_PHASES.find((p) => p.id === selectedPhase) || null;

  return (
    <div className="ee-marvel">
      <div className="ee-marvel-hero">
        <div className="ee-marvel-kicker">
          <span>MARVEL STUDIOS</span>
          <span aria-hidden="true">·</span>
          <span>THEATRICAL TIMELINE ARCHIVE</span>
        </div>
        <h1 className="ee-marvel-title">Marvel Cinematic Universe</h1>
        <p className="ee-marvel-subtitle">
          Every theatrical chapter from The Infinity Saga through Phase Six, organized by release date or in-universe chronology.
        </p>

        {/* Controls Bar */}
        <div className="ee-marvel-controls">
          <div className="ee-marvel-segmented" role="tablist" aria-label="Content type">
            <button
              type="button"
              role="tab"
              aria-selected={contentKind === 'films'}
              onClick={() => setContentKind('films')}
              className={`ee-marvel-seg-btn ${contentKind === 'films' ? 'is-active' : ''}`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Theatrical Films ({MCU_FILMS.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={contentKind === 'series'}
              onClick={() => setContentKind('series')}
              className={`ee-marvel-seg-btn ${contentKind === 'series' ? 'is-active' : ''}`}
            >
              <Tv className="w-3.5 h-3.5" />
              <span>TV Series ({MCU_SERIES_REFERENCE.length})</span>
            </button>
          </div>

          {contentKind === 'films' && (
            <div className="ee-marvel-segmented" role="tablist" aria-label="Timeline ordering">
              <button
                type="button"
                role="tab"
                aria-selected={orderMode === 'release'}
                onClick={() => setOrderMode('release')}
                className={`ee-marvel-seg-btn ${orderMode === 'release' ? 'is-active' : ''}`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>Release Order</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={orderMode === 'chrono'}
                onClick={() => setOrderMode('chrono')}
                className={`ee-marvel-seg-btn ${orderMode === 'chrono' ? 'is-active' : ''}`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Chronological</span>
              </button>
            </div>
          )}

          <div className="ee-marvel-search">
            <Search className="w-4 h-4 text-white/45 shrink-0" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter by title or year..."
              aria-label="Filter MCU timeline"
              className="w-full bg-transparent text-sm text-white placeholder-white/40 focus:outline-none"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                aria-label="Clear timeline filter"
                className="p-0.5 text-white/50 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Phase Filter Pills */}
        <div className="ee-marvel-phases" role="tablist" aria-label="MCU Phases">
          <button
            type="button"
            role="tab"
            aria-selected={selectedPhase === 'all'}
            onClick={() => setSelectedPhase('all')}
            className={`ee-marvel-phase-pill ${selectedPhase === 'all' ? 'is-active' : ''}`}
          >
            All Phases
          </button>
          {MCU_PHASES.map((phase) => (
            <button
              key={phase.id}
              type="button"
              role="tab"
              aria-selected={selectedPhase === phase.id}
              onClick={() => setSelectedPhase(phase.id)}
              className={`ee-marvel-phase-pill ${selectedPhase === phase.id ? 'is-active' : ''}`}
            >
              {phase.label}
            </button>
          ))}
        </div>

        {activePhaseMeta && (
          <div className="ee-marvel-phase-banner">
            <span className="font-semibold text-white">{activePhaseMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span>{activePhaseMeta.saga}</span>
            <span aria-hidden="true">·</span>
            <span>{activePhaseMeta.years}</span>
            <span aria-hidden="true">·</span>
            <span className="italic">{activePhaseMeta.tagline}</span>
          </div>
        )}
      </div>

      {/* Main Content */}
      <div className="ee-marvel-body">
        {contentKind === 'films' ? (
          visibleFilms.length > 0 ? (
            <div className="ee-mcu-grid" key={`${orderMode}-${selectedPhase}`}>
              {visibleFilms.map((film) => (
                <McuPosterCard
                  key={film.id}
                  film={film}
                  orderMode={orderMode}
                  onSelect={setSelectedFilm}
                />
              ))}
            </div>
          ) : (
            <p className="ee-marvel-empty">No theatrical films match your filter.</p>
          )
        ) : (
          <div>
            <p className="ee-marvel-note">
              Television series and Special Presentations are listed separately from theatrical feature films.
            </p>
            {visibleSeries.length > 0 ? (
              <div className="ee-mcu-series-list">
                {visibleSeries.map((show) => (
                  <div key={show.id} className="ee-mcu-series-row">
                    <div>
                      <h3 className="text-sm sm:text-base font-semibold text-white">{show.title}</h3>
                      <p className="text-xs text-white/55 mt-0.5">
                        Phase {show.phase} · {show.format}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-white/70 shrink-0">
                      {formatReleaseDate(show.releaseDate)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="ee-marvel-empty">No television series match your filter.</p>
            )}
          </div>
        )}

        {onContinueRegularSearch && (
          <div className="ee-marvel-footer">
            <button
              type="button"
              onClick={() => {
                onClose?.();
                onContinueRegularSearch();
              }}
              className="ee-marvel-catalog-btn"
            >
              View regular search results
            </button>
          </div>
        )}
      </div>

      {/* Inline Film Detail Sheet */}
      {selectedFilm && (
        <div
          className="ee-mcu-detail-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={selectedFilm.title}
          onClick={() => setSelectedFilm(null)}
        >
          <div className="ee-mcu-detail-card" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setSelectedFilm(null)}
              aria-label="Close film details"
              className="ee-mcu-detail-close"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="ee-mcu-detail-inner">
              {selectedFilm.posterPath && (
                <img
                  src={getImageUrl(selectedFilm.posterPath, IMAGE_SIZES.poster)}
                  alt={selectedFilm.title}
                  className="ee-mcu-detail-poster"
                />
              )}
              <div className="ee-mcu-detail-copy">
                <p className="ee-mcu-detail-kicker">
                  Phase {selectedFilm.phase} · {selectedFilm.saga === 'infinity' ? 'The Infinity Saga' : 'The Multiverse Saga'} · Theatrical Film
                </p>
                <h2 className="ee-mcu-detail-title">{selectedFilm.title}</h2>
                <div className="ee-mcu-detail-meta">
                  <span>Released {formatReleaseDate(selectedFilm.releaseDate)}</span>
                  <span aria-hidden="true">·</span>
                  <span>Timeline: {selectedFilm.timelineYear}</span>
                  <span aria-hidden="true">·</span>
                  <span>Release #{selectedFilm.releaseOrder}</span>
                  <span aria-hidden="true">·</span>
                  <span>Chronological #{selectedFilm.chronoOrder}</span>
                </div>
                <p className="ee-mcu-detail-overview">
                  {selectedFilm.overview || 'Theatrical Marvel Cinematic Universe feature film.'}
                </p>
                {selectedFilm.tmdbId && onOpenMovie && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = { mediaType: 'movie', id: selectedFilm.tmdbId };
                      setSelectedFilm(null);
                      onClose?.();
                      onOpenMovie(target);
                    }}
                    className="ee-mcu-open-btn"
                  >
                    <span>Open in CINOVA</span>
                    <ArrowUpRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
