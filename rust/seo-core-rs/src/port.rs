//! The Rust port of `shared/seoCore.mjs`.

#![forbid(unsafe_code)]

use serde_json::{Map, Value, json};
use std::fmt::Write as _;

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

fn tab_to_path(tab: &str) -> &'static str {
    match tab {
        "movies" => "/movies",
        "tv" => "/tv",
        "kdrama" => "/kdrama",
        "anime" => "/anime",
        "trending" => "/trending",
        "search" => "/search",
        "mylist" => "/watchlist",
        "history" => "/history",
        "download" => "/download",
        _ => "/",
    }
}

fn is_known_static(path: &str) -> bool {
    matches!(
        path,
        "/" | "/movies"
            | "/tv"
            | "/kdrama"
            | "/anime"
            | "/trending"
            | "/search"
            | "/watchlist"
            | "/mylist"
            | "/history"
            | "/download"
            | "/download-app"
            | "/download app"
    )
}

fn strip_trailing_slashes(s: &str) -> &str {
    let t = s.trim_end_matches('/');
    if t.is_empty() { "/" } else { t }
}

fn js_decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let (Some(&h1), Some(&h2)) = (b.get(i + 1), b.get(i + 2)) else {
                return None;
            };
            let (Some(d1), Some(d2)) = ((h1 as char).to_digit(16), (h2 as char).to_digit(16))
            else {
                return None;
            };
            out.push(((d1 << 4) | d2) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn js_encode_uri_component(s: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(HEX[(b >> 4) as usize] as char);
            out.push(HEX[(b & 0x0f) as usize] as char);
        }
    }
    out
}

fn push_u128(out: &mut String, mut n: u128) {
    if n == 0 {
        out.push('0');
        return;
    }
    let mut buf = [0u8; 40];
    let mut i = buf.len();
    while n > 0 {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
    }
    if let Ok(s) = std::str::from_utf8(&buf[i..]) {
        out.push_str(s);
    }
}

fn push_js_num(out: &mut String, v: f64) {
    if v.is_nan() {
        out.push_str("NaN");
        return;
    }
    if v == f64::INFINITY {
        out.push_str("Infinity");
        return;
    }
    if v == f64::NEG_INFINITY {
        out.push_str("-Infinity");
        return;
    }
    if v == 0.0 {
        out.push('0');
        return;
    }
    let abs = v.abs();
    if !(1e-6..1e21).contains(&abs) {
        let s = format!("{v:e}");
        if let Some((m, e)) = s.split_once('e') {
            out.push_str(m);
            out.push('e');
            if !e.starts_with('-') {
                out.push('+');
            }
            out.push_str(e);
        } else {
            out.push_str(&s);
        }
        return;
    }
    if v.fract() == 0.0 {
        let iv = v as i128;
        if iv < 0 {
            out.push('-');
            push_u128(out, iv.unsigned_abs());
        } else {
            push_u128(out, iv as u128);
        }
        return;
    }
    let _ = write!(out, "{v}");
}

/// Port of `escapeHtml` (`shared/seoCore.mjs:38`).
pub fn escape_html(str: String) -> Result<String, String> {
    let bytes = str.as_bytes();
    let Some(first) = bytes
        .iter()
        .position(|&b| matches!(b, b'&' | b'<' | b'>' | b'"' | b'\''))
    else {
        return Ok(str);
    };
    let mut out = String::with_capacity(str.len() + 16);
    out.push_str(&str[..first]);
    let mut last = first;
    for (i, &b) in bytes.iter().enumerate().skip(first) {
        let esc = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            b'\'' => "&#39;",
            _ => continue,
        };
        if i > last {
            out.push_str(&str[last..i]);
        }
        out.push_str(esc);
        last = i + 1;
    }
    if last < str.len() {
        out.push_str(&str[last..]);
    }
    Ok(out)
}

fn match_title_path(raw: &str) -> Option<(&'static str, &str)> {
    let clean = strip_trailing_slashes(raw);
    let rest = clean.strip_prefix('/')?;
    let (media_type, after) = if let Some(a) = rest
        .as_bytes()
        .get(..6)
        .filter(|p| p.eq_ignore_ascii_case(b"movie/"))
        .and_then(|_| rest.get(6..))
    {
        ("movie", a)
    } else {
        let a = rest
            .as_bytes()
            .get(..3)
            .filter(|p| p.eq_ignore_ascii_case(b"tv/"))
            .and_then(|_| rest.get(3..))?;
        ("tv", a)
    };
    let digits_end = after.bytes().take_while(u8::is_ascii_digit).count();
    if digits_end == 0 {
        return None;
    }
    let tail = &after[digits_end..];
    if !tail.is_empty() && (!tail.starts_with('-') || tail.contains('/')) {
        return None;
    }
    Some((media_type, &after[..digits_end]))
}

