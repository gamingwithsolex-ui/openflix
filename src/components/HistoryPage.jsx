import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Compass, Film, Play, Trash2, Tv } from 'lucide-react';
import { getImageUrl, IMAGE_SIZES } from '../services/tmdbService';
import { fetchAccountHistoryPage } from '../services/accountService';

const PAGE_SIZE = 20;

export default function HistoryPage({
  user,
  localItems = [],
  onPlay,
  onOpenDetails,
  onRemove,
  onExploreHome,
}) {
  const [filter, setFilter] = useState('all');
  const [remoteItems, setRemoteItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localLimit, setLocalLimit] = useState(PAGE_SIZE);
  const mountedRef = React.useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!user?.id) {
      setRemoteItems([]);
      setTotal(0);
      setHasMore(false);
      return undefined;
    }
    let active = true;
    setLoading(true);
    fetchAccountHistoryPage({ limit: PAGE_SIZE, offset: 0 })
      .then((res) => {
        if (!active) return;
        setRemoteItems(Array.isArray(res?.items) ? res.items : []);
        setTotal(Number(res?.total || 0));
        setHasMore(Boolean(res?.hasMore));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user?.id, localItems.length]);

  const loadMore = async () => {
    if (!user) {
      setLocalLimit((n) => n + PAGE_SIZE);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchAccountHistoryPage({
        limit: PAGE_SIZE,
        offset: remoteItems.length,
      });
      if (!mountedRef.current) return;
      const incoming = Array.isArray(res?.items) ? res.items : [];
      setRemoteItems((prev) => {
        const seen = new Set(
          prev.map((item) =>
            item.historyId ?? `${item.mediaType}-${item.id}-${item.season || 1}-${item.episode || 1}`
          )
        );
        const deduped = incoming.filter((item) => {
          const k = item.historyId ?? `${item.mediaType}-${item.id}-${item.season || 1}-${item.episode || 1}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        return [...prev, ...deduped];
      });
      setTotal(Number(res?.total ?? total));
      setHasMore(Boolean(res?.hasMore));
    } catch {
      // Fail gracefully on transient load-more errors
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const baseItems = user ? remoteItems : localItems.slice(0, localLimit);
  const effectiveHasMore = user ? hasMore : localItems.length > localLimit;

  const visibleItems = useMemo(() => {
    if (filter === 'all') return baseItems;
    return baseItems.filter((item) => item.mediaType === filter);
  }, [baseItems, filter]);

  return (
    <main className="min-h-screen pt-24 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8 lg:px-14">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#E50914] mb-1">
            <Clock className="w-3.5 h-3.5" />
            Viewing Activity
          </div>
          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight">
            Recently Watched
          </h1>
          <p className="text-sm text-[#B3B3B3] mt-1">
            {user ? `${total || visibleItems.length} recorded entries in your account` : `${localItems.length} entries saved locally`}
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-[#181818] border border-white/10 rounded-lg p-1 self-start sm:self-auto">
          {[
            { id: 'all', label: 'All' },
            { id: 'movie', label: 'Movies' },
            { id: 'tv', label: 'TV Episodes' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-[#E50914] text-white'
                  : 'text-[#B3B3B3] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {visibleItems.length === 0 && !loading ? (
        <div className="rounded-2xl bg-[#181818] border border-white/10 px-6 py-16 text-center max-w-2xl mx-auto">
          <div className="w-16 h-16 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-5">
            <Clock className="w-7 h-7 text-[#E50914]" />
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white mb-2">
            No viewing history yet
          </h2>
          <p className="text-sm text-[#B3B3B3] max-w-md mx-auto mb-6 leading-relaxed">
            Titles and episodes you start watching appear here with their most recent viewing time. Removing an item here will not affect Continue Watching.
          </p>
          <button
            type="button"
            onClick={onExploreHome}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#E50914] hover:bg-[#F40612] text-sm font-bold text-white transition cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            Explore Catalog
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((entry) => {
            const artUrl = getImageUrl(
              entry.stillPath || entry.backdropPath || entry.posterPath,
              entry.stillPath ? IMAGE_SIZES.still : IMAGE_SIZES.backdropMd
            );
            const key =
              entry.mediaType === 'tv'
                ? `hist-${entry.mediaType}-${entry.id}-s${entry.season || 1}e${entry.episode || 1}`
                : `hist-${entry.mediaType}-${entry.id}`;

            return (
              <div
                key={key}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-3.5 rounded-xl bg-[#181818] border border-white/10 hover:border-white/25 transition"
              >
                <div className="flex items-center gap-4 min-w-0">
                  <button
                    type="button"
                    onClick={() => onPlay(entry)}
                    className="relative w-32 sm:w-40 aspect-video rounded-lg overflow-hidden bg-[#101010] shrink-0 group cursor-pointer"
                  >
                    {artUrl ? (
                      <img src={artUrl} alt={entry.title} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#808080]">
                        {entry.mediaType === 'tv' ? <Tv className="w-6 h-6" /> : <Film className="w-6 h-6" />}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-80 group-hover:opacity-100 transition">
                      <span className="w-9 h-9 rounded-full bg-[#E50914] text-white flex items-center justify-center">
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </span>
                    </div>
                  </button>

                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenDetails(entry)}
                      className="text-left text-sm sm:text-base font-bold text-white hover:text-[#E50914] transition truncate block max-w-full cursor-pointer"
                    >
                      {entry.title}
                    </button>
                    <p className="text-xs text-[#B3B3B3] mt-0.5">
                      {entry.mediaType === 'tv'
                        ? `Season ${entry.season || 1} · Episode ${entry.episode || 1}${
                            entry.episodeTitle ? ` — ${entry.episodeTitle}` : ''
                          }`
                        : `Movie${entry.year ? ` · ${entry.year}` : ''}`}
                    </p>
                    {entry.lastWatchedAt && (
                      <p className="text-[11px] text-[#808080] mt-1">
                        Watched {new Date(entry.lastWatchedAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                  <button
                    type="button"
                    onClick={() => onPlay(entry)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#E50914] hover:bg-[#F40612] text-xs font-semibold text-white transition cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Watch
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRemoteItems((prev) => prev.filter((item) => item !== entry));
                      setTotal((t) => Math.max(0, t - 1));
                      onRemove(entry);
                    }}
                    aria-label={`Remove ${entry.title} from Recently Watched`}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-[#B3B3B3] hover:text-white transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </div>
            );
          })}

          {effectiveHasMore && (
            <div className="pt-4 text-center">
              <button
                type="button"
                disabled={loading}
                onClick={loadMore}
                className="px-5 py-2.5 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-50 text-xs sm:text-sm font-semibold text-white transition cursor-pointer"
              >
                {loading ? 'Loading...' : 'Load More History'}
              </button>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
