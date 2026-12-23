use crate::app_update::load_persisted_update_gate;
use crate::client::{ApiError, ApiResult, CinovaClient};
use cinova_core::{
    APP_VERSION_CODE, CastMember, EpisodeInfo, Genre, MediaItem, MediaType, PersonDetails,
    PersonSummary, RegionWatchProviders, SeasonSummary, TitleDetails, TmdbVideo,
    build_fallback_search_queries, score_titles_batch,
};
use cinova_storage::StorageRepo;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const CACHE_SHORT_MS: i64 = 2 * 60 * 1000;
const CACHE_DEFAULT_MS: i64 = 5 * 60 * 1000;
const CACHE_DETAIL_MS: i64 = 10 * 60 * 1000;
const CACHE_GENRES_MS: i64 = 24 * 60 * 60 * 1000;

async fn fetch_tmdb_value(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    endpoint: &str,
    params: &[(&str, &str)],
    ttl_ms: i64,
) -> ApiResult<Value> {
    let mut url = url::Url::parse(&format!(
        "{}/api/tmdb/{}",
        client.base_url(),
        endpoint.trim_start_matches('/')
    ))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("language", "en-US");
        for (k, v) in params {
            q.append_pair(k, v);
        }
    }
    let rel_path = match url.query() {
        Some(q) => format!("{}?{q}", url.path()),
        None => url.path().to_string(),
    };
    let cache_key = format!("tmdb:{rel_path}");

    if let Some(repo) = storage
        && let Some(gate) = load_persisted_update_gate(repo, APP_VERSION_CODE)
    {
        return Err(ApiError::UpdateRequired(gate.message));
    }

    if let Some(repo) = storage
        && let Ok(Some(cached)) = repo.get_cached_json(&cache_key, false)
        && let Ok(val) = serde_json::from_str::<Value>(&cached)
    {
        return Ok(val);
    }

    match client.get_json::<Value>(&rel_path).await {
        Ok(val) => {
            if let Some(repo) = storage
                && let Ok(serialized) = serde_json::to_string(&val)
            {
                let _ = repo.put_cached_json(&cache_key, &serialized, ttl_ms);
            }
            Ok(val)
        }
        Err(ApiError::UpdateRequired(msg)) => Err(ApiError::UpdateRequired(msg)),
        Err(err) => {
            if let Some(repo) = storage
                && let Ok(Some(stale)) = repo.get_cached_json(&cache_key, true)
                && let Ok(val) = serde_json::from_str::<Value>(&stale)
            {
                return Ok(val);
            }
            Err(err)
        }
    }
}

pub fn normalize_media_item(raw: &Value, fallback_type: Option<MediaType>) -> Option<MediaItem> {
    let obj = raw.as_object()?;
    let id = obj.get("id")?.as_i64()?;
    let mt_raw = obj.get("media_type").and_then(|v| v.as_str());
    let media_type = match mt_raw {
        Some("person") => return None,
        Some(s) => MediaType::from_raw(Some(s)),
        None => {
            if obj.get("title").is_some() {
                MediaType::Movie
            } else if obj.get("name").is_some() {
                MediaType::Tv
            } else {
                fallback_type.unwrap_or(MediaType::Movie)
            }
        }
    };

    let title = obj
        .get("title")
        .or_else(|| obj.get("name"))
        .or_else(|| obj.get("original_title"))
        .or_else(|| obj.get("original_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("Untitled")
        .to_string();

    let original_title = obj
        .get("original_title")
        .or_else(|| obj.get("original_name"))
        .and_then(|v| v.as_str())
        .unwrap_or(&title)
        .to_string();

    let release_date = obj
        .get("release_date")
        .or_else(|| obj.get("first_air_date"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let year: String = release_date.chars().take(4).collect();

    let genre_ids = obj
        .get("genre_ids")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_i64()).collect())
        .or_else(|| {
            obj.get("genres")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|g| g.get("id").and_then(|i| i.as_i64())).collect())
        })
        .unwrap_or_default();

    let origin_country = obj
        .get("origin_country")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    Some(MediaItem {
        id,
        media_type,
        title,
        original_title,
        overview: obj
            .get("overview")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        poster_path: obj
            .get("poster_path")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        backdrop_path: obj
            .get("backdrop_path")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        release_date,
        year,
        vote_average: obj.get("vote_average").and_then(|v| v.as_f64()).unwrap_or(0.0),
        vote_count: obj.get("vote_count").and_then(|v| v.as_i64()).unwrap_or(0),
        popularity: obj.get("popularity").and_then(|v| v.as_f64()).unwrap_or(0.0),
        genre_ids,
        original_language: obj
            .get("original_language")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        origin_country,
        runtime: obj.get("runtime").and_then(|v| v.as_i64()),
        number_of_seasons: obj.get("number_of_seasons").and_then(|v| v.as_i64()),
        certification: None,
    })
}

