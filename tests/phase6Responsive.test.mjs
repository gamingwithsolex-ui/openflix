import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

test('responsive viewport-fit=cover, safe-area insets, and 100dvh are wired consistently', () => {
  const html = read('index.html');
  assert.match(html, /viewport-fit=cover/);

  const navbar = read('src', 'components', 'Navbar.jsx');
  assert.match(navbar, /safe-area-inset-top/);
  assert.match(navbar, /px-2 lg:px-3\.5/);
  assert.match(navbar, /text-\[11px\] lg:text-\[13px\]/);

  const bottomNav = read('src', 'components', 'MobileBottomNav.jsx');
  assert.match(bottomNav, /safe-area-inset-bottom/);

  const feedbackCss = read('src', 'styles', 'motion-feedback.css');
  assert.match(feedbackCss, /calc\(76px \+ env\(safe-area-inset-bottom, 0px\)\)/);

  const auth = read('src', 'components', 'AuthModal.jsx');
  assert.match(auth, /max-h-\[94dvh\]/);
  assert.match(auth, /safe-bottom/);

  const trailer = read('src', 'components', 'TrailerPlayer.jsx');
  assert.match(trailer, /h-\[100dvh\]/);

  const epPanel = read('src', 'components', 'EpisodeNavigatorPanel.jsx');
  assert.match(epPanel, /max-h-\[78dvh\]/);
  assert.match(epPanel, /safe-bottom/);

  const videoPlayer = read('src', 'components', 'VideoPlayer.jsx');
  assert.match(videoPlayer, /max-w-\[164px\] whitespace-nowrap shrink-0/);
});
