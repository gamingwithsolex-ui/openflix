/**
 * Single source of truth for CINOVA web interaction & motion tokens.
 *
 * Pure ES module (zero dependencies) used by both runtime JS and
 * `scripts/generate-motion-tokens.mjs` (which emits `src/styles/motion-tokens.css`).
 *
 * Phase 0 approved decision: `snappy` bounce is `0` (critically damped, zero overshoot).
 * Bounce (`> 0`) is permitted ONLY when a drag or flick gesture carried momentum.
 */

export const MOTION_DURATIONS_MS = Object.freeze({
  press: 100,
  micro: 150,
  standard: 250,
  emphasized: 400,
  overlayIn: 350,
  overlayOut: 200,
  reducedOpacityMax: 150,
});

export const MOTION_DELAYS_MS = Object.freeze({
  searchSpinner: 200,
  playerBufferingSpinner: 300,
  playerControlsHide: 3000,
  playerControlsFadeOut: 300,
  playerPlayPauseFlashMax: 400,
});

export const MOTION_EASING = Object.freeze({
  standard: 'cubic-bezier(0.2, 0, 0, 1)',
  enter: 'cubic-bezier(0, 0, 0.2, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  linear: 'linear',
});

/**
 * Perceptual spring presets (duration in seconds, bounce in [0, 1], mass = 1).
 * All non-momentum presets have `bounce: 0` (critically damped, zero overshoot).
 */
export const MOTION_SPRINGS = Object.freeze({
  snappy: Object.freeze({
    durationSec: 0.25,
    bounce: 0,
    mass: 1,
    fallbackBezier: 'cubic-bezier(0.2, 0, 0, 1)',
    usage: 'toggles, watchlist icon, button release',
  }),
  smooth: Object.freeze({
    durationSec: 0.35,
    bounce: 0,
    mass: 1,
    fallbackBezier: 'cubic-bezier(0.2, 0, 0, 1)',
    usage: 'modals, menus, panels',
  }),
  sheet: Object.freeze({
    durationSec: 0.45,
    bounce: 0,
    mass: 1,
    fallbackBezier: 'cubic-bezier(0.2, 0, 0, 1)',
    usage: 'drawers, bottom sheets',
  }),
});

export const MOTION_SCALES = Object.freeze({
  pressButton: 0.97,
  pressIcon: 0.92,
  pressCard: 0.98,
  hoverCardImage: 1.04,
  modalStart: 0.96,
});

export const MOTION_OFFSETS_PX = Object.freeze({
  menuEnter: 4,
  modalEnter: 12,
  pageEnter: 8,
});

export const MOTION_BACKDROP = Object.freeze({
  color: 'rgba(0, 0, 0, 0.6)',
  opacity: 0.6,
  maxBlurPx: 8,
});

export const MOTION_GESTURE = Object.freeze({
  scrollDecelerationRate: 0.998,
  sheetDismissRatio: 0.5,
  minHitTargetPx: 44,
  hapticConfirmMs: 10,
});

/**
 * Interactive state precedence (highest first for mutually exclusive visual states).
 * `focus-visible` is orthogonal: its focus ring is NEVER hidden by any other state.
 */
export const MOTION_STATE_ORDER = Object.freeze([
  'disabled',
  'loading',
  'error',
  'success',
  'pressed',
  'selected',
  'hover',
  'idle',
]);

export const MOTION_STATE_PRECEDENCE = Object.freeze({
  order: MOTION_STATE_ORDER,
  orthogonal: Object.freeze(['focus-visible']),
  rules: Object.freeze({
    disabledBeatsHoverAndPress: true,
    loadingBlocksDuplicatePress: true,
    focusRingNeverHidden: true,
  }),
});

/**
 * Resolves the winning primary state and independent focus ring visibility.
 * @param {object} flags
 * @returns {{ state: string, focusVisible: boolean, interactive: boolean }}
 */
