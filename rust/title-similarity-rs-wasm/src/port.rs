//! The Rust port of `src/utils/titleSimilarity.js`.
//!
//! Pure ASCII byte-level Levenshtein after ECMAScript-compatible normalization,
//! plus a pre-normalized batch index for `ScoreTitleSimilarityBatch`.

#![forbid(unsafe_code)]

#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;

type Dp = (Vec<usize>, Vec<usize>);

/// Normalizes text identically to JS:
/// `String(value || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim()`.
/// Output is guaranteed pure ASCII `[a-z0-9 ]`.
fn normalize_inner(value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    let lower = value.to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut space = false;
    for ch in lower.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            if space && !out.is_empty() {
                out.push(' ');
            }
            space = false;
            out.push(ch);
        } else {
            space = true;
        }
    }
    out
}

fn levenshtein_slice<T: PartialEq>(a: &[T], b: &[T], dp: &mut Dp) -> usize {
    if a == b {
        return 0;
    }
    if a.is_empty() || b.is_empty() {
        return a.len().max(b.len());
    }
    let (prev, curr) = dp;
    let b_len = b.len();
    prev.clear();
    prev.extend(0..=b_len);
    curr.resize(b_len + 1, 0);
    for (i, ai) in a.iter().enumerate() {
        curr[0] = i + 1;
        for (j, bj) in b.iter().enumerate() {
            let cost = usize::from(ai != bj);
            curr[j + 1] = (prev[j + 1] + 1).min(curr[j] + 1).min(prev[j] + cost);
        }
        std::mem::swap(prev, curr);
    }
    prev[b_len]
}

fn sim_ratio(a: &[u8], b: &[u8], dp: &mut Dp) -> f64 {
    1.0 - (levenshtein_slice(a, b, dp) as f64) / (a.len().max(b.len()) as f64)
}

fn tokens(bytes: &[u8]) -> Vec<&[u8]> {
    bytes
        .split(|&b| b == b' ')
        .filter(|w| !w.is_empty())
        .collect()
}

fn score_prepared(
    q: &[u8],
    qt: &[&[u8]],
    t: &[u8],
    tt: &[&[u8]],
    dp: &mut Dp,
    pair: &mut Vec<u8>,
) -> f64 {
    if q.is_empty() || t.is_empty() {
        return 0.0;
    }
    if q == t {
        return 1.0;
    }
    if q.len() <= t.len() && t.windows(q.len()).any(|w| w == q) {
        return 0.86 + (0.12_f64).min((q.len() as f64 / t.len() as f64) * 0.12);
    }

    let full_sim = sim_ratio(q, t, dp);
    let factor = if qt.len() == 1 && tt.len() > 1 {
        0.85
    } else {
        1.0
    };
    let mut best_window = 0.0_f64;

    for (i, &single) in tt.iter().enumerate() {
        best_window = best_window.max(sim_ratio(q, single, dp) * factor);
        if let Some(&next) = tt.get(i + 1) {
            pair.clear();
            pair.extend_from_slice(single);
            pair.push(b' ');
            pair.extend_from_slice(next);
            best_window = best_window.max(sim_ratio(q, pair, dp));
        }
    }

    let mut token_sum = 0.0_f64;
    for &q_tok in qt {
        let mut best_tok = 0.0_f64;
        for &t_tok in tt {
            let sim = if t_tok.starts_with(q_tok) {
                0.9
            } else {
                sim_ratio(q_tok, t_tok, dp)
            };
            best_tok = best_tok.max(sim);
        }
        token_sum += best_tok;
    }

    let token_avg = if qt.is_empty() {
        0.0
    } else {
        (token_sum / (qt.len() as f64)) * 0.95
    };
    full_sim.max(best_window).max(token_avg)
}

/// Port of `normalizeSearchText` (`src/utils/titleSimilarity.js:10`).
pub fn normalize_search_text(value: String) -> Result<String, String> {
    Ok(normalize_inner(&value))
}