/// Port of `parseTitlePath` (`shared/seoCore.mjs:51`).
pub fn parse_title_path(pathname: Option<String>) -> Result<Option<Value>, String> {
    let raw = match pathname.as_deref() {
        Some(p) if !p.is_empty() => p,
        _ => "/",
    };
    let Some((media_type, digits)) = match_title_path(raw) else {
        return Ok(None);
    };
    let id_json = if digits.len() <= 15 {
        let mut n: i64 = 0;
        for &b in digits.as_bytes() {
            n = n * 10 + i64::from(b - b'0');
        }
        json!(n)
    } else {
        let id = digits.parse::<f64>().unwrap_or(f64::NAN);
        if id.is_finite() && id.fract() == 0.0 && id < (i64::MAX as f64) {
            json!(id as i64)
        } else if id.is_nan() {
            json!({ "$num": "NaN" })
        } else if id == f64::INFINITY {
            json!({ "$num": "Infinity" })
        } else {
            json!(id)
        }
    };
    let mut map = Map::with_capacity(2);
    map.insert(
        "mediaType".to_string(),
        Value::String(media_type.to_string()),
    );
    map.insert("id".to_string(), id_json);
    Ok(Some(Value::Object(map)))
}

/// Port of `isKnownRoutePath` (`shared/seoCore.mjs:65`).
pub fn is_known_route_path(pathname: Option<String>) -> Result<bool, String> {
    let raw = match pathname.as_deref() {
        Some(p) if !p.is_empty() => p,
        _ => "/",
    };
    let decoded;
    let candidate = if raw.as_bytes().contains(&b'%') {
        match js_decode_uri_component(raw) {
            Some(d) => {
                decoded = d;
                decoded.as_str()
            }
            None => raw,
        }
    } else {
        raw
    };
    let norm = strip_trailing_slashes(candidate);
    Ok(is_known_static(norm) || match_title_path(norm).is_some())
}

/// Port of `getPathForTab` (`shared/seoCore.mjs:81`).
pub fn get_path_for_tab(tab: String, query: Option<String>) -> Result<String, String> {
    if tab == "search"
        && let Some(q) = query
            .as_deref()
            .map(|s| s.trim_matches(is_js_ws))
            .filter(|s| !s.is_empty())
    {
        return Ok(format!("/search?q={}", js_encode_uri_component(q)));
    }
    Ok(tab_to_path(&tab).to_string())
}

/// Port of `getPathForTitle` (`shared/seoCore.mjs:94`).
pub fn get_path_for_title(media_type: String, id: f64) -> Result<String, String> {
    let prefix = if media_type == "tv" {
        "/tv/"
    } else {
        "/movie/"
    };
    let mut out = String::with_capacity(prefix.len() + 20);
    out.push_str(prefix);
    push_js_num(&mut out, id);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn escapes_and_parses_routes() {
        assert_eq!(
            escape_html("<a&\"'>".into()).unwrap(),
            "&lt;a&amp;&quot;&#39;&gt;"
        );
        assert_eq!(parse_title_path(Some("/ta\u{00E9}".into())).unwrap(), None);
        assert_eq!(
            parse_title_path(Some("/movia\u{00E9}".into())).unwrap(),
            None
        );
        assert_eq!(
            parse_title_path(Some("/tv/1396-breaking-bad/".into())).unwrap(),
            Some(json!({ "mediaType": "tv", "id": 1396 }))
        );
        assert!(is_known_route_path(Some("/download%20app".into())).unwrap());
        assert_eq!(
            get_path_for_tab("search".into(), Some(" a b ".into())).unwrap(),
            "/search?q=a%20b"
        );
    }

    proptest! {
        #[test]
        fn escape_html_removes_raw_angle_brackets(s in "\\PC*") {
            let e = escape_html(s).unwrap();
            prop_assert!(!e.contains('<') && !e.contains('>') && !e.contains('"') && !e.contains('\''));
        }
    }
}
