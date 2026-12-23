import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeSeekTimeFromPointer,
  resolvePlayerOverlayState,
  shouldHidePlayerControls,
  supportsProgrammaticVolume,
} from '../src/utils/playerPresentation.js';

const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

test('supportsProgrammaticVolume hides slider on iOS and iPadOS while keeping desktop/Android enabled', () => {
  assert.equal(
    supportsProgrammaticVolume({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }),
    false
  );
  assert.equal(
    supportsProgrammaticVolume({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }),
    false
  );
  assert.equal(
    supportsProgrammaticVolume({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)', platform: 'Linux armv8l', maxTouchPoints: 5 }),
    true
  );
  assert.equal(
    supportsProgrammaticVolume({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', platform: 'Win32', maxTouchPoints: 0 }),
    true
  );
});

test('shouldHidePlayerControls never hides while paused, scrubbing, keyboard focused, or with menu open', () => {
  assert.equal(shouldHidePlayerControls({ isPlaying: true }), true);
  assert.equal(shouldHidePlayerControls({ isPlaying: false }), false);
  assert.equal(shouldHidePlayerControls({ isPlaying: true, isScrubbing: true }), false);
  assert.equal(shouldHidePlayerControls({ isPlaying: true, isKeyboardFocused: true }), false);
  assert.equal(shouldHidePlayerControls({ isPlaying: true, isMenuOpen: true }), false);
});

test('resolvePlayerOverlayState distinguishes initial-load, buffering, seeking, switching, and error', () => {
  assert.equal(resolvePlayerOverlayState({ errorMsg: 'boom' }), 'error');
  assert.equal(resolvePlayerOverlayState({ unsupportedFormat: true }), 'error');
  assert.equal(resolvePlayerOverlayState({ audioSwitching: true, initialLoading: true }), 'switching');
  assert.equal(resolvePlayerOverlayState({ initialLoading: true, showBufferingSpinner: true }), 'initial-load');
  assert.equal(resolvePlayerOverlayState({ showBufferingSpinner: true }), 'buffering');
  assert.equal(resolvePlayerOverlayState({ showSeekingSpinner: true }), 'seeking');
  assert.equal(resolvePlayerOverlayState({}), 'idle');
});

test('computeSeekTimeFromPointer clamps within [0, duration] and guards invalid rects', () => {
  assert.equal(computeSeekTimeFromPointer({ clientX: 50, rectLeft: 0, rectWidth: 200, duration: 100 }), 25);
  assert.equal(computeSeekTimeFromPointer({ clientX: -20, rectLeft: 0, rectWidth: 200, duration: 100 }), 0);
  assert.equal(computeSeekTimeFromPointer({ clientX: 250, rectLeft: 0, rectWidth: 200, duration: 100 }), 100);
  assert.equal(computeSeekTimeFromPointer({ clientX: 50, rectLeft: 0, rectWidth: 0, duration: 100 }), 0);
});

test('motion-player.css and VideoPlayer wire Phase 4 tokens, 44px scaleY seek bar, flash, and cleanup', () => {
  const css = read('src', 'styles', 'motion-player.css');
  assert.match(css, /var\(--motion-duration-micro\)/);
  assert.match(css, /var\(--motion-duration-player-controls-out\)/);
  assert.match(css, /scaleY\(/);
  assert.match(css, /transition:\s*none\s*!important/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /cubic-bezier\(/);

  const indexCss = read('src', 'index.css');
  assert.match(indexCss, /@import "\.\/styles\/motion-player\.css";/);

  const vp = read('src', 'components', 'VideoPlayer.jsx');
  assert.match(vp, /MOTION_DELAYS_MS\.playerControlsHide/);
  assert.match(vp, /MOTION_DELAYS_MS\.playerBufferingSpinner/);
  assert.match(vp, /cinova-player-controls/);
  assert.match(vp, /cinova-player-flash/);
  assert.match(vp, /cinova-seek-root/);
  assert.match(vp, /min-h-\[44px\]/);
  assert.match(vp, /supportsProgrammaticVolume/);
  assert.match(vp, /canControlVolume &&/);
  assert.match(vp, /clearTimeout\(bufferingTimerRef\.current\)/);
  assert.match(vp, /clearTimeout\(seekingTimerRef\.current\)/);
  assert.match(vp, /clearTimeout\(flashTimerRef\.current\)/);
  assert.match(vp, /onFocusCapture=\{handleControlFocus\}/);
  assert.match(vp, /onBlurCapture=\{handleControlBlur\}/);
  assert.match(vp, /Back/);
});
