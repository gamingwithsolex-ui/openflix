import {
  normalizeSearchText,
  levenshteinDistance,
  scoreTitleSimilarity as jsScoreTitleSimilarity,
} from './titleSimilarity.js';

let wasmModule = null;
let wasmInitPromise = null;
let wasmFailCount = 0;
let wasmNextRetryAt = 0;
const WASM_MAX_RETRIES = 3;
const WASM_RETRY_COOLDOWN_MS = 60_000;

/**
 * Lazily loads and initializes the compiled Rust/WASM module in browser runtimes.
 * Never throws: falls back silently to the exact pure-JS implementation if unavailable.
 */
export function initTitleSimilarityWasm() {
  if (wasmModule) return Promise.resolve(wasmModule);
  if (wasmInitPromise) return wasmInitPromise;
  if (wasmFailCount >= WASM_MAX_RETRIES || Date.now() < wasmNextRetryAt) {
    return Promise.resolve(null);
  }
  if (typeof window === 'undefined' || typeof WebAssembly === 'undefined') {
    return Promise.resolve(null);
  }

  wasmInitPromise = import('../wasm/title-similarity/title_similarity.js')
    .then(async (mod) => {
      await mod.default();
      wasmModule = mod;
      wasmFailCount = 0;
      wasmNextRetryAt = 0;
      return mod;
    })
    .catch(() => {
      wasmInitPromise = null;
      wasmFailCount += 1;
      wasmNextRetryAt = Date.now() + WASM_RETRY_COOLDOWN_MS;
      return null;
    });

  return wasmInitPromise;
}

/**
 * Sets or clears the initialized WASM module (used by unit tests to exercise the WASM bridge path).
 * @param {object | null} mod
 */
export function setTitleSimilarityWasm(mod) {
  wasmModule = mod || null;
  if (!wasmModule) {
    wasmInitPromise = null;
    wasmFailCount = 0;
    wasmNextRetryAt = 0;
  }
}

function sanitizeSurrogates(value) {
  const s = String(value || '');
  if (typeof s.toWellFormed === 'function') return s.toWellFormed();
  return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

function packJoined(titles) {
  let text = '';
  const ends = new Uint32Array(titles.length);
  for (let i = 0; i < titles.length; i++) {
    text += sanitizeSurrogates(titles[i]);
    ends[i] = text.length;
  }
  return { text, ends };
}

/**
 * Scores a single query against a title. Uses WASM when already initialized, else pure JS.
 * @param {string} query
 * @param {string} title
 * @returns {number}
 */
export function scoreTitleSimilarity(query, title) {
  if (wasmModule) {
    try {
      return wasmModule.scoreTitleSimilarity(String(query || ''), String(title || ''));
    } catch {
      // Fall back cleanly if WASM encounters an unsupported input (e.g. lone surrogate)
    }
  }
  return jsScoreTitleSimilarity(query, title);
}

/**
 * Batched title similarity scoring: crosses the JS<->WASM boundary once for the entire list.
 * Falls back transparently to pure JS when WASM is not yet initialized or for tiny lists.
 * @param {string} query
 * @param {string[]} titles
 * @returns {number[] | Float64Array}
 */
export function scoreTitlesBatch(query, titles) {
  if (!Array.isArray(titles) || titles.length === 0) return [];
  const q = String(query || '');

  if (wasmModule && titles.length >= 8) {
    try {
      const { text, ends } = packJoined(titles);
      return wasmModule.scoreTitlesBatchJoined(q, text, ends);
    } catch {
      // Fall back cleanly to pure JS on any boundary error
    }
  }

  const out = new Array(titles.length);
  for (let i = 0; i < titles.length; i++) {
    out[i] = jsScoreTitleSimilarity(q, titles[i]);
  }
  return out;
}

export { normalizeSearchText, levenshteinDistance };
