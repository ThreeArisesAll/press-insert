//! Cross-platform core of ClipboardManager.
//!
//! Contains the `ClipboardManager` struct, lifecycle methods (start/stop),
//! content deduplication, content selection logic, the shared arboard-based
//! monitoring loop, and the cross-platform `read_clipboard_content` dispatcher
//! that delegates to platform-specific fallback readers.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::AppHandle;

use crate::clipboard::content::{
    is_url_text, is_valid_clipboard_size, ClipboardContent, MAX_CLIPBOARD_READ_SIZE, PNG_MAGIC,
};
use crate::clipboard::image;
use crate::clipboard::monitor::MonitorCadence;
use crate::clipboard::persistence;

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
        self.is_running.lock().map(|g| *g).unwrap_or(false)
    }

    /// Start clipboard monitoring.
    pub fn start(&self) -> Result<(), String> {
        let mut running = self
            .is_running
            .lock()
            .map_err(|e| format!("Failed to acquire running lock: {}", e))?;
        if *running {
            return Ok(());
        }
        *running = true;
        drop(running);
        let worker_epoch = self.monitor_epoch.fetch_add(1, Ordering::SeqCst) + 1;

        // Platform-specific monitoring implementation
        self.start_platform_monitoring(worker_epoch)
    }

    /// Stop clipboard monitoring.
    pub fn stop(&self) -> Result<(), String> {
        let mut running = self
            .is_running
            .lock()
            .map_err(|e| format!("Failed to stop clipboard monitoring: {}", e))?;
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
                let content = ClipboardContent::AnimatedGif(gif_data);
                let hash = content.hash_content();
                if let Ok(mut last) = self.last_content_hash.lock() {
                    *last = Some(hash);
                    return;
                }
            }

            if let Some(file_content) = super::macos::read_macos_pasteboard_file_content() {
                let hash = file_content.hash_content();
                if let Ok(mut last) = self.last_content_hash.lock() {
                    *last = Some(hash);
                    return;
                }
            }
        }

        let mut ctx = match arboard::Clipboard::new() {
            Ok(ctx) => ctx,
            Err(_) => return,
        };

        if let Some(content) = Self::read_clipboard_content(&mut ctx) {
            let hash = content.hash_content();
            if let Ok(mut last) = self.last_content_hash.lock() {
                *last = Some(hash);
            }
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
            if !text.trim().is_empty() {
                if is_url_text(&text) {
                    return Some(ClipboardContent::Url(text));
                }
                return Some(ClipboardContent::Text(text));
            }
        }

        image_candidate.map(ClipboardContent::Image)
    }

    // ========================================================================
    // Content Reading
    // ========================================================================

    pub(crate) fn read_clipboard_content(ctx: &mut arboard::Clipboard) -> Option<ClipboardContent> {
        #[cfg(target_os = "windows")]
        if let Some(file_list_content) = super::windows::read_windows_hdrop_file_content() {
            return Some(file_list_content);
        }

        let text_candidate = ctx.get_text().ok();
        if let Some(ref text) = text_candidate {
            if !text.trim().is_empty() {
                if is_url_text(text) {
                    return Some(ClipboardContent::Url(text.clone()));
                }
                return Some(ClipboardContent::Text(text.clone()));
            }
        }

        let arboard_image_candidate = ctx
            .get_image()
            .ok()
            .and_then(|image| image::image_to_png_bytes(&image).ok());

        #[cfg(target_os = "windows")]
        let mut windows_fallback_image_candidate = None;
        #[cfg(target_os = "windows")]
        if arboard_image_candidate.is_none() {
            if let Some(fallback_content) = super::windows::read_windows_image_fallback_content() {
                match fallback_content {
                    ClipboardContent::Image(bytes) => {
                        windows_fallback_image_candidate = Some(bytes);
                    }
                    ClipboardContent::AnimatedGif(bytes) => {
                        return Some(ClipboardContent::AnimatedGif(bytes));
                    }
                    _ => {}
                }
            }
        }

        #[cfg(target_os = "macos")]
        let mut macos_fallback_image_candidate = None;
        #[cfg(target_os = "macos")]
        if arboard_image_candidate.is_none() {
            if let Some(fallback_content) = super::macos::read_macos_image_fallback_content() {
                match fallback_content {
                    ClipboardContent::Image(bytes) => {
                        macos_fallback_image_candidate = Some(bytes);
                    }
                    ClipboardContent::AnimatedGif(bytes) => {
                        return Some(ClipboardContent::AnimatedGif(bytes));
                    }
                    _ => {}
                }
            }
        }

        #[cfg(target_os = "windows")]
        let image_candidate = arboard_image_candidate.or(windows_fallback_image_candidate);
        #[cfg(target_os = "macos")]
        let image_candidate = arboard_image_candidate.or(macos_fallback_image_candidate);
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        let image_candidate = arboard_image_candidate;

        Self::choose_content_from_candidates(text_candidate, image_candidate)
    }

    // ========================================================================
    // Unified Monitoring Loop (non-Windows, non-macOS)
    // ========================================================================

    /// Core monitoring loop shared across platforms without native
    /// change-detection optimizations.
    ///
    /// Encapsulates the common polling logic: loop conditions, clipboard
    /// context creation, content hashing / dedup, persistence, and sleep
    /// interval management.
    #[allow(dead_code)]
    pub(crate) fn run_monitoring_loop(
        app_handle: AppHandle,
        is_running: Arc<Mutex<bool>>,
        last_hash: Arc<Mutex<Option<u64>>>,
        monitor_epoch: Arc<AtomicU64>,
        worker_epoch: u64,
    ) {
        thread::spawn(move || {
            let mut cadence = MonitorCadence::new();

            while is_running.lock().map(|g| *g).unwrap_or(false)
                && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
            {
                // Standard clipboard reading via arboard
                let mut ctx = match arboard::Clipboard::new() {
                    Ok(ctx) => ctx,
                    Err(_) => {
                        thread::sleep(cadence.sleep_after_retryable_error());
                        continue;
                    }
                };

                let mut observed_change = false;
                if let Some(content) = Self::read_clipboard_content(&mut ctx) {
                    let content_hash = content.hash_content();
                    observed_change =
                        Self::save_if_content_changed(&last_hash, content_hash, || {
                            persistence::save_content_static(&app_handle, content)
                        });
                }

                thread::sleep(if observed_change {
                    cadence.sleep_after_activity()
                } else {
                    cadence.sleep_after_idle()
                });
            }
        });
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

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        Self::run_monitoring_loop(
            self.app_handle.clone(),
            self.is_running.clone(),
            self.last_content_hash.clone(),
            self.monitor_epoch.clone(),
            worker_epoch,
        );
        Ok(())
    }
}
