//! ClipboardManager -- the central orchestrator for clipboard monitoring.
//!
//! Provides start/stop lifecycle management, cross-platform clipboard
//! content reading, and platform-specific monitoring loop implementations
//! (Windows uses GetClipboardSequenceNumber + GIF detection; macOS and
//! Linux use a generic arboard polling loop).

// use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
// use std::time::Duration;

use tauri::AppHandle;

#[cfg(target_os = "windows")]
use crate::clipboard::content::{self, is_webp_signature};
use crate::clipboard::content::{
    has_gif_signature, is_url_text, is_valid_clipboard_size, ClipboardContent,
    MAX_CLIPBOARD_READ_SIZE, PNG_MAGIC,
};
use crate::clipboard::image;
use crate::clipboard::monitor::MonitorCadence;
use crate::clipboard::persistence;
use crate::file_utils;

// ============================================================================
// Clipboard Manager
// ============================================================================

pub struct ClipboardManager {
    app_handle: AppHandle,
    is_running: Arc<Mutex<bool>>,
    last_content_hash: Arc<Mutex<Option<u64>>>,
    monitor_epoch: Arc<AtomicU64>,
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
            if let Some(gif_data) = Self::check_macos_for_gif() {
                let content = ClipboardContent::AnimatedGif(gif_data);
                let hash = content.hash_content();
                if let Ok(mut last) = self.last_content_hash.lock() {
                    *last = Some(hash);
                    return;
                }
            }