export function resolveMotionState(flags = {}) {
  const focusVisible = Boolean(flags.focusVisible);
  const disabled = Boolean(flags.disabled);
  const loading = Boolean(flags.loading);

  let state = 'idle';
  if (disabled) {
    state = 'disabled';
  } else if (loading) {
    state = 'loading';
  } else if (flags.error) {
    state = 'error';
  } else if (flags.success) {
    state = 'success';
  } else if (flags.pressed) {
    state = 'pressed';
  } else if (flags.selected) {
    state = 'selected';
  } else if (flags.hover) {
    state = 'hover';
  }

  return {
    state,
    focusVisible,
    interactive: !disabled && !loading,
  };
}

/**
 * Converts perceptual `(durationSec, bounce, mass)` into spring physics parameters.
 * Formulas (mass = 1):
 *   stiffness = (2 * PI / duration)^2
 *   damping   = 4 * PI * (1 - bounce) / duration   (bounce >= 0)
 */
export function springConfigFromDurationBounce({
  durationSec,
  bounce = 0,
  mass = 1,
}) {
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new RangeError('durationSec must be a positive finite number');
  }
  if (!Number.isFinite(bounce) || bounce < 0 || bounce > 1) {
    throw new RangeError('bounce must be between 0 and 1');
  }
  if (!Number.isFinite(mass) || mass <= 0) {
    throw new RangeError('mass must be a positive finite number');
  }
  const omega0 = (2 * Math.PI) / durationSec;
  const stiffness = mass * omega0 * omega0;
  const damping = (4 * Math.PI * mass * (1 - bounce)) / durationSec;
  const dampingRatio = 1 - bounce;
  return {
    durationSec,
    bounce,
    mass,
    omega0,
    stiffness,
    damping,
    dampingRatio,
  };
}

/**
 * Evaluates a unit step spring (`0 -> 1`) analytically at `tSec` seconds.
 */
export function evaluateSpring(tSec, config, initialVelocity = 0) {
  if (tSec <= 0) {
    return { position: 0, velocity: initialVelocity };
  }
  const { omega0, dampingRatio: zeta } = config;
  const v0 = initialVelocity;

  if (Math.abs(zeta - 1) < 1e-6) {
    const exp = Math.exp(-omega0 * tSec);
    const c = omega0 - v0;
    const position = 1 - (1 + c * tSec) * exp;
    const velocity = (v0 + omega0 * c * tSec) * exp;
    return { position, velocity };
  }

  if (zeta < 1) {
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const exp = Math.exp(-zeta * omega0 * tSec);
    const a = -1;
    const b = (v0 - zeta * omega0) / omegaD;
    const cos = Math.cos(omegaD * tSec);
    const sin = Math.sin(omegaD * tSec);
    const position = 1 + exp * (a * cos + b * sin);
    const velocity =
      exp *
      ((b * omegaD - zeta * omega0 * a) * cos -
        (a * omegaD + zeta * omega0 * b) * sin);
    return { position, velocity };
  }

  const s = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega0 * (zeta - s);
  const r2 = -omega0 * (zeta + s);
  const c2 = (v0 + r1) / (r2 - r1);
  const c1 = -1 - c2;
  const e1 = Math.exp(r1 * tSec);
  const e2 = Math.exp(r2 * tSec);
  return {
    position: 1 + c1 * e1 + c2 * e2,
    velocity: c1 * r1 * e1 + c2 * r2 * e2,
  };
}

/**
 * Computes settling time in ms where both position error and normalized velocity stay <= threshold.
 * Always exceeds the perceptual `durationSec * 1000` for critically damped springs.
 */
export function computeSpringSettlingMs(
  config,
  { threshold = 0.001, maxSec = 3, stepSec = 0.001 } = {}
) {
  let lastUnsettledSec = config.durationSec;
  const steps = Math.ceil(maxSec / stepSec);
  for (let i = 1; i <= steps; i += 1) {
    const t = i * stepSec;
    const { position, velocity } = evaluateSpring(t, config, 0);
    const posErr = Math.abs(1 - position);
    const velErr = Math.abs(velocity) / config.omega0;
    if (posErr > threshold || velErr > threshold) {
      lastUnsettledSec = t;
    }
  }
  return Math.max(Math.round(config.durationSec * 1000) + 1, Math.ceil((lastUnsettledSec + stepSec) * 1000));
}

