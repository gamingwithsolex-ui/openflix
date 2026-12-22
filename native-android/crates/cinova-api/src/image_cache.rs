use crate::client::{ApiResult, CinovaClient};
use cinova_core::tmdb_image_url;
use lru::LruCache;
use std::num::NonZeroUsize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Memory + optional disk cache for decoded/encoded TMDB artwork tuned for Galaxy S21-class memory budgets.
#[derive(Clone)]
pub struct ImageByteCache {
    mem: Arc<Mutex<LruCache<String, Arc<Vec<u8>>>>>,
    disk_dir: Option<PathBuf>,
}

impl ImageByteCache {
    pub fn new(capacity_items: usize, disk_dir: Option<PathBuf>) -> Self {
        if let Some(ref dir) = disk_dir {
            let _ = std::fs::create_dir_all(dir);
        }
        let cap = NonZeroUsize::new(capacity_items.max(16)).unwrap();
        Self {
            mem: Arc::new(Mutex::new(LruCache::new(cap))),
            disk_dir,
        }
    }

    fn cache_filename(url: &str) -> String {
        let mut hash: u64 = 0xcbf29ce484222325;
        for byte in url.as_bytes() {
            hash ^= u64::from(*byte);
            hash = hash.wrapping_mul(0x100000001b3);
        }
        format!("{hash:016x}.img")
    }

    pub async fn fetch_image_bytes(
        &self,
        client: &CinovaClient,
        tmdb_path_or_url: &str,
        size: &str,
    ) -> ApiResult<Arc<Vec<u8>>> {
        let full_url = tmdb_image_url(Some(tmdb_path_or_url), size).unwrap_or_else(|| {
            tmdb_path_or_url.to_string()
        });

        if let Ok(mut guard) = self.mem.lock()
            && let Some(hit) = guard.get(&full_url)
        {
            return Ok(Arc::clone(hit));
        }

        if let Some(ref dir) = self.disk_dir {
            let disk_path = dir.join(Self::cache_filename(&full_url));
            if let Ok(bytes) = tokio::fs::read(&disk_path).await
                && !bytes.is_empty()
            {
                let arc = Arc::new(bytes);
                if let Ok(mut guard) = self.mem.lock() {
                    guard.put(full_url.clone(), Arc::clone(&arc));
                }
                return Ok(arc);
            }
        }

        let bytes = client.get_bytes(&full_url).await?;
        let arc = Arc::new(bytes);

        if let Some(ref dir) = self.disk_dir {
            let disk_path = dir.join(Self::cache_filename(&full_url));
            let _ = write_bounded_disk_cache(dir, &disk_path, &arc).await;
        }

        if let Ok(mut guard) = self.mem.lock() {
            guard.put(full_url, Arc::clone(&arc));
        }
        Ok(arc)
    }
}

async fn write_bounded_disk_cache(
    _dir: &Path,
    target: &Path,
    bytes: &[u8],
) -> std::io::Result<()> {
    // Reject absurd upstream payloads (>8 MB) before caching on mobile storage
    if bytes.len() > 8 * 1024 * 1024 {
        return Ok(());
    }
    tokio::fs::write(target, bytes).await
}
