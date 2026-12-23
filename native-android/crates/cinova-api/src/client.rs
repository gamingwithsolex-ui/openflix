use cinova_core::{API_BASE_URL, APP_USER_AGENT, APP_VERSION_CODE, APP_VERSION_NAME};
use reqwest::header::{COOKIE, HeaderMap, HeaderValue, SET_COOKIE, USER_AGENT};
use reqwest::{Client, Method, Response, StatusCode};
use serde::Serialize;
use serde::de::DeserializeOwned;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ApiError {
    #[error("Network request failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("Server returned {status}: {message}")]
    Http { status: u16, message: String },
    #[error("App update required: {0}")]
    UpdateRequired(String),
    #[error("Invalid JSON response: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Invalid URL: {0}")]
    Url(#[from] url::ParseError),
    #[error("Storage error: {0}")]
    Storage(#[from] cinova_storage::StorageError),
}

pub type ApiResult<T> = Result<T, ApiError>;

#[derive(Clone)]
pub struct CinovaClient {
    http: Client,
    base_url: String,
    session_cookie: Arc<RwLock<Option<String>>>,
}

impl CinovaClient {
    pub fn new(base_url: Option<&str>) -> ApiResult<Self> {
        let mut default_headers = HeaderMap::new();
        default_headers.insert(USER_AGENT, HeaderValue::from_static(APP_USER_AGENT));
        default_headers.insert(
            "X-Cinova-App-Version",
            HeaderValue::from_static(APP_VERSION_NAME),
        );
        default_headers.insert(
            "X-Cinova-Version-Code",
            HeaderValue::from_str(&APP_VERSION_CODE.to_string())
                .unwrap_or_else(|_| HeaderValue::from_static("6")),
        );

        let http = Client::builder()
            .default_headers(default_headers)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(8)
            .build()?;

        Ok(Self {
            http,
            base_url: base_url
                .unwrap_or(API_BASE_URL)
                .trim_end_matches('/')
                .to_string(),
            session_cookie: Arc::new(RwLock::new(None)),
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn set_session_cookie(&self, token: Option<String>) {
        if let Ok(mut guard) = self.session_cookie.write() {
            *guard = token.and_then(|v| {
                let clean = v.trim().to_string();
                if clean.is_empty() { None } else { Some(clean) }
            });
        }
    }

    pub fn get_session_cookie(&self) -> Option<String> {
        self.session_cookie.read().ok().and_then(|g| g.clone())
    }

    pub fn absolute_api_url(&self, path_or_rel: &str) -> String {
        if path_or_rel.starts_with("https://") || path_or_rel.starts_with("http://") {
            return path_or_rel.to_string();
        }
        let clean = path_or_rel.trim_start_matches('/');
        format!("{}/{clean}", self.base_url)
    }

    fn attach_cookie_header(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if let Some(token) = self.get_session_cookie() {
            req.header(COOKIE, format!("cinova_session={token}"))
        } else {
            req
        }
    }

    fn capture_session_cookie(&self, res: &Response) {
        for raw in res.headers().get_all(SET_COOKIE).iter() {
            if let Ok(s) = raw.to_str()
                && let Some(rest) = s.strip_prefix("cinova_session=")
            {
                let token = rest.split(';').next().unwrap_or("").trim();
                if token.is_empty() || s.contains("Max-Age=0") {
                    self.set_session_cookie(None);
                } else {
                    self.set_session_cookie(Some(token.to_string()));
                }
            }
        }
    }

    pub async fn request_json<T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Option<&impl Serialize>,
    ) -> ApiResult<T> {
        let url = self.absolute_api_url(path);
        let mut builder = self.http.request(method, &url);
        builder = self.attach_cookie_header(builder);
        if let Some(payload) = body {
            builder = builder.json(payload);
        }
        let res = builder.send().await?;
        self.capture_session_cookie(&res);
        Self::decode_response(res).await
    }

    pub async fn get_json<T: DeserializeOwned>(&self, path: &str) -> ApiResult<T> {
        let url = self.absolute_api_url(path);
        let builder = self.attach_cookie_header(self.http.get(&url));
        let res = builder.send().await?;
        self.capture_session_cookie(&res);
        Self::decode_response(res).await
    }

    pub async fn get_bytes(&self, full_url: &str) -> ApiResult<Vec<u8>> {
        let res = self.http.get(full_url).send().await?;
        let status = res.status();
        if !status.is_success() {
            return Err(ApiError::Http {
                status: status.as_u16(),
                message: format!("Failed to fetch asset ({status})"),
            });
        }
        Ok(res.bytes().await?.to_vec())
    }

    pub async fn get_raw_bytes(&self, path_or_url: &str) -> ApiResult<Vec<u8>> {
        let url = self.absolute_api_url(path_or_url);
        let res = self.attach_cookie_header(self.http.get(&url)).send().await?;
        let status = res.status();
        if !status.is_success() {
            if status == StatusCode::UPGRADE_REQUIRED {
                return Err(ApiError::UpdateRequired(format!(
                    "App update required (HTTP {})",
                    status.as_u16()
                )));
            }
            return Err(ApiError::Http {
                status: status.as_u16(),
                message: format!("Failed to fetch file ({status})"),
            });
        }
        Ok(res.bytes().await?.to_vec())
    }

    /// Fetches a public HTTPS asset (e.g. Google profile photo) without sending
    /// any CINOVA session cookies, rejecting oversized payloads.
    pub async fn get_public_https_bytes(&self, url: &str, max_bytes: usize) -> ApiResult<Vec<u8>> {
        if !url.starts_with("https://") {
            return Err(ApiError::Http {
                status: 400,
                message: "Only HTTPS URLs are allowed for public assets".into(),
            });
        }
        let res = self.http.get(url).send().await?;
        let status = res.status();
        if !status.is_success() {
            return Err(ApiError::Http {
                status: status.as_u16(),
                message: format!("Failed to fetch public asset ({status})"),
            });
        }
        if let Some(len) = res.content_length()
            && len as usize > max_bytes
        {
            return Err(ApiError::Http {
                status: 413,
                message: "Public asset exceeds size limit".into(),
            });
        }
        let bytes = res.bytes().await?.to_vec();
        if bytes.len() > max_bytes {
            return Err(ApiError::Http {
                status: 413,
                message: "Public asset exceeds size limit".into(),
            });
        }
        Ok(bytes)
    }

    /// Issues an HTTP GET with a bounded `Range` header and returns
    /// `(bytes, total_length_from_content_range, http_status)`.
    pub async fn get_range_bytes(
        &self,
        path_or_url: &str,
        range_header: &str,
    ) -> ApiResult<(Vec<u8>, Option<u64>, u16)> {
        let url = self.absolute_api_url(path_or_url);
        let req = self
            .attach_cookie_header(self.http.get(&url))
            .header(reqwest::header::RANGE, range_header);
        let res = req.send().await?;
        let status = res.status();
        let code = status.as_u16();
        if code == 416 {
            return Ok((Vec::new(), None, code));
        }
        if !status.is_success() {
            if status == StatusCode::UPGRADE_REQUIRED {
                return Err(ApiError::UpdateRequired(format!(
                    "App update required (HTTP {code})"
                )));
            }
            return Err(ApiError::Http {
                status: code,
                message: format!("Stream download returned HTTP {code}"),
            });
        }
        let total = res
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.rsplit('/').next())
            .and_then(|n| n.trim().parse::<u64>().ok())
            .or_else(|| {
                if code == 200 {
                    res.content_length()
                } else {
                    None
                }
            });
        let bytes = res.bytes().await?.to_vec();
        Ok((bytes, total, code))
    }

    pub async fn post_external_json<T: DeserializeOwned, B: Serialize>(
        &self,
        full_url: &str,
        body: &B,
    ) -> ApiResult<T> {
        let res = self.http.post(full_url).json(body).send().await?;
        Self::decode_response(res).await
    }

    async fn decode_response<T: DeserializeOwned>(res: Response) -> ApiResult<T> {
        let status = res.status();
        let text = res.text().await?;
        if status.is_success() {
            return Ok(serde_json::from_str(&text)?);
        }
        let message = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| {
                v.get("error")
                    .and_then(|e| e.get("message").or(Some(e)))
                    .and_then(|m| m.as_str())
                    .map(str::to_string)
            })
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));

        if status == StatusCode::UPGRADE_REQUIRED {
            return Err(ApiError::UpdateRequired(message));
        }
        Err(ApiError::Http {
            status: status.as_u16(),
            message,
        })
    }
}
