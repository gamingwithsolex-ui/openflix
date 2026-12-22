use cinova_api::image_cache::ImageByteCache;
use cinova_api::{CinovaClient, auth, streams, tmdb};
use cinova_core::{IMAGE_SIZE_POSTER_MD, MediaType};
use cinova_storage::StorageRepo;

#[tokio::test]
#[ignore = "Live network integration check against https://cinova.coderxx.workers.dev"]
async fn live_end_to_end_rust_api_parity() {
    let client = CinovaClient::new(None).expect("client");
    let repo = StorageRepo::open_in_memory().expect("sqlite");

    // 1. Auth config
    let fb = auth::fetch_auth_config(&client).await;
    assert!(fb.enabled);
    assert_eq!(fb.project_id, "cinova-stream-auth");

    // 2. Trending, Popular & Upcoming
    let trending = tmdb::get_trending_all(&client, Some(&repo))
        .await
        .expect("trending all");
    assert!(!trending.is_empty(), "trending catalog should not be empty");

    let popular = tmdb::get_popular_movies(&client, Some(&repo))
        .await
        .expect("popular movies");
    assert!(!popular.is_empty(), "popular movies should not be empty");

    let gmaps = tmdb::get_genre_maps(&client, Some(&repo))
        .await
        .expect("genre maps");
    assert!(!gmaps.movie.is_empty());

    // 3. Search + Fuzzy typo fallback
    let search_res = tmdb::search_multi(&client, Some(&repo), "Inception")
        .await
        .expect("search multi");
    assert!(!search_res.results.is_empty());

    let (fuzzy, suggested) =
        tmdb::find_closest_matches(&client, Some(&repo), "spidrman", &popular).await;
    assert!(
        !fuzzy.is_empty(),
        "fuzzy search should find typo match for spidrman -> {suggested}"
    );
    assert!(
        fuzzy.iter().any(|m| m.title.to_ascii_lowercase().contains("spider")),
        "expected Spider-Man match, got {suggested}"
    );

    // 4. Title Details + Season + Person
    let details = tmdb::get_title_details(&client, Some(&repo), MediaType::Movie, 447365)
        .await
        .expect("details ok")
        .expect("details present");
    assert!(!details.title_or_fallback().is_empty());
    assert!(!details.cast.is_empty());
    assert!(details.cast.iter().any(|c| c.profile_path.is_some()), "cast profile_path should populate");

    let person_id = details.cast[0].id;
    let person = tmdb::get_person_details(&client, Some(&repo), person_id)
        .await
        .expect("person details");
    assert!(!person.name.is_empty());

    let tv_details = tmdb::get_title_details(&client, Some(&repo), MediaType::Tv, 114472)
        .await
        .expect("tv details")
        .expect("tv present");
    assert!(!tv_details.seasons.is_empty());

    let eps = tmdb::get_season_details(&client, Some(&repo), 114472, 1)
        .await
        .expect("season episodes");
    assert!(!eps.is_empty());
    assert!(eps[0].episode_number >= 1);

    // 5. Streaming status + Server 1 MovieBox direct streams + subtitles + dubs
    let st = streams::get_streaming_status(&client)
        .await
        .expect("stream status");
    assert!(st.playback_authorized);

    let sd = streams::resolve_streaming_sources(
        &client,
        &streams::StreamResolveQuery {
            media_type: MediaType::Movie,
            id: 447365,
            season: None,
            episode: None,
            subject_id: None,
            detail_path: None,
            start_at: None,
            force_refresh: false,
        },
    )
    .await
    .expect("resolve streams");
    assert!(sd.authorized);
    assert!(
        !sd.sources.is_empty(),
        "expected direct Media3 sources for TMDB 447365"
    );
    assert!(sd.sources[0].url.starts_with("https://"));

    // 6. Image cache fetch over /api/tmdb-image
    let img_cache = ImageByteCache::new(32, None);
    let poster = details
        .item
        .poster_path
        .as_deref()
        .expect("poster path exists");
    let img_bytes = img_cache
        .fetch_image_bytes(&client, poster, IMAGE_SIZE_POSTER_MD)
        .await
        .expect("image fetch");
    assert!(img_bytes.len() > 1000);
}

trait TitleExt {
    fn title_or_fallback(&self) -> &str;
}
impl TitleExt for cinova_core::TitleDetails {
    fn title_or_fallback(&self) -> &str {
        &self.item.title
    }
}
