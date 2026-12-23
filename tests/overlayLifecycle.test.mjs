import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  captureActiveElement,
  computeReleaseVelocityPxPerSec,
  getBodyScrollLockCount,
  getFocusableElements,
  getOverlayExitDurationMs,
  getOverlayInertCount,
  getOverlayStack,
  isTopOverlay,
  lockBodyScroll,
  registerOverlay,
  restoreFocus,
  shouldDismissSheet,
  unlockBodyScroll,
} from '../src/utils/overlayLifecycle.js';

function createMockDoc({ initialOverflow = 'auto', initialAriaHidden = null } = {}) {
  const attrs = new Map();
  if (initialAriaHidden !== null) attrs.set('aria-hidden', initialAriaHidden);
  const rootEl = {
    inert: false,
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
  };
  return {
    body: { style: { overflow: initialOverflow } },
    documentElement: {},
    activeElement: null,
    getElementById: (id) => (id === 'root' ? rootEl : null),
    rootEl,
  };
}

test('reference-counted body scroll lock handles nesting, double release, and 10x rapid open/close', () => {
  const doc = createMockDoc({ initialOverflow: 'auto' });

  const releaseA = lockBodyScroll(doc);
  assert.equal(doc.body.style.overflow, 'hidden');
  assert.equal(getBodyScrollLockCount(doc), 1);

  const releaseB = lockBodyScroll(doc);
  assert.equal(doc.body.style.overflow, 'hidden');
  assert.equal(getBodyScrollLockCount(doc), 2);

  releaseA();
  releaseA(); // idempotent duplicate release
  assert.equal(getBodyScrollLockCount(doc), 1);
  assert.equal(doc.body.style.overflow, 'hidden');

  releaseB();
  assert.equal(getBodyScrollLockCount(doc), 0);
  assert.equal(doc.body.style.overflow, 'auto');

  // Extra unlock call is safely ignored
  unlockBodyScroll(doc);
  assert.equal(getBodyScrollLockCount(doc), 0);
  assert.equal(doc.body.style.overflow, 'auto');

  // 10x rapid open/close leaves zero leaked lock
  for (let i = 0; i < 10; i += 1) {
    const rel = lockBodyScroll(doc);
    assert.equal(doc.body.style.overflow, 'hidden');
    rel();
    assert.equal(doc.body.style.overflow, 'auto');
  }
  assert.equal(getBodyScrollLockCount(doc), 0);
});

test('overlay stack tracks topmost overlay and reference-counts #root inert and aria-hidden', () => {
  const doc = createMockDoc({ initialAriaHidden: 'false' });

  const unregTrailer = registerOverlay({ id: 'trailer', doc, managesInert: true });
  assert.equal(isTopOverlay('trailer', doc), true);
  assert.equal(doc.rootEl.inert, true);
  assert.equal(doc.rootEl.getAttribute('aria-hidden'), 'true');
  assert.equal(getOverlayInertCount(doc), 1);

  // Nested mobile EpisodeNavigatorPanel does not hold its own inert lock
  const unregEpisodes = registerOverlay({ id: 'episodes', doc, managesInert: false });
  assert.deepEqual(getOverlayStack(doc), ['trailer', 'episodes']);
  assert.equal(isTopOverlay('episodes', doc), true);
  assert.equal(isTopOverlay('trailer', doc), false);
  assert.equal(getOverlayInertCount(doc), 1);

  // Closing top overlay returns focus trap/escape authority to trailer while keeping #root inert
  unregEpisodes();
  assert.equal(isTopOverlay('trailer', doc), true);
  assert.equal(doc.rootEl.inert, true);

  // Closing trailer restores original inert & aria-hidden state
  unregTrailer();
  unregTrailer(); // idempotent
  assert.deepEqual(getOverlayStack(doc), []);
  assert.equal(getOverlayInertCount(doc), 0);
  assert.equal(doc.rootEl.inert, false);
  assert.equal(doc.rootEl.getAttribute('aria-hidden'), 'false');
});

test('getFocusableElements filters out disabled, hidden, inert, aria-hidden, and tabindex=-1 nodes', () => {
  const mkNode = ({
    disabled = false,
    hidden = false,
    inert = false,
    ariaHidden = null,
    tabIndex = null,
    insideInert = false,
    rects = 1,
  } = {}) => ({
    nodeType: 1,
    disabled,
    offsetParent: rects > 0 ? {} : null,
    hasAttribute: (attr) => (attr === 'hidden' ? hidden : attr === 'inert' ? inert : false),
    getAttribute: (attr) => {
      if (attr === 'tabindex') return tabIndex;
      if (attr === 'aria-hidden') return ariaHidden;
      return null;
    },
    closest: () => (insideInert ? {} : null),
    getClientRects: () => new Array(rects).fill({}),
  });

  const goodBtn = mkNode();
  const disabledBtn = mkNode({ disabled: true });
  const hiddenBtn = mkNode({ hidden: true });
  const inertBtn = mkNode({ inert: true });
  const ariaHiddenBtn = mkNode({ ariaHidden: 'true' });
  const negTabBtn = mkNode({ tabIndex: '-1' });
  const insideInertBtn = mkNode({ insideInert: true });
  const zeroRectBtn = mkNode({ rects: 0 });

  const container = {
    querySelectorAll: () => [
      goodBtn,
      disabledBtn,
      hiddenBtn,
      inertBtn,
      ariaHiddenBtn,
      negTabBtn,
      insideInertBtn,
      zeroRectBtn,
    ],
  };

  assert.deepEqual(getFocusableElements(container), [goodBtn]);
});