fn normalize_list(data: &Value, fallback_type: Option<MediaType>) -> Vec<MediaItem> {
    data.get("results")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|raw| normalize_media_item(raw, fallback_type))
                .collect()
        })
        .unwrap_or_default()
}

pub fn normalize_person_item(raw: &Value) -> Option<PersonSummary> {
    let obj = raw.as_object()?;
    let id = obj.get("id")?.as_i64()?;
    let known_for = obj
        .get("known_for")
        .and_then(|k| k.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|k| k.get("media_type").and_then(|m| m.as_str()) != Some("person"))
                .filter_map(|k| normalize_media_item(k, None))
                .collect()
        })
        .unwrap_or_default();

    Some(PersonSummary {
        id,
        name: obj
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown Person")
            .to_string(),
        profile_path: obj
            .get("profile_path")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        known_for_department: obj
            .get("known_for_department")
            .and_then(|v| v.as_str())
            .unwrap_or("Acting")
            .to_string(),
        popularity: obj.get("popularity").and_then(|v| v.as_f64()).unwrap_or(0.0),
        known_for,
    })
}

pub fn filter_strictly_upcoming_movies(items: Vec<MediaItem>) -> Vec<MediaItem> {
    let today = chrono::Utc::now().format("%Y-%m-%d").to_string();
    items
        .into_iter()
        .filter(|m| !m.release_date.is_empty() && m.release_date.as_str() >= today.as_str())
        .collect()
}

pub async fn get_trending_all(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "trending/all/day", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, None))
}

pub async fn get_trending_movies(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val =
        fetch_tmdb_value(client, storage, "trending/movie/week", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Movie)))
}

pub async fn get_trending_tv(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "trending/tv/week", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Tv)))
}

pub async fn get_popular_movies(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "movie/popular", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Movie)))
}

pub async fn get_popular_tv(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "tv/popular", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Tv)))
}

pub async fn get_top_rated_movies(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "movie/top_rated", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Movie)))
}

pub async fn get_top_rated_tv(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let val = fetch_tmdb_value(client, storage, "tv/top_rated", &[], CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(MediaType::Tv)))
}

pub async fn get_upcoming_movies(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    let p1 = fetch_tmdb_value(
        client,
        storage,
        "movie/upcoming",
        &[("page", "1"), ("region", "US")],
        CACHE_DEFAULT_MS,
    )
    .await?;
    let mut merged = filter_strictly_upcoming_movies(normalize_list(&p1, Some(MediaType::Movie)));
    if merged.len() < 12
        && let Ok(p2) = fetch_tmdb_value(
            client,
            storage,
            "movie/upcoming",
            &[("page", "2"), ("region", "US")],
            CACHE_DEFAULT_MS,
        )
        .await
    {
        merged.extend(filter_strictly_upcoming_movies(normalize_list(
            &p2,
            Some(MediaType::Movie),
        )));
    }
    let mut seen = HashSet::new();
    merged.retain(|item| seen.insert(item.id));
    Ok(merged)
}

pub async fn discover_titles(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    media_type: MediaType,
    extra_params: &[(&str, &str)],
) -> ApiResult<Vec<MediaItem>> {
    let endpoint = if media_type == MediaType::Tv {
        "discover/tv"
    } else {
        "discover/movie"
    };
    let mut params = vec![("include_adult", "false"), ("sort_by", "popularity.desc")];
    params.extend_from_slice(extra_params);
    let val = fetch_tmdb_value(client, storage, endpoint, &params, CACHE_DEFAULT_MS).await?;
    Ok(normalize_list(&val, Some(media_type)))
}

pub async fn get_korean_dramas(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    discover_titles(
        client,
        storage,
        MediaType::Tv,
        &[
            ("with_original_language", "ko"),
            ("with_genres", "18"),
            ("vote_count.gte", "15"),
        ],
    )
    .await
}

