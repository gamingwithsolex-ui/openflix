import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MOTION_BACKDROP,
  MOTION_DELAYS_MS,
  MOTION_DURATIONS_MS,
  MOTION_EASING,
  MOTION_GESTURE,
  MOTION_OFFSETS_PX,
  MOTION_SCALES,
  MOTION_SPRINGS,
  MOTION_STATE_ORDER,
  MOTION_STATE_PRECEDENCE,
  buildLinearEasing,
  buildMotionTokensCss,
  computeSpringSettlingMs,
  evaluateSpring,
  projectScrollEndpoint,
  resolveMotionState,
  springConfigFromDurationBounce,
} from '../shared/motionTokens.mjs';

test('motion token foundation matches approved durations, easings, scales, offsets, and backdrop', () => {
  assert.deepEqual(MOTION_DURATIONS_MS, {
    press: 100,
    micro: 150,
    standard: 250,
    emphasized: 400,
    overlayIn: 350,
    overlayOut: 200,
    reducedOpacityMax: 150,
  });

  assert.deepEqual(MOTION_EASING, {
    standard: 'cubic-bezier(0.2, 0, 0, 1)',
    enter: 'cubic-bezier(0, 0, 0.2, 1)',
    exit: 'cubic-bezier(0.4, 0, 1, 1)',
    linear: 'linear',
  });

  assert.deepEqual(MOTION_SCALES, {
    pressButton: 0.97,
    pressIcon: 0.92,
    pressCard: 0.98,
    hoverCardImage: 1.04,
    modalStart: 0.96,
  });

  assert.deepEqual(MOTION_OFFSETS_PX, {
    menuEnter: 4,
    modalEnter: 12,
    pageEnter: 8,
  });

  assert.equal(MOTION_BACKDROP.color, 'rgba(0, 0, 0, 0.6)');
  assert.equal(MOTION_BACKDROP.opacity, 0.6);
  assert.ok(MOTION_BACKDROP.maxBlurPx <= 8);
  assert.equal(MOTION_DELAYS_MS.searchSpinner, 200);
  assert.equal(MOTION_DELAYS_MS.playerBufferingSpinner, 300);
  assert.equal(MOTION_DELAYS_MS.playerControlsHide, 3000);
  assert.equal(MOTION_DELAYS_MS.playerControlsFadeOut, 300);
  assert.equal(MOTION_GESTURE.minHitTargetPx, 44);
  assert.equal(MOTION_GESTURE.hapticConfirmMs, 10);
});

test('all default springs have bounce 0 (zero overshoot) and settling time exceeds perceptual duration', () => {
  assert.equal(MOTION_SPRINGS.snappy.durationSec, 0.25);
  assert.equal(MOTION_SPRINGS.snappy.bounce, 0);
  assert.equal(MOTION_SPRINGS.smooth.durationSec, 0.35);
  assert.equal(MOTION_SPRINGS.smooth.bounce, 0);
  assert.equal(MOTION_SPRINGS.sheet.durationSec, 0.45);
  assert.equal(MOTION_SPRINGS.sheet.bounce, 0);

  for (const [name, spec] of Object.entries(MOTION_SPRINGS)) {
    const cfg = springConfigFromDurationBounce(spec);
    const expectedK = (2 * Math.PI / spec.durationSec) ** 2;
    const expectedD = (4 * Math.PI * (1 - spec.bounce)) / spec.durationSec;
    assert.ok(Math.abs(cfg.stiffness - expectedK) < 1e-9, `${name} stiffness formula`);
    assert.ok(Math.abs(cfg.damping - expectedD) < 1e-9, `${name} damping formula`);
    assert.equal(cfg.dampingRatio, 1, `${name} must be critically damped`);

    const settlingMs = computeSpringSettlingMs(cfg);
    assert.ok(
      settlingMs > spec.durationSec * 1000,
      `${name} settlingMs (${settlingMs}) must exceed duration (${spec.durationSec * 1000})`
    );

    const { easing } = buildLinearEasing(cfg);
    assert.ok(easing.startsWith('linear(0, ') && easing.endsWith(', 1)'), `${name} linear() bounds`);
    const nums = easing
      .slice('linear('.length, -1)
      .split(',')
      .map((s) => Number(s.trim()));
    assert.ok(nums.every((n) => Number.isFinite(n) && n >= 0 && n <= 1), `${name} must not overshoot 1`);
  }

  // Momentum-only bounce math (underdamped) still works accurately when explicitly requested
  const momCfg = springConfigFromDurationBounce({ durationSec: 0.35, bounce: 0.2 });
  assert.ok(momCfg.dampingRatio < 1);
  const start = evaluateSpring(0, momCfg, 4);
  assert.equal(start.position, 0);
  assert.equal(start.velocity, 4);
  const peak = Math.max(
    ...Array.from({ length: 120 }, (_, i) => evaluateSpring(i * 0.01, momCfg, 0).position)
  );
  assert.ok(peak > 1.0, 'underdamped spring with momentum bounce should overshoot slightly');
});

