//! JS bindings for `src/utils/titleSimilarity.js`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod port;
pub mod wire;

#[allow(unused_imports)]
use serde_json::Value;

/// rusty_alloc: faster than the system allocator per call, and batches on all cores do
/// not serialize on it.
#[cfg(feature = "global-allocator")]
#[global_allocator]
static GLOBAL: rusty_alloc_api::RustyAlloc = rusty_alloc_api::RustyAlloc;

fn panic_message(payload: &(dyn std::any::Any + Send)) -> String {
    payload
        .downcast_ref::<&str>()
        .map(|s| (*s).to_string())
        .or_else(|| payload.downcast_ref::<String>().cloned())
        .unwrap_or_else(|| "unknown panic".into())
}

#[allow(dead_code)]
fn run<T>(f: impl FnOnce() -> Result<T, String>) -> napi::Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(result) => result.map_err(napi::Error::from_reason),
        Err(payload) => Err(napi::Error::from_reason(format!(
            "Rust panic: {}",
            panic_message(&*payload)
        ))),
    }
}

/// `normalizeSearchText`.
#[napi(js_name = "normalizeSearchText")]
pub fn normalize_search_text(value: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::normalize_search_text(value)?;
        Ok(out)
    })
}

/// `levenshteinDistance`.
#[napi(js_name = "levenshteinDistance")]
pub fn levenshtein_distance(a: String, b: String) -> napi::Result<f64> {
    crate::run(move || {
        let out = port::levenshtein_distance(a, b)?;
        Ok(out)
    })
}

/// `scoreTitleSimilarity`.
#[napi(js_name = "scoreTitleSimilarity")]
pub fn score_title_similarity(query: String, title: String) -> napi::Result<f64> {
    crate::run(move || {
        let out = port::score_title_similarity(query, title)?;
        Ok(out)
    })
}

/// Splits `text` at UTF-16 end offsets. A lone surrogate arrived as U+FFFD, one unit as before.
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

/// `scoreTitleSimilarity` over many `title` values kept in Rust: `run` maps them all in one call, on all cores;
/// `rank` returns the indexes of results >= `min`, best first.
#[napi(js_name = "ScoreTitleSimilarityBatch")]
pub struct ScoreTitleSimilarityBatch {
    inner: port::ScoreTitleSimilarityIndex,
}

#[napi]
impl ScoreTitleSimilarityBatch {
    #[napi(constructor)]
    pub fn new(items: Vec<String>) -> Self {
        Self {
            inner: port::ScoreTitleSimilarityIndex::new(items),
        }
    }

    /// `new` for items sent as one joined string and their UTF-16 end offsets.
    #[napi(factory, js_name = "fromJoined")]
    pub fn from_joined(text: String, ends: napi::bindgen_prelude::Uint32Array) -> Self {
        Self {
            inner: port::ScoreTitleSimilarityIndex::new(split_joined(&text, &ends)),
        }
    }

    /// The result for every item, in order.
    #[napi]
    pub fn run(&self, query: String) -> napi::Result<napi::bindgen_prelude::Float64Array> {
        let out = crate::run(|| self.inner.run(query))?;
        Ok(napi::bindgen_prelude::Float64Array::new(out))
    }

    /// Indexes of the items whose result is at least `min`, highest result first.
    #[napi]
    pub fn rank(
        &self,
        query: String,
        min: f64,
    ) -> napi::Result<napi::bindgen_prelude::Uint32Array> {
        let out = crate::run(|| self.inner.rank(query, min))?;
        let order: Vec<u32> = out;
        Ok(napi::bindgen_prelude::Uint32Array::new(order))
    }
}

// ---- the binary wire ------------------------------------------------------------------------

type WireBuffers = (
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint8Array,
    napi::bindgen_prelude::Uint32Array,
);

