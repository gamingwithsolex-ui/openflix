//! The Rust port of `shared/appUpdatePolicyCore.mjs`.
//!
//! Pure ASCII/ECMAScript-compatible version parsing, route classification, and
//! Android WebView header inspection with `#![forbid(unsafe_code)]`.

#![forbid(unsafe_code)]

use serde_json::{Map, Value, json};
use std::borrow::Cow;

const LATEST_ANDROID_APP_VERSION: &str = "1.4.3";
const LATEST_ANDROID_VERSION_CODE: i64 = 7;
const MIN_SUPPORTED_ANDROID_APP_VERSION: &str = "1.4.2";
const MIN_SUPPORTED_ANDROID_VERSION_CODE: f64 = 6.0;

const THIRD_PARTY_BROWSERS: &[&str] = &[
    "edga",
    "samsungbrowser",
    "opr",
    "firefox",
    "duckduckgo",
    "brave",
    "ucbrowser",
    "yabrowser",
    "vivaldi",
    "miuibrowser",
    "kiwi",
    "xiaomi",
    "puffin",
    "whale",
    "focus",
];

fn is_js_ws(c: char) -> bool {
    matches!(
        c,
        '\t'..='\r'
            | ' '
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

fn is_ascii_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_ws)
}

fn contains_ascii_ci(hay: &str, needle_lower: &str) -> bool {
    let hb = hay.as_bytes();
    let nb = needle_lower.as_bytes();
    let Some(&first) = nb.first() else {
        return true;
    };
    let nlen = nb.len();
    if nlen > hb.len() {
        return false;
    }
    let first_upper = first.to_ascii_uppercase();
    let last = hb.len() - nlen;
    let mut i = 0;
    while i <= last {
        let b = hb[i];
        if (b == first || b == first_upper) && hb[i..i + nlen].eq_ignore_ascii_case(nb) {
            return true;
        }
        i += 1;
    }
    false
}

fn take_digits(b: &[u8], i: usize) -> usize {
    let mut end = i;
    while end < b.len() && b[end].is_ascii_digit() {
        end += 1;
    }
    end
}

fn parse_radix(digits: &str, radix: u32) -> f64 {
    if digits.is_empty() {
        return f64::NAN;
    }
    let mut acc = 0.0_f64;
    let base = f64::from(radix);
    for b in digits.bytes() {
        let Some(d) = (b as char).to_digit(radix) else {
            return f64::NAN;
        };
        acc = acc * base + f64::from(d);
    }
    acc
}

fn parse_ascii_digits_f64(bytes: &[u8]) -> Option<f64> {
    if bytes.is_empty() {
        return None;
    }
    if bytes.len() <= 15 {
        let mut n: u64 = 0;
        for &b in bytes {
            if !b.is_ascii_digit() {
                return None;
            }
            n = n * 10 + u64::from(b - b'0');
        }
        return Some(n as f64);
    }
    std::str::from_utf8(bytes).ok()?.parse::<f64>().ok()
}

fn parse_js_number(raw: &str) -> f64 {
    let s = js_trim(raw);
    if s.is_empty() {
        return 0.0;
    }
    let b = s.as_bytes();
    if b.len() <= 15 && b.iter().all(u8::is_ascii_digit) {
        let mut n: u64 = 0;
        for &d in b {
            n = n * 10 + u64::from(d - b'0');
        }
        return n as f64;
    }
    if s == "Infinity" || s == "+Infinity" {
        return f64::INFINITY;
    }
    if s == "-Infinity" {
        return f64::NEG_INFINITY;
    }
    if let Some(rest) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        return parse_radix(rest, 16);
    }
    if let Some(rest) = s.strip_prefix("0b").or_else(|| s.strip_prefix("0B")) {
        return parse_radix(rest, 2);
    }
    if let Some(rest) = s.strip_prefix("0o").or_else(|| s.strip_prefix("0O")) {
        return parse_radix(rest, 8);
    }
    let has_digit = b.iter().any(u8::is_ascii_digit);
    let valid_chars = b
        .iter()
        .all(|c| c.is_ascii_digit() || matches!(c, b'+' | b'-' | b'.' | b'e' | b'E'));
    if !has_digit || !valid_chars {
        return f64::NAN;
    }
    s.parse::<f64>().unwrap_or(f64::NAN)
}

