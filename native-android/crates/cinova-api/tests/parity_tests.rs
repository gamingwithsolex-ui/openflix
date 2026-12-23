use cinova_api::{
    CinovaClient, auth, library_sync, streams, tmdb,
};
use cinova_core::{
    APP_VERSION_CODE, APP_VERSION_NAME, EpisodeInfo, MediaItem, MediaType, PlaybackProgressEntry,
    UserPreferences, WatchHistoryEntry, build_fallback_search_queries, candidate_next_seasons,
    match_genres_from_query, progress_entry_key, resolve_next_episode_in_season,
    score_title_similarity,
};
use cinova_storage::StorageRepo;
use serde_json::json;

#[test]
fn tmdb_normalization_and_certification_parity() {
    let movie_raw = json!({
        "id": 447365,
        "media_type": "movie",
        "title": "Guardians of the Galaxy Vol. 3",
        "overview": "Peter Quill rallies his team.",
        "poster_path": "/r2J02Z2OpNTctfOSN1Ydgii51I3.jpg",
        "backdrop_path": "/5YZbUmjbMa3ClvSW1Wj3D6XGolb.jpg",
        "release_date": "2023-05-03",
        "vote_average": 8.0,
        "genre_ids": [878, 12, 28]
    });
    let item = tmdb::normalize_media_item(&movie_raw, None).expect("movie normalizes");
    assert_eq!(item.id, 447365);
    assert_eq!(item.media_type, MediaType::Movie);
    assert_eq!(item.derived_year(), "2023");

    let person_raw = json!({
        "id": 73457,
        "media_type": "person",
        "name": "Chris Pratt"
    });
    assert!(tmdb::normalize_media_item(&person_raw, None).is_none());
}

#[test]
fn upcoming_filter_excludes_past_releases() {
    let items = vec![
        MediaItem {
            id: 1,
            release_date: "2020-01-01".into(),
            ..MediaItem::default()
        },
        MediaItem {
            id: 2,
            release_date: "2099-12-31".into(),
            ..MediaItem::default()
        },
    ];
    let filtered = tmdb::filter_strictly_upcoming_movies(items);
    assert_eq!(filtered.len(), 1);
    assert_eq!(filtered[0].id, 2);
}

#[test]
fn fuzzy_search_and_genre_match_parity() {
    let q = build_fallback_search_queries("spidermn across");
    assert!(!q.is_empty());
    assert!(score_title_similarity("spidermn", "Spider-Man") > 0.7);

    let mg = vec![
        cinova_core::Genre { id: 28, name: "Action".into() },
        cinova_core::Genre { id: 878, name: "Science Fiction".into() },
    ];
    let tg = vec![cinova_core::Genre { id: 28, name: "Action & Adventure".into() }];
    let matched = match_genres_from_query("action", &mg, &tg);
    assert_eq!(matched[0].id, 28);
}

