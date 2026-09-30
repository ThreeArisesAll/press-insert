//! Cross-platform core of ClipboardManager.
//!
//! Contains the `ClipboardManager` struct, lifecycle methods (start/stop),
//! content deduplication, content selection logic, and the cross-platform
//! `read_clipboard_content` dispatcher that delegates to platform-specific
//! fallback readers.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use tauri::{AppHandle, Manager};

use crate::clipboard::content::{is_url_text, ClipboardContent, CLIPBOARD_TEST_SENTINEL};
use crate::clipboard::image;
use crate::clipboard::persistence;
use crate::ErrorContext;

// ============================================================================
// Clipboard Manager
// ============================================================================

pub struct ClipboardManager {
    pub(crate) app_handle: AppHandle,
    pub(crate) is_running: Arc<Mutex<bool>>,
    pub(crate) last_content_hash: Arc<Mutex<Option<u64>>>,
    pub(crate) monitor_epoch: Arc<AtomicU64>,
    pub(crate) monitor_write_gate: Arc<Mutex<()>>,
}

impl ClipboardManager {
    /// Create a new clipboard manager.
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            is_running: Arc::new(Mutex::new(false)),
            last_content_hash: Arc::new(Mutex::new(None)),
            monitor_epoch: Arc::new(AtomicU64::new(0)),
            monitor_write_gate: Arc::new(Mutex::new(())),
        }
    }

    /// Check if monitoring is currently running.
    pub fn is_running(&self) -> bool {
        self.is_running.lock().is_ok_and(|g| *g)
    }

    /// Start clipboard monitoring.
    pub fn start(&self) -> Result<(), String> {
        let _write_gate = self
            .monitor_write_gate
            .lock()
            .context("Failed to start clipboard monitoring")?;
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
        self.pause_if_running().map(|_| ())
    }

    pub(crate) fn pause_if_running(&self) -> Result<bool, String> {
        stop_monitoring_if_running(
            &self.monitor_write_gate,
            &self.is_running,
            &self.monitor_epoch,
        )
    }

    pub(crate) fn monitor_write_permit<'a>(
        monitor_write_gate: &'a Mutex<()>,
        is_running: &Mutex<bool>,
        monitor_epoch: &AtomicU64,
        worker_epoch: u64,
    ) -> Option<MutexGuard<'a, ()>> {
        let permit = monitor_write_gate.lock().ok()?;
        let running = is_running.lock().ok()?;
        if !*running || monitor_epoch.load(Ordering::SeqCst) != worker_epoch {
            return None;
        }
        drop(running);
        Some(permit)
    }

    // ========================================================================
    // Content Hashing & Dedup
    // ========================================================================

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

    /// Save content if it has changed, or move the existing record to the top
    /// if the hash matches (clipboard changed but content is identical).
    ///
    /// Returns `true` if clipboard activity was observed (saved or moved).
    pub(crate) fn save_or_move_to_top(
        last_hash: &Arc<Mutex<Option<u64>>>,
        app_handle: &AppHandle,
        content: ClipboardContent,
    ) -> bool {
        let Ok(app_data_dir) = app_handle.path().app_data_dir() else {
            return false;
        };
        let hash = content.hash_content();
        let should_save = match last_hash.lock() {
            Ok(guard) => *guard != Some(hash),
            Err(_) => false,
        };

        if should_save {
            if persistence::save_content_static(app_handle, content, &app_data_dir).is_ok() {
                if let Ok(mut last) = last_hash.lock() {
                    *last = Some(hash);
                }
                return true;
            }
            false
        } else {
            persistence::move_content_to_top(app_handle, &content, &app_data_dir).is_ok()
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
            &self.monitor_write_gate,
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
            &self.monitor_write_gate,
            worker_epoch,
        )
    }
}

pub(super) fn stop_monitoring_if_running(
    monitor_write_gate: &Mutex<()>,
    is_running: &Mutex<bool>,
    monitor_epoch: &AtomicU64,
) -> Result<bool, String> {
    let _write_gate = monitor_write_gate
        .lock()
        .context("Failed to stop clipboard monitoring")?;
    let mut running = is_running
        .lock()
        .context("Failed to stop clipboard monitoring")?;
    if !*running {
        return Ok(false);
    }

    *running = false;
    // Invalidate the stopped worker before releasing the write gate so a quick
    // restart cannot overlap with an in-flight persistence operation.
    monitor_epoch.fetch_add(1, Ordering::SeqCst);
    Ok(true)
}
