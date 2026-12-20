//! JS bindings for `shared/movieboxCore.mjs`: generated from the signatures in `port.rs` by rust-anything.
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

pub mod utf16;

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

/// `md5Hex`.
#[napi(js_name = "md5Hex")]
pub fn md5_hex(input: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::md5_hex(input)?;
        Ok(out)
    })
}

/// `hmacMd5FromBase64Key`.
#[napi(js_name = "hmacMd5FromBase64Key")]
pub fn hmac_md5_from_base64_key(key_b64: String, message: String) -> napi::Result<String> {
    crate::run(move || {
        let out = port::hmac_md5_from_base64_key(key_b64, message)?;
        Ok(out)
    })
}

/// `generateMovieBoxClientToken`.
#[napi(js_name = "generateMovieBoxClientToken")]
pub fn generate_movie_box_client_token(now_ms: f64) -> napi::Result<String> {
    crate::run(move || {
        let out = port::generate_movie_box_client_token(now_ms)?;
        Ok(out)
    })
}

/// `generateMovieBoxSignature`.
#[napi(js_name = "generateMovieBoxSignature")]
pub fn generate_movie_box_signature(
    method: String,
    request_url: String,
    body_str: Option<String>,
    timestamp: Option<f64>,
) -> napi::Result<String> {
    crate::run(move || {
        let out = port::generate_movie_box_signature(method, request_url, body_str, timestamp)?;
        Ok(out)
    })
}

/// `isAllowedMovieBoxMediaUrl`.
#[napi(js_name = "isAllowedMovieBoxMediaUrl")]
pub fn is_allowed_movie_box_media_url(raw_url: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_allowed_movie_box_media_url(raw_url)?;
        Ok(out)
    })
}

/// `isTrapStreamUrl`.
#[napi(js_name = "isTrapStreamUrl")]
pub fn is_trap_stream_url(raw_url: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_trap_stream_url(raw_url)?;
        Ok(out)
    })
}

/// `isPlayableDirectMediaUrl`.
#[napi(js_name = "isPlayableDirectMediaUrl")]
pub fn is_playable_direct_media_url(raw_url: String) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_playable_direct_media_url(raw_url)?;
        Ok(out)
    })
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

/// `md5Hex` over the binary wire.
#[napi(js_name = "md5HexWire")]
pub fn md5_hex_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let input: String = r.string16()?;
        let out = &port::md5_hex(input)?;
        w.string16(out);
        Ok(())
    })
}

/// `hmacMd5FromBase64Key` over the binary wire.
#[napi(js_name = "hmacMd5FromBase64KeyWire")]
pub fn hmac_md5_from_base64_key_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let key_b64: String = r.string16()?;
        let message: String = r.string16()?;
        let out = &port::hmac_md5_from_base64_key(key_b64, message)?;
        w.string16(out);
        Ok(())
    })
}

/// `generateMovieBoxClientToken` over the binary wire.
#[napi(js_name = "generateMovieBoxClientTokenWire")]
pub fn generate_movie_box_client_token_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let now_ms: f64 = r.f64()?;
        let out = &port::generate_movie_box_client_token(now_ms)?;
        w.string16(out);
        Ok(())
    })
}

/// `generateMovieBoxSignature` over the binary wire.
#[napi(js_name = "generateMovieBoxSignatureWire")]
pub fn generate_movie_box_signature_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let method: String = r.string16()?;
        let request_url: String = r.string16()?;
        let body_str: Option<String> = r.opt_js(|r| r.string16())?;
        let timestamp: Option<f64> = r.opt_js(|r| r.f64())?;
        let out = &port::generate_movie_box_signature(method, request_url, body_str, timestamp)?;
        w.string16(out);
        Ok(())
    })
}

/// `isAllowedMovieBoxMediaUrl` over the binary wire.
#[napi(js_name = "isAllowedMovieBoxMediaUrlWire")]
pub fn is_allowed_movie_box_media_url_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw_url: String = r.string16()?;
        let out = &port::is_allowed_movie_box_media_url(raw_url)?;
        w.bool(*out);
        Ok(())
    })
}

/// `isTrapStreamUrl` over the binary wire.
#[napi(js_name = "isTrapStreamUrlWire")]
pub fn is_trap_stream_url_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw_url: String = r.string16()?;
        let out = &port::is_trap_stream_url(raw_url)?;
        w.bool(*out);
        Ok(())
    })
}

/// `isPlayableDirectMediaUrl` over the binary wire.
#[napi(js_name = "isPlayableDirectMediaUrlWire")]
pub fn is_playable_direct_media_url_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let raw_url: String = r.string16()?;
        let out = &port::is_playable_direct_media_url(raw_url)?;
        w.bool(*out);
        Ok(())
    })
}
