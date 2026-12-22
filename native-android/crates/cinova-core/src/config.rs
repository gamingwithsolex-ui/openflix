pub const API_BASE_URL: &str = "https://cinova.coderxx.workers.dev";
pub const SITE_URL: &str = "https://cinova.coderxx.workers.dev";

pub const APP_VERSION_NAME: &str = "1.4.2";
pub const APP_VERSION_CODE: u32 = 6;
pub const APP_USER_AGENT: &str = "CinovaApp/1.4.2 (Android; Native Rust)";

pub const DEFAULT_FIREBASE_PROJECT_ID: &str = "cinova-stream-auth";
pub const DEFAULT_FIREBASE_AUTH_DOMAIN: &str = "cinova-stream-auth.firebaseapp.com";
pub const DEFAULT_FIREBASE_API_KEY: &str = "AIzaSyBrnrTio1mxUuLw-26c5pgRyaPMIHcBuF8";
pub const DEFAULT_FIREBASE_APP_ID: &str = "1:6823640001:web:b4e055dd77914a74af4d40";

pub const IMAGE_SIZE_POSTER_SM: &str = "w185";
pub const IMAGE_SIZE_POSTER_MD: &str = "w342";
pub const IMAGE_SIZE_POSTER_LG: &str = "w500";
pub const IMAGE_SIZE_BACKDROP_MD: &str = "w780";
pub const IMAGE_SIZE_BACKDROP_LG: &str = "w1280";
pub const IMAGE_SIZE_PROFILE: &str = "w185";
pub const IMAGE_SIZE_STILL: &str = "w300";

pub const SUPPORTED_REGIONS: &[(&str, &str)] = &[
    ("US", "United States"),
    ("IN", "India"),
    ("GB", "United Kingdom"),
    ("CA", "Canada"),
    ("AU", "Australia"),
];

pub const GENRE_EXPLORER_CHIPS: &[(&str, u32, &str)] = &[
    ("Action", 28, "actionMovies"),
    ("Sci-Fi", 878, "sciFiMovies"),
    ("Thriller", 53, "thrillerMovies"),
    ("Comedy", 35, "comedyMovies"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SponsoredSlideSpec {
    pub id: &'static str,
    pub eyebrow: &'static str,
    pub title: &'static str,
    pub tagline: &'static str,
    pub cta_label: &'static str,
    pub cta_url: &'static str,
    pub slot_index: usize,
}

pub const VERTEXX_SPONSORED_SLIDE: SponsoredSlideSpec = SponsoredSlideSpec {
    id: "sponsored-vertexx",
    eyebrow: "Featured Sponsor",
    title: "VERTEXX",
    tagline: "Discover the latest drop at Vertexx.",
    cta_label: "Visit Vertexx",
    cta_url: "https://vertexx-shop.shopsz.workers.dev/",
    slot_index: 1,
};

pub fn tmdb_image_url(path: Option<&str>, size: &str) -> Option<String> {
    let raw = path?.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.starts_with("https://") || raw.starts_with("http://") {
        return Some(raw.to_string());
    }
    let clean = raw.trim_start_matches('/');
    Some(format!("{API_BASE_URL}/api/tmdb-image/{size}/{clean}"))
}

pub fn format_runtime_seconds(seconds: f64) -> String {
    if !seconds.is_finite() || seconds < 0.0 {
        return "0:00".to_string();
    }
    let total = seconds.floor() as u64;
    let hrs = total / 3600;
    let mins = (total % 3600) / 60;
    let secs = total % 60;
    if hrs > 0 {
        format!("{hrs}:{mins:02}:{secs:02}")
    } else {
        format!("{mins}:{secs:02}")
    }
}

pub fn format_relative_time_ms(timestamp_ms: i64, now_ms: i64) -> String {
    if timestamp_ms <= 0 {
        return String::new();
    }
    let diff_ms = (now_ms - timestamp_ms).max(0);
    let diff_min = diff_ms / 60_000;
    if diff_min < 1 {
        return "Just now".to_string();
    }
    if diff_min < 60 {
        return format!("{diff_min}m ago");
    }
    let diff_hr = diff_min / 60;
    if diff_hr < 24 {
        return format!("{diff_hr}h ago");
    }
    let diff_days = diff_hr / 24;
    if diff_days < 7 {
        return format!("{diff_days}d ago");
    }
    if let Some(dt) = chrono::DateTime::from_timestamp_millis(timestamp_ms) {
        return dt.format("%Y-%m-%d").to_string();
    }
    String::new()
}
