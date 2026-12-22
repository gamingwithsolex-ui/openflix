import React, { useState } from 'react';
import { Star } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import MovieRow from './MovieRow';
import { RowSkeleton } from './LoadingSkeleton';
import ErrorState from './ErrorState';

const MOBILE_CATEGORY_CHIPS = [
  { id: 'home', label: 'All' },
  { id: 'movies', label: 'Movies' },
  { id: 'tv', label: 'TV Shows' },
  { id: 'kdrama', label: 'K-Drama' },
  { id: 'anime', label: 'Anime' },
  { id: 'trending', label: 'Trending' },
];

const GENRE_EXPLORER_OPTIONS = [
  { key: 'actionMovies', label: 'Action' },
  { key: 'sciFiMovies', label: 'Sci-Fi' },
  { key: 'thrillerMovies', label: 'Thriller' },
  { key: 'comedyMovies', label: 'Comedy' },
];

/**
 * Horizontally scrollable mobile category chip bar shown below the sticky top bar.
 */
export function MobileCategoryRail({ activeTab, onNavigate }) {
  return (
    <nav
      aria-label="Browse categories"
      className="md:hidden flex items-center gap-2 overflow-x-auto no-scrollbar px-4 pt-1 pb-2.5"
    >
      {MOBILE_CATEGORY_CHIPS.map((chip) => {
        const isActive = activeTab === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onNavigate(chip.id)}
            className={`shrink-0 h-9 px-4 rounded-full text-sm font-semibold border transition cursor-pointer ${
              isActive
                ? 'bg-white text-black border-white'
                : 'bg-white/[0.12] border-white/[0.14] text-white hover:bg-white/[0.18]'
            }`}
          >
            {chip.label}
          </button>
        );
      })}
    </nav>
  );
}

/**
 * Segmented Movies / TV Shows toggle pill shared across Popular and Top Rated sections.
 */
export function SegmentedTabToggle({ value, onChange, ariaLabel = 'Switch media type' }) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex items-center p-[3px] rounded-full bg-white/[0.10] border border-white/[0.12]"
    >
      {[
        { id: 'movies', label: 'Movies' },
        { id: 'tv', label: 'TV Shows' },
      ].map((option) => {
        const active = value === option.id;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.id)}
            className={`h-7 sm:h-8 px-3.5 sm:px-4 rounded-full text-xs font-semibold transition cursor-pointer ${
              active
                ? 'bg-white text-black'
                : 'text-[rgba(235,235,245,0.72)] hover:text-white'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function RankedPosterThumb({ item }) {
  const [imgError, setImgError] = useState(false);
  const posterUrl = !imgError ? getImageUrl(item.posterPath, IMAGE_SIZES.posterSm) : null;

  return (
    <div className="relative w-16 h-24 rounded-xl overflow-hidden bg-[#1C1C22] shrink-0 flex items-center justify-center">
      {posterUrl ? (
        <img
          src={posterUrl}
          alt={item.title}
          loading="lazy"
          decoding="async"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span
          style={{ fontFamily: 'var(--font-display)' }}
          className="text-3xl font-bold text-white/40"
        >
          {item.title?.slice(0, 1)?.toUpperCase() || 'C'}
        </span>
      )}
    </div>
  );
}

/**
 * Editorial ranked list for Top Rated Movies / TV Shows with a segmented tab switcher.
 */
export function TopRatedRankedSection({
  activeMediaTab,
  onMediaTabChange,
  moviesSection,
  tvSection,
  genreMap = {},
  onRetryMovies,
  onRetryTv,
  onOpenDetails,
}) {
  const currentSection = activeMediaTab === 'tv' ? tvSection : moviesSection;
  const items = (currentSection?.items || []).slice(0, 6);

  if (currentSection?.loading && items.length === 0) {
    return <RowSkeleton count={4} />;
  }

  if (currentSection?.error && items.length === 0) {
    return (
      <ErrorState
        compact
        title="Couldn't load Top Rated"
        message={currentSection.error}
        onRetry={activeMediaTab === 'tv' ? onRetryTv : onRetryMovies}
      />
    );
  }

  if (items.length === 0) return null;

  return (
    <section className="py-4 sm:py-5" aria-label="Top Rated">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-4 flex items-center justify-between gap-3">
        <h2
          style={{ fontFamily: 'var(--font-display)' }}
          className="text-lg sm:text-xl font-bold text-white tracking-tight"
        >
          Top Rated
        </h2>
        <SegmentedTabToggle
          value={activeMediaTab}
          onChange={onMediaTabChange}
          ariaLabel="Top rated media type"
        />
      </div>

      <ol className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
        {items.map((item, idx) => {
          const rank = idx + 1;
          const genreName = (item.genreIds || []).map((id) => genreMap[id]).find(Boolean);
          const meta = [item.year, genreName].filter(Boolean).join(' · ');

          return (
            <li key={`${item.mediaType}-${item.id}`}>
              <button
                type="button"
                onClick={() => onOpenDetails(item)}
                aria-label={`${rank}. ${item.title}${item.voteAverage > 0 ? `, rated ${item.voteAverage.toFixed(1)}` : ''}`}
                className="w-full text-left flex items-center gap-3.5 p-2.5 pr-4 rounded-[18px] bg-[#1C1C1E] hover:bg-[#242426] border border-white/[0.10] hover:border-white/25 transition cursor-pointer"
              >
                <RankedPosterThumb item={item} />

                <div className="flex-1 min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#A1A1AA]">
                    NO. {rank}
                  </div>
                  <div
                    style={{ fontFamily: 'var(--font-display)' }}
                    className="text-base font-semibold text-white truncate mt-1"
                  >
                    {item.title}
                  </div>
                  {meta && (
                    <div className="text-xs text-[#A1A1AA] truncate mt-0.5">{meta}</div>
                  )}
                </div>

                {item.voteAverage > 0 && (
                  <div
                    style={{ fontFamily: 'var(--font-display)' }}
                    className="inline-flex items-center gap-1.5 text-lg sm:text-xl font-bold text-[#FFD60A] shrink-0"
                  >
                    <Star className="w-4 h-4 fill-current" />
                    <span>{item.voteAverage.toFixed(1)}</span>
                  </div>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Interactive chip-driven genre browser replacing stacked single-genre rows on Home.
 */
export function GenreChipExplorer({
  selectedKey,
  onSelectKey,
  catalog,
  onRetry,
  sharedCardProps,
}) {
  const section = catalog[selectedKey] || { items: [], loading: false, error: null };

  return (
    <section className="py-4 sm:py-5" aria-label="Browse by genre">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-3">
        <h2
          style={{ fontFamily: 'var(--font-display)' }}
          className="text-lg sm:text-xl font-bold text-white tracking-tight"
        >
          Browse by Genre
        </h2>
      </div>

      <div className="max-w-[1440px] mx-auto px-5 sm:px-8 lg:px-14 mb-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {GENRE_EXPLORER_OPTIONS.map((opt) => {
          const active = selectedKey === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectKey(opt.key)}
              className={`shrink-0 h-9 px-4 rounded-full text-xs sm:text-sm font-semibold border transition cursor-pointer ${
                active
                  ? 'bg-white text-black border-white'
                  : 'bg-white/[0.12] border-white/[0.14] text-white hover:bg-white/[0.18]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <MovieRow
        title=""
        items={section.items}
        loading={section.loading}
        error={section.error}
        onRetry={() => onRetry(selectedKey)}
        {...sharedCardProps}
      />
    </section>
  );
}
