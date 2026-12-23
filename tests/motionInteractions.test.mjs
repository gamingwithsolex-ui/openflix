import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

test('motion-interactions.css uses tokens only, guards hover for fine pointers, and honors reduced motion', () => {
  const css = read('src', 'styles', 'motion-interactions.css');
  assert.match(css, /var\(--motion-duration-press\)/);
  assert.match(css, /var\(--motion-scale-press-button\)/);
  assert.match(css, /var\(--motion-scale-press-icon\)/);
  assert.match(css, /var\(--motion-scale-press-card\)/);
  assert.match(css, /var\(--motion-scale-hover-card-image\)/);
  assert.match(css, /var\(--motion-offset-menu\)/);
  assert.match(css, /var\(--motion-offset-page\)/);
  assert.match(css, /var\(--motion-spring-snappy-settling\)/);
  assert.match(css, /var\(--motion-spring-sheet-settling\)/);
  assert.match(css, /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)/);
  assert.match(css, /::view-transition-new\(cinova-route\)/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.doesNotMatch(css, /cubic-bezier\(/);

  const indexCss = read('src', 'index.css');
  assert.match(indexCss, /@import "\.\/styles\/motion-interactions\.css";/);
});

test('MobileBottomNav uses slimmer Apple-style 54px pill with sliding active indicator and 44px hit targets', () => {
  const src = read('src', 'components', 'MobileBottomNav.jsx');
  assert.match(src, /h-\[54px\]/);
  assert.match(src, /min-h-\[44px\]/);
  assert.match(src, /cinova-bottom-nav-indicator/);
  assert.match(src, /translate3d\(\$\{activeIdx \* 100\}%, 0, 0\)/);
  assert.match(src, /cinova-press-icon/);
  assert.doesNotMatch(src, /h-16 grid grid-cols-5/);
  for (const label of ['Home', 'Movies', 'TV', 'Search', 'My List']) {
    assert.ok(src.includes(`label: '${label}'`), `missing label ${label}`);
  }
});

test('Navbar wires sliding desktop indicator, animated popovers/drawer, and Escape dismissal', () => {
  const src = read('src', 'components', 'Navbar.jsx');
  assert.match(src, /cinova-nav-indicator/);
  assert.match(src, /ResizeObserver/);
  assert.match(src, /useOverlayPresence/);
  assert.match(src, /cinova-menu-popover/);
  assert.match(src, /cinova-drawer-panel/);
  assert.match(src, /e\.key !== 'Escape'/);
  assert.match(src, /cinova-press-icon/);
  assert.match(src, /cinova-press-btn/);
});

test('cards use scroll-safe usePressFeedback and hover-gated media scaling', () => {
  const pressHook = read('src', 'hooks', 'usePressFeedback.js');
  assert.match(pressHook, /MOVE_CANCEL_PX/);
  assert.match(pressHook, /window\.addEventListener\('scroll'/);

  for (const file of ['MovieCard.jsx', 'TopTenRow.jsx', 'ContinueWatchingRow.jsx']) {
    const src = read('src', 'components', file);
    assert.match(src, /usePressFeedback/, `${file} must use usePressFeedback`);
    assert.match(src, /cinova-card-media/, `${file} must use hover-gated cinova-card-media`);
    assert.match(src, /cinova-press-card/, `${file} must use cinova-press-card`);
  }

  const movieCard = read('src', 'components', 'MovieCard.jsx');
  assert.match(movieCard, /data-loaded=\{imgLoaded \? 'true' : 'false'\}/);
  assert.ok(!movieCard.includes("imgLoaded ? 'opacity-100' : 'opacity-0'"));
});

test('App wires View Transitions route fade with instant fallback and popstate scroll restoration', () => {
  const app = read('src', 'App.jsx');
  assert.match(app, /scrollPositionsRef/);
  assert.match(app, /document\.startViewTransition/);
  assert.match(app, /cinova-route-stage/);
  assert.match(app, /routeAnimateRef\.current = false/);
  assert.match(app, /window\.scrollTo\(\{ top: savedScroll, behavior: 'auto' \}\)/);
});