            if let Some(file_content) = Self::read_macos_pasteboard_file_content() {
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

    fn read_clipboard_content(ctx: &mut arboard::Clipboard) -> Option<ClipboardContent> {
        #[cfg(target_os = "windows")]
        if let Some(file_list_content) = Self::read_windows_hdrop_file_content() {
            return Some(file_list_content);
        }

        let text_candidate = ctx.get_text().ok();
        if text_candidate
            .as_ref()
            .is_some_and(|t| !t.trim().is_empty())
        {
            let text = text_candidate.unwrap();
            if is_url_text(&text) {
                return Some(ClipboardContent::Url(text));
            }
            return Some(ClipboardContent::Text(text));
        }

        let arboard_image_candidate = ctx
            .get_image()
            .ok()
            .and_then(|image| image::image_to_png_bytes(&image).ok());

        #[cfg(target_os = "windows")]
        let mut windows_fallback_image_candidate = None;
        #[cfg(target_os = "windows")]
        if arboard_image_candidate.is_none() {
            if let Some(fallback_content) = Self::read_windows_image_fallback_content() {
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
            if let Some(fallback_content) = Self::read_macos_image_fallback_content() {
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
    // Unified Monitoring Loop (non-Windows)
    // ========================================================================

    /// Core monitoring loop shared across macOS / other platforms.
    ///
    /// Encapsulates the common polling logic: loop conditions, clipboard
    /// context creation, content hashing / dedup, persistence, and sleep
    /// interval management.
    #[allow(dead_code)]
    fn run_monitoring_loop(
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
    // Platform-specific Monitoring
    // ========================================================================

    /// Platform-specific monitoring implementation on Windows.
    ///
    /// Uses Windows clipboard sequence number to avoid unnecessary reads,
    /// checks for GIF data before arboard (which decodes images), and falls
    /// back to the standard arboard reading path.
    #[cfg(target_os = "windows")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        let app_handle = self.app_handle.clone();
        let is_running = self.is_running.clone();
        let last_hash = self.last_content_hash.clone();
        let monitor_epoch = self.monitor_epoch.clone();

        thread::spawn(move || {
            let mut last_sequence_number = None;
            let mut cadence = MonitorCadence::new();

            while is_running.lock().map(|g| *g).unwrap_or(false)
                && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
            {
                // Windows sequence number optimization: skip if clipboard unchanged
                if let Some(current_sequence_number) = Self::windows_clipboard_sequence_number() {
                    if last_sequence_number == Some(current_sequence_number) {
                        thread::sleep(cadence.sleep_after_idle());
                        continue;
                    }
                    last_sequence_number = Some(current_sequence_number);
                }

                // Check for GIF before arboard (which decodes images)
                let mut observed_change = false;
                if let Some(gif_data) = Self::check_for_gif() {
                    let content = ClipboardContent::AnimatedGif(gif_data);
                    let content_hash = content.hash_content();
                    observed_change =
                        Self::save_if_content_changed(&last_hash, content_hash, || {
                            persistence::save_content_static(&app_handle, content)
                        });
                } else {
                    // Standard clipboard reading via arboard
                    let mut ctx = match arboard::Clipboard::new() {
                        Ok(ctx) => ctx,
                        Err(_) => {
                            thread::sleep(cadence.sleep_after_retryable_error());
                            continue;
                        }
                    };

                    if let Some(content) = Self::read_clipboard_content(&mut ctx) {
                        let content_hash = content.hash_content();
                        observed_change =
                            Self::save_if_content_changed(&last_hash, content_hash, || {
                                persistence::save_content_static(&app_handle, content)
                            });
                    }
                }

                thread::sleep(if observed_change {
                    cadence.sleep_after_activity()
                } else {
                    cadence.sleep_after_idle()
                });
            }
        });

        Ok(())
    }

    #[cfg(target_os = "windows")]
    fn windows_clipboard_sequence_number() -> Option<u32> {
        use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;

        let sequence_number = unsafe { GetClipboardSequenceNumber() };
        if sequence_number == 0 {
            None
        } else {
            Some(sequence_number)
        }
    }

    /// Check if clipboard contains GIF data (Windows only).
    #[cfg(target_os = "windows")]
    fn check_for_gif() -> Option<Vec<u8>> {
        use clipboard_win::{raw, Clipboard};

        let _clipboard_guard = Clipboard::new_attempts(3).ok()?;

        for format_name in ["GIF", "image/gif", "image/x-gif", "gif"] {
            let Some(format) = raw::register_format(format_name) else {
                continue;
            };
            let format_code = format.get();
            if !raw::is_format_avail(format_code) {
                continue;
            }

            let mut bytes = Vec::new();
            if raw::get_vec(format_code, &mut bytes).is_err() {
                continue;
            }
            if !is_valid_clipboard_size(&bytes) || !has_gif_signature(&bytes) {
                continue;
            }

            return Some(bytes);
        }

        None
    }

    #[cfg(target_os = "macos")]
    #[allow(unused_imports)]
    fn get_macos_pasteboard_change_count() -> i64 {
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::id;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            msg_send![pasteboard, changeCount]
        }
    }

    #[cfg(target_os = "macos")]
    #[allow(unused_imports)]
    fn read_macos_pasteboard_file_content() -> Option<ClipboardContent> {
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSArray;
        use objc::{class, msg_send, sel, sel_impl};
        use std::path::Path;

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];

            // Check for file URLs on the pasteboard
            let nsurl_class: id = msg_send![class!(NSURL), class];
            let classes: id = msg_send![class!(NSArray), arrayWithObject: nsurl_class];
            let options: id = msg_send![class!(NSDictionary), dictionary];
            let urls: id = msg_send![pasteboard, readObjectsForClasses: classes options: options];

            if urls == nil {
                return None;
            }

            let count: usize = msg_send![urls, count];
            if count == 0 {
                return None;
            }

            let first_url: id = msg_send![urls, objectAtIndex: 0u64];
            if first_url == nil {
                return None;
            }

            // Get file path from NSURL
            let path_str: id = msg_send![first_url, path];
            if path_str == nil {
                return None;
            }

            let utf8: *const std::os::raw::c_char = msg_send![path_str, UTF8String];
            if utf8.is_null() {
                return None;
            }

            let path = std::ffi::CStr::from_ptr(utf8).to_string_lossy().to_string();
            let file_path = Path::new(&path);

            let bytes = match std::fs::read(file_path) {
                Ok(b) => b,
                Err(_) => return None,
            };

            if !is_valid_clipboard_size(&bytes) {
                return None;
            }

            let ext = file_utils::get_extension_lowercase(file_path).unwrap_or_default();

            // Preserve animated GIF
            if ext == "gif" && has_gif_signature(&bytes) {
                return Some(ClipboardContent::AnimatedGif(bytes));
            }

            // Image files
            if file_utils::is_supported_image_extension(Some(&ext)) {
                if bytes.starts_with(PNG_MAGIC) {
                    return Some(ClipboardContent::Image(bytes));
                }
                // Try to decode and convert to PNG
                if let Ok(image_data) = ::image::load_from_memory(&bytes) {
                    if let Ok(png_bytes) = image::dynamic_image_to_png_bytes(&image_data) {
                        return Some(ClipboardContent::Image(png_bytes));
                    }
                }
                return None;
            }

            // Video files
            if file_utils::is_supported_video_extension(Some(&ext)) {
                return Some(ClipboardContent::VideoFile {
                    data: bytes,
                    extension: ext,
                });
            }

            // Audio files
            if file_utils::is_supported_audio_extension(Some(&ext)) {
                return Some(ClipboardContent::AudioFile {
                    data: bytes,
                    extension: ext,
                });
            }

            None
        }
    }

    #[cfg(target_os = "macos")]
    fn read_macos_image_fallback_content() -> Option<ClipboardContent> {
        Self::read_macos_tiff_clipboard_content().or_else(Self::read_macos_png_clipboard_content)
    }

    #[cfg(target_os = "macos")]
    fn read_macos_tiff_clipboard_content() -> Option<ClipboardContent> {
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            if pasteboard == nil {
                return None;
            }

            let type_str = NSString::alloc(nil).init_str("public.tiff");
            let data: id = msg_send![pasteboard, dataForType: type_str];
            if data == nil {
                return None;
            }

            let length: usize = msg_send![data, length];
            if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
                return None;
            }

            let bytes_ptr: *const u8 = msg_send![data, bytes];
            if bytes_ptr.is_null() {
                return None;
            }

            let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
            let decoded = ::image::load_from_memory_with_format(&bytes, ::image::ImageFormat::Tiff)
                .or_else(|_| ::image::load_from_memory(&bytes))
                .ok()?;
            let png_bytes = image::dynamic_image_to_png_bytes(&decoded).ok()?;
            Some(ClipboardContent::Image(png_bytes))
        }
    }