pub async fn get_anime_series(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<Vec<MediaItem>> {
    discover_titles(
        client,
        storage,
        MediaType::Tv,
        &[
            ("with_original_language", "ja"),
            ("with_genres", "16"),
            ("vote_count.gte", "30"),
        ],
    )
    .await
}

#[derive(Debug, Clone)]
pub struct GenreMaps {
    pub movie: Vec<Genre>,
    pub tv: Vec<Genre>,
}

pub async fn get_genre_maps(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
) -> ApiResult<GenreMaps> {
    let (m_res, t_res) = tokio::join!(
        fetch_tmdb_value(client, storage, "genre/movie/list", &[], CACHE_GENRES_MS),
        fetch_tmdb_value(client, storage, "genre/tv/list", &[], CACHE_GENRES_MS),
    );
    let parse_genres = |val: Value| -> Vec<Genre> {
        val.get("genres")
            .and_then(|g| serde_json::from_value(g.clone()).ok())
            .unwrap_or_default()
    };
    Ok(GenreMaps {
        movie: parse_genres(m_res?),
        tv: parse_genres(t_res?),
    })
}

pub struct SearchMultiOutput {
    pub results: Vec<MediaItem>,
    pub people: Vec<PersonSummary>,
}

pub async fn search_multi(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    query: &str,
) -> ApiResult<SearchMultiOutput> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(SearchMultiOutput {
            results: Vec::new(),
            people: Vec::new(),
        });
    }
    let val = fetch_tmdb_value(
        client,
        storage,
        "search/multi",
        &[("query", trimmed), ("page", "1"), ("include_adult", "false")],
        CACHE_SHORT_MS,
    )
    .await?;
    let people = val
        .get("results")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|x| x.get("media_type").and_then(|m| m.as_str()) == Some("person"))
                .filter_map(normalize_person_item)
                .collect()
        })
        .unwrap_or_default();

    Ok(SearchMultiOutput {
        results: normalize_list(&val, None),
        people,
    })
}

pub async fn find_closest_matches(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    query: &str,
    local_pool: &[MediaItem],
) -> (Vec<MediaItem>, String) {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return (Vec::new(), String::new());
    }
    let fallback_queries = build_fallback_search_queries(trimmed);
    let mut seen = HashSet::new();
    let mut candidates = Vec::new();

    for fq in fallback_queries {
        if let Ok(res) = search_multi(client, storage, &fq).await {
            for item in res.results {
                if seen.insert(item.item_key()) {
                    candidates.push(item);
                }
            }
        }
    }
    for item in local_pool {
        if seen.insert(item.item_key()) {
            candidates.push(item.clone());
        }
    }

    let titles: Vec<String> = candidates.iter().map(|c| c.title.clone()).collect();
    let scores = score_titles_batch(trimmed, &titles);
    let mut scored: Vec<(f64, f64, MediaItem)> = candidates
        .into_iter()
        .zip(scores)
        .filter(|(_, sim)| *sim >= 0.36)
        .map(|(item, sim)| {
            let pop_boost = ((item.popularity.max(0.0) + 1.0).log10() * 0.04).min(0.12);
            (sim + pop_boost, sim, item)
        })
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let matches: Vec<MediaItem> = scored.into_iter().take(18).map(|x| x.2).collect();
    let suggested = matches.first().map(|m| m.title.clone()).unwrap_or_default();
    (matches, suggested)
}

fn extract_certification(val: &Value, media_type: MediaType) -> Option<String> {
    if media_type == MediaType::Tv {
        let rows = val.pointer("/content_ratings/results")?.as_array()?;
        let pick = rows
            .iter()
            .find(|r| r.get("iso_3166_1").and_then(|c| c.as_str()) == Some("US"))
            .or_else(|| rows.first())?;
        let rating = pick.get("rating")?.as_str()?.trim();
        if rating.is_empty() {
            None
        } else {
            Some(rating.to_string())
        }
    } else {
        let rows = val.pointer("/release_dates/results")?.as_array()?;
        let us = rows
            .iter()
            .find(|r| r.get("iso_3166_1").and_then(|c| c.as_str()) == Some("US"))
            .or_else(|| rows.first())?;
        let certs = us.get("release_dates")?.as_array()?;
        certs.iter().find_map(|entry| {
            let c = entry.get("certification")?.as_str()?.trim();
            if c.is_empty() { None } else { Some(c.to_string()) }
        })
    }
}

