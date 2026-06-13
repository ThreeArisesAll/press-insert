//! Shared download infrastructure for local ASR models (Sherpa).
//!
//! Qwen3-ASR model download has been removed. This module retains the
//! generic HTTP download utilities used by sherpa model downloads.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncSeekExt;

/// Download source mirror.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Mirror {
    Huggingface,
    HfMirror,
}

impl Default for Mirror {
    fn default() -> Self {
        Mirror::Huggingface
    }
}

impl Mirror {
    pub fn base_url(self) -> &'static str {
        match self {
            Mirror::Huggingface => "https://huggingface.co",
            Mirror::HfMirror => "https://hf-mirror.com",
        }
    }

    pub fn from_str(s: &str) -> Self {
        match s {
            "hf-mirror" => Mirror::HfMirror,
            _ => Mirror::Huggingface,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Mirror::Huggingface => "huggingface",
            Mirror::HfMirror => "hf-mirror",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub model_id: String,
    pub file: String,
    pub file_index: usize,
    pub file_count: usize,
    pub bytes_downloaded: u64,
    pub bytes_total: u64,
    pub phase: DownloadPhase,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadPhase {
    Started,
    Progress,
    Finished,
    Cancelled,
    Failed,
}

pub(crate) fn build_client() -> Result<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .connect_timeout(std::time::Duration::from_secs(30))
        .use_native_tls()
        .user_agent("aria2/1.36.0")
        .build()
        .context("create reqwest client")
}

pub(crate) fn partial_actual_size(partial_idx_path: &std::path::Path) -> u64 {
    match std::fs::read_to_string(partial_idx_path) {
        Ok(content) => {
            content
                .lines()
                .filter_map(|line| line.parse::<u64>().ok())
                .sum()
        }
        Err(_) => 0,
    }
}

/// Download a single file with Range requests and per-chunk retry.
/// Uses `.partial` temp file + `.partial.idx` for resume.
pub(crate) async fn download_one(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    total_size: u64,
    cancel: Arc<AtomicBool>,
    on_progress: Arc<dyn Fn(u64) + Send + Sync>,
) -> Result<()> {
    let partial = dest.with_extension("partial");
    let idx_path = partial.with_extension("partial.idx");

    let existing = partial_actual_size(&idx_path);
    if existing >= total_size && total_size > 0 {
        // Already fully downloaded
        if std::fs::rename(&partial, dest).is_ok() {
            let _ = std::fs::remove_file(&idx_path);
            on_progress(total_size);
            return Ok(());
        }
    }

    let chunk_size: u64 = 32 * 1024 * 1024;
    let chunks = if total_size == 0 {
        1
    } else {
        (total_size + chunk_size - 1) / chunk_size
    };

    let mut file = tokio::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .read(true)
        .open(&partial)
        .await?;
    file.set_len(total_size).await?;

    let mut downloaded = existing;

    for i in (existing / chunk_size)..chunks {
        if cancel.load(Ordering::Relaxed) {
            anyhow::bail!("cancelled");
        }
        let start = i * chunk_size;
        let end = if i == chunks - 1 && total_size > 0 {
            total_size - 1
        } else {
            start + chunk_size - 1
        };
        let range_header = format!("bytes={start}-{end}");

        let resp = client
            .get(url)
            .header("Range", &range_header)
            .send()
            .await?;
        let status = resp.status();
        if status != reqwest::StatusCode::PARTIAL_CONTENT {
            anyhow::bail!("download chunk {start}-{end}: HTTP {status}");
        }

        let body = resp.bytes().await?;
        file.seek(std::io::SeekFrom::Start(start)).await?;
        tokio::io::AsyncWriteExt::write_all(&mut file, &body).await?;
        downloaded += body.len() as u64;

        // Write partial index
        if let Ok(mut f) = tokio::fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(&idx_path)
            .await
        {
            let _ = tokio::io::AsyncWriteExt::write_all(
                &mut f,
                format!("{}\n", body.len()).as_bytes(),
            )
            .await;
        }
        on_progress(downloaded);
    }

    std::fs::rename(&partial, dest)?;
    let _ = std::fs::remove_file(&idx_path);
    Ok(())
}