    #[cfg(target_os = "macos")]
    fn read_macos_png_clipboard_content() -> Option<ClipboardContent> {
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            if pasteboard == nil {
                return None;
            }

            let type_str = NSString::alloc(nil).init_str("public.png");
            let data: id = msg_send![pasteboard, dataForType: type_str];
            if data == nil {
                return None;
            }

            let length: usize = msg_send![data, length];
            if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
                return None;
            }

            let bytes_ptr: *const u8 = msg_send![data, bytes];
            if bytes_ptr.is_null() {
                return None;
            }

            let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
            if bytes.starts_with(PNG_MAGIC) {
                return Some(ClipboardContent::Image(bytes));
            }

            let decoded = ::image::load_from_memory(&bytes).ok()?;
            let png_bytes = image::dynamic_image_to_png_bytes(&decoded).ok()?;
            Some(ClipboardContent::Image(png_bytes))
        }
    }

    #[cfg(target_os = "macos")]
    fn check_macos_for_gif() -> Option<Vec<u8>> {
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            if pasteboard == nil {
                return None;
            }

            for type_name in &["com.compuserve.gif", "public.gif", "image/gif"] {
                let type_str = NSString::alloc(nil).init_str(type_name);
                let data: id = msg_send![pasteboard, dataForType: type_str];
                if data == nil {
                    continue;
                }

                let length: usize = msg_send![data, length];
                if length == 0 || length > MAX_CLIPBOARD_READ_SIZE {
                    continue;
                }

                let bytes_ptr: *const u8 = msg_send![data, bytes];
                if bytes_ptr.is_null() {
                    continue;
                }

                let bytes = std::slice::from_raw_parts(bytes_ptr, length).to_vec();
                if !has_gif_signature(&bytes) {
                    continue;
                }

                return Some(bytes);
            }

            None
        }
    }

    #[cfg(target_os = "macos")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        let app_handle = self.app_handle.clone();
        let is_running = self.is_running.clone();
        let last_hash = self.last_content_hash.clone();
        let monitor_epoch = self.monitor_epoch.clone();

        thread::spawn(move || {
            let mut last_change_count: i64 = -1;
            let mut cadence = MonitorCadence::new();

            while *is_running.lock().unwrap_or_else(|e| e.into_inner())
                && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
            {
                // macOS changeCount optimization: skip if pasteboard unchanged
                let change_count = Self::get_macos_pasteboard_change_count();
                if last_change_count >= 0 && change_count == last_change_count {
                    thread::sleep(cadence.sleep_after_idle());
                    continue;
                }
                last_change_count = change_count;

                let mut observed_change = false;

                // Check for GIF before arboard (which decodes images)
                if let Some(gif_data) = Self::check_macos_for_gif() {
                    let content = ClipboardContent::AnimatedGif(gif_data);
                    let content_hash = content.hash_content();
                    observed_change =
                        Self::save_if_content_changed(&last_hash, content_hash, || {
                            persistence::save_content_static(&app_handle, content)
                        });
                }

                // Try file content from pasteboard (media files)
                if !observed_change {
                    if let Some(file_content) = Self::read_macos_pasteboard_file_content() {
                        let content_hash = file_content.hash_content();
                        observed_change =
                            Self::save_if_content_changed(&last_hash, content_hash, || {
                                persistence::save_content_static(&app_handle, file_content)
                            });
                    }
                }

                // Fall back to arboard for text and simple images
                if !observed_change {
                    let mut ctx = match arboard::Clipboard::new() {
                        Ok(ctx) => ctx,
                        Err(_) => {
                            thread::sleep(cadence.sleep_after_retryable_error());
                            continue;
                        }
                    };

                    if let Some(content) = Self::read_clipboard_content(&mut ctx) {
                        let content_hash = content.hash_content();
                        observed_change =
                            Self::save_if_content_changed(&last_hash, content_hash, || {
                                persistence::save_content_static(&app_handle, content)
                            });
                    }
                }

                thread::sleep(if observed_change {
                    cadence.sleep_after_activity()
                } else {
                    cadence.sleep_after_idle()
                });
            }
        });

        Ok(())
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

    // ========================================================================
    // Windows: Image Fallback Reading
    // ========================================================================

    #[cfg(target_os = "windows")]
    fn read_windows_image_fallback_content() -> Option<ClipboardContent> {
        use clipboard_win::Clipboard;

        let _clipboard_guard = Clipboard::new_attempts(3).ok()?;

        Self::read_windows_png_clipboard_content()
            .or_else(Self::read_windows_webp_clipboard_content)
            .or_else(Self::read_windows_dib_clipboard_content)
            .or_else(Self::read_windows_bitmap_clipboard_content)
    }

    #[cfg(target_os = "windows")]
    fn read_windows_png_clipboard_content() -> Option<ClipboardContent> {
        use clipboard_win::raw;

        let format = raw::register_format("PNG")?;
        let format_code = format.get();
        if !raw::is_format_avail(format_code) {
            return None;
        }

        let mut bytes = Vec::new();
        raw::get_vec(format_code, &mut bytes).ok()?;
        if !is_valid_clipboard_size(&bytes) {
            return None;
        }

        if bytes.starts_with(PNG_MAGIC) {
            return Some(ClipboardContent::Image(bytes));
        }

        let image = ::image::load_from_memory(&bytes).ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
        Some(ClipboardContent::Image(png_bytes))
    }

    #[cfg(target_os = "windows")]
    fn read_windows_webp_clipboard_content() -> Option<ClipboardContent> {
        use clipboard_win::raw;

        for format_name in ["WebP", "WEBP", "webp", "image/webp"] {
            let Some(format) = raw::register_format(format_name) else {
                continue;
            };
            let format_code = format.get();
            if !raw::is_format_avail(format_code) {
                continue;
            }

            let mut bytes = Vec::new();
            if raw::get_vec(format_code, &mut bytes).is_err() {
                continue;
            }
            if bytes.is_empty()
                || bytes.len() > MAX_CLIPBOARD_READ_SIZE
                || !is_webp_signature(&bytes)
            {
                continue;
            }

            let image = ::image::load_from_memory_with_format(&bytes, ::image::ImageFormat::WebP)
                .or_else(|_| ::image::load_from_memory(&bytes))
                .ok()?;
            let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
            return Some(ClipboardContent::Image(png_bytes));
        }

        None
    }

    #[cfg(target_os = "windows")]
    fn read_windows_dib_clipboard_content() -> Option<ClipboardContent> {
        use clipboard_win::{formats, raw};

        let dib_format = if raw::is_format_avail(formats::CF_DIBV5) {
            formats::CF_DIBV5
        } else if raw::is_format_avail(formats::CF_DIB) {
            formats::CF_DIB
        } else {
            return None;
        };

        let mut dib_bytes = Vec::new();
        raw::get_vec(dib_format, &mut dib_bytes).ok()?;
        if dib_bytes.is_empty() || dib_bytes.len() > MAX_CLIPBOARD_READ_SIZE {
            return None;
        }
        let bmp_bytes = Self::wrap_dib_with_bitmap_file_header(&dib_bytes)?;
        let image =
            ::image::load_from_memory_with_format(&bmp_bytes, ::image::ImageFormat::Bmp).ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
        Some(ClipboardContent::Image(png_bytes))
    }

    #[cfg(target_os = "windows")]
    fn read_windows_bitmap_clipboard_content() -> Option<ClipboardContent> {
        use clipboard_win::{formats, raw};

        if !raw::is_format_avail(formats::CF_BITMAP) {
            return None;
        }

        let mut bmp_bytes = Vec::new();
        raw::get_bitmap(&mut bmp_bytes).ok()?;
        if bmp_bytes.is_empty() || bmp_bytes.len() > MAX_CLIPBOARD_READ_SIZE {
            return None;
        }
        let image =
            ::image::load_from_memory_with_format(&bmp_bytes, ::image::ImageFormat::Bmp).ok()?;
        let png_bytes = image::dynamic_image_to_png_bytes(&image).ok()?;
        Some(ClipboardContent::Image(png_bytes))
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn wrap_dib_with_bitmap_file_header(dib_bytes: &[u8]) -> Option<Vec<u8>> {
        if dib_bytes.len() < 40 {
            return None;
        }

        let header_size = u32::from_le_bytes(dib_bytes.get(0..4)?.try_into().ok()?);
        if header_size < 40 || header_size as usize > dib_bytes.len() {
            return None;
        }

        let bit_count = u16::from_le_bytes(dib_bytes.get(14..16)?.try_into().ok()?);
        let clr_used = u32::from_le_bytes(dib_bytes.get(32..36)?.try_into().ok()?);
        let palette_entries = if clr_used > 0 {
            clr_used
        } else if bit_count <= 8 {
            1u32 << bit_count
        } else {
            0
        };
        let palette_bytes = palette_entries.saturating_mul(4);

        let mut pixel_offset = 14u32
            .saturating_add(header_size)
            .saturating_add(palette_bytes);
        let max_offset = 14u32.saturating_add(dib_bytes.len() as u32);
        if pixel_offset > max_offset {
            pixel_offset = 14u32.saturating_add(header_size);
        }

        let file_size = 14u32.saturating_add(dib_bytes.len() as u32);

        let mut bmp_bytes = Vec::with_capacity(file_size as usize);
        bmp_bytes.extend_from_slice(b"BM");
        bmp_bytes.extend_from_slice(&file_size.to_le_bytes());
        bmp_bytes.extend_from_slice(&0u16.to_le_bytes());
        bmp_bytes.extend_from_slice(&0u16.to_le_bytes());
        bmp_bytes.extend_from_slice(&pixel_offset.to_le_bytes());
        bmp_bytes.extend_from_slice(dib_bytes);

        Some(bmp_bytes)
    }

    // ========================================================================
    // Windows: HDROP File Reading
    // ========================================================================

    #[cfg(target_os = "windows")]
    fn read_windows_hdrop_file_content() -> Option<ClipboardContent> {
        use clipboard_win::{formats, raw, Clipboard};
        use std::path::Path;

        let _clipboard_guard = Clipboard::new_attempts(3).ok()?;
        if !raw::is_format_avail(formats::CF_HDROP) {
            return None;
        }

        let mut files = Vec::<String>::new();
        raw::get_file_list(&mut files).ok()?;

        for raw_file in files {
            let file = raw_file.trim();
            if file.is_empty() {
                continue;
            }

            let path = Path::new(file);

            if Self::is_supported_image_file(path) {
                if let Some(bytes) = content::try_read_file(path) {
                    let extension = file_utils::get_extension_lowercase(path).unwrap_or_default();

                    if extension == "gif" && has_gif_signature(&bytes) {
                        return Some(ClipboardContent::AnimatedGif(bytes));
                    }

                    if bytes.starts_with(PNG_MAGIC) {
                        return Some(ClipboardContent::Image(bytes));
                    }

                    if let Ok(image_data) = ::image::load_from_memory(&bytes) {
                        if let Ok(png_bytes) = image::dynamic_image_to_png_bytes(&image_data) {
                            return Some(ClipboardContent::Image(png_bytes));
                        }
                    }
                }
            }

            if Self::is_supported_video_file(path) {
                if let Some(bytes) = content::try_read_file(path) {
                    return Some(ClipboardContent::VideoFile {
                        data: bytes,
                        extension: file_utils::normalize_video_extension_from_path(path),
                    });
                }
            }

            if Self::is_supported_audio_file(path) {
                if let Some(bytes) = content::try_read_file(path) {
                    return Some(ClipboardContent::AudioFile {
                        data: bytes,
                        extension: file_utils::normalize_audio_extension_from_path(path),
                    });
                }
            }
        }

        None
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn is_supported_image_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_image_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn is_supported_video_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_video_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }

    #[cfg(target_os = "windows")]
    pub(crate) fn is_supported_audio_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_audio_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }
}

