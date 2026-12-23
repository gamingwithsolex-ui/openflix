use crate::client::{ApiError, CinovaClient};
use cinova_storage::StorageRepo;
use serde::{Deserialize, Serialize};

pub const UPDATE_GATE_META_KEY: &str = "app_update_gate_v1";
const DEFAULT_UPDATE_MESSAGE: &str =
    "A newer version of CINOVA is required to continue. Please update via Chrome.";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersionClientStatus {
    #[serde(default)]
    pub is_blocked: bool,
    #[serde(default)]
    pub min_version: Option<String>,
    #[serde(default)]
    pub min_version_code: Option<u32>,
    #[serde(default)]
    pub latest_version: Option<String>,
    #[serde(default)]
    pub latest_version_code: Option<u32>,
}

/// Response format returned by `GET /api/app/version` (`shared/apiHandlers.mjs`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersionResponse {
    #[serde(default)]
    pub min_version: String,
    #[serde(default)]
    pub min_version_code: u32,
    #[serde(default)]
    pub latest_version: String,
    #[serde(default)]
    pub latest_version_code: u32,
    #[serde(default)]
    pub download_url: String,
    #[serde(default)]
    pub apk_url: String,
    #[serde(default)]
    pub client: Option<AppVersionClientStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PersistedUpdateGate {
    pub blocked: bool,
    pub message: String,
    pub min_version_code: u32,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdateCheckOutcome {
    Allowed,
    Blocked(String),
}

pub fn load_persisted_update_gate(
    storage: &StorageRepo,
    installed_version_code: u32,
) -> Option<PersistedUpdateGate> {
    let raw = storage.get_meta(UPDATE_GATE_META_KEY).ok()??;
    let saved = serde_json::from_str::<PersistedUpdateGate>(&raw).ok()?;
    if !saved.blocked {
        let _ = storage.delete_meta(UPDATE_GATE_META_KEY);
        return None;
    }
    // Clear the persisted block automatically once the user installs a version >= required minimum.
    if saved.min_version_code > 0 && installed_version_code >= saved.min_version_code {
        let _ = storage.delete_meta(UPDATE_GATE_META_KEY);
        return None;
    }
    Some(saved)
}

pub fn persist_update_blocked(
    storage: &StorageRepo,
    message: &str,
    min_version_code: u32,
) {
    let clean_msg = if message.trim().is_empty() {
        DEFAULT_UPDATE_MESSAGE.to_string()
    } else {
        message.trim().to_string()
    };
    let state = PersistedUpdateGate {
        blocked: true,
        message: clean_msg,
        min_version_code,
        checked_at_ms: StorageRepo::now_ms(),
    };
    if let Ok(serialized) = serde_json::to_string(&state) {
        let _ = storage.set_meta(UPDATE_GATE_META_KEY, &serialized);
    }
}

pub fn clear_update_blocked(storage: &StorageRepo) {
    let _ = storage.delete_meta(UPDATE_GATE_META_KEY);
}

fn format_blocked_message(res: &AppVersionResponse, installed_version_code: u32) -> String {
    let target = if !res.latest_version.trim().is_empty() {
        res.latest_version.trim()
    } else if !res.min_version.trim().is_empty() {
        res.min_version.trim()
    } else {
        ""
    };
    if !target.is_empty() {
        format!(
            "CINOVA (Build {installed_version_code}) is no longer supported. Update to v{target} in Chrome to continue using the app."
        )
    } else {
        DEFAULT_UPDATE_MESSAGE.to_string()
    }
}

/// Checks `GET /api/app/version` directly, bypassing all HTTP/SQLite response caches.
///
/// - On `426` or `isBlocked == true` / `installed_version_code < minVersionCode`:
///   persists the blocked state and returns `UpdateCheckOutcome::Blocked(msg)`.
/// - On `200` allowed: clears any persisted blocked state and returns `Allowed`.
/// - On network / non-426 errors: returns `Blocked` if already persisted as blocked
///   (so offline restarts cannot bypass a known block), else `Allowed`.
pub async fn check_app_version_uncached(
    client: &CinovaClient,
    storage: &StorageRepo,
    installed_version_code: u32,
) -> UpdateCheckOutcome {
    // Clear stale block immediately if the user already upgraded past the stored minimum.
    let prior_block = load_persisted_update_gate(storage, installed_version_code);

    match client.get_json::<AppVersionResponse>("/api/app/version").await {
        Ok(res) => {
            let min_code = res
                .client
                .as_ref()
                .and_then(|c| c.min_version_code)
                .filter(|c| *c > 0)
                .unwrap_or(res.min_version_code);
            let blocked_by_server = res.client.as_ref().is_some_and(|c| c.is_blocked);
            let blocked_by_code = min_code > 0 && installed_version_code < min_code;
            if blocked_by_server || blocked_by_code {
                let effective_min = if min_code > installed_version_code {
                    min_code
                } else {
                    installed_version_code.saturating_add(1)
                };
                let msg = format_blocked_message(&res, installed_version_code);
                persist_update_blocked(storage, &msg, effective_min);
                UpdateCheckOutcome::Blocked(msg)
            } else {
                clear_update_blocked(storage);
                UpdateCheckOutcome::Allowed
            }
        }
        Err(ApiError::UpdateRequired(msg)) => {
            let clean = if msg.trim().is_empty() {
                DEFAULT_UPDATE_MESSAGE.to_string()
            } else {
                msg
            };
            persist_update_blocked(storage, &clean, installed_version_code.saturating_add(1));
            UpdateCheckOutcome::Blocked(clean)
        }
        Err(_) => {
            if let Some(saved) = prior_block {
                UpdateCheckOutcome::Blocked(saved.message)
            } else {
                UpdateCheckOutcome::Allowed
            }
        }
    }
}