#[test]
fn storage_isolates_accounts_and_dedups_tv_continue_watching() {
    let repo = StorageRepo::open_in_memory().unwrap();

    // User A watches S1E1 and later S1E2 of show 114472; Continue Watching must return only S1E2
    let make_ep = |ep: i32, updated: i64, completed: bool| PlaybackProgressEntry {
        key: progress_entry_key(MediaType::Tv, 114472, Some(1), Some(ep)),
        id: 114472,
        media_type: MediaType::Tv,
        title: "Test Show".into(),
        poster_path: Some("/p.jpg".into()),
        backdrop_path: None,
        still_path: None,
        release_date: "2024-01-01".into(),
        year: "2024".into(),
        vote_average: 8.5,
        season: Some(1),
        episode: Some(ep),
        episode_title: format!("Ep {ep}"),
        current_time: 600.0,
        duration: 2400.0,
        percent: 25,
        completed,
        updated_at: updated,
    };

    repo.save_progress("user:1", &make_ep(1, 1000, false)).unwrap();
    repo.save_progress("user:1", &make_ep(2, 2000, false)).unwrap();

    let cw_u1 = repo.get_continue_watching("user:1", 10).unwrap();
    assert_eq!(cw_u1.len(), 1);
    assert_eq!(cw_u1[0].episode, Some(2));

    // User B & Guest remain strictly isolated
    assert!(repo.get_continue_watching("user:2", 10).unwrap().is_empty());
    assert!(repo.get_continue_watching("guest", 10).unwrap().is_empty());

    // Offline pending queue preserves exact enqueue order
    repo.enqueue_sync_op("user:1", "watchlist_add", r#"{"id":447365}"#).unwrap();
    repo.enqueue_sync_op("user:1", "progress_put", r#"{"id":114472}"#).unwrap();
    let ops = repo.list_sync_ops("user:1").unwrap();
    assert_eq!(ops.len(), 2);
    assert_eq!(ops[0].op_type, "watchlist_add");
    assert_eq!(ops[1].op_type, "progress_put");
    repo.delete_sync_op(ops[0].id).unwrap();
    assert_eq!(repo.list_sync_ops("user:1").unwrap().len(), 1);
}

#[test]
fn firebase_error_and_api_version_constants_match_backend_policy() {
    assert_eq!(APP_VERSION_NAME, "1.4.3");
    const { assert!(APP_VERSION_CODE >= 7); }
    assert!(auth::map_firebase_error_message("INVALID_LOGIN_CREDENTIALS").contains("Incorrect"));
    assert!(auth::map_firebase_error_message("WEAK_PASSWORD : 6 chars").contains("6 characters"));
}

#[test]
fn next_episode_skips_specials_and_unaired() {
    let eps = vec![
        EpisodeInfo {
            id: Some(1),
            episode_number: 1,
            season_number: 1,
            name: "Pilot".into(),
            overview: String::new(),
            air_date: Some("2024-01-01".into()),
            runtime: Some(45),
            still_path: None,
            vote_average: None,
        },
        EpisodeInfo {
            id: Some(2),
            episode_number: 2,
            season_number: 1,
            name: "Second".into(),
            overview: String::new(),
            air_date: Some("2099-01-01".into()),
            runtime: Some(45),
            still_path: None,
            vote_average: None,
        },
    ];
    assert!(resolve_next_episode_in_season(1, 1, &eps, 1_750_000_000_000).is_none());
    let s = vec![cinova_core::SeasonSummary {
        id: None,
        season_number: 0,
        name: "Specials".into(),
        episode_count: Some(4),
        air_date: None,
        poster_path: None,
        overview: String::new(),
    }];
    assert!(candidate_next_seasons(1, &s).is_empty());
}

#[test]
fn client_construction_and_url_absolutization() {
    let client = CinovaClient::new(None).unwrap();
    assert_eq!(
        client.absolute_api_url("/api/streams/media?u=test"),
        "https://cinova.coderxx.workers.dev/api/streams/media?u=test"
    );
    client.set_session_cookie(Some("abc.123".into()));
    assert_eq!(client.get_session_cookie().as_deref(), Some("abc.123"));
    client.set_session_cookie(None);
    assert!(client.get_session_cookie().is_none());
    let _ = (library_sync::push_sync_batch, streams::get_streaming_status, UserPreferences::default(), WatchHistoryEntry {
        key: "movie-1".into(),
        id: 1,
        media_type: MediaType::Movie,
        title: "T".into(),
        poster_path: None,
        backdrop_path: None,
        still_path: None,
        release_date: String::new(),
        year: String::new(),
        vote_average: 0.0,
        season: None,
        episode: None,
        episode_title: String::new(),
        last_watched_at: 0,
    });
}

#[test]
fn user_profile_deserializes_uuid_string_and_legacy_integer_ids() {
    let uuid_json = r#"{"id":"e0468f81-e624-4155-bc55-fd4e4632c478","identifier":"amal@example.com","displayName":"Amal","emailVerified":true,"authProvider":"firebase","recoveryCodesRemaining":8}"#;
    let uuid_profile: cinova_core::UserProfile = serde_json::from_str(uuid_json).unwrap();
    assert_eq!(uuid_profile.id, "e0468f81-e624-4155-bc55-fd4e4632c478");
    assert_eq!(uuid_profile.display_name, "Amal");

    let int_json = r#"{"id":42,"identifier":"legacy"}"#;
    let int_profile: cinova_core::UserProfile = serde_json::from_str(int_json).unwrap();
    assert_eq!(int_profile.id, "42");
}
