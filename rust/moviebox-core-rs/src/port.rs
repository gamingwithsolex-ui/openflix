//! The Rust port of `shared/movieboxCore.mjs`.
//!
//! Pure RFC 1321 MD5, HMAC-MD5, WHATWG-exact base64 (`atob`/`btoa`), MovieBox request signing,
//! and URL allowlist/trap guards with `#![forbid(unsafe_code)]`.

#![forbid(unsafe_code)]

use url::Url;

const MOVIEBOX_SECRET_B64: &str = "76iRl07s0xSN9jqmEWAt79EBJZulIQIsV64FZr2O";
const ALLOWED_SUFFIXES: &[&str] = &["hakunaymatata.com", "aoneroom.com", "inmoviebox.com"];
const TRAP_FRAGMENTS: &[&str] = &[
    "notice.mp4",
    "1c7de0bd3393702d9191801f15f88f8d",
    "9a0461bc39da389663bf3dbb17091d3f",
    "80da52722ee7de7a4303290af6783424",
    "b164fbfb4347792950bdfbfb563d9d9",
];

const MD5_S: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9,
    14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15,
    21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K: [u32; 64] = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

/// RFC 1321 MD5 digest. Uses explicit wrapping arithmetic matching JS `>>> 0`.
fn md5_bytes(input: &[u8]) -> [u8; 16] {
    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity((((input.len() + 8) >> 6) + 1) << 6);
    padded.extend_from_slice(input);
    padded.push(0x80);
    while padded.len() % 64 != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_le_bytes());

    let (mut a0, mut b0, mut c0, mut d0): (u32, u32, u32, u32) =
        (0x6745_2301, 0xefcd_ab89, 0x98ba_dcfe, 0x1032_5476);

    for chunk in padded.as_chunks::<64>().0 {
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = if i < 16 {
                ((b & c) | (!b & d), i)
            } else if i < 32 {
                ((d & b) | (!d & c), (5 * i + 1) % 16)
            } else if i < 48 {
                (b ^ c ^ d, (3 * i + 5) % 16)
            } else {
                (c ^ (b | !d), (7 * i) % 16)
            };
            let w_off = g * 4;
            let word = u32::from_le_bytes([
                chunk[w_off],
                chunk[w_off + 1],
                chunk[w_off + 2],
                chunk[w_off + 3],
            ]);
            let sum = a.wrapping_add(f).wrapping_add(MD5_K[i]).wrapping_add(word);
            let rot = sum.rotate_left(MD5_S[i]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(rot);
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

fn to_hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 0x0f) as usize] as char);
    }
    s
}

fn is_ascii_b64_ws(b: u8) -> bool {
    matches!(b, b'\t' | b'\n' | b'\x0C' | b'\r' | b' ')
}

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// WHATWG forgiving-base64 decode matching JS `atob()` error messages.
fn atob_decode(input: &str) -> Result<Vec<u8>, String> {
    // Reject non-Latin-1 code points (atob throws InvalidCharacterError).
    if input.chars().any(|c| c as u32 > 0xFF) {
        return Err("Invalid character".to_string());
    }
    let mut clean: Vec<u8> = input
        .chars()
        .map(|c| c as u8)
        .filter(|&b| !is_ascii_b64_ws(b))
        .collect();
    if clean.len().is_multiple_of(4) {
        if clean.ends_with(b"==") {
            clean.truncate(clean.len() - 2);
        } else if clean.ends_with(b"=") {
            clean.pop();
        }
    }
    if clean.len() % 4 == 1 {
        return Err("The string to be decoded is not correctly encoded.".to_string());
    }
    let mut out = Vec::with_capacity((clean.len() * 3) / 4);
    let mut buf = 0u32;
    let mut bits = 0u32;
    for b in clean {
        let Some(v) = b64_val(b) else {
            return Err("Invalid character".to_string());
        };
        buf = (buf << 6) | u32::from(v);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
            buf &= (1u32 << bits) - 1;
        }
    }
    Ok(out)
}

fn btoa_encode(bytes: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(chunk.get(1).copied().unwrap_or(0));
        let b2 = u32::from(chunk.get(2).copied().unwrap_or(0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TBL[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TBL[(n & 63) as usize] as char
        } else {
            '='
        });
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
        if let Some((mant, exp)) = s.split_once('e') {
            if exp.starts_with('-') {
                return format!("{mant}e{exp}");
            }
            return format!("{mant}e+{exp}");
        }
        return s;
    }
    if v.fract() == 0.0 {
        return format!("{}", v as i128);
    }
    format!("{v}")
}

fn slice_utf16_units(s: &str, max_units: usize) -> &str {
    let mut units = 0usize;
    for (idx, ch) in s.char_indices() {
        let w = ch.len_utf16();
        if units + w > max_units {
            return &s[..idx];
        }
        units += w;
    }
    s
}

/// Port of `md5Hex` (`shared/movieboxCore.mjs:94`).
pub fn md5_hex(input: String) -> Result<String, String> {
    Ok(to_hex_lower(&md5_bytes(input.as_bytes())))
}

