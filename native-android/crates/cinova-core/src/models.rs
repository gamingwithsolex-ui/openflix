use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MediaType {
    #[default]
    Movie,
    Tv,
    Person,
}

impl MediaType {
    pub fn as_str(&self) -> &'static str {
        match self {
            MediaType::Movie => "movie",
            MediaType::Tv => "tv",
            MediaType::Person => "person",
        }
    }

    pub fn from_raw(raw: Option<&str>) -> Self {
        match raw.unwrap_or("").trim().to_ascii_lowercase().as_str() {
            "tv" => MediaType::Tv,
            "person" => MediaType::Person,
            _ => MediaType::Movie,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaItem {
    pub id: i64,
    #[serde(default)]
    pub media_type: MediaType,
    pub title: String,
    #[serde(default)]
    pub original_title: String,
    #[serde(default)]
    pub overview: String,
    #[serde(default)]
    pub poster_path: Option<String>,
    #[serde(default)]
    pub backdrop_path: Option<String>,
    #[serde(default)]
    pub release_date: String,
    #[serde(default)]
    pub year: String,
    #[serde(default)]
    pub vote_average: f64,
    #[serde(default)]
    pub vote_count: i64,
    #[serde(default)]
    pub popularity: f64,
    #[serde(default)]
    pub genre_ids: Vec<i64>,
    #[serde(default)]
    pub original_language: String,
    #[serde(default)]
    pub origin_country: Vec<String>,
    #[serde(default)]
    pub runtime: Option<i64>,
    #[serde(default)]
    pub number_of_seasons: Option<i64>,
    #[serde(default)]
    pub certification: Option<String>,
}

impl MediaItem {
    pub fn item_key(&self) -> String {
        format!("{}-{}", self.media_type.as_str(), self.id)
    }

    pub fn derived_year(&self) -> String {
        if !self.year.is_empty() {
            return self.year.clone();
        }
        self.release_date.chars().take(4).collect()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Genre {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CastMember {
    pub id: i64,
    pub name: String,
    #[serde(default)]
    pub character: String,
    #[serde(default, alias = "profilePath")]
    pub profile_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TmdbVideo {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub site: String,
    #[serde(default)]
    pub r#type: String,
    #[serde(default)]
    pub official: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SeasonSummary {
    pub id: Option<i64>,
    #[serde(alias = "seasonNumber")]
    pub season_number: i32,
    #[serde(default)]
    pub name: String,
    #[serde(default, alias = "episodeCount")]
    pub episode_count: Option<i32>,
    #[serde(default, alias = "airDate")]
    pub air_date: Option<String>,
    #[serde(default, alias = "posterPath")]
    pub poster_path: Option<String>,
    #[serde(default)]
    pub overview: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EpisodeInfo {
    pub id: Option<i64>,
    #[serde(alias = "episodeNumber")]
    pub episode_number: i32,
    #[serde(default, alias = "seasonNumber")]
    pub season_number: i32,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub overview: String,
    #[serde(default, alias = "airDate")]
    pub air_date: Option<String>,
    #[serde(default)]
    pub runtime: Option<i32>,
    #[serde(default, alias = "stillPath")]
    pub still_path: Option<String>,
    #[serde(default, alias = "voteAverage")]
    pub vote_average: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
pub struct WatchProviderEntry {
    #[serde(alias = "providerId")]
    pub provider_id: i64,
    #[serde(alias = "providerName")]
    pub provider_name: String,
    #[serde(default, alias = "logoPath")]
    pub logo_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RegionWatchProviders {
    #[serde(default)]
    pub link: Option<String>,
    #[serde(default)]
    pub flatrate: Vec<WatchProviderEntry>,
    #[serde(default)]
    pub rent: Vec<WatchProviderEntry>,
    #[serde(default)]
    pub buy: Vec<WatchProviderEntry>,
    #[serde(default)]
    pub free: Vec<WatchProviderEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TitleDetails {
    pub item: MediaItem,
    pub tagline: String,
    pub status: String,
    pub runtime: Option<i64>,
    pub genres: Vec<Genre>,
    pub number_of_seasons: Option<i64>,
    pub number_of_episodes: Option<i64>,
    pub seasons: Vec<SeasonSummary>,
    pub cast: Vec<CastMember>,
    pub videos: Vec<TmdbVideo>,
    pub official_trailer: Option<TmdbVideo>,
    pub similar: Vec<MediaItem>,
    pub recommendations: Vec<MediaItem>,
    pub watch_providers_by_region: HashMap<String, RegionWatchProviders>,
    pub certification: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersonSummary {
    pub id: i64,
    pub name: String,
    pub profile_path: Option<String>,
    pub known_for_department: String,
    pub popularity: f64,
    pub known_for: Vec<MediaItem>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersonDetails {
    pub id: i64,
    pub name: String,
    pub biography: String,
    pub birthday: String,
    pub deathday: String,
    pub place_of_birth: String,
    pub profile_path: Option<String>,
    pub known_for_department: String,
    pub acting_credits: Vec<MediaItem>,
    pub directing_credits: Vec<MediaItem>,
    pub other_crew_credits: Vec<MediaItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamSource {
    pub label: String,
    pub url: String,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default)]
    pub codec: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    pub lang: String,
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDub {
    pub subject_id: String,
    pub detail_path: String,
    pub lan_code: String,
    pub label: String,
    pub original: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamProviderInfo {
    pub id: String,
    pub name: String,
    pub mode: String,
    #[serde(default)]
    pub supports_seek: bool,
    #[serde(default)]
    pub supports_subtitles: bool,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedStreamData {
    pub authorized: bool,
    pub provider: String,
    pub media_type: String,
    pub id: i64,
    #[serde(default)]
    pub subject_id: String,
    #[serde(default)]
    pub detail_path: String,
    #[serde(default)]
    pub sources: Vec<StreamSource>,
    #[serde(default)]
    pub subtitles: Vec<SubtitleTrack>,
    #[serde(default)]
    pub dubs: Vec<AudioDub>,
    #[serde(default)]
    pub providers: Vec<StreamProviderInfo>,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

fn deserialize_id_as_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: serde::Deserializer<'de>,
{
    struct IdVisitor;
    impl serde::de::Visitor<'_> for IdVisitor {
        type Value = String;
        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a string or integer user id")
        }
        fn visit_str<E: serde::de::Error>(self, v: &str) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_string<E: serde::de::Error>(self, v: String) -> Result<Self::Value, E> {
            Ok(v)
        }
        fn visit_i64<E: serde::de::Error>(self, v: i64) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }
        fn visit_u64<E: serde::de::Error>(self, v: u64) -> Result<Self::Value, E> {
            Ok(v.to_string())
        }
    }
    deserializer.deserialize_any(IdVisitor)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    #[serde(deserialize_with = "deserialize_id_as_string")]
    pub id: String,
    #[serde(default)]
    pub identifier: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub email_verified: bool,
    #[serde(default)]
    pub auth_provider: String,
    #[serde(default)]
    pub recovery_codes_remaining: usize,
}

pub fn progress_entry_key(media_type: MediaType, id: i64, season: Option<i32>, episode: Option<i32>) -> String {
    match media_type {
        MediaType::Tv => format!(
            "tv-{}-s{}e{}",
            id,
            season.unwrap_or(1),
            episode.unwrap_or(1)
        ),
        MediaType::Movie => format!("movie-{id}"),
        MediaType::Person => format!("person-{id}"),
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackProgressEntry {
    pub key: String,
    pub id: i64,
    pub media_type: MediaType,
    pub title: String,
    pub poster_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub still_path: Option<String>,
    pub release_date: String,
    pub year: String,
    pub vote_average: f64,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub episode_title: String,
    pub current_time: f64,
    pub duration: f64,
    pub percent: i32,
    pub completed: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchHistoryEntry {
    pub key: String,
    pub id: i64,
    pub media_type: MediaType,
    pub title: String,
    pub poster_path: Option<String>,
    pub backdrop_path: Option<String>,
    pub still_path: Option<String>,
    pub release_date: String,
    pub year: String,
    pub vote_average: f64,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub episode_title: String,
    pub last_watched_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    pub region: String,
    pub show_watch_providers: bool,
    pub preferred_provider: String,
    pub autoplay_next_episode: bool,
    #[serde(default)]
    pub biometric_lock_enabled: bool,
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            region: "US".to_string(),
            show_watch_providers: true,
            preferred_provider: "stream".to_string(),
            autoplay_next_episode: true,
            biometric_lock_enabled: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub media_type: MediaType,
    pub tmdb_id: i64,
    pub poster_path: Option<String>,
    pub is_unread: bool,
}
