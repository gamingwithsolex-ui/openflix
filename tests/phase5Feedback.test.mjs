import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { triggerHapticConfirm } from '../src/utils/haptics.js';
import {
  createWatchlistSequencer,
  rollbackWatchlistItem,
} from '../src/utils/watchlistQueue.js';

const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

test('createWatchlistSequencer ignores stale out-of-order responses from rapid taps', () => {
  const seq = createWatchlistSequencer();
  const s1 = seq.next('movie:42');
  const s2 = seq.next('movie:42');
  const other = seq.next('tv:7');

  assert.equal(seq.isLatest('movie:42', s1), false);
  assert.equal(seq.isLatest('movie:42', s2), true);
  assert.equal(seq.isLatest('tv:7', other), true);

  seq.clear();
  assert.equal(seq.isLatest('movie:42', s2), false);
});

test('rollbackWatchlistItem restores removed items and removes failed adds without duplicates', () => {
  const keyFn = (item) => `${item.mediaType}:${item.id}`;
  const a = { mediaType: 'movie', id: 1, title: 'Alpha' };
  const b = { mediaType: 'movie', id: 2, title: 'Beta' };

  // Failed remove (wasSaved = true) restores item at front
  assert.deepEqual(rollbackWatchlistItem([b], a, true, keyFn), [a, b]);
  // Restoring when already present does not duplicate
  assert.deepEqual(rollbackWatchlistItem([a, b], a, true, keyFn), [a, b]);

  // Failed add (wasSaved = false) removes item cleanly
  assert.deepEqual(rollbackWatchlistItem([a, b], a, false, keyFn), [b]);
  // Removing when absent is a safe no-op
  assert.deepEqual(rollbackWatchlistItem([b], a, false, keyFn), [b]);
});

test('triggerHapticConfirm feature-detects navigator.vibrate safely', () => {
  assert.equal(triggerHapticConfirm(10, null), false);
  assert.equal(triggerHapticConfirm(10, {}), false);

  let calledWith = null;
  const ok = triggerHapticConfirm(10, {
    vibrate: (ms) => {
      calledWith = ms;
      return true;
    },
  });
  assert.equal(ok, true);
  assert.equal(calledWith, 10);

  // Swallows runtime errors safely
  assert.equal(
    triggerHapticConfirm(10, {
      vibrate: () => {
        throw new Error('blocked');
      },
    }),
    false
  );
});

test('SearchPage, MyListPage, ToastHost, useUserLibrary, and motion-feedback.css wire Phase 5 behaviors', () => {
  const css = read('src', 'styles', 'motion-feedback.css');
  assert.match(css, /var\(--motion-offset-menu\)/);
  assert.match(css, /var\(--motion-duration-micro\)/);
  assert.match(css, /var\(--motion-duration-overlay-out\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /cubic-bezier\(/);

  const indexCss = read('src', 'index.css');
  assert.match(indexCss, /@import "\.\/styles\/motion-feedback\.css";/);

  const search = read('src', 'components', 'SearchPage.jsx');
  assert.match(search, /MOTION_DELAYS_MS\.searchSpinner/);
  assert.match(search, /requestIdRef/);
  assert.match(search, /data-stale=/);
  assert.match(search, /cinova-search-clear/);
  assert.match(search, /inputRef\.current\?\.focus\(\)/);
  assert.match(search, /isOffline/);

  const myList = read('src', 'components', 'MyListPage.jsx');
  assert.match(myList, /cinova-watchlist-item/);
  assert.match(myList, /data-removing=/);
  assert.match(myList, /handleAnimatedRemove/);

  const toast = read('src', 'components', 'ToastHost.jsx');
  assert.match(toast, /aria-live=/);
  assert.match(toast, /isPersistent/);
  assert.match(toast, /Retry/);

  const lib = read('src', 'hooks', 'useUserLibrary.js');
  assert.match(lib, /createWatchlistSequencer/);
  assert.match(lib, /rollbackWatchlistItem/);
  assert.match(lib, /triggerHapticConfirm/);
  assert.match(lib, /sticky:\s*true/);
  assert.match(lib, /onRetry:/);

  const app = read('src', 'App.jsx');
  assert.match(app, /<ToastHost/);
});