test('sheet drag dismissal uses 0.998 projection and handles slow drag, flick, and upward cancel', () => {
  const sheetHeight = 600;

  // Small slow drag stays open
  assert.equal(shouldDismissSheet({ dragY: 120, velocityPxPerSec: 0, sheetHeight }).shouldDismiss, false);

  // Drag past 50% dismisses even with 0 velocity
  assert.equal(shouldDismissSheet({ dragY: 310, velocityPxPerSec: 0, sheetHeight }).shouldDismiss, true);

  // Fast downward flick dismisses even when dragged only 40px
  const flick = shouldDismissSheet({ dragY: 40, velocityPxPerSec: 900, sheetHeight });
  assert.equal(flick.shouldDismiss, true);
  assert.ok(flick.projectedEndPx > 300);

  // Upward flick cancels dismissal even from near halfway
  assert.equal(shouldDismissSheet({ dragY: 280, velocityPxPerSec: -400, sheetHeight }).shouldDismiss, false);

  // Velocity estimator returns px/s over recent samples
  const velocity = computeReleaseVelocityPxPerSec([
    { y: 100, t: 0 },
    { y: 150, t: 50 },
    { y: 200, t: 100 },
  ]);
  assert.equal(velocity, 1000);
});

test('focus capture/restore safely ignores body and disconnected elements, and exit duration honors reduced motion', () => {
  const doc = createMockDoc();
  doc.activeElement = doc.body;
  assert.equal(captureActiveElement(doc), null);

  let focused = 0;
  const trigger = { isConnected: true, focus: () => { focused += 1; } };
  doc.activeElement = trigger;
  const captured = captureActiveElement(doc);
  assert.equal(restoreFocus(captured), true);
  assert.equal(focused, 1);

  const detached = { isConnected: false, focus: () => { focused += 1; } };
  assert.equal(restoreFocus(detached), false);
  assert.equal(focused, 1);

  assert.equal(getOverlayExitDurationMs(false), 200);
  assert.equal(getOverlayExitDurationMs(true), 150);
});

test('all 8 Phase 3A overlays wire shared lifecycle and motion-overlays.css uses tokens with reduced-motion', () => {
  const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

  const overlaysCss = read('src', 'styles', 'motion-overlays.css');
  assert.match(overlaysCss, /var\(--motion-backdrop-color\)/);
  assert.match(overlaysCss, /var\(--motion-backdrop-blur\)/);
  assert.match(overlaysCss, /var\(--motion-spring-smooth-settling\)/);
  assert.match(overlaysCss, /var\(--motion-spring-sheet-settling\)/);
  assert.match(overlaysCss, /var\(--motion-duration-overlay-in\)/);
  assert.match(overlaysCss, /var\(--motion-duration-overlay-out\)/);
  assert.match(overlaysCss, /\[data-dragging="true"\]/);
  assert.match(overlaysCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(overlaysCss, /cubic-bezier\(/);

  const indexCss = read('src', 'index.css');
  assert.match(indexCss, /@import "\.\/styles\/motion-overlays\.css";/);

  const files = [
    ['src', 'components', 'MovieDetailsModal.jsx'],
    ['src', 'components', 'PersonDetailsModal.jsx'],
    ['src', 'components', 'AuthModal.jsx'],
    ['src', 'components', 'AccountSecurityModal.jsx'],
    ['src', 'components', 'TrailerPlayer.jsx'],
    ['src', 'components', 'EpisodeNavigatorPanel.jsx'],
    ['src', 'components', 'Footer.jsx'],
    ['src', 'App.jsx'],
  ];

  for (const parts of files) {
    const src = read(...parts);
    assert.match(src, /useOverlayLifecycle/, `${parts.join('/')} must use useOverlayLifecycle`);
    if (parts[parts.length - 1] !== 'App.jsx') {
      assert.doesNotMatch(src, /animate-modal-enter|animate-sheet-enter/, `${parts.join('/')} must not use legacy hardcoded modal/sheet animation classes`);
    }
  }

  // App.jsx keeps force-update-gate out of Phase 3A scope; verify AppHandoffDialog itself uses token classes
  const appSrc = read('src', 'App.jsx');
  const handoffIdx = appSrc.indexOf('function AppHandoffDialog');
  assert.ok(handoffIdx > -1, 'AppHandoffDialog must exist in App.jsx');
  const handoffSrc = appSrc.slice(handoffIdx);
  assert.match(handoffSrc, /useOverlayLifecycle/);
  assert.match(handoffSrc, /cinova-overlay-backdrop/);
  assert.match(handoffSrc, /cinova-overlay-panel/);
  assert.doesNotMatch(handoffSrc, /animate-modal-enter|animate-sheet-enter/);

  const authSrc = read('src', 'components', 'AuthModal.jsx');
  assert.match(authSrc, /useBottomSheetDrag/);
  assert.match(authSrc, /data-sheet-handle="true"/);

  const trailerSrc = read('src', 'components', 'TrailerPlayer.jsx');
  assert.match(trailerSrc, /onEscape:\s*handleOverlayEscape/);
  assert.match(trailerSrc, /fixed inset-0 z-50 bg-\[#141414\] flex flex-col w-full h-\[100dvh\] overflow-hidden cinova-overlay-fullscreen/);

  // Regression guard: unregister() (releasing #root inert) MUST execute before restoreFocus()
  const hookSrc = read('src', 'hooks', 'useOverlayLifecycle.js');
  const unregisterIdx = hookSrc.indexOf('unregister();');
  const restoreIdx = hookSrc.indexOf('restoreFocus(target);');
  assert.ok(unregisterIdx > -1 && restoreIdx > unregisterIdx, 'unregister() must release inert before restoreFocus(target)');
});