fn parse_semver_parts(version: &str) -> Option<[f64; 3]> {
    let s = js_trim(version);
    let b = s.as_bytes();
    let end1 = take_digits(b, 0);
    if end1 == 0 || b.get(end1) != Some(&b'.') {
        return None;
    }
    let start2 = end1 + 1;
    let end2 = take_digits(b, start2);
    if end2 == start2 {
        return None;
    }
    let p1 = parse_ascii_digits_f64(&b[..end1])?;
    let p2 = parse_ascii_digits_f64(&b[start2..end2])?;
    let p3 = if b.get(end2) == Some(&b'.') {
        let start3 = end2 + 1;
        let end3 = take_digits(b, start3);
        if end3 > start3 {
            parse_ascii_digits_f64(&b[start3..end3])?
        } else {
            0.0
        }
    } else {
        0.0
    };
    Some([p1, p2, p3])
}

fn extract_cinova_app_version(ua: &str) -> Option<&str> {
    let b = ua.as_bytes();
    let needle = b"cinovaapp/";
    if b.len() < needle.len() + 3 {
        return None;
    }
    let last = b.len() - needle.len();
    let mut i = 0;
    while i <= last {
        let ch = b[i];
        if (ch == b'c' || ch == b'C')
            && (i == 0 || !is_ascii_word(b[i - 1]))
            && b[i..i + needle.len()].eq_ignore_ascii_case(needle)
        {
            let start1 = i + needle.len();
            let end1 = take_digits(b, start1);
            if end1 > start1 && b.get(end1) == Some(&b'.') {
                let start2 = end1 + 1;
                let end2 = take_digits(b, start2);
                if end2 > start2 {
                    let mut end = end2;
                    if b.get(end2) == Some(&b'.') {
                        let end3 = take_digits(b, end2 + 1);
                        if end3 > end2 + 1 {
                            end = end3;
                        }
                    }
                    return ua.get(start1..end);
                }
            }
        }
        i += 1;
    }
    None
}

fn has_webview_ua_token(ua: &str) -> bool {
    let b = ua.as_bytes();
    for (i, &ch) in b.iter().enumerate() {
        if ch == b';' {
            let mut j = i + 1;
            for c in ua[j..].chars().take_while(|&c| is_js_ws(c)) {
                j += c.len_utf8();
            }
            if b.get(j..j + 2)
                .is_some_and(|w| w.eq_ignore_ascii_case(b"wv"))
                && !b.get(j + 2).is_some_and(|&n| is_ascii_word(n))
            {
                return true;
            }
        }
        if (i == 0 || !is_ascii_word(b[i - 1]))
            && b.get(i..i + 8)
                .is_some_and(|v| v.eq_ignore_ascii_case(b"version/"))
            && b.get(i + 8).is_some_and(u8::is_ascii_digit)
        {
            return true;
        }
    }
    false
}

fn json_number(v: f64) -> Value {
    if v.is_nan() {
        return json!({ "$num": "NaN" });
    }
    if v == f64::INFINITY {
        return json!({ "$num": "Infinity" });
    }
    if v == f64::NEG_INFINITY {
        return json!({ "$num": "-Infinity" });
    }
    if v == 0.0 && v.is_sign_negative() {
        return json!({ "$num": "-0" });
    }
    if v.fract() == 0.0 && v >= (i64::MIN as f64) && v < (i64::MAX as f64) {
        json!(v as i64)
    } else {
        json!(v)
    }
}

fn clean_path(pathname: Option<&str>) -> Cow<'_, str> {
    let raw = match pathname {
        Some(p) if !p.is_empty() => p,
        _ => "/",
    };
    let head = match raw.as_bytes().iter().position(|&b| b == b'?') {
        Some(idx) => &raw[..idx],
        None => raw,
    };
    if head
        .bytes()
        .all(|b| b.is_ascii() && !b.is_ascii_uppercase())
    {
        Cow::Borrowed(head)
    } else {
        Cow::Owned(head.to_lowercase())
    }
}

fn compare_app_versions_ref(a: &str, b: &str) -> Option<f64> {
    let (Some(pa), Some(pb)) = (parse_semver_parts(a), parse_semver_parts(b)) else {
        return None;
    };
    for i in 0..3 {
        if pa[i] != pb[i] {
            return Some(if pa[i] < pb[i] { -1.0 } else { 1.0 });
        }
    }
    Some(0.0)
}