thread_local! {
    static WIRE: std::cell::RefCell<Option<WireBuffers>> = const { std::cell::RefCell::new(None) };
    static PENDING: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
    static SCRATCH: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Registers the argument, result and argument-length buffers `index.cjs` uses.
#[napi(js_name = "rustAnythingWireInit")]
pub fn rust_anything_wire_init(
    input: napi::bindgen_prelude::Uint8Array,
    output: napi::bindgen_prelude::Uint8Array,
    mut len: napi::bindgen_prelude::Uint32Array,
) {
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        if let Some((_, _, old)) = w.as_mut() {
            // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
            let old = unsafe { old.as_mut() };
            if let Some(owner) = old.get_mut(1) {
                *owner = 0;
            }
        }
        // SAFETY: the call is synchronous; JS does not touch `wLen` until it returns.
        if let Some(owner) = unsafe { len.as_mut() }.get_mut(1) {
            *owner = 1;
        }
        *w = Some((input, output, len));
    });
}

/// Copies a result that did not fit into the (now larger) result buffer.
#[napi(js_name = "rustAnythingWireFlush")]
pub fn rust_anything_wire_flush() -> f64 {
    let bytes = PENDING.with(|p| std::mem::take(&mut *p.borrow_mut()));
    WIRE.with(|w| {
        let mut w = w.borrow_mut();
        let Some((_, output, _)) = w.as_mut() else {
            return -1.0;
        };
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = bytes.len().min(out.len());
        out[..n].copy_from_slice(&bytes[..n]);
        n as f64
    })
}

/// Reads the argument bytes (`wLen[0]` of them), runs `f`, and writes its result; a negative
/// return is the size of a result that did not fit, kept for `rustAnythingWireFlush`.
fn wire_io(
    f: impl FnOnce(&mut wire::Reader, &mut wire::Writer) -> Result<(), String>,
) -> napi::Result<f64> {
    WIRE.with(|cell| {
        let mut guard = cell.borrow_mut();
        let Some((input, output, len)) = guard.as_mut() else {
            return Err(napi::Error::from_reason(
                "rust-anything: the wire buffers are not registered",
            ));
        };
        let len = (len.first().copied().unwrap_or(0) as usize).min(input.len());
        let mut w = wire::Writer(SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut())));
        w.0.clear();
        let result = run(|| f(&mut wire::Reader::new(&input[..len]), &mut w));
        let keep = |w: wire::Writer| SCRATCH.with(|s| *s.borrow_mut() = w.0);
        match result {
            // A result of another shape than the TS type: JS runs the call through JSON.
            Err(e) if e.reason.starts_with(wire::MISMATCH) => {
                keep(w);
                return Ok(f64::NAN);
            }
            Err(e) => {
                keep(w);
                let mut m = wire::Writer::default();
                m.string16(&e.reason);
                // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
                let out = unsafe { output.as_mut() };
                if m.0.len() > out.len() {
                    return Err(e);
                }
                out[..m.0.len()].copy_from_slice(&m.0);
                return Ok(f64::INFINITY);
            }
            Ok(()) => {}
        }
        // SAFETY: the call is synchronous; JS does not touch `output` until it returns.
        let out = unsafe { output.as_mut() };
        let n = w.0.len();
        if n > out.len() {
            PENDING.with(|p| *p.borrow_mut() = w.0);
            return Ok(-(n as f64));
        }
        out[..n].copy_from_slice(&w.0);
        keep(w);
        Ok(n as f64)
    })
}

/// `normalizeSearchText` over the binary wire.
#[napi(js_name = "normalizeSearchTextWire")]
pub fn normalize_search_text_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let value: String = r.string16()?;
        let out = &port::normalize_search_text(value)?;
        w.string16(out);
        Ok(())
    })
}

/// `levenshteinDistance` over the binary wire.
#[napi(js_name = "levenshteinDistanceWire")]
pub fn levenshtein_distance_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let a: String = r.string16()?;
        let b: String = r.string16()?;
        let out = &port::levenshtein_distance(a, b)?;
        w.f64(*out);
        Ok(())
    })
}

/// `scoreTitleSimilarity` over the binary wire.
#[napi(js_name = "scoreTitleSimilarityWire")]
pub fn score_title_similarity_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let query: String = r.string16()?;
        let title: String = r.string16()?;
        let out = &port::score_title_similarity(query, title)?;
        w.f64(*out);
        Ok(())
    })
}
