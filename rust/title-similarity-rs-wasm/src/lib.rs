//! JS bindings for `src/utils/titleSimilarity.js`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use wasm_bindgen::prelude::*;

pub mod port;

/// rusty_alloc: faster than the system allocator per call, and batches on all cores do
/// not serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: rusty_alloc_api::RustyAlloc = rusty_alloc_api::RustyAlloc;

/// `normalizeSearchText`.
fn normalize_search_text_inner(value: String) -> Result<String, String> {
    let out = port::normalize_search_text(value)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "normalizeSearchText")]
pub fn normalize_search_text(value: String) -> Result<String, JsError> {
    crate::normalize_search_text_inner(value).map_err(|e| JsError::new(&e))
}

/// `levenshteinDistance`.
fn levenshtein_distance_inner(a: String, b: String) -> Result<f64, String> {
    let out = port::levenshtein_distance(a, b)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "levenshteinDistance")]
pub fn levenshtein_distance(a: String, b: String) -> Result<f64, JsError> {
    crate::levenshtein_distance_inner(a, b).map_err(|e| JsError::new(&e))
}

/// `scoreTitleSimilarity`.
fn score_title_similarity_inner(query: String, title: String) -> Result<f64, String> {
    let out = port::score_title_similarity(query, title)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "scoreTitleSimilarity")]
pub fn score_title_similarity(query: String, title: String) -> Result<f64, JsError> {
    crate::score_title_similarity_inner(query, title).map_err(|e| JsError::new(&e))
}

fn split_joined(text: &str, ends: &[u32]) -> Vec<String> {
    let ascii = text.is_ascii()
        && ends.last().is_none_or(|&e| e as usize == text.len())
        && ends.windows(2).all(|w| w[0] <= w[1]);
    let mut out = Vec::with_capacity(ends.len());
    if ascii {
        let mut from = 0;
        for &e in ends {
            out.push(text[from..e as usize].to_string());
            from = e as usize;
        }
        return out;
    }
    let mut chars = text.chars();
    let mut unit = 0usize;
    for &e in ends {
        let mut s = String::new();
        while unit < e as usize {
            let Some(c) = chars.next() else { break };
            unit += c.len_utf16();
            s.push(c);
        }
        out.push(s);
    }
    out
}

/// Scores a query against many titles packed into one joined string + UTF-16 end offsets.
/// Crosses the JS<->WASM boundary only once per batch.
#[wasm_bindgen(js_name = "scoreTitlesBatchJoined")]
pub fn score_titles_batch_joined(
    query: String,
    joined_titles: &str,
    ends: &[u32],
) -> Result<Vec<f64>, JsError> {
    let index = port::ScoreTitleSimilarityIndex::new(split_joined(joined_titles, ends));
    index.run(query).map_err(|e| JsError::new(&e))
}

/// Stateful pre-normalized title index for repeated queries against the same catalog in WASM.
#[wasm_bindgen(js_name = "ScoreTitleSimilarityBatch")]
pub struct ScoreTitleSimilarityBatch {
    inner: port::ScoreTitleSimilarityIndex,
}

#[wasm_bindgen]
impl ScoreTitleSimilarityBatch {
    #[wasm_bindgen(js_name = "fromJoined")]
    pub fn from_joined(joined_titles: &str, ends: &[u32]) -> Self {
        Self {
            inner: port::ScoreTitleSimilarityIndex::new(split_joined(joined_titles, ends)),
        }
    }

    pub fn run(&self, query: String) -> Result<Vec<f64>, JsError> {
        self.inner.run(query).map_err(|e| JsError::new(&e))
    }

    pub fn rank(&self, query: String, min: f64) -> Result<Vec<u32>, JsError> {
        self.inner.rank(query, min).map_err(|e| JsError::new(&e))
    }
}
