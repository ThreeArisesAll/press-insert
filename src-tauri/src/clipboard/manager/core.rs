//! Cross-platform core of ClipboardManager.
//!
//! Contains the `ClipboardManager` struct, lifecycle methods (start/stop),
//! content deduplication, content selection logic, and the cross-platform
//! `read_clipboard_content` dispatcher that delegates to platform-specific
//! fallback readers.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use tauri::AppHandle;

use crate::clipboard::content::{is_url_text, ClipboardContent, CLIPBOARD_TEST_SENTINEL};
use crate::clipboard::image;
use crate::ErrorContext;

// ============================================================================
// Clipboard Manager
// ============================================================================

pub struct ClipboardManager {
    pub(crate) app_handle: AppHandle,
    pub(crate) is_running: Arc<Mutex<bool>>,
    pub(crate) last_content_hash: Arc<Mutex<Option<u64>>>,
    pub(crate) monitor_epoch: Arc<AtomicU64>,
}

impl ClipboardManager {
    /// Create a new clipboard manager.
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            is_running: Arc::new(Mutex::new(false)),
            last_content_hash: Arc::new(Mutex::new(None)),
            monitor_epoch: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Check if monitoring is currently running.
    pub fn is_running(&self) -> bool {
        self.is_running.lock().map_or(false, |g| *g)
    }

    /// Start clipboard monitoring.
    pub fn start(&self) -> Result<(), String> {
        let mut running = self
            .is_running
            .lock()
            .context("Failed to acquire running lock")?;
        if *running {
            return Ok(());
        }
        *running = true;
        drop(running);

        // Sync hash with current clipboard so the first poll cycle does not
        // persist whatever was already on the clipboard into history.
        self.sync_last_hash_with_clipboard();

        let worker_epoch = self.monitor_epoch.fetch_add(1, Ordering::SeqCst) + 1;

        // Platform-specific monitoring implementation
        self.start_platform_monitoring(worker_epoch)
    }

    /// Stop clipboard monitoring.
    pub fn stop(&self) -> Result<(), String> {
        let mut running = self
            .is_running
            .lock()
            .context("Failed to stop clipboard monitoring")?;
        *running = false;
        // Invalidate any in-flight worker to prevent stale worker overlap after quick restart.
        self.monitor_epoch.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }

    // ========================================================================
    // Content Hashing & Dedup
    // ========================================================================

    /// Check whether content has changed before saving.
    ///
    /// Compares `content_hash` against the stored `last_hash`. If different,
    /// runs `save_fn`; on success the hash is updated.
    pub(crate) fn save_if_content_changed<F>(
        last_hash: &Arc<Mutex<Option<u64>>>,
        content_hash: u64,
        save_fn: F,
    ) -> bool
    where
        F: FnOnce() -> Result<(), String>,
    {
        let should_save = match last_hash.lock() {
            Ok(last) => *last != Some(content_hash),
            Err(_) => false,
        };

        if !should_save {
            return false;
        }

        if save_fn().is_ok() {
            if let Ok(mut last) = last_hash.lock() {
                *last = Some(content_hash);
            }
            return true;
        }

        false
    }

    /// Synchronize the last content hash with the current clipboard content.
    ///
    /// Called after clipboard monitoring is paused (e.g., during insert
    /// operations) and before resuming. Prevents the monitoring loop from
    /// re-saving content that was just written to the clipboard — which
    /// would trigger deduplication and replace the original entry in the
    /// clipboard history library.
    pub(crate) fn sync_last_hash_with_clipboard(&self) {
        #[cfg(target_os = "macos")]
        {
            if let Some(gif_data) = super::macos::check_macos_for_gif() {
                let content = ClipboardContent::BinaryFile {
                    data: gif_data,
                    extension: "gif".to_string(),
                };
                self.set_last_hash(content.hash_content());
                return;
            }

            if let Some(file_content) = super::macos::read_macos_pasteboard_file_content() {
                self.set_last_hash(file_content.hash_content());
                return;
            }
        }

        // Fix #1: Windows needs the same GIF pre-check that macOS has above.
        // Without this, a GIF on the clipboard at sync time would not have its
        // hash set, causing the first monitoring cycle to re-save it as a
        // duplicate.
        #[cfg(target_os = "windows")]
        {
            if let Some(gif_data) = super::windows::check_for_gif() {
                let content = ClipboardContent::BinaryFile {
                    data: gif_data,
                    extension: "gif".to_string(),
                };
                self.set_last_hash(content.hash_content());
                return;
            }
        }

        let mut ctx = match arboard::Clipboard::new() {
            Ok(ctx) => ctx,
            Err(_) => return,
        };

        if let Some(content) = Self::read_clipboard_content(&mut ctx) {
            self.set_last_hash(content.hash_content());
        }
    }

    fn set_last_hash(&self, hash: u64) {
        if let Ok(mut last) = self.last_content_hash.lock() {
            *last = Some(hash);
        }
    }

    // ========================================================================
    // Content Selection
    // ========================================================================

    pub(crate) fn choose_content_from_candidates(
        text_candidate: Option<String>,
        image_candidate: Option<Vec<u8>>,
    ) -> Option<ClipboardContent> {
        if let Some(text) = text_candidate {
            if !text.trim().is_empty() && !text.starts_with(CLIPBOARD_TEST_SENTINEL) {
                if is_url_text(&text) {
                    return Some(ClipboardContent::Url(text));
                }
                return Some(ClipboardContent::Text(text));
            }
        }

        image_candidate.map(|data| ClipboardContent::BinaryFile {
            data,
            extension: "png".to_string(),
        })
    }

    // ========================================================================
    // Content Reading
    // ========================================================================

    pub(crate) fn read_clipboard_content(ctx: &mut arboard::Clipboard) -> Option<ClipboardContent> {
        #[cfg(target_os = "windows")]
        if let Some(file_list_content) = super::windows::read_windows_hdrop_file_content() {
            return Some(file_list_content);
        }

        // Text takes priority — early return avoids expensive image read
        if let Some(content) = Self::choose_content_from_candidates(ctx.get_text().ok(), None) {
            return Some(content);
        }

        let arboard_image = ctx
            .get_image()
            .ok()
            .and_then(|img| image::image_to_png_bytes(&img).ok());

        #[cfg(target_os = "windows")]
        if arboard_image.is_none() {
            if let Some(content) = super::windows::read_windows_image_fallback_content()
                .filter(|c| matches!(c, ClipboardContent::BinaryFile { .. }))
            {
                return Some(content);
            }
        }

        #[cfg(target_os = "macos")]
        if arboard_image.is_none() {
            if let Some(content) = super::macos::read_macos_image_fallback_content()
                .filter(|c| matches!(c, ClipboardContent::BinaryFile { .. }))
            {
                return Some(content);
            }
        }

        arboard_image.map(|data| ClipboardContent::BinaryFile {
            data,
            extension: "png".to_string(),
        })
    }

    // ========================================================================
    // Platform-specific Monitoring (dispatch)
    // ========================================================================

    #[cfg(target_os = "windows")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        super::windows::start_platform_monitoring(
            &self.app_handle,
            &self.is_running,
            &self.last_content_hash,
            &self.monitor_epoch,
            worker_epoch,
        )
    }

    #[cfg(target_os = "macos")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        super::macos::start_platform_monitoring(
            &self.app_handle,
            &self.is_running,
            &self.last_content_hash,
            &self.monitor_epoch,
            worker_epoch,
        )
    }
}
