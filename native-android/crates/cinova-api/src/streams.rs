use crate::client::{ApiError, ApiResult, CinovaClient};
use cinova_core::{
    AudioDub, MediaType, ResolvedStreamData, StreamProviderInfo, StreamSource, SubtitleTrack,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamStatusResponse {
    #[serde(default)]
    pub provider: String,
    #[serde(default)]
    pub configured: bool,
    #[serde(default)]
    pub playback_authorized: bool,
    #[serde(default)]
    pub providers: Vec<String>,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStreamResponse {
    #[serde(default)]
    authorized: bool,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    media_type: String,
    #[serde(default)]
    id: i64,
    #[serde(default)]
    subject_id: String,
    #[serde(default)]
    detail_path: String,
    #[serde(default)]
    sources: Vec<RawStreamSource>,
    #[serde(default)]
    subtitles: Vec<RawSubtitleTrack>,
    #[serde(default)]
    dubs: Vec<RawAudioDub>,
    #[serde(default)]
    providers: Vec<RawProviderInfo>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawStreamSource {
    #[serde(default)]
    label: String,
    #[serde(default)]
    url: String,
    #[serde(rename = "type", default)]
    mime_type: String,
    #[serde(default)]
    codec: String,
}

#[derive(Debug, Deserialize)]
struct RawSubtitleTrack {
    #[serde(default)]
    lang: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    src: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAudioDub {
    #[serde(default)]
    subject_id: String,
    #[serde(default)]
    detail_path: String,
    #[serde(default)]
    lan_code: String,
    #[serde(default)]
    label: String,
    #[serde(default)]
    original: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProviderInfo {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    supports_seek: bool,
    #[serde(default)]
    supports_subtitles: bool,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamResolveQuery {
    pub media_type: MediaType,
    pub id: i64,
    pub season: Option<i32>,
    pub episode: Option<i32>,
    pub subject_id: Option<String>,
    pub detail_path: Option<String>,
    pub start_at: Option<u64>,
    pub force_refresh: bool,
}

pub async fn get_streaming_status(client: &CinovaClient) -> ApiResult<StreamStatusResponse> {
    client.get_json("/api/streams/status").await
}

pub async fn resolve_streaming_sources(
    client: &CinovaClient,
    query: &StreamResolveQuery,
) -> ApiResult<ResolvedStreamData> {
    let media_str = match query.media_type {
        MediaType::Tv => "tv",
        _ => "movie",
    };

    let mut path = format!("/api/streams/{media_str}/{}", query.id);
    let mut url = url::Url::parse(&format!("{}{path}", client.base_url()))?;
    {
        let mut pairs = url.query_pairs_mut();
        if query.media_type == MediaType::Tv {
            if let Some(s) = query.season {
                pairs.append_pair("season", &s.to_string());
            }
            if let Some(e) = query.episode {
                pairs.append_pair("episode", &e.to_string());
            }
        }
        if let Some(ref sid) = query.subject_id
            && !sid.trim().is_empty()
        {
            pairs.append_pair("subjectId", sid.trim());
        }
        if let Some(ref dp) = query.detail_path
            && !dp.trim().is_empty()
        {
            pairs.append_pair("detailPath", dp.trim());
        }
        if let Some(sa) = query.start_at
            && sa > 0
        {
            pairs.append_pair("startAt", &sa.to_string());
        }
        if query.force_refresh {
            pairs.append_pair("refresh", "1");
        }
    }

    path = match url.query() {
        Some(q) => format!("{}?{q}", url.path()),
        None => url.path().to_string(),
    };

    let raw: RawStreamResponse = match client.get_json(&path).await {
        Ok(val) => val,
        Err(ApiError::UpdateRequired(msg)) => return Err(ApiError::UpdateRequired(msg)),
        Err(err) => {
            return Ok(ResolvedStreamData {
                authorized: false,
                media_type: media_str.to_string(),
                id: query.id,
                error: Some(err.to_string()),
                ..ResolvedStreamData::default()
            });
        }
    };

    let sources = raw
        .sources
        .into_iter()
        .filter(|s| !s.url.trim().is_empty())
        .map(|s| StreamSource {
            label: if s.label.is_empty() {
                "Auto".to_string()
            } else {
                s.label
            },
            url: client.absolute_api_url(&s.url),
            mime_type: s.mime_type,
            codec: s.codec,
        })
        .collect();

    let subtitles = raw
        .subtitles
        .into_iter()
        .filter(|s| !s.src.trim().is_empty())
        .map(|s| SubtitleTrack {
            lang: s.lang,
            label: if s.label.is_empty() {
                "Subtitles".to_string()
            } else {
                s.label
            },
            url: client.absolute_api_url(&s.src),
        })
        .collect();

    let dubs = raw
        .dubs
        .into_iter()
        .map(|d| AudioDub {
            subject_id: d.subject_id,
            detail_path: d.detail_path,
            lan_code: d.lan_code,
            label: d.label,
            original: d.original,
        })
        .collect();

    let providers = raw
        .providers
        .into_iter()
        .map(|p| StreamProviderInfo {
            id: p.id,
            name: p.name,
            mode: p.mode,
            supports_seek: p.supports_seek,
            supports_subtitles: p.supports_subtitles,
            url: p.url.map(|u| client.absolute_api_url(&u)),
        })
        .collect();

    Ok(ResolvedStreamData {
        authorized: raw.authorized,
        provider: raw.provider,
        media_type: raw.media_type,
        id: raw.id,
        subject_id: raw.subject_id,
        detail_path: raw.detail_path,
        sources,
        subtitles,
        dubs,
        providers,
        reason: raw.reason,
        error: raw.error,
    })
}

/// Downloads a subtitle file (WebVTT) directly to `dest_path`.
pub async fn download_subtitle_to_file(
    client: &CinovaClient,
    url: &str,
    dest_path: &std::path::Path,
) -> ApiResult<()> {
    let bytes = client.get_raw_bytes(url).await?;
    if let Some(parent) = dest_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    tokio::fs::write(dest_path, &bytes)
        .await
        .map_err(|e| ApiError::Http {
            status: 0,
            message: format!("Failed to write subtitle file: {e}"),
        })
}

/// Downloads a direct media stream (including Cloudflare Worker `/api/streams/media`
/// routes capped at 1 MB per open-ended Range request) into `dest_path` using bounded
/// 1 MB HTTP/206 Range chunks. Writes to a `.part` file and renames atomically on completion.
pub async fn download_stream_to_file<F>(
    client: &CinovaClient,
    url: &str,
    dest_path: &std::path::Path,
    mut on_progress: F,
) -> ApiResult<(u64, u64)>
where
    F: FnMut(u64, u64) -> bool,
{
    use tokio::io::AsyncWriteExt;

    if let Some(parent) = dest_path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    let part_path = dest_path.with_extension("mp4.part");
    let _ = tokio::fs::remove_file(&part_path).await;

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| ApiError::Http {
            status: 0,
            message: format!("Failed to create download file: {e}"),
        })?;

    const CHUNK_SIZE: u64 = 1024 * 1024; // 1 MB bounded slice matching Worker limit
    let mut cursor: u64 = 0;
    let mut total: u64 = 0;

    loop {
        let end = if total > 0 {
            (cursor + CHUNK_SIZE - 1).min(total - 1)
        } else {
            cursor + CHUNK_SIZE - 1
        };
        let range_header = format!("bytes={cursor}-{end}");
        let (chunk, content_range_total, status) =
            client.get_range_bytes(url, &range_header).await?;

        if let Some(t) = content_range_total
            && t > 0
        {
            total = t;
        }
        if chunk.is_empty() {
            break;
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| ApiError::Http {
                status: 0,
                message: format!("Failed to write chunk: {e}"),
            })?;
        cursor += chunk.len() as u64;

        let report_total = total.max(cursor);
        if !on_progress(cursor, report_total) {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(ApiError::Http {
                status: 499,
                message: "Download cancelled".to_string(),
            });
        }

        // Non-range 200 full response or reached known end
        if status == 200 || (total > 0 && cursor >= total) {
            if total == 0 {
                total = cursor;
            }
            break;
        }
    }

    file.flush().await.map_err(|e| ApiError::Http {
        status: 0,
        message: format!("Failed to flush download file: {e}"),
    })?;
    drop(file);

    if cursor == 0 {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err(ApiError::Http {
            status: 502,
            message: "Stream returned empty file".to_string(),
        });
    }

    tokio::fs::rename(&part_path, dest_path)
        .await
        .map_err(|e| ApiError::Http {
            status: 0,
            message: format!("Failed to finalize download: {e}"),
        })?;

    Ok((cursor, total.max(cursor)))
}
