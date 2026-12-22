//! The Rust port of `relay/netmirrorUrlCore.mjs`.
//!
//! WHATWG URL parsing via `url = "2"` matching JS `new URL()` SSRF/origin guards.

#![forbid(unsafe_code)]

use url::Url;

const DEFAULT_MOUNT: &str = "/netmirror";
const DEFAULT_ORIGIN: &str = "https://netmirror.live";

fn strip_www_ci(host: &str) -> &str {
    if host
        .as_bytes()
        .get(..4)
        .is_some_and(|p| p.eq_ignore_ascii_case(b"www."))
    {
        &host[4..]
    } else {
        host
    }
}

/// Port of `resolveNetMirrorTargetUrlString` (`relay/netmirrorUrlCore.mjs:15`).
pub fn resolve_net_mirror_target_url_string(
    request_url: String,
    mount_prefix: Option<String>,
    upstream_origin: Option<String>,
) -> Result<Option<String>, String> {
    let mount = mount_prefix.unwrap_or_else(|| DEFAULT_MOUNT.to_string());
    let origin = upstream_origin.unwrap_or_else(|| DEFAULT_ORIGIN.to_string());

    let Ok(base_req) = Url::parse("http://127.0.0.1") else {
        return Ok(None);
    };
    let req_input = if request_url.is_empty() {
        "/"
    } else {
        &request_url
    };
    let Ok(parsed_req) = base_req.join(req_input) else {
        return Ok(None);
    };

    let path = parsed_req.path();
    let matches_mount = path == mount
        || (path.len() > mount.len()
            && path.starts_with(&mount)
            && path.as_bytes().get(mount.len()) == Some(&b'/'));
    if !matches_mount {
        return Ok(None);
    }

    let rest = &path[mount.len()..];
    let sub_owned = if rest.is_empty() {
        "/".to_string()
    } else if rest.starts_with('/') {
        rest.to_string()
    } else {
        format!("/{rest}")
    };
    if sub_owned.starts_with("//") || sub_owned.contains('\\') {
        return Ok(None);
    }

    let Ok(upstream_base) = Url::parse(&origin) else {
        return Ok(None);
    };
    let candidate = match parsed_req.query().filter(|q| !q.is_empty()) {
        Some(q) => format!("{sub_owned}?{q}"),
        None => sub_owned,
    };
    let Ok(target) = upstream_base.join(&candidate) else {
        return Ok(None);
    };

    if target.origin() != upstream_base.origin() {
        return Ok(None);
    }
    Ok(Some(target.to_string()))
}

/// Port of `rewriteNetMirrorUrlValue` (`relay/netmirrorUrlCore.mjs:61`).
pub fn rewrite_net_mirror_url_value(
    raw_value: String,
    mount_prefix: Option<String>,
    upstream_origin: Option<String>,
) -> Result<String, String> {
    if raw_value.is_empty() {
        return Ok(raw_value);
    }
    let mount = mount_prefix.unwrap_or_else(|| DEFAULT_MOUNT.to_string());
    let origin = upstream_origin.unwrap_or_else(|| DEFAULT_ORIGIN.to_string());

    if raw_value == mount
        || raw_value.starts_with(&format!("{mount}/"))
        || raw_value.starts_with(&format!("{mount}?"))
    {
        return Ok(raw_value);
    }

    if raw_value.starts_with('/') && !raw_value.starts_with("//") {
        return Ok(format!("{mount}{raw_value}"));
    }

    if let (Ok(up_url), Ok(parsed)) = (Url::parse(&origin), Url::parse(&raw_value))
        && (parsed.scheme() == "https" || parsed.scheme() == "http")
        && let (Some(up_host), Some(cand_host)) = (up_url.host_str(), parsed.host_str())
        && strip_www_ci(cand_host) == strip_www_ci(up_host)
    {
        let mut out = format!("{mount}{}", parsed.path());
        if let Some(q) = parsed.query() {
            out.push('?');
            out.push_str(q);
        }
        if let Some(f) = parsed.fragment() {
            out.push('#');
            out.push_str(f);
        }
        return Ok(out);
    }

    Ok(raw_value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn enforces_origin_and_rewrites_same_origin() {
        assert_eq!(
            resolve_net_mirror_target_url_string("/netmirror/movie/1?a=2".into(), None, None)
                .unwrap(),
            Some("https://netmirror.live/movie/1?a=2".into())
        );
        assert_eq!(
            resolve_net_mirror_target_url_string("/netmirror/movie?".into(), None, None).unwrap(),
            Some("https://netmirror.live/movie".into())
        );
        assert_eq!(
            resolve_net_mirror_target_url_string("/netmirror//evil.com/x".into(), None, None)
                .unwrap(),
            None
        );
        assert_eq!(
            rewrite_net_mirror_url_value(
                "https://www.netmirror.live/tv/2?x=1#t".into(),
                None,
                None
            )
            .unwrap(),
            "/netmirror/tv/2?x=1#t"
        );
    }

    proptest! {
        #[test]
        fn never_panics_on_arbitrary_urls(u in "\\PC*") {
            let _ = resolve_net_mirror_target_url_string(u.clone(), None, None);
            let _ = rewrite_net_mirror_url_value(u, None, None);
        }
    }
}
