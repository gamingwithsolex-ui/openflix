use cinova_api::CinovaClient;
use cinova_api::image_cache::ImageByteCache;
use lru::LruCache;
use std::num::NonZeroUsize;
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;

#[derive(Clone)]
pub struct DecodedRgba {
    pub width: u32,
    pub height: u32,
    pub pixels: Arc<Vec<u8>>,
}

#[derive(Clone)]
pub struct ImageLoader {
    client: CinovaClient,
    byte_cache: ImageByteCache,
    decoded_cache: Arc<Mutex<LruCache<String, DecodedRgba>>>,
    semaphore: Arc<Semaphore>,
}

impl ImageLoader {
    pub fn new(client: CinovaClient, disk_dir: Option<std::path::PathBuf>) -> Self {
        Self {
            client,
            byte_cache: ImageByteCache::new(140, disk_dir),
            decoded_cache: Arc::new(Mutex::new(LruCache::new(NonZeroUsize::new(96).unwrap()))),
            semaphore: Arc::new(Semaphore::new(6)),
        }
    }

    pub fn get_cached_decoded(&self, tmdb_path: &str, size: &str) -> Option<DecodedRgba> {
        let key = format!("{size}:{tmdb_path}");
        let mut guard = self.decoded_cache.lock().ok()?;
        guard.get(&key).cloned()
    }

    pub fn get_cached_decoded_url(&self, url: &str) -> Option<DecodedRgba> {
        self.get_cached_decoded(url, "__url__")
    }

    pub async fn fetch_and_decode_url(&self, url: &str, max_dim: u32) -> Option<DecodedRgba> {
        if !url.starts_with("https://") {
            return None;
        }
        if let Some(hit) = self.get_cached_decoded_url(url) {
            return Some(hit);
        }
        let _permit = self.semaphore.acquire().await.ok()?;
        if let Some(hit) = self.get_cached_decoded_url(url) {
            return Some(hit);
        }
        let raw_bytes = self
            .client
            .get_public_https_bytes(url, 2 * 1024 * 1024)
            .await
            .ok()?;

        let decoded = tokio::task::spawn_blocking(move || {
            let mut img = image::load_from_memory(&raw_bytes).ok()?;
            if img.width() > max_dim || img.height() > max_dim {
                img = img.thumbnail(max_dim, max_dim);
            }
            let rgba = img.to_rgba8();
            let (width, height) = rgba.dimensions();
            Some(DecodedRgba {
                width,
                height,
                pixels: Arc::new(rgba.into_raw()),
            })
        })
        .await
        .ok()??;

        let key = format!("__url__:{url}");
        if let Ok(mut g) = self.decoded_cache.lock() {
            g.put(key, decoded.clone());
        }
        Some(decoded)
    }

    pub fn clear_memory(&self) {
        if let Ok(mut g) = self.decoded_cache.lock() {
            g.clear();
        }
    }

    pub async fn fetch_and_decode(
        &self,
        tmdb_path: &str,
        size: &str,
        max_dim: u32,
    ) -> Option<DecodedRgba> {
        if let Some(hit) = self.get_cached_decoded(tmdb_path, size) {
            return Some(hit);
        }
        let _permit = self.semaphore.acquire().await.ok()?;
        if let Some(hit) = self.get_cached_decoded(tmdb_path, size) {
            return Some(hit);
        }

        let raw_bytes = self
            .byte_cache
            .fetch_image_bytes(&self.client, tmdb_path, size)
            .await
            .ok()?;

        let decoded = tokio::task::spawn_blocking(move || {
            let mut img = image::load_from_memory(&raw_bytes).ok()?;
            if img.width() > max_dim || img.height() > max_dim {
                img = img.thumbnail(max_dim, max_dim);
            }
            let rgba = img.to_rgba8();
            let (width, height) = rgba.dimensions();
            Some(DecodedRgba {
                width,
                height,
                pixels: Arc::new(rgba.into_raw()),
            })
        })
        .await
        .ok()??;

        let key = format!("{size}:{tmdb_path}");
        if let Ok(mut g) = self.decoded_cache.lock() {
            g.put(key, decoded.clone());
        }
        Some(decoded)
    }
}

pub fn to_slint_image(decoded: &DecodedRgba) -> slint::Image {
    let buffer = slint::SharedPixelBuffer::<slint::Rgba8Pixel>::clone_from_slice(
        &decoded.pixels,
        decoded.width,
        decoded.height,
    );
    slint::Image::from_rgba8(buffer)
}