#[cfg(test)]
mod tests {
    //! Unit tests for the platform-agnostic core of `ClipboardManager`.
    //!
    //! These cover the content hashing / dedup decision (`save_if_content_changed`)
    //! and the content selection logic (`choose_content_from_candidates`) — both
    //! `pub(crate)` and exercised by every monitoring path on every platform.
    //!
    //! Platform-specific paths (Windows `GetClipboardSequenceNumber`, macOS
    //! `NSPasteboard` Objective-C calls) are covered by the integration test
    //! in `tests/clipboard_monitoring.rs` since they require a live OS clipboard.

    use super::*;
    use std::sync::Arc;

    // -----------------------------------------------------------------------
    // save_if_content_changed
    // -----------------------------------------------------------------------

    #[test]
    fn save_if_content_changed_saves_on_first_call() {
        let last_hash = Arc::new(Mutex::new(None));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, || Ok(()));
        assert!(saved);
        assert_eq!(*last_hash.lock().unwrap(), Some(42));
    }

    #[test]
    fn save_if_content_changed_skips_duplicate_hash() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let save_count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let save_count_clone = save_count.clone();
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, move || {
            save_count_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        });
        assert!(!saved);
        assert_eq!(save_count.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[test]
    fn save_if_content_changed_saves_when_hash_differs() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 99, || Ok(()));
        assert!(saved);
        assert_eq!(*last_hash.lock().unwrap(), Some(99));
    }

    #[test]
    fn save_if_content_changed_does_not_update_hash_on_save_failure() {
        let last_hash = Arc::new(Mutex::new(Some(42)));
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            Err("disk full".to_string())
        });
        assert!(!saved);
        // Hash must remain 42 so the next attempt re-tries
        assert_eq!(*last_hash.lock().unwrap(), Some(42));
    }

    #[test]
    fn save_if_content_changed_returns_false_when_lock_is_poisoned() {
        // A poisoned mutex returns `Err(PoisonError)` from `lock()`. The
        // implementation must treat that as "skip save" — no panic, no save.
        let last_hash = Arc::new(Mutex::new(None::<u64>));
        let last_hash_for_panic = last_hash.clone();
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            let _guard = last_hash_for_panic.lock().unwrap();
            panic!("intentional panic while holding lock");
        }));
        // The mutex is now poisoned. The next call must still succeed
        // (not panic) and skip the save.
        let saved = ClipboardManager::save_if_content_changed(&last_hash, 42, || Ok(()));
        assert!(!saved);
    }

    // -----------------------------------------------------------------------
    // choose_content_from_candidates
    // -----------------------------------------------------------------------

    #[test]
    fn choose_content_prefers_text_over_image() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("hello".to_string()),
            Some(vec![0x89, 0x50, 0x4E, 0x47]),
        );
        assert!(matches!(result, Some(ClipboardContent::Text(t)) if t == "hello"));
    }

    #[test]
    fn choose_content_classifies_url_text_as_url() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("https://example.com".to_string()),
            None,
        );
        assert!(matches!(result, Some(ClipboardContent::Url(_))));
    }

    #[test]
    fn choose_content_skips_whitespace_only_text() {
        let result = ClipboardManager::choose_content_from_candidates(
            Some("   \n\t  ".to_string()),
            Some(vec![1, 2, 3]),
        );
        // Whitespace-only text should NOT be preferred over an available image
        assert!(matches!(result, Some(ClipboardContent::Image(_))));
    }

    #[test]
    fn choose_content_returns_image_when_no_text() {
        let result = ClipboardManager::choose_content_from_candidates(
            None,
            Some(vec![0x89, 0x50, 0x4E, 0x47]),
        );
        assert!(matches!(result, Some(ClipboardContent::Image(_))));
    }

    #[test]
    fn choose_content_returns_none_when_both_empty() {
        let result = ClipboardManager::choose_content_from_candidates(None, None);
        assert!(result.is_none());
    }

    #[test]
    fn choose_content_returns_none_when_text_is_empty_and_no_image() {
        let result = ClipboardManager::choose_content_from_candidates(Some(String::new()), None);
        assert!(result.is_none());
    }

    // -----------------------------------------------------------------------
    // wrap_dib_with_bitmap_file_header (Windows-specific, pure function)
    // -----------------------------------------------------------------------

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_rejects_truncated_input() {
        // Less than the minimum 40-byte BITMAPINFOHEADER
        assert!(ClipboardManager::wrap_dib_with_bitmap_file_header(&[0; 10]).is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_rejects_invalid_header_size() {
        // header_size < 40 is invalid
        let mut bytes = vec![0u8; 40];
        bytes[0..4].copy_from_slice(&20u32.to_le_bytes()); // bogus header size
        assert!(ClipboardManager::wrap_dib_with_bitmap_file_header(&bytes).is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_produces_valid_bmp_header() {
        // Minimal valid BITMAPINFOHEADER (40 bytes, 24-bit, no palette, single pixel)
        let mut dib = vec![0u8; 40 + 4]; // header + 1 BGRA pixel
        dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // header size
        dib[4..8].copy_from_slice(&1i32.to_le_bytes()); // width
        dib[8..12].copy_from_slice(&1i32.to_le_bytes()); // height
        dib[12..14].copy_from_slice(&1u16.to_le_bytes()); // planes
        dib[14..16].copy_from_slice(&32u32.to_le_bytes()); // bit_count (32-bit)
                                                           // clr_used stays 0, so no palette

        let bmp =
            ClipboardManager::wrap_dib_with_bitmap_file_header(&dib).expect("wrap should succeed");
        assert_eq!(&bmp[0..2], b"BM");
        let file_size = u32::from_le_bytes(bmp[2..6].try_into().unwrap());
        assert_eq!(file_size as usize, bmp.len());
        // 32-bit DIB with 0 palette entries → pixel offset = 14 + 40 = 54
        let pixel_offset = u32::from_le_bytes(bmp[10..14].try_into().unwrap());
        assert_eq!(pixel_offset, 54);
    }
}
