import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EASTER_EGG_IDS, EASTER_EGG_REGISTRY } from '../src/easter-eggs/registry.js';
import { matchEasterEgg, matchEasterEggId, normalizeTriggerQuery } from '../src/easter-eggs/engine.js';
import { MCU_FILMS, MCU_PHASES, MCU_SERIES_REFERENCE } from '../src/easter-eggs/data/mcuTimeline.js';

test('easter egg registry exposes all six required experiences cleanly', () => {
  assert.deepEqual(
    EASTER_EGG_IDS,
    ['whoami', 'answer42', 'doom', 'batman', 'marvel', 'abhirami']
  );
  for (const id of EASTER_EGG_IDS) {
    assert.ok(Array.isArray(EASTER_EGG_REGISTRY[id].triggers));
    assert.ok(EASTER_EGG_REGISTRY[id].triggers.length >= 1);
  }
});

test('easter egg engine matches exact phrases case-insensitively with whitespace normalization', () => {
  const cases = [
    ['whoami', 'whoami'],
    ['  WHOAMI  ', 'whoami'],
    ['Amal42', 'whoami'],
    ['42', 'answer42'],
    ['  42\t', 'answer42'],
    ['The   Answer', 'answer42'],
    ['doom', 'doom'],
    ['DOOM', 'doom'],
    ['  God   Emperor  Doom ', 'doom'],
    ['batman', 'batman'],
    ['Gotham', 'batman'],
    ['marvel', 'marvel'],
    ['MCU', 'marvel'],
    ['abhirami', 'abhirami'],
    ['  ABHIRAMI ', 'abhirami'],
  ];

  for (const [input, expected] of cases) {
    assert.equal(matchEasterEggId(input), expected, `Expected "${input}" -> "${expected}"`);
    assert.equal(matchEasterEgg(input)?.id, expected);
  }
});

test('easter egg engine rejects partial words, related movie titles, and invalid inputs', () => {
  const rejected = [
    '',
    '   ',
    null,
    undefined,
    42,
    {},
    'doomsday',
    'Avengers: Doomsday',
    'batman begins',
    'the batman',
    'marvelous',
    'captain marvel',
    '420',
    '142',
    'the answer to life',
    'who am i',
    'whoami2',
    'abhirami movie',
    'batman:',
    'gotham city',
    'mcu timeline',
  ];

  for (const input of rejected) {
    assert.equal(matchEasterEggId(input), null, `Expected "${String(input)}" to fall back to normal search`);
  }

  // Control characters stripped safely and input length capped
  assert.equal(normalizeTriggerQuery('  WhoAmI\u0000\u001F  '), 'whoami');
  assert.equal(normalizeTriggerQuery('a'.repeat(300)).length, 120);
});

test('MCU timeline data covers Phases 1-6 with verified IDs, dates, posters, and separates TV series', () => {
  assert.deepEqual(
    MCU_PHASES.map((p) => p.id),
    [1, 2, 3, 4, 5, 6]
  );
  assert.equal(MCU_FILMS.length, 39);

  const ids = new Set();
  const relOrders = new Set();
  const chronoOrders = new Set();

  for (const film of MCU_FILMS) {
    assert.equal(film.kind, 'film');
    assert.ok(!ids.has(film.id), `Duplicate film id: ${film.id}`);
    ids.add(film.id);
    assert.ok(!relOrders.has(film.releaseOrder), `Duplicate releaseOrder: ${film.releaseOrder}`);
    relOrders.add(film.releaseOrder);
    assert.ok(!chronoOrders.has(film.chronoOrder), `Duplicate chronoOrder: ${film.chronoOrder}`);
    chronoOrders.add(film.chronoOrder);
    assert.ok(film.phase >= 1 && film.phase <= 6);
    assert.match(film.releaseDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Number.isInteger(film.tmdbId) && film.tmdbId > 0);
    assert.ok(film.posterPath.startsWith('/'));
    assert.ok(film.overview.length > 20);
  }

  // Phase 6 includes verified 2025-2026 theatrical releases
  const p6 = MCU_FILMS.filter((f) => f.phase === 6).map((f) => f.title);
  assert.deepEqual(p6, [
    'The Fantastic Four: First Steps',
    'Spider-Man: Brand New Day',
    'Avengers: Doomsday',
  ]);

  // TV series kept separate with kind === 'series'
  assert.ok(MCU_SERIES_REFERENCE.length >= 16);
  for (const show of MCU_SERIES_REFERENCE) {
    assert.equal(show.kind, 'series');
    assert.match(show.releaseDate, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('easter egg host lazy-loads experiences, avoids unsafe HTML injection, and keeps Abhirami video contract intact', () => {
  const root = path.resolve(process.cwd(), 'src', 'easter-eggs');
  const hostCode = fs.readFileSync(path.join(root, 'EasterEggHost.jsx'), 'utf8');
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Whoami'\)\)/);
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Answer42'\)\)/);
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Doom'\)\)/);
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Batman'\)\)/);
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Marvel'\)\)/);
  assert.match(hostCode, /lazy\(\(\) => import\('\.\/experiences\/Abhirami'\)\)/);

  const abhiramiCode = fs.readFileSync(path.join(root, 'experiences', 'Abhirami.jsx'), 'utf8');
  assert.match(abhiramiCode, /playsInline/);
  assert.match(abhiramiCode, /Some moments stay\./);
  assert.match(abhiramiCode, /Anyway\./);
  assert.match(abhiramiCode, /removeAttribute\('src'\)/);
  assert.match(abhiramiCode, /vid\.muted = true/);
  assert.doesNotMatch(abhiramiCode, /\bloop\b/);

  // Uploaded MP4 asset must exist and be non-empty (~5.87 MB)
  const assetPath = path.resolve(process.cwd(), 'public', 'assets', 'm-06-reel.mp4');
  assert.ok(fs.existsSync(assetPath), 'Expected untouched MP4 at public/assets/m-06-reel.mp4');
  assert.equal(fs.statSync(assetPath).size, 5866910);

  // Ensure no unsafe HTML injection across the entire module
  const filesToScan = [
    path.join(root, 'registry.js'),
    path.join(root, 'engine.js'),
    path.join(root, 'EasterEggHost.jsx'),
    path.join(root, 'hooks', 'useEasterEgg.js'),
    path.join(root, 'components', 'ExperienceShell.jsx'),
    path.join(root, 'components', 'AudioController.jsx'),
    path.join(root, 'components', 'CinematicTransition.jsx'),
    ...['Whoami', 'Answer42', 'Doom', 'Batman', 'Marvel', 'Abhirami'].map((n) =>
      path.join(root, 'experiences', `${n}.jsx`)
    ),
  ];
  for (const file of filesToScan) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, /dangerouslySetInnerHTML|innerHTML|eval\(/, `Unsafe API found in ${file}`);
  }
});