pub async fn get_title_details(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    media_type: MediaType,
    id: i64,
) -> ApiResult<Option<TitleDetails>> {
    let type_str = if media_type == MediaType::Tv {
        "tv"
    } else {
        "movie"
    };
    let append = if media_type == MediaType::Tv {
        "credits,videos,similar,recommendations,watch/providers,content_ratings"
    } else {
        "credits,videos,similar,recommendations,watch/providers,release_dates"
    };
    let endpoint = format!("{type_str}/{id}");
    let val = fetch_tmdb_value(
        client,
        storage,
        &endpoint,
        &[("append_to_response", append)],
        CACHE_DETAIL_MS,
    )
    .await?;

    let Some(item) = normalize_media_item(&val, Some(media_type)) else {
        return Ok(None);
    };

    let videos: Vec<TmdbVideo> = val
        .pointer("/videos/results")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let official_trailer = videos
        .iter()
        .find(|v| v.site == "YouTube" && v.r#type == "Trailer" && v.official)
        .or_else(|| videos.iter().find(|v| v.site == "YouTube" && v.r#type == "Trailer"))
        .or_else(|| videos.iter().find(|v| v.site == "YouTube"))
        .cloned();

    let genres: Vec<Genre> = val
        .get("genres")
        .and_then(|g| serde_json::from_value(g.clone()).ok())
        .unwrap_or_default();
    let seasons: Vec<SeasonSummary> = val
        .get("seasons")
        .and_then(|s| serde_json::from_value(s.clone()).ok())
        .unwrap_or_default();
    let cast: Vec<CastMember> = val
        .pointer("/credits/cast")
        .and_then(|c| serde_json::from_value::<Vec<CastMember>>(c.clone()).ok())
        .unwrap_or_default()
        .into_iter()
        .take(16)
        .collect();

    let watch_providers_by_region: HashMap<String, RegionWatchProviders> = val
        .pointer("/watch~1providers/results")
        .and_then(|r| serde_json::from_value(r.clone()).ok())
        .unwrap_or_default();

    let runtime = val.get("runtime").and_then(|r| r.as_i64()).or_else(|| {
        val.get("episode_run_time")
            .and_then(|a| a.as_array())
            .and_then(|a| a.first())
            .and_then(|v| v.as_i64())
    });

    Ok(Some(TitleDetails {
        certification: extract_certification(&val, media_type),
        item,
        tagline: val
            .get("tagline")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        status: val
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        runtime,
        genres,
        number_of_seasons: val.get("number_of_seasons").and_then(|v| v.as_i64()),
        number_of_episodes: val.get("number_of_episodes").and_then(|v| v.as_i64()),
        seasons,
        cast,
        videos,
        official_trailer,
        similar: val
            .get("similar")
            .map(|v| normalize_list(v, Some(media_type)))
            .unwrap_or_default(),
        recommendations: val
            .get("recommendations")
            .map(|v| normalize_list(v, Some(media_type)))
            .unwrap_or_default(),
        watch_providers_by_region,
    }))
}

#[derive(Debug, Deserialize)]
struct RawSeasonResponse {
    #[serde(default)]
    episodes: Vec<EpisodeInfo>,
}

pub async fn get_season_details(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    tv_id: i64,
    season_number: i32,
) -> ApiResult<Vec<EpisodeInfo>> {
    let endpoint = format!("tv/{tv_id}/season/{season_number}");
    let val = fetch_tmdb_value(client, storage, &endpoint, &[], CACHE_DETAIL_MS).await?;
    let parsed: RawSeasonResponse = serde_json::from_value(val)?;
    Ok(parsed.episodes)
}

pub async fn get_person_details(
    client: &CinovaClient,
    storage: Option<&StorageRepo>,
    person_id: i64,
) -> ApiResult<PersonDetails> {
    let endpoint = format!("person/{person_id}");
    let val = fetch_tmdb_value(
        client,
        storage,
        &endpoint,
        &[("append_to_response", "combined_credits")],
        CACHE_DETAIL_MS,
    )
    .await?;

    let dedup_credits = |arr: Option<&Value>| -> Vec<MediaItem> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        if let Some(list) = arr.and_then(|v| v.as_array()) {
            for entry in list {
                if let Some(item) = normalize_media_item(entry, None)
                    && seen.insert(item.item_key())
                {
                    out.push(item);
                }
            }
        }
        out.sort_by(|a, b| b.popularity.partial_cmp(&a.popularity).unwrap_or(std::cmp::Ordering::Equal));
        out
    };

    let acting_credits = dedup_credits(val.pointer("/combined_credits/cast")).into_iter().take(24).collect();
    let crew_raw = val.pointer("/combined_credits/crew").and_then(|c| c.as_array());
    let mut directing = Vec::new();
    let mut other_crew = Vec::new();
    let mut seen_dir = HashSet::new();
    let mut seen_other = HashSet::new();
    if let Some(rows) = crew_raw {
        for r in rows {
            let job = r.get("job").and_then(|v| v.as_str()).unwrap_or("");
            if let Some(item) = normalize_media_item(r, None) {
                if job.eq_ignore_ascii_case("director") {
                    if seen_dir.insert(item.item_key()) {
                        directing.push(item);
                    }
                } else if seen_other.insert(item.item_key()) {
                    other_crew.push(item);
                }
            }
        }
    }

    Ok(PersonDetails {
        id: val.get("id").and_then(|v| v.as_i64()).unwrap_or(person_id),
        name: val
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown Person")
            .to_string(),
        biography: val
            .get("biography")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        birthday: val
            .get("birthday")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        deathday: val
            .get("deathday")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        place_of_birth: val
            .get("place_of_birth")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        profile_path: val
            .get("profile_path")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        known_for_department: val
            .get("known_for_department")
            .and_then(|v| v.as_str())
            .unwrap_or("Acting")
            .to_string(),
        acting_credits,
        directing_credits: directing.into_iter().take(18).collect(),
        other_crew_credits: other_crew.into_iter().take(18).collect(),
    })
}
