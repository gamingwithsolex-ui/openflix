use crate::models::{EpisodeInfo, SeasonSummary};

const GRACE_24H_MS: i64 = 24 * 60 * 60 * 1000;

/// Checks whether an episode represents a released/available episode so CINOVA
/// never auto-advances into unaired or missing episodes.
pub fn is_episode_available(episode: &EpisodeInfo, now_ms: i64) -> bool {
    if episode.episode_number <= 0 {
        return false;
    }
    let Some(air_date) = episode.air_date.as_deref() else {
        return true;
    };
    let trimmed = air_date.trim();
    if trimmed.is_empty() {
        return true;
    }
    if let Ok(date) = chrono::NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        && let Some(dt) = date.and_hms_opt(0, 0, 0)
    {
        return dt.and_utc().timestamp_millis() <= now_ms + GRACE_24H_MS;
    }
    if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
        return dt.timestamp_millis() <= now_ms + GRACE_24H_MS;
    }
    true
}

#[derive(Debug, Clone, PartialEq)]
pub struct NextEpisodeResolution {
    pub next_episode: Option<EpisodeInfo>,
    pub next_season: Option<i32>,
    pub season_episodes: Vec<EpisodeInfo>,
    pub is_season_transition: bool,
    pub is_series_finale: bool,
}

pub fn resolve_next_episode_in_season(
    current_season: i32,
    current_episode: i32,
    episodes: &[EpisodeInfo],
    now_ms: i64,
) -> Option<NextEpisodeResolution> {
    let mut sorted: Vec<EpisodeInfo> = episodes.to_vec();
    sorted.sort_by_key(|ep| ep.episode_number);

    let next_ep = sorted
        .iter()
        .find(|ep| ep.episode_number > current_episode && is_episode_available(ep, now_ms))
        .cloned()?;

    Some(NextEpisodeResolution {
        next_episode: Some(next_ep),
        next_season: Some(current_season),
        season_episodes: sorted,
        is_season_transition: false,
        is_series_finale: false,
    })
}

pub fn candidate_next_seasons(current_season: i32, seasons: &[SeasonSummary]) -> Vec<i32> {
    let mut nums: Vec<i32> = seasons
        .iter()
        .filter(|s| {
            s.season_number > current_season
                && s.season_number > 0
                && s.episode_count.unwrap_or(1) > 0
        })
        .map(|s| s.season_number)
        .collect();
    nums.sort_unstable();
    nums.dedup();
    nums
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_ep(season: i32, ep: i32, air_date: Option<&str>) -> EpisodeInfo {
        EpisodeInfo {
            id: Some(ep as i64),
            episode_number: ep,
            season_number: season,
            name: format!("Episode {ep}"),
            overview: String::new(),
            air_date: air_date.map(str::to_string),
            runtime: Some(45),
            still_path: None,
            vote_average: None,
        }
    }

    #[test]
    fn resolves_next_released_episode_skipping_future() {
        let now_ms = 1_760_000_000_000; // ~2025-10
        let eps = vec![
            mk_ep(1, 1, Some("2025-01-01")),
            mk_ep(1, 2, Some("2025-01-08")),
            mk_ep(1, 3, Some("2099-01-01")),
        ];
        let res = resolve_next_episode_in_season(1, 1, &eps, now_ms).unwrap();
        assert_eq!(res.next_episode.unwrap().episode_number, 2);
        let none_res = resolve_next_episode_in_season(1, 2, &eps, now_ms);
        assert!(none_res.is_none());
    }

    #[test]
    fn filters_specials_and_empty_seasons() {
        let seasons = vec![
            SeasonSummary {
                id: None,
                season_number: 0,
                name: "Specials".into(),
                episode_count: Some(5),
                air_date: None,
                poster_path: None,
                overview: String::new(),
            },
            SeasonSummary {
                id: None,
                season_number: 2,
                name: "S2".into(),
                episode_count: Some(8),
                air_date: None,
                poster_path: None,
                overview: String::new(),
            },
            SeasonSummary {
                id: None,
                season_number: 3,
                name: "S3".into(),
                episode_count: Some(0),
                air_date: None,
                poster_path: None,
                overview: String::new(),
            },
        ];
        assert_eq!(candidate_next_seasons(1, &seasons), vec![2]);
    }
}
