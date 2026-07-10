use crate::file_utils::normalize_path_key;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use super::types::MissingImagePolicy;

/// Global mutex to serialize data transfer operations.
static DATA_TRANSFER_LOCK: Mutex<()> = Mutex::new(());

/// Cache for file hashes to avoid repeated disk reads during incremental import.
#[derive(Default)]
pub(super) struct FileHashCache {
    path_to_hash: HashMap<String, Option<String>>,
}

impl FileHashCache {
    /// Get the cached hash for a file path, or compute it if not cached.
    /// Returns `None` if the file cannot be read (cached as negative result).
    pub fn get_or_compute(&mut self, path: &str) -> Option<String> {
        let normalized = normalize_path_key(Path::new(path));
        self.path_to_hash
            .entry(normalized)
            .or_insert_with(|| fs::read(path).ok().map(|bytes| hash_hex(&bytes)))
            .clone()
    }
}

pub(super) fn acquire_data_transfer_lock() -> Result<MutexGuard<'static, ()>, String> {
    DATA_TRANSFER_LOCK
        .lock()
        .map_err(|_| "Data transfer is temporarily unavailable. Please try again.".to_string())
}

pub(super) fn hash_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(super) fn parse_db_tags(tags_json: Option<&str>) -> Vec<String> {
    let parsed = tags_json
        .and_then(|value| serde_json::from_str::<Vec<String>>(value).ok())
        .unwrap_or_default();
    crate::database::normalize_tags(&parsed).tags
}

pub(super) fn normalize_missing_image_policy(
    value: Option<&str>,
) -> Result<MissingImagePolicy, String> {
    let normalized = value.unwrap_or("strict").trim().to_ascii_lowercase();
    if normalized.is_empty() || normalized == "strict" {
        return Ok(MissingImagePolicy::Strict);
    }
    if normalized == "best-effort" || normalized == "best_effort" {
        return Ok(MissingImagePolicy::BestEffort);
    }
    Err(format!(
        "Invalid missing_image_policy '{}'. Supported values: strict, best-effort",
        normalized
    ))
}
