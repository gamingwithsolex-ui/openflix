/**
 * Pure concurrency & rollback helpers for watchlist mutations (Phase 5).
 * Ensures rapid taps always converge on the latest server response and
 * non-offline errors roll back cleanly without duplicating items.
 */

export function createWatchlistSequencer() {
  const counters = new Map();
  return {
    next(key) {
      const nextVal = (counters.get(key) || 0) + 1;
      counters.set(key, nextVal);
      return nextVal;
    },
    isLatest(key, seq) {
      return counters.get(key) === seq;
    },
    clear() {
      counters.clear();
    },
  };
}

/**
 * Restores a single item in `list` to its prior saved state after a failed mutation.
 */
export function rollbackWatchlistItem(list = [], item, wasSaved, keyFn) {
  const safeList = Array.isArray(list) ? list : [];
  if (!item?.id || typeof keyFn !== 'function') return safeList;
  const targetKey = keyFn(item);
  const exists = safeList.some((entry) => keyFn(entry) === targetKey);

  if (wasSaved) {
    if (exists) return safeList;
    return [item, ...safeList];
  }

  if (!exists) return safeList;
  return safeList.filter((entry) => keyFn(entry) !== targetKey);
}
