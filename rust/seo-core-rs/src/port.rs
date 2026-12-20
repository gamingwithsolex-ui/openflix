//! The Rust port of `shared/seoCore.mjs`.

#![forbid(unsafe_code)]

use serde_json::{Value, json};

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

fn js_num_str(v: f64) -> String {
    if v.is_nan() {
        return "NaN".to_string();
    }
    if v == f64::INFINITY {
        return "Infinity".to_string();
    }
    if v == f64::NEG_INFINITY {
        return "-Infinity".to_string();
    }
    if v == 0.0 {
        return "0".to_string();
    }
    let abs = v.abs();
    if !(1e-6..1e21).contains(&abs) {
        let s = format!("{v:e}");
        if let Some((m, e)) = s.split_once('e') {
            return if e.starts_with('-') {
                format!("{m}e{e}")
            } else {
                format!("{m}e+{e}")
            };
        }
        return s;
    }
    if v.fract() == 0.0 {
        return format!("{}", v as i128);
    }
    format!("{v}")
}

/// Port of `escapeHtml` (`shared/seoCore.mjs:38`).
pub fn escape_html(str: String) -> Result<String, String> {
    let mut out = String::with_capacity(str.len());
    for c in str.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    Ok(out)
}

/// Port of `parseTitlePath` (`shared/seoCore.mjs:51`).
pub fn parse_title_path(pathname: Option<String>) -> Result<Option<Value>, String> {
    let raw = match pathname.as_deref() {
        Some(p) if !p.is_empty() => p,
        _ => "/",
    };
    let clean = strip_trailing_slashes(raw);
    let Some(rest) = clean.strip_prefix('/') else {
        return Ok(None);
    };
    let (media_type, after) = if let Some(a) = rest
        .get(6..)
        .filter(|_| rest.len() >= 6 && rest[..6].eq_ignore_ascii_case("movie/"))
    {
        ("movie", a)
    } else if let Some(a) = rest
        .get(3..)
        .filter(|_| rest.len() >= 3 && rest[..3].eq_ignore_ascii_case("tv/"))
    {
        ("tv", a)
    } else {
        return Ok(None);
    };
    let digits_end = after.bytes().take_while(u8::is_ascii_digit).count();
    if digits_end == 0 {
        return Ok(None);
    }
    let tail = &after[digits_end..];
    if !tail.is_empty() && (!tail.starts_with('-') || tail.contains('/')) {
        return Ok(None);
    }
    let id = after[..digits_end].parse::<f64>().unwrap_or(f64::NAN);
    let id_json = if id.is_finite() && id.fract() == 0.0 && id < (i64::MAX as f64) {
        json!(id as i64)
    } else if id.is_nan() {
        json!({ "$num": "NaN" })
    } else if id == f64::INFINITY {
        json!({ "$num": "Infinity" })
    } else {
        json!(id)
    };
    Ok(Some(json!({ "mediaType": media_type, "id": id_json })))
}

/// Port of `isKnownRoutePath` (`shared/seoCore.mjs:65`).
pub fn is_known_route_path(pathname: Option<String>) -> Result<bool, String> {
    let raw = match pathname.as_deref() {
        Some(p) if !p.is_empty() => p,
        _ => "/",
    };
    let decoded = js_decode_uri_component(raw).unwrap_or_else(|| raw.to_string());
    let norm = strip_trailing_slashes(&decoded);
    Ok(is_known_static(norm) || parse_title_path(Some(norm.to_string()))?.is_some())
}

/// Port of `getPathForTab` (`shared/seoCore.mjs:81`).
pub fn get_path_for_tab(tab: String, query: Option<String>) -> Result<String, String> {
    let base = tab_to_path(&tab);
    if tab == "search"
        && let Some(q) = query
            .as_deref()
            .map(|s| s.trim_matches(is_js_ws))
            .filter(|s| !s.is_empty())
    {
        return Ok(format!("/search?q={}", js_encode_uri_component(q)));
    }
    Ok(base.to_string())
}

/// Port of `getPathForTitle` (`shared/seoCore.mjs:94`).
pub fn get_path_for_title(media_type: String, id: f64) -> Result<String, String> {
    let t = if media_type == "tv" { "tv" } else { "movie" };
    Ok(format!("/{t}/{}", js_num_str(id)))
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