/// Port of `compareAppVersions` (`shared/appUpdatePolicyCore.mjs:19`).
pub fn compare_app_versions(a: String, b: String) -> Result<Option<f64>, String> {
    Ok(compare_app_versions_ref(&a, &b))
}

fn is_download_route_path_ref(pathname: Option<&str>) -> bool {
    let c = clean_path(pathname);
    matches!(
        c.as_ref(),
        "/download" | "/download-app" | "/download app" | "/download%20app"
    )
}

/// Port of `isDownloadRoutePath` (`shared/appUpdatePolicyCore.mjs:35`).
pub fn is_download_route_path(pathname: Option<String>) -> Result<bool, String> {
    Ok(is_download_route_path_ref(pathname.as_deref()))
}

/// Port of `isUpdateEnforcementExemptPath` (`shared/appUpdatePolicyCore.mjs:49`).
pub fn is_update_enforcement_exempt_path(pathname: Option<String>) -> Result<bool, String> {
    let c = clean_path(pathname.as_deref());
    let s = c.as_ref();
    Ok(matches!(
        s,
        "/download"
            | "/download-app"
            | "/download app"
            | "/download%20app"
            | "/cinova.apk"
            | "/api/app/version"
            | "/api/health"
            | "/api/streams/media"
            | "/api/streams/subtitle"
            | "/embed/player"
            | "/manifest.json"
            | "/robots.txt"
            | "/sitemap.xml"
    ) || s.starts_with("/assets/")
        || s.starts_with("/ads/")
        || s.starts_with("/favicon")
        || s.starts_with("/cinova-logo"))
}

/// Port of `shouldRedirectDownloadUa` (`shared/appUpdatePolicyCore.mjs:76`).
pub fn should_redirect_download_ua(
    user_agent: Option<String>,
    pathname: Option<String>,
    min_version: Option<String>,
) -> Result<bool, String> {
    if !is_download_route_path_ref(pathname.as_deref()) {
        return Ok(false);
    }
    let ua = js_trim(user_agent.as_deref().unwrap_or(""));
    let Some(ver) = extract_cinova_app_version(ua) else {
        return Ok(false);
    };
    let min = min_version
        .as_deref()
        .unwrap_or(MIN_SUPPORTED_ANDROID_APP_VERSION);
    Ok(compare_app_versions_ref(ver, min).is_some_and(|cmp| cmp < 0.0))
}

