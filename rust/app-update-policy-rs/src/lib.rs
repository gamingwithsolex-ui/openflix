//! JS bindings for `shared/appUpdatePolicyCore.mjs`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use napi_derive::napi;

pub mod js;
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

/// `compareAppVersions`.
#[napi(js_name = "compareAppVersions")]
pub fn compare_app_versions(a: String, b: String) -> napi::Result<Option<f64>> {
    crate::run(move || {
        let out = port::compare_app_versions(a, b)?;
        Ok(out)
    })
}

/// `isDownloadRoutePath`.
#[napi(js_name = "isDownloadRoutePath")]
pub fn is_download_route_path(pathname: Option<String>) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_download_route_path(pathname)?;
        Ok(out)
    })
}

/// `isUpdateEnforcementExemptPath`.
#[napi(js_name = "isUpdateEnforcementExemptPath")]
pub fn is_update_enforcement_exempt_path(pathname: Option<String>) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::is_update_enforcement_exempt_path(pathname)?;
        Ok(out)
    })
}

/// `shouldRedirectDownloadUa`.
#[napi(js_name = "shouldRedirectDownloadUa")]
pub fn should_redirect_download_ua(
    user_agent: Option<String>,
    pathname: Option<String>,
    min_version: Option<String>,
) -> napi::Result<bool> {
    crate::run(move || {
        let out = port::should_redirect_download_ua(user_agent, pathname, min_version)?;
        Ok(out)
    })
}

/// `classifyCinovaAppHeaders`.
#[napi(js_name = "classifyCinovaAppHeaders")]
pub fn classify_cinova_app_headers(
    ua: Option<String>,
    sec_ch_ua: Option<String>,
    header_version: Option<String>,
    header_code_raw: Option<String>,
    header_legacy: Option<String>,
    min_version: Option<String>,
    min_version_code: Option<f64>,
) -> napi::Result<String> {
    crate::run(move || {
        let out = port::classify_cinova_app_headers(
            ua,
            sec_ch_ua,
            header_version,
            header_code_raw,
            header_legacy,
            min_version,
            min_version_code,
        )?;
        crate::js::to_json(&out)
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

/// `compareAppVersions` over the binary wire.
#[napi(js_name = "compareAppVersionsWire")]
pub fn compare_app_versions_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let a: String = r.string16()?;
        let b: String = r.string16()?;
        let out = &port::compare_app_versions(a, b)?;
        match out {
            Some(x0) => {
                w.tag(1);
                w.f64(*x0);
            }
            None => w.tag(2),
        }
        Ok(())
    })
}

/// `isDownloadRoutePath` over the binary wire.
#[napi(js_name = "isDownloadRoutePathWire")]
pub fn is_download_route_path_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let pathname: Option<String> = r.opt_js(|r| r.string16())?;
        let out = &port::is_download_route_path(pathname)?;
        w.bool(*out);
        Ok(())
    })
}

/// `isUpdateEnforcementExemptPath` over the binary wire.
#[napi(js_name = "isUpdateEnforcementExemptPathWire")]
pub fn is_update_enforcement_exempt_path_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let pathname: Option<String> = r.opt_js(|r| r.string16())?;
        let out = &port::is_update_enforcement_exempt_path(pathname)?;
        w.bool(*out);
        Ok(())
    })
}

/// `shouldRedirectDownloadUa` over the binary wire.
#[napi(js_name = "shouldRedirectDownloadUaWire")]
pub fn should_redirect_download_ua_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let user_agent: Option<String> = r.opt_js(|r| r.string16())?;
        let pathname: Option<String> = r.opt_js(|r| r.string16())?;
        let min_version: Option<String> = r.opt_js(|r| r.string16())?;
        let out = &port::should_redirect_download_ua(user_agent, pathname, min_version)?;
        w.bool(*out);
        Ok(())
    })
}

static S_CLASSIFY_CINOVA_APP_HEADERS_OUT: wire::Schema = wire::Schema::Obj(&[
    ("isApp", wire::Schema::Bool),
    ("isBlocked", wire::Schema::Bool),
    ("reason", wire::Schema::Str16),
    ("currentVersion", wire::Schema::OptJs(&wire::Schema::Str16)),
    (
        "currentVersionCode",
        wire::Schema::OptJs(&wire::Schema::Num),
    ),
    ("minVersion", wire::Schema::Str16),
    ("minVersionCode", wire::Schema::Num),
    ("latestVersion", wire::Schema::Str16),
    ("latestVersionCode", wire::Schema::Num),
]);

/// `classifyCinovaAppHeaders` over the binary wire.
#[napi(js_name = "classifyCinovaAppHeadersWire")]
pub fn classify_cinova_app_headers_wire() -> napi::Result<f64> {
    wire_io(|r, w| {
        let ua: Option<String> = r.opt_js(|r| r.string16())?;
        let sec_ch_ua: Option<String> = r.opt_js(|r| r.string16())?;
        let header_version: Option<String> = r.opt_js(|r| r.string16())?;
        let header_code_raw: Option<String> = r.opt_js(|r| r.string16())?;
        let header_legacy: Option<String> = r.opt_js(|r| r.string16())?;
        let min_version: Option<String> = r.opt_js(|r| r.string16())?;
        let min_version_code: Option<f64> = r.opt_js(|r| r.f64())?;
        let out = &port::classify_cinova_app_headers(
            ua,
            sec_ch_ua,
            header_version,
            header_code_raw,
            header_legacy,
            min_version,
            min_version_code,
        )?;
        wire::write_value(w, out, &S_CLASSIFY_CINOVA_APP_HEADERS_OUT)?;
        Ok(())
    })
}