function formatNumber(n, digits = 4) {
  const rounded = Number(n.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

/**
 * Generates a CSS `linear(...)` easing string sampled over the spring's settling duration.
 */
export function buildLinearEasing(config, { samples = 32, settlingMs = null } = {}) {
  const resolvedSettlingMs = settlingMs ?? computeSpringSettlingMs(config);
  const settlingSec = resolvedSettlingMs / 1000;
  const points = [];
  for (let i = 0; i <= samples; i += 1) {
    if (i === 0) {
      points.push('0');
      continue;
    }
    if (i === samples) {
      points.push('1');
      continue;
    }
    const t = (i / samples) * settlingSec;
    const { position } = evaluateSpring(t, config, 0);
    const clamped = config.bounce === 0 ? Math.min(1, Math.max(0, position)) : position;
    points.push(formatNumber(clamped, 4));
  }
  return {
    easing: `linear(${points.join(', ')})`,
    settlingMs: resolvedSettlingMs,
  };
}

/**
 * Projects a gesture release resting endpoint using scroll deceleration:
 *   end = y + (v / 1000) * decelerationRate / (1 - decelerationRate)
 * where `velocityPxPerSec` is in px/s.
 */
export function projectScrollEndpoint({
  position = 0,
  velocityPxPerSec = 0,
  decelerationRate = MOTION_GESTURE.scrollDecelerationRate,
}) {
  if (!Number.isFinite(decelerationRate) || decelerationRate <= 0 || decelerationRate >= 1) {
    throw new RangeError('decelerationRate must be between 0 and 1 (exclusive)');
  }
  return position + (velocityPxPerSec / 1000) * (decelerationRate / (1 - decelerationRate));
}

/**
 * Builds the deterministic CSS file contents for `src/styles/motion-tokens.css`.
 * Purely defines custom properties — does NOT alter any existing element or Tailwind class.
 */
export function buildMotionTokensCss() {
  const springData = Object.entries(MOTION_SPRINGS).map(([name, spec]) => {
    const config = springConfigFromDurationBounce(spec);
    const { easing, settlingMs } = buildLinearEasing(config);
    return { name, spec, config, easing, settlingMs };
  });

  const lines = [
    '/* AUTO-GENERATED by scripts/generate-motion-tokens.mjs from shared/motionTokens.mjs. */',
    '/* Do NOT edit by hand. Pure custom-property foundation (zero visual impact until wired). */',
    '',
    ':root {',
    '  /* Durations */',
    `  --motion-duration-press: ${MOTION_DURATIONS_MS.press}ms;`,
    `  --motion-duration-micro: ${MOTION_DURATIONS_MS.micro}ms;`,
    `  --motion-duration-standard: ${MOTION_DURATIONS_MS.standard}ms;`,
    `  --motion-duration-emphasized: ${MOTION_DURATIONS_MS.emphasized}ms;`,
    `  --motion-duration-overlay-in: ${MOTION_DURATIONS_MS.overlayIn}ms;`,
    `  --motion-duration-overlay-out: ${MOTION_DURATIONS_MS.overlayOut}ms;`,
    '',
    '  /* Delays & player timings */',
    `  --motion-delay-search-spinner: ${MOTION_DELAYS_MS.searchSpinner}ms;`,
    `  --motion-delay-player-buffering: ${MOTION_DELAYS_MS.playerBufferingSpinner}ms;`,
    `  --motion-delay-player-controls-hide: ${MOTION_DELAYS_MS.playerControlsHide}ms;`,
    `  --motion-duration-player-controls-out: ${MOTION_DELAYS_MS.playerControlsFadeOut}ms;`,
    `  --motion-duration-player-flash-max: ${MOTION_DELAYS_MS.playerPlayPauseFlashMax}ms;`,
    '',
    '  /* Easing curves */',
    `  --motion-ease-standard: ${MOTION_EASING.standard};`,
    `  --motion-ease-enter: ${MOTION_EASING.enter};`,
    `  --motion-ease-exit: ${MOTION_EASING.exit};`,
    `  --motion-ease-linear: ${MOTION_EASING.linear};`,
    '',
    '  /* Springs — cubic-bezier fallback (all bounce = 0; bounce only on momentum drag/flick) */',
  ];

  for (const s of springData) {
    lines.push(
      `  --motion-spring-${s.name}-duration: ${Math.round(s.spec.durationSec * 1000)}ms;`
    );
    lines.push(`  --motion-spring-${s.name}-bounce: ${s.spec.bounce};`);
    lines.push(`  --motion-spring-${s.name}-settling: ${s.settlingMs}ms;`);
    lines.push(`  --motion-ease-${s.name}: ${s.spec.fallbackBezier};`);
  }

  lines.push(
    '',
    '  /* Scales */',
    `  --motion-scale-press-button: ${MOTION_SCALES.pressButton};`,
    `  --motion-scale-press-icon: ${MOTION_SCALES.pressIcon};`,
    `  --motion-scale-press-card: ${MOTION_SCALES.pressCard};`,
    `  --motion-scale-hover-card-image: ${MOTION_SCALES.hoverCardImage};`,
    `  --motion-scale-modal-start: ${MOTION_SCALES.modalStart};`,
    '',
    '  /* Enter offsets */',
    `  --motion-offset-menu: ${MOTION_OFFSETS_PX.menuEnter}px;`,
    `  --motion-offset-modal: ${MOTION_OFFSETS_PX.modalEnter}px;`,
    `  --motion-offset-page: ${MOTION_OFFSETS_PX.pageEnter}px;`,
    '',
    '  /* Overlay backdrop */',
    `  --motion-backdrop-color: ${MOTION_BACKDROP.color};`,
    `  --motion-backdrop-blur: ${MOTION_BACKDROP.maxBlurPx}px;`,
    '',
    '  /* Touch targets & state precedence metadata */',
    `  --motion-hit-target-min: ${MOTION_GESTURE.minHitTargetPx}px;`,
    `  --motion-state-order: "${MOTION_STATE_ORDER.join(' > ')}";`,
    '}',
    '',
    '/* Upgrade spring easings to analytically sampled linear() curves where supported */',
    '@supports (animation-timing-function: linear(0, 1)) {',
    '  :root {'
  );

  for (const s of springData) {
    lines.push(`    /* ${s.name}: duration=${s.spec.durationSec}s, bounce=${s.spec.bounce}, stiffness=${formatNumber(s.config.stiffness, 2)}, damping=${formatNumber(s.config.damping, 2)}, settling=${s.settlingMs}ms */`);
    lines.push(`    --motion-ease-${s.name}: ${s.easing};`);
  }

  lines.push(
    '  }',
    '}',
    '',
    '/* Reduced-motion token overrides: no movement/scale, opacity <= 150ms */',
    '@media (prefers-reduced-motion: reduce) {',
    '  :root {',
    '    --motion-duration-press: 0ms;',
    `    --motion-duration-micro: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-duration-standard: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-duration-emphasized: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-duration-overlay-in: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-duration-overlay-out: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-duration-player-controls-out: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-spring-snappy-settling: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-spring-smooth-settling: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    `    --motion-spring-sheet-settling: ${MOTION_DURATIONS_MS.reducedOpacityMax}ms;`,
    '    --motion-ease-snappy: var(--motion-ease-standard);',
    '    --motion-ease-smooth: var(--motion-ease-standard);',
    '    --motion-ease-sheet: var(--motion-ease-standard);',
    '    --motion-scale-press-button: 1;',
    '    --motion-scale-press-icon: 1;',
    '    --motion-scale-press-card: 1;',
    '    --motion-scale-hover-card-image: 1;',
    '    --motion-scale-modal-start: 1;',
    '    --motion-offset-menu: 0px;',
    '    --motion-offset-modal: 0px;',
    '    --motion-offset-page: 0px;',
    '    --motion-backdrop-blur: 0px;',
    '  }',
    '}',
    ''
  );

  return lines.join('\n');
}