/// Port of `classifyCinovaAppHeaders` (`shared/appUpdatePolicyCore.mjs:99`).
pub fn classify_cinova_app_headers(
    ua: Option<String>,
    sec_ch_ua: Option<String>,
    header_version: Option<String>,
    header_code_raw: Option<String>,
    header_legacy: Option<String>,
    min_version: Option<String>,
    min_version_code: Option<f64>,
) -> Result<Value, String> {
    let ua_clean = js_trim(ua.as_deref().unwrap_or(""));
    let ch_clean = js_trim(sec_ch_ua.as_deref().unwrap_or(""));
    let ver_clean = js_trim(header_version.as_deref().unwrap_or(""));
    let code_clean = js_trim(header_code_raw.as_deref().unwrap_or(""));
    let legacy_clean = js_trim(header_legacy.as_deref().unwrap_or(""));
    let min_ver = min_version
        .as_deref()
        .unwrap_or(MIN_SUPPORTED_ANDROID_APP_VERSION);
    let min_code = min_version_code.unwrap_or(MIN_SUPPORTED_ANDROID_VERSION_CODE);

    let current_version: Option<&str> = if !ver_clean.is_empty() {
        Some(ver_clean)
    } else {
        extract_cinova_app_version(ua_clean)
    };

    let current_code = if code_clean.is_empty() {
        None
    } else {
        let parsed = parse_js_number(code_clean);
        (parsed.is_finite() && parsed > 0.0).then_some(parsed)
    };

    let make = |is_app: bool, is_blocked: bool, reason: &'static str, ver: Option<&str>| {
        let mut map = Map::with_capacity(9);
        map.insert("isApp".to_string(), Value::Bool(is_app));
        map.insert("isBlocked".to_string(), Value::Bool(is_blocked));
        map.insert("reason".to_string(), Value::String(reason.to_string()));
        map.insert(
            "currentVersion".to_string(),
            match ver {
                Some(v) => Value::String(v.to_string()),
                None => Value::Null,
            },
        );
        map.insert(
            "currentVersionCode".to_string(),
            match current_code {
                Some(c) => json_number(c),
                None => Value::Null,
            },
        );
        map.insert("minVersion".to_string(), Value::String(min_ver.to_string()));
        map.insert("minVersionCode".to_string(), json_number(min_code));
        map.insert(
            "latestVersion".to_string(),
            Value::String(LATEST_ANDROID_APP_VERSION.to_string()),
        );
        map.insert(
            "latestVersionCode".to_string(),
            json!(LATEST_ANDROID_VERSION_CODE),
        );
        Value::Object(map)
    };

    if current_code.is_some() || current_version.is_some() {
        let blocked_by_code = current_code.is_some_and(|c| c < min_code);
        let cmp = match current_version {
            Some(v) => compare_app_versions_ref(v, min_ver),
            None => None,
        };
        let blocked_by_ver = cmp.is_some_and(|c| c < 0.0);
        let is_blocked = blocked_by_code || (current_code.is_none() && blocked_by_ver);
        let reason = if is_blocked {
            "version_too_old"
        } else {
            "supported_app_version"
        };
        return Ok(make(true, is_blocked, reason, current_version));
    }

    if legacy_clean == "1" || legacy_clean.eq_ignore_ascii_case("true") {
        return Ok(make(true, true, "legacy_client_signal", Some("1.0.0")));
    }

    if contains_ascii_ci(ua_clean, "android")
        && !THIRD_PARTY_BROWSERS
            .iter()
            .any(|tok| contains_ascii_ci(ua_clean, tok))
    {
        let has_ua = has_webview_ua_token(ua_clean);
        let has_ch = contains_ascii_ci(ch_clean, "android webview")
            || (contains_ascii_ci(ch_clean, "chromium")
                && !contains_ascii_ci(ch_clean, "google chrome"));
        if has_ua || has_ch {
            let reason = if has_ch {
                "legacy_webview_client_hint"
            } else {
                "legacy_webview_ua"
            };
            return Ok(make(true, true, reason, Some("1.0.0")));
        }
    }

    Ok(make(false, false, "ok", current_version))
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn preserves_quirks_and_edge_cases() {
        assert_eq!(
            compare_app_versions("1.4.0-beta".into(), "1.4.0".into()).unwrap(),
            Some(0.0)
        );
        assert_eq!(
            compare_app_versions("1.3.9".into(), "1.4.0".into()).unwrap(),
            Some(-1.0)
        );
        let res = classify_cinova_app_headers(
            Some("CinovaApp/1.2.0".into()),
            None,
            None,
            Some("5".into()),
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(res["isBlocked"], false);
        assert_eq!(res["reason"], "supported_app_version");
    }

    proptest! {
        #[test]
        fn semver_reflexive_and_antisymmetric(
            a1 in 0u32..1000, a2 in 0u32..1000, a3 in 0u32..1000,
            b1 in 0u32..1000, b2 in 0u32..1000, b3 in 0u32..1000
        ) {
            let a = format!("{a1}.{a2}.{a3}");
            let b = format!("{b1}.{b2}.{b3}");
            prop_assert_eq!(compare_app_versions(a.clone(), a.clone()).unwrap(), Some(0.0));
            let ab = compare_app_versions(a.clone(), b.clone()).unwrap().unwrap();
            let ba = compare_app_versions(b, a).unwrap().unwrap();
            prop_assert_eq!(ab, -ba);
        }

        #[test]
        fn classifiers_never_panic_on_arbitrary_strings(
            ua in "\\PC*", ch in "\\PC*", path in "\\PC*"
        ) {
            let _ = is_download_route_path(Some(path.clone()));
            let _ = is_update_enforcement_exempt_path(Some(path.clone()));
            let _ = should_redirect_download_ua(Some(ua.clone()), Some(path), Some("1.4.0".into()));
            let _ = classify_cinova_app_headers(Some(ua), Some(ch), None, None, None, None, None);
        }
    }
}