/// Port of `levenshteinDistance` (`src/utils/titleSimilarity.js:23`).
/// Uses UTF-16 code units on non-ASCII inputs to match JS string indexing exactly.
pub fn levenshtein_distance(a: String, b: String) -> Result<f64, String> {
    let mut dp = Dp::default();
    let dist = if a.is_ascii() && b.is_ascii() {
        levenshtein_slice(a.as_bytes(), b.as_bytes(), &mut dp)
    } else {
        let (au, bu): (Vec<u16>, Vec<u16>) =
            (a.encode_utf16().collect(), b.encode_utf16().collect());
        levenshtein_slice(&au, &bu, &mut dp)
    };
    Ok(dist as f64)
}

/// Port of `scoreTitleSimilarity` (`src/utils/titleSimilarity.js:48`).
pub fn score_title_similarity(query: String, title: String) -> Result<f64, String> {
    let (q, t) = (normalize_inner(&query), normalize_inner(&title));
    let (qb, tb) = (q.as_bytes(), t.as_bytes());
    let (mut dp, mut pair) = (Dp::default(), Vec::new());
    Ok(score_prepared(
        qb,
        &tokens(qb),
        tb,
        &tokens(tb),
        &mut dp,
        &mut pair,
    ))
}

/// Pre-normalized title index used by `ScoreTitleSimilarityBatch`.
pub struct ScoreTitleSimilarityIndex {
    items: Vec<Vec<u8>>,
}

impl ScoreTitleSimilarityIndex {
    pub fn new(items: Vec<String>) -> Self {
        Self {
            items: items
                .into_iter()
                .map(|raw| normalize_inner(&raw).into_bytes())
                .collect(),
        }
    }

    pub fn run(&self, query: String) -> Result<Vec<f64>, String> {
        let q = normalize_inner(&query);
        let qb = q.as_bytes();
        let qt = tokens(qb);
        let eval = |(dp, pair): &mut (Dp, Vec<u8>), tb: &Vec<u8>| {
            score_prepared(qb, &qt, tb, &tokens(tb), dp, pair)
        };
        #[cfg(not(target_arch = "wasm32"))]
        if self.items.len() >= 256 {
            return Ok(self
                .items
                .par_iter()
                .map_init(|| (Dp::default(), Vec::new()), eval)
                .collect());
        }
        let mut state = (Dp::default(), Vec::new());
        Ok(self.items.iter().map(|tb| eval(&mut state, tb)).collect())
    }

    pub fn rank(&self, query: String, min: f64) -> Result<Vec<u32>, String> {
        let mut hits: Vec<(f64, u32)> = self
            .run(query)?
            .into_iter()
            .enumerate()
            .filter_map(|(i, s)| (s >= min).then_some((s, u32::try_from(i).unwrap_or(u32::MAX))))
            .collect();
        hits.sort_by(|a, b| b.0.total_cmp(&a.0));
        Ok(hits.into_iter().map(|(_, i)| i).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_scores_common_typos() {
        assert_eq!(
            normalize_search_text("Spider-Man: Brand New Day!".into()).unwrap(),
            "spider man brand new day"
        );
        assert_eq!(
            normalize_search_text("Hello\u{0085}World\u{00A0}Test\u{FEFF}".into()).unwrap(),
            "hello world test"
        );
        assert_eq!(levenshtein_distance("🎬".into(), "🎞".into()).unwrap(), 1.0);
        assert!(score_title_similarity("incepion".into(), "Inception".into()).unwrap() > 0.8);
        assert!(
            score_title_similarity("strnger thngs".into(), "Stranger Things".into()).unwrap()
                > 0.75
        );
    }

    #[test]
    fn index_matches_scalar_scoring() {
        let titles = vec![
            "Inception".into(),
            "The Dark Knight".into(),
            "Interstellar".into(),
            "".into(),
        ];
        let idx = ScoreTitleSimilarityIndex::new(titles.clone());
        let batch = idx.run("incepion".into()).unwrap();
        for (i, t) in titles.into_iter().enumerate() {
            assert_eq!(
                batch[i],
                score_title_similarity("incepion".into(), t).unwrap()
            );
        }
        assert_eq!(idx.rank("incepion".into(), 0.5).unwrap()[0], 0);
    }
}
