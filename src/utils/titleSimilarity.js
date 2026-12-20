/**
 * Pure title normalization and fuzzy similarity scoring helpers.
 * Kept side-effect free so both the Rust/WASM port and JS fallback share identical behavior.
 */

/**
 * @param {string} value
 * @returns {string}
 */
export function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/**
 * @param {string} query
 * @param {string} title
 * @returns {number}
 */
export function scoreTitleSimilarity(query, title) {
  const q = normalizeSearchText(query);
  const t = normalizeSearchText(title);
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.includes(q)) {
    return 0.86 + Math.min(0.12, (q.length / t.length) * 0.12);
  }

  const fullSim = 1 - levenshteinDistance(q, t) / Math.max(q.length, t.length);
  const qTokens = q.split(' ').filter(Boolean);
  const tTokens = t.split(' ').filter(Boolean);

  let bestWindowSim = 0;
  const multiWordFactor = qTokens.length === 1 && tTokens.length > 1 ? 0.85 : 1;
  for (let i = 0; i < tTokens.length; i++) {
    const single = tTokens[i];
    const singleSim =
      (1 - levenshteinDistance(q, single) / Math.max(q.length, single.length)) * multiWordFactor;
    if (singleSim > bestWindowSim) bestWindowSim = singleSim;

    if (i + 1 < tTokens.length) {
      const pair = `${single} ${tTokens[i + 1]}`;
      const pairSim = 1 - levenshteinDistance(q, pair) / Math.max(q.length, pair.length);
      if (pairSim > bestWindowSim) bestWindowSim = pairSim;
    }
  }

  let tokenSum = 0;
  for (const qt of qTokens) {
    let bestToken = 0;
    for (const tt of tTokens) {
      const sim = tt.startsWith(qt)
        ? 0.9
        : 1 - levenshteinDistance(qt, tt) / Math.max(qt.length, tt.length);
      if (sim > bestToken) bestToken = sim;
    }
    tokenSum += bestToken;
  }
  const tokenAvgSim = qTokens.length > 0 ? (tokenSum / qTokens.length) * 0.95 : 0;

  return Math.max(fullSim, bestWindowSim, tokenAvgSim);
}
