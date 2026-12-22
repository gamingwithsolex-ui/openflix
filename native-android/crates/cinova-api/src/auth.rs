use crate::client::{ApiResult, CinovaClient};
use cinova_core::{
    DEFAULT_FIREBASE_API_KEY, DEFAULT_FIREBASE_APP_ID, DEFAULT_FIREBASE_AUTH_DOMAIN,
    DEFAULT_FIREBASE_PROJECT_ID, UserProfile,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirebaseConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_project_id")]
    pub project_id: String,
    #[serde(default = "default_api_key")]
    pub api_key: String,
    #[serde(default = "default_auth_domain")]
    pub auth_domain: String,
    #[serde(default = "default_app_id")]
    pub app_id: String,
}

fn default_project_id() -> String {
    DEFAULT_FIREBASE_PROJECT_ID.to_string()
}
fn default_api_key() -> String {
    DEFAULT_FIREBASE_API_KEY.to_string()
}
fn default_auth_domain() -> String {
    DEFAULT_FIREBASE_AUTH_DOMAIN.to_string()
}
fn default_app_id() -> String {
    DEFAULT_FIREBASE_APP_ID.to_string()
}

impl Default for FirebaseConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            project_id: default_project_id(),
            api_key: default_api_key(),
            auth_domain: default_auth_domain(),
            app_id: default_app_id(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthConfigResponse {
    #[serde(default)]
    firebase: Option<FirebaseConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthMeResponse {
    #[serde(default)]
    pub authenticated: bool,
    #[serde(default)]
    pub user: Option<UserProfile>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSuccessResponse {
    #[serde(default)]
    pub ok: bool,
    #[serde(default)]
    pub user: Option<UserProfile>,
    #[serde(default)]
    pub recovery_codes: Vec<String>,
    #[serde(default)]
    pub remaining_recovery_codes: Option<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FirebaseIdentityResponse {
    id_token: String,
}

pub fn map_firebase_error_message(raw: &str) -> String {
    let upper = raw.to_ascii_uppercase();
    if upper.contains("EMAIL_EXISTS") {
        "An account with this email already exists. Try signing in instead.".to_string()
    } else if upper.contains("INVALID_LOGIN_CREDENTIALS")
        || upper.contains("EMAIL_NOT_FOUND")
        || upper.contains("INVALID_PASSWORD")
    {
        "Incorrect email or password.".to_string()
    } else if upper.contains("WEAK_PASSWORD") {
        "Password should be at least 6 characters long.".to_string()
    } else if upper.contains("INVALID_EMAIL") {
        "Enter a valid email address.".to_string()
    } else if upper.contains("TOO_MANY_ATTEMPTS_TRY_LATER") {
        "Too many failed sign-in attempts. Please wait a bit before trying again.".to_string()
    } else if upper.contains("USER_DISABLED") {
        "This account has been disabled.".to_string()
    } else {
        raw.to_string()
    }
}

pub async fn fetch_auth_config(client: &CinovaClient) -> FirebaseConfig {
    match client.get_json::<AuthConfigResponse>("/api/auth/config").await {
        Ok(cfg) => cfg.firebase.unwrap_or_default(),
        Err(_) => FirebaseConfig::default(),
    }
}

pub async fn fetch_auth_me(client: &CinovaClient) -> ApiResult<AuthMeResponse> {
    client.get_json("/api/auth/me").await
}

pub async fn login_legacy(
    client: &CinovaClient,
    identifier: &str,
    password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let body = json!({
        "identifier": identifier.trim(),
        "password": password,
    });
    client
        .request_json(reqwest::Method::POST, "/api/auth/login", Some(&body))
        .await
}

pub async fn register_legacy(
    client: &CinovaClient,
    identifier: &str,
    display_name: &str,
    password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let body = json!({
        "identifier": identifier.trim(),
        "displayName": display_name.trim(),
        "password": password,
    });
    client
        .request_json(reqwest::Method::POST, "/api/auth/register", Some(&body))
        .await
}

pub async fn sign_in_firebase_email(
    client: &CinovaClient,
    firebase: &FirebaseConfig,
    email: &str,
    password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let endpoint = format!(
        "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={}",
        firebase.api_key
    );
    let fb_body = json!({
        "email": email.trim(),
        "password": password,
        "returnSecureToken": true,
    });
    let res: FirebaseIdentityResponse = client
        .post_external_json(&endpoint, &fb_body)
        .await
        .map_err(|e| match e {
            crate::ApiError::Http { status, message } => crate::ApiError::Http {
                status,
                message: map_firebase_error_message(&message),
            },
            other => other,
        })?;

    let exchange = json!({
        "idToken": res.id_token,
        "displayName": "",
    });
    client
        .request_json(reqwest::Method::POST, "/api/auth/firebase", Some(&exchange))
        .await
}

pub async fn register_firebase_email(
    client: &CinovaClient,
    firebase: &FirebaseConfig,
    email: &str,
    display_name: &str,
    password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let signup_url = format!(
        "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key={}",
        firebase.api_key
    );
    let signup_body = json!({
        "email": email.trim(),
        "password": password,
        "returnSecureToken": true,
    });
    let res: FirebaseIdentityResponse = client
        .post_external_json(&signup_url, &signup_body)
        .await
        .map_err(|e| match e {
            crate::ApiError::Http { status, message } => crate::ApiError::Http {
                status,
                message: map_firebase_error_message(&message),
            },
            other => other,
        })?;

    if !display_name.trim().is_empty() {
        let update_url = format!(
            "https://identitytoolkit.googleapis.com/v1/accounts:update?key={}",
            firebase.api_key
        );
        let _: Result<serde_json::Value, _> = client
            .post_external_json(
                &update_url,
                &json!({
                    "idToken": res.id_token,
                    "displayName": display_name.trim(),
                    "returnSecureToken": false,
                }),
            )
            .await;
    }

    let verify_url = format!(
        "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key={}",
        firebase.api_key
    );
    let _: Result<serde_json::Value, _> = client
        .post_external_json(
            &verify_url,
            &json!({
                "requestType": "VERIFY_EMAIL",
                "idToken": res.id_token,
            }),
        )
        .await;

    let exchange = json!({
        "idToken": res.id_token,
        "displayName": display_name.trim(),
    });
    client
        .request_json(reqwest::Method::POST, "/api/auth/firebase", Some(&exchange))
        .await
}

pub async fn send_firebase_password_reset(
    client: &CinovaClient,
    firebase: &FirebaseConfig,
    email: &str,
) -> ApiResult<()> {
    let url = format!(
        "https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key={}",
        firebase.api_key
    );
    let _: serde_json::Value = client
        .post_external_json(
            &url,
            &json!({
                "requestType": "PASSWORD_RESET",
                "email": email.trim(),
            }),
        )
        .await
        .map_err(|e| match e {
            crate::ApiError::Http { status, message } => crate::ApiError::Http {
                status,
                message: map_firebase_error_message(&message),
            },
            other => other,
        })?;
    Ok(())
}

pub async fn redeem_app_ticket(
    client: &CinovaClient,
    ticket: &str,
) -> ApiResult<AuthSuccessResponse> {
    let body = json!({ "ticket": ticket.trim() });
    client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/app-ticket/redeem",
            Some(&body),
        )
        .await
}

pub async fn reset_password_with_recovery(
    client: &CinovaClient,
    identifier: &str,
    recovery_code: &str,
    new_password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let body = json!({
        "identifier": identifier.trim(),
        "recoveryCode": recovery_code.trim(),
        "newPassword": new_password,
    });
    client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/recovery/reset",
            Some(&body),
        )
        .await
}

pub async fn regenerate_recovery_codes(
    client: &CinovaClient,
    current_password: &str,
) -> ApiResult<AuthSuccessResponse> {
    let body = json!({
        "currentPassword": current_password,
        "idToken": "",
    });
    client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/recovery-codes/regenerate",
            Some(&body),
        )
        .await
}

pub async fn change_account_password(
    client: &CinovaClient,
    current_password: &str,
    new_password: &str,
) -> ApiResult<serde_json::Value> {
    let body = json!({
        "currentPassword": current_password,
        "newPassword": new_password,
    });
    client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/password/change",
            Some(&body),
        )
        .await
}

pub async fn revoke_other_sessions(client: &CinovaClient) -> ApiResult<serde_json::Value> {
    client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/sessions/revoke",
            None::<&serde_json::Value>,
        )
        .await
}

pub async fn logout(client: &CinovaClient) -> ApiResult<()> {
    let _: serde_json::Value = client
        .request_json(
            reqwest::Method::POST,
            "/api/auth/logout",
            None::<&serde_json::Value>,
        )
        .await?;
    client.set_session_cookie(None);
    Ok(())
}