test('spring conversion and projection helpers validate bounds and compute exact endpoints', () => {
  assert.throws(() => springConfigFromDurationBounce({ durationSec: 0, bounce: 0 }), RangeError);
  assert.throws(() => springConfigFromDurationBounce({ durationSec: 0.3, bounce: -0.1 }), RangeError);
  assert.throws(() => projectScrollEndpoint({ position: 0, velocityPxPerSec: 100, decelerationRate: 1 }), RangeError);

  assert.equal(projectScrollEndpoint({ position: 20, velocityPxPerSec: 0 }), 20);
  const downFlick = projectScrollEndpoint({ position: 100, velocityPxPerSec: 1000 });
  assert.ok(Math.abs(downFlick - (100 + 499)) < 1e-6);
  const upCancel = projectScrollEndpoint({ position: 200, velocityPxPerSec: -500 });
  assert.ok(upCancel < 200);
});

test('motion state precedence keeps disabled winning and focus-visible independent', () => {
  assert.equal(MOTION_STATE_PRECEDENCE.rules.disabledBeatsHoverAndPress, true);
  assert.equal(MOTION_STATE_PRECEDENCE.rules.focusRingNeverHidden, true);
  assert.equal(MOTION_STATE_ORDER[0], 'disabled');

  assert.deepEqual(
    resolveMotionState({ disabled: true, hover: true, pressed: true, focusVisible: true }),
    { state: 'disabled', focusVisible: true, interactive: false }
  );
  assert.deepEqual(
    resolveMotionState({ loading: true, pressed: true, hover: true, focusVisible: true }),
    { state: 'loading', focusVisible: true, interactive: false }
  );
  assert.deepEqual(
    resolveMotionState({ error: true, success: true, pressed: true }),
    { state: 'error', focusVisible: false, interactive: true }
  );
  assert.deepEqual(
    resolveMotionState({ pressed: true, selected: true, hover: true }),
    { state: 'pressed', focusVisible: false, interactive: true }
  );
  assert.deepEqual(
    resolveMotionState({}),
    { state: 'idle', focusVisible: false, interactive: true }
  );
});

test('generated motion-tokens.css matches source of truth with fallbacks, reduced motion, and zero side effects', () => {
  const cssPath = path.resolve(process.cwd(), 'src', 'styles', 'motion-tokens.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  assert.equal(css, buildMotionTokensCss(), 'motion-tokens.css must match buildMotionTokensCss()');

  assert.match(css, /cubic-bezier\(0\.2,\s*0,\s*0,\s*1\)/);
  assert.match(css, /@supports\s*\(animation-timing-function:\s*linear\(0,\s*1\)\)/);
  assert.match(css, /--motion-ease-snappy:\s*linear\(0,/);
  assert.match(css, /--motion-ease-smooth:\s*linear\(0,/);
  assert.match(css, /--motion-ease-sheet:\s*linear\(0,/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /--motion-scale-press-button:\s*1;/);
  assert.match(css, /--motion-offset-modal:\s*0px;/);
  assert.match(css, /--motion-backdrop-blur:\s*0px;/);

  // Must not target existing DOM elements or classes in Phase 2 (pure :root token definitions)
  const stripped = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@supports[^{]+\{/g, '')
    .replace(/@media[^{]+\{/g, '')
    .replace(/:root\s*\{[^}]*\}/g, '')
    .replace(/\}/g, '')
    .trim();
  assert.equal(stripped, '', `Unexpected non-:root CSS rule in motion-tokens.css: ${stripped}`);

  const indexCss = fs.readFileSync(path.resolve(process.cwd(), 'src', 'index.css'), 'utf8');
  assert.match(indexCss, /@import "\.\/styles\/motion-tokens\.css";/);
});
