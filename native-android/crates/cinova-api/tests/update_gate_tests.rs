use cinova_api::{
    ApiError, CinovaClient,
    app_update::{
        UpdateCheckOutcome, check_app_version_uncached, load_persisted_update_gate,
        persist_update_blocked,
    },
    tmdb,
};
use cinova_core::APP_VERSION_CODE;
use cinova_storage::StorageRepo;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;

fn spawn_mock_http_server(status_line: &'static str, body: &'static str) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let addr = listener.local_addr().expect("mock addr");
    thread::spawn(move || {
        for stream in listener.incoming().take(4) {
            let Ok(mut sock) = stream else { break };
            let mut buf = [0u8; 4096];
            let _ = sock.read(&mut buf);
            let resp = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes());
        }
    });
    format!("http://{addr}")
}

fn dead_local_url() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral port");
    let addr = listener.local_addr().expect("addr");
    drop(listener);
    format!("http://{addr}")
}

#[tokio::test]
async fn http_426_with_cached_tmdb_data_blocks_immediately() {
    let storage = StorageRepo::open_in_memory().unwrap();
    // Seed a STALE cached TMDB entry so fetch_tmdb_value hits the network and receives 426.
    let cache_key = "tmdb:/api/tmdb/trending/all/day?language=en-US";
    storage
        .put_cached_json(cache_key, r#"{"results":[{"id":1,"title":"Cached"}]}"#, -1000)
        .unwrap();

    let base = spawn_mock_http_server(
        "426 Upgrade Required",
        r#"{"error":"Please update to v1.4.3 to continue."}"#,
    );
    let client = CinovaClient::new(Some(&base)).unwrap();

    let res = tmdb::get_trending_all(&client, Some(&storage)).await;
    match res {
        Err(ApiError::UpdateRequired(msg)) => assert!(msg.contains("1.4.3")),
        other => panic!("Expected UpdateRequired, got {other:?}"),
    }

    // Also confirm the uncached /api/app/version check persists the 426 block even if fresh cache exists.
    storage
        .put_cached_json(cache_key, r#"{"results":[{"id":2,"title":"Fresh"}]}"#, 600_000)
        .unwrap();
    let outcome = check_app_version_uncached(&client, &storage, APP_VERSION_CODE).await;
    assert!(matches!(outcome, UpdateCheckOutcome::Blocked(_)));
    let res_after_block = tmdb::get_trending_all(&client, Some(&storage)).await;
    assert!(matches!(res_after_block, Err(ApiError::UpdateRequired(_))));
}

#[tokio::test]
async fn offline_restart_while_blocked_stays_blocked() {
    let storage = StorageRepo::open_in_memory().unwrap();
    persist_update_blocked(&storage, "Update required to continue.", APP_VERSION_CODE + 1);

    let client = CinovaClient::new(Some(&dead_local_url())).unwrap();
    let outcome = check_app_version_uncached(&client, &storage, APP_VERSION_CODE).await;
    assert!(matches!(outcome, UpdateCheckOutcome::Blocked(msg) if msg.contains("Update required")));
    assert!(load_persisted_update_gate(&storage, APP_VERSION_CODE).is_some());
}

#[tokio::test]
async fn offline_when_never_blocked_allows_normal_use() {
    let storage = StorageRepo::open_in_memory().unwrap();
    let client = CinovaClient::new(Some(&dead_local_url())).unwrap();

    let outcome = check_app_version_uncached(&client, &storage, APP_VERSION_CODE).await;
    assert_eq!(outcome, UpdateCheckOutcome::Allowed);
    assert!(load_persisted_update_gate(&storage, APP_VERSION_CODE).is_none());
}

#[tokio::test]
async fn upgraded_version_clears_blocked_state_offline_and_on_200_allow() {
    // Part 1: Offline upgrade past persisted min_version_code clears the block automatically.
    let storage = StorageRepo::open_in_memory().unwrap();
    persist_update_blocked(&storage, "Old block", 7);
    let offline_client = CinovaClient::new(Some(&dead_local_url())).unwrap();
    let outcome = check_app_version_uncached(&offline_client, &storage, 7).await;
    assert_eq!(outcome, UpdateCheckOutcome::Allowed);
    assert!(load_persisted_update_gate(&storage, 7).is_none());

    // Part 2: Server returning 200 with isBlocked=false clears any persisted block even on lower code.
    let storage2 = StorageRepo::open_in_memory().unwrap();
    persist_update_blocked(&storage2, "Old block", 9);
    let base = spawn_mock_http_server(
        "200 OK",
        r#"{"minVersion":"1.4.2","minVersionCode":6,"latestVersion":"1.4.3","latestVersionCode":7,"client":{"isBlocked":false,"minVersionCode":6}}"#,
    );
    let online_client = CinovaClient::new(Some(&base)).unwrap();
    let outcome2 = check_app_version_uncached(&online_client, &storage2, 7).await;
    assert_eq!(outcome2, UpdateCheckOutcome::Allowed);
    assert!(load_persisted_update_gate(&storage2, 7).is_none());
}

#[tokio::test]
async fn new_year_150_gate_426_displays_exact_server_message_and_200_uses_builtin_text() {
    const NEW_YEAR_MSG: &str = "Happy New Year 2027! 🎉 CINOVA 1.5.0 is here with a fresh new look. Please update to keep watching. Wishing you a wonderful year full of great movies and shows. From the developer of CINOVA";

    // On HTTP 426, 1.4.3 (build 7) and newer display the exact server `error` message verbatim.
    let storage_426 = StorageRepo::open_in_memory().unwrap();
    let body_426 = Box::leak(
        serde_json::json!({
            "error": NEW_YEAR_MSG,
            "code": "APP_UPDATE_REQUIRED",
            "minVersion": "1.5.0",
            "minVersionCode": 8,
            "latestVersion": "1.5.0",
            "latestVersionCode": 8
        })
        .to_string()
        .into_boxed_str(),
    );
    let base_426 = spawn_mock_http_server("426 Upgrade Required", body_426);
    let client_426 = CinovaClient::new(Some(&base_426)).unwrap();
    let outcome_426 = check_app_version_uncached(&client_426, &storage_426, 7).await;
    assert_eq!(
        outcome_426,
        UpdateCheckOutcome::Blocked(NEW_YEAR_MSG.to_string())
    );

    // On HTTP 200 with isBlocked=true, 1.4.3 ignores any server `message` and shows built-in text.
    let storage_200 = StorageRepo::open_in_memory().unwrap();
    let body_200 = Box::leak(
        serde_json::json!({
            "minVersion": "1.5.0",
            "minVersionCode": 8,
            "latestVersion": "1.5.0",
            "latestVersionCode": 8,
            "message": NEW_YEAR_MSG,
            "client": {
                "isBlocked": true,
                "minVersionCode": 8
            }
        })
        .to_string()
        .into_boxed_str(),
    );
    let base_200 = spawn_mock_http_server("200 OK", body_200);
    let client_200 = CinovaClient::new(Some(&base_200)).unwrap();
    let outcome_200 = check_app_version_uncached(&client_200, &storage_200, 7).await;
    match outcome_200 {
        UpdateCheckOutcome::Blocked(msg) => {
            assert_eq!(
                msg,
                "CINOVA (Build 7) is no longer supported. Update to v1.5.0 in Chrome to continue using the app."
            );
            assert!(!msg.contains("Happy New Year 2027"));
        }
        other => panic!("Expected Blocked, got {other:?}"),
    }

    // Build 8 (1.5.0) clears a persisted min_version_code=8 block offline.
    let storage_upgraded = StorageRepo::open_in_memory().unwrap();
    persist_update_blocked(&storage_upgraded, NEW_YEAR_MSG, 8);
    let offline_client = CinovaClient::new(Some(&dead_local_url())).unwrap();
    assert_eq!(
        check_app_version_uncached(&offline_client, &storage_upgraded, 8).await,
        UpdateCheckOutcome::Allowed
    );
    assert!(load_persisted_update_gate(&storage_upgraded, 8).is_none());
}