/// Port of `hmacMd5FromBase64Key` (`shared/movieboxCore.mjs:118`).
pub fn hmac_md5_from_base64_key(key_b64: String, message: String) -> Result<String, String> {
    let key_raw = atob_decode(&key_b64)?;
    let norm_hash;
    let norm_key: &[u8] = if key_raw.len() > 64 {
        norm_hash = md5_bytes(&key_raw);
        &norm_hash
    } else {
        &key_raw
    };
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for (i, &kb) in norm_key.iter().enumerate() {
        ipad[i] ^= kb;
        opad[i] ^= kb;
    }
    let msg = message.as_bytes();
    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(msg);
    let inner_hash = md5_bytes(&inner);

    let mut outer = [0u8; 80];
    outer[..64].copy_from_slice(&opad);
    outer[64..].copy_from_slice(&inner_hash);
    Ok(btoa_encode(&md5_bytes(&outer)))
}

/// Port of `generateMovieBoxClientToken` (`shared/movieboxCore.mjs:145`).
pub fn generate_movie_box_client_token(now_ms: f64) -> Result<String, String> {
    let ts = js_num_str(now_ms);
    let reversed: String = ts.chars().rev().collect();
    Ok(format!(
        "{ts},{}",
        to_hex_lower(&md5_bytes(reversed.as_bytes()))
    ))
}

/// Port of `generateMovieBoxSignature` (`shared/movieboxCore.mjs:158`).
pub fn generate_movie_box_signature(
    method: String,
    request_url: String,
    body_str: Option<String>,
    timestamp: Option<f64>,
) -> Result<String, String> {
    let parsed = Url::parse(&request_url).map_err(|_| "TypeError: Invalid URL".to_string())?;
    let mut pairs: Vec<(String, String)> = parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    pairs.sort_by(|a, b| a.0.cmp(&b.0));
    let sorted = pairs
        .iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&");
    let resource = if sorted.is_empty() {
        parsed.path().to_string()
    } else {
        format!("{}?{sorted}", parsed.path())
    };
    let body = body_str.unwrap_or_default();
    let body_md5 = if body.is_empty() {
        String::new()
    } else {
        to_hex_lower(&md5_bytes(slice_utf16_units(&body, 0x19000).as_bytes()))
    };
    let ts = js_num_str(timestamp.unwrap_or(0.0));
    let meth = if method.is_empty() {
        "GET".to_string()
    } else {
        method.to_uppercase()
    };
    let body_len = if body.is_empty() {
        String::new()
    } else {
        body.encode_utf16().count().to_string()
    };
    let canonical = format!(
        "{meth}\napplication/json\napplication/json;charset=UTF-8\n{body_len}\n{ts}\n{body_md5}\n{resource}"
    );
    let sig_b64 = hmac_md5_from_base64_key(MOVIEBOX_SECRET_B64.to_string(), canonical)?;
    Ok(format!("{ts}|2|{sig_b64}"))
}

/// Port of `isAllowedMovieBoxMediaUrl` (`shared/movieboxCore.mjs:183`).
pub fn is_allowed_movie_box_media_url(raw_url: String) -> Result<bool, String> {
    if raw_url.trim().is_empty() {
        return Ok(false);
    }
    let Ok(parsed) = Url::parse(&raw_url) else {
        return Ok(false);
    };
    if parsed.scheme() != "https" {
        return Ok(false);
    }
    let Some(host) = parsed.host_str() else {
        return Ok(false);
    };
    let host_lower = host.to_lowercase();
    Ok(ALLOWED_SUFFIXES
        .iter()
        .any(|s| host_lower == *s || host_lower.ends_with(&format!(".{s}"))))
}

/// Port of `isTrapStreamUrl` (`shared/movieboxCore.mjs:199`).
pub fn is_trap_stream_url(raw_url: String) -> Result<bool, String> {
    if raw_url.trim().is_empty() {
        return Ok(true);
    }
    let lower = raw_url.to_lowercase();
    if TRAP_FRAGMENTS.iter().any(|frag| lower.contains(frag)) {
        return Ok(true);
    }
    Ok(lower.contains("macdn.aoneroom.com") && lower.contains("/other/"))
}

/// Port of `isPlayableDirectMediaUrl` (`shared/movieboxCore.mjs:210`).
pub fn is_playable_direct_media_url(raw_url: String) -> Result<bool, String> {
    if !is_allowed_movie_box_media_url(raw_url.clone())? || is_trap_stream_url(raw_url.clone())? {
        return Ok(false);
    }
    let Ok(parsed) = Url::parse(&raw_url) else {
        return Ok(false);
    };
    let path_lower = parsed.path().to_lowercase();
    Ok(path_lower.ends_with(".mp4")
        || path_lower.ends_with(".m3u8")
        || path_lower.contains("/resource/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn matches_rfc1321_vectors_and_guards() {
        assert_eq!(
            md5_hex("".into()).unwrap(),
            "d41d8cd98f00b204e9800998ecf8427e"
        );
        assert!(
            is_allowed_movie_box_media_url("https://cdn.hakunaymatata.com/resource/1".into())
                .unwrap()
        );
        assert!(
            !is_allowed_movie_box_media_url("https://evil-hakunaymatata.com/a.mp4".into()).unwrap()
        );
        assert!(is_trap_stream_url("https://macdn.aoneroom.com/other/x.mp4".into()).unwrap());
    }

    proptest! {
        #[test]
        fn md5_is_always_32_lower_hex(s in "\\PC*") {
            let h = md5_hex(s).unwrap();
            prop_assert_eq!(h.len(), 32);
            prop_assert!(h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        }

        #[test]
        fn url_guards_never_panic(u in "\\PC*") {
            let _ = is_allowed_movie_box_media_url(u.clone());
            let _ = is_trap_stream_url(u.clone());
            let _ = is_playable_direct_media_url(u);
        }
    }
}
