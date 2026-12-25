/**
 * Pure, safe Easter Egg search detection engine.
 *
 * Rules:
 * - Case-insensitive matching
 * - Whitespace normalization (collapse internal whitespace, trim edges)
 * - Exact phrase matching only (no accidental partial-word or substring triggers)
 * - Safe input validation (rejects non-strings, strips control chars, caps length)
 */

import { EASTER_EGG_REGISTRY, EASTER_EGG_TRIGGER_LIST } from './registry.js';

const MAX_QUERY_LENGTH = 120;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

/**
 * Normalizes user search input for exact phrase comparison.
 * Does NOT strip punctuation inside titles so e.g. `"batman:"` or `"batman begins"`
 * never accidentally collide with `"batman"`.
 */
export function normalizeTriggerQuery(rawQuery) {
  if (typeof rawQuery !== 'string') return '';
  return rawQuery
    .slice(0, MAX_QUERY_LENGTH)
    .replace(CONTROL_CHARS_RE, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const NORMALIZED_TRIGGER_MAP = new Map(
  EASTER_EGG_TRIGGER_LIST.map(({ id, phrase }) => [normalizeTriggerQuery(phrase), id])
);

/**
 * Returns the matched Easter egg registry entry for an exact normalized phrase,
 * or `null` when the query should fall back to normal catalog search.
 */
export function matchEasterEgg(rawQuery) {
  const normalized = normalizeTriggerQuery(rawQuery);
  if (!normalized) return null;
  const matchedId = NORMALIZED_TRIGGER_MAP.get(normalized);
  if (!matchedId) return null;
  return EASTER_EGG_REGISTRY[matchedId] || null;
}

/**
 * Convenience helper returning just the matched Easter egg ID or `null`.
 */
export function matchEasterEggId(rawQuery) {
  return matchEasterEgg(rawQuery)?.id || null;
}
