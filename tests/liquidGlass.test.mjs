import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  compositeOver,
  computeGlassDisplacementPixels,
  contrastRatio,
  detectLiquidGlassMode,
  sdRoundedRect,
} from '../src/utils/liquidGlass.js';

const read = (...parts) => fs.readFileSync(path.resolve(process.cwd(), ...parts), 'utf8');

test('detectLiquidGlassMode distinguishes Chromium refraction, Safari/iOS/Firefox fallback, and reduced transparency', () => {
  const base = { supportsBackdropBlur: true, supportsSvgDisplacement: true };

  // Chrome desktop & Chrome Android -> real refraction
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      hasChromeObj: true,
    }),
    'refraction'
  );
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      hasChromeObj: true,
    }),
    'refraction'
  );

  // Safari macOS & ALL iOS browsers (WebKit forced) -> fallback
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      vendor: 'Apple Computer, Inc.',
    }),
    'fallback'
  );
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1',
    }),
    'fallback'
  );
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      maxTouchPoints: 5,
    }),
    'fallback'
  );

  // Firefox desktop & Android -> fallback
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
    }),
    'fallback'
  );

  // prefers-reduced-transparency -> solid regardless of engine
  assert.equal(
    detectLiquidGlassMode({
      ...base,
      reducedTransparency: true,
      userAgent: 'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
      hasChromeObj: true,
    }),
    'solid'
  );
});

test('computeGlassDisplacementPixels keeps center strictly neutral and bends strongly at the capsule rim', () => {
  const { width, height, data } = computeGlassDisplacementPixels(120, 48, 24, 16);
  assert.equal(width, 120);
  assert.equal(height, 48);

  const px = (x, y) => {
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };

  // Exact center must be neutral (128, 128, 128, 255) for razor-sharp readable labels
  assert.deepEqual(px(60, 24), [128, 128, 128, 255]);
  assert.deepEqual(px(45, 24), [128, 128, 128, 255]);
  assert.deepEqual(px(75, 24), [128, 128, 128, 255]);

  // Top & bottom rims bend vertically in opposite directions
  const topRim = px(60, 1);
  const bottomRim = px(60, 46);
  assert.ok(Math.abs(topRim[1] - 128) > 30, `expected strong top rim bend, got ${topRim[1]}`);
  assert.ok(Math.abs(bottomRim[1] - 128) > 30, `expected strong bottom rim bend, got ${bottomRim[1]}`);
  assert.ok((topRim[1] - 128) * (bottomRim[1] - 128) < 0, 'top and bottom rims must bend in opposite directions');

  // Left & right capsule ends bend horizontally in opposite directions
  const leftRim = px(1, 24);
  const rightRim = px(118, 24);
  assert.ok(Math.abs(leftRim[0] - 128) > 30, `expected strong left rim bend, got ${leftRim[0]}`);
  assert.ok(Math.abs(rightRim[0] - 128) > 30, `expected strong right rim bend, got ${rightRim[0]}`);
  assert.ok((leftRim[0] - 128) * (rightRim[0] - 128) < 0, 'left and right rims must bend in opposite directions');

  assert.ok(sdRoundedRect(0, 0, 60, 24, 24) < 0);
});

test('Liquid Glass nav text and active crimson pill achieve >= 4.5:1 WCAG contrast over pure #FFFFFF posters', () => {
  const whitePoster = [255, 255, 255];

  // Glass refraction surface: rgba(8, 8, 11, 0.64) composited over #FFFFFF
  const glassSurface = compositeOver([8, 8, 11, 0.64], whitePoster);
  const activeText = [255, 255, 255];
  const inactiveText = compositeOver([245, 245, 250, 0.88], glassSurface);
  assert.ok(contrastRatio(activeText, glassSurface) >= 4.5, 'white text on glass over #FFFFFF must be >= 4.5:1');
  assert.ok(contrastRatio(inactiveText, glassSurface) >= 4.5, 'inactive label on glass over #FFFFFF must be >= 4.5:1');

  // Active crimson Liquid Glass pill: top rgba(212, 8, 19, 0.94) over glass
  const activePillTop = compositeOver([212, 8, 19, 0.94], glassSurface);
  const activePillBottom = compositeOver([154, 5, 13, 0.96], glassSurface);
  assert.ok(contrastRatio(activeText, activePillTop) >= 4.5, `active pill top contrast too low: ${contrastRatio(activeText, activePillTop).toFixed(2)}`);
  assert.ok(contrastRatio(activeText, activePillBottom) >= 4.5, `active pill bottom contrast too low: ${contrastRatio(activeText, activePillBottom).toFixed(2)}`);

  // Fallback frosted surface: rgba(8, 8, 11, 0.74) over #FFFFFF
  const fallbackSurface = compositeOver([8, 8, 11, 0.74], whitePoster);
  assert.ok(contrastRatio(activeText, fallbackSurface) >= 4.5);
});

test('LiquidGlass resizes strictly via ResizeObserver (never scroll) and wires fallbacks & reduced motion', () => {
  const comp = read('src', 'components', 'LiquidGlass.jsx');
  assert.match(comp, /ResizeObserver/);
  assert.match(comp, /feDisplacementMap/);
  assert.match(comp, /feImage/);
  assert.match(comp, /prefers-reduced-transparency: reduce/);
  assert.match(comp, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(comp, /addEventListener\(['"]scroll['"]/);

  const css = read('src', 'styles', 'liquid-glass.css');
  assert.match(css, /data-glass-mode="refraction"/);
  assert.match(css, /data-glass-mode="fallback"/);
  assert.match(css, /data-glass-mode="solid"/);
  assert.match(css, /prefers-reduced-transparency:\s*reduce/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /mask-composite:\s*exclude/);

  const nav = read('src', 'components', 'Navbar.jsx');
  assert.match(nav, /<LiquidGlass/);
  const bnav = read('src', 'components', 'MobileBottomNav.jsx');
  assert.match(bnav, /<LiquidGlass/);
  assert.match(bnav, /rounded-\[23px\]/);
});
