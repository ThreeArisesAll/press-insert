use crate::database::{CreateContentInput, CreateLibraryInput, Database};
use crate::file_utils;
use chrono::Utc;
use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

// ============================================================================
// Constants
// ============================================================================

const CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";
const CLIPBOARD_LIBRARY_TYPE: &str = "clipboard";
const MAX_CLIPBOARD_ITEMS: usize = 1000;
/// Maximum clipboard read size to prevent DoS attacks (100MB)
const MAX_CLIPBOARD_READ_SIZE: usize = 100 * 1024 * 1024;
/// Hard cap for decoded image pixels to avoid OOM on very large screenshots.
const MAX_CLIPBOARD_IMAGE_PIXELS: u64 = 24_000_000;
/// Hard cap for decoded RGBA bytes (width * height * 4).
const MAX_CLIPBOARD_IMAGE_RAW_BYTES: u64 = 96 * 1024 * 1024;
const CLIPBOARD_POLL_RETRY_MS: u64 = 250;
const CLIPBOARD_POLL_ACTIVE_MS: u64 = 250;
const CLIPBOARD_POLL_BASE_IDLE_MS: u64 = 500;
const CLIPBOARD_POLL_MID_IDLE_MS: u64 = 750;
const CLIPBOARD_POLL_MAX_IDLE_MS: u64 = 1000;
static CLIPBOARD_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

// ============================================================================
// Magic Byte Constants
// ============================================================================

const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
const GIF87A_MAGIC: &[u8] = b"GIF87a";
const GIF89A_MAGIC: &[u8] = b"GIF89a";

// ============================================================================
// Directory Name Constants
// ============================================================================

const CLIPBOARD_IMAGES_DIR: &str = "clipboard_images";
const CLIPBOARD_VIDEOS_DIR: &str = "clipboard_videos";
const CLIPBOARD_AUDIOS_DIR: &str = "clipboard_audios";

// ============================================================================
// Content Type Constants
// ============================================================================

const CONTENT_TYPE_IMAGE: &str = "image";
const CONTENT_TYPE_VIDEO: &str = "video";
const CONTENT_TYPE_AUDIO: &str = "audio";

// ============================================================================
// Clipboard Content Type
// ============================================================================

#[derive(Debug, Clone, PartialEq)]
pub enum ClipboardContent {
    Text(String),
    Image(Vec<u8>),
    VideoFile { data: Vec<u8>, extension: String },
    AudioFile { data: Vec<u8>, extension: String },
    AnimatedGif(Vec<u8>), // GIF 动图原始数据
}

impl ClipboardContent {
    /// Calculate a hash of the content for deduplication
    fn hash_content(&self) -> u64 {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};

        let mut hasher = DefaultHasher::new();
        match self {
            ClipboardContent::Text(t) => t.hash(&mut hasher),
            ClipboardContent::Image(data) => data.hash(&mut hasher),
            ClipboardContent::VideoFile { data, extension } => {
                data.hash(&mut hasher);
                extension.hash(&mut hasher);
            }
            ClipboardContent::AudioFile { data, extension } => {
                data.hash(&mut hasher);
                extension.hash(&mut hasher);
            }
            ClipboardContent::AnimatedGif(data) => data.hash(&mut hasher),
        }
        hasher.finish()
    }
}

// ============================================================================
// Helper Functions
// ============================================================================

/// Check if byte buffer has valid size for clipboard content
fn is_valid_clipboard_size(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.len() <= MAX_CLIPBOARD_READ_SIZE
}

// ============================================================================
// Clipboard Manager
// ============================================================================

/// Configuration for platform-specific monitoring behavior
#[allow(dead_code)]
struct MonitorConfig {
    /// Optional pre-check that runs before standard clipboard reading.
    /// Returns Some(content) if platform-specific content was detected,
    /// None to proceed with standard clipboard reading.
    pre_check: Option<fn() -> Option<ClipboardContent>>,
}

#[allow(dead_code)]
impl MonitorConfig {
    /// Create a config with no pre-check (default for macOS and unsupported platforms)
    fn standard() -> Self {
        Self { pre_check: None }
    }

    /// Create a config with a pre-check function
    fn with_pre_check(f: fn() -> Option<ClipboardContent>) -> Self {
        Self { pre_check: Some(f) }
    }
}

struct MonitorCadence {
    consecutive_idle_cycles: u32,
}

impl MonitorCadence {
    fn new() -> Self {
        Self {
            consecutive_idle_cycles: 0,
        }
    }

    fn sleep_after_activity(&mut self) -> Duration {
        self.consecutive_idle_cycles = 0;
        Duration::from_millis(CLIPBOARD_POLL_ACTIVE_MS)
    }

    fn sleep_after_retryable_error(&mut self) -> Duration {
        self.consecutive_idle_cycles = 0;
        Duration::from_millis(CLIPBOARD_POLL_RETRY_MS)
    }

    fn sleep_after_idle(&mut self) -> Duration {
        self.consecutive_idle_cycles = self.consecutive_idle_cycles.saturating_add(1);

        if self.consecutive_idle_cycles >= 20 {
            return Duration::from_millis(CLIPBOARD_POLL_MAX_IDLE_MS);
        }

        if self.consecutive_idle_cycles >= 5 {
            return Duration::from_millis(CLIPBOARD_POLL_MID_IDLE_MS);
        }

        Duration::from_millis(CLIPBOARD_POLL_BASE_IDLE_MS)
    }
}

pub struct ClipboardManager {
    app_handle: AppHandle,
    is_running: Arc<Mutex<bool>>,
    last_content_hash: Arc<Mutex<Option<u64>>>,
    monitor_epoch: Arc<AtomicU64>,
}

impl ClipboardManager {
    /// Create a new clipboard manager
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            is_running: Arc::new(Mutex::new(false)),
            last_content_hash: Arc::new(Mutex::new(None)),
            monitor_epoch: Arc::new(AtomicU64::new(0)),
        }
    }

    /// Check if monitoring is currently running
    pub fn is_running(&self) -> bool {
        self.is_running.lock().map(|g| *g).unwrap_or(false)
    }

    /// Start clipboard monitoring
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

    /// Stop clipboard monitoring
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

    /// Static version of enforce_max_items that can be called from threads.
    /// Optimized to use database-level COUNT and LIMIT queries instead of
    /// fetching all contents into memory.
    fn enforce_max_items_static(app_handle: &AppHandle, library_id: i64) -> Result<(), String> {
        let app_data_dir = app_handle
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to get app data directory: {}", e))?;

        crate::database::with_database(app_handle, |db| {
            let count = db
                .count_contents(library_id)
                .map_err(|e| format!("Failed to count contents: {}", e))?
                as usize;

            if count > MAX_CLIPBOARD_ITEMS {
                let count_to_delete = count - MAX_CLIPBOARD_ITEMS;
                let to_delete_ids = db
                    .get_oldest_content_ids(library_id, count_to_delete)
                    .map_err(|e| format!("Failed to get oldest content IDs: {}", e))?;

                for id in to_delete_ids {
                    db.delete_content_with_image_cleanup(id, &app_data_dir)
                        .map_err(|e| format!("Failed to delete content: {}", e))?;
                }
            }

            Ok(())
        })
    }

    /// Check if clipboard contains GIF data (Windows only)
    #[cfg(target_os = "windows")]
    fn check_for_gif() -> Option<Vec<u8>> {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::System::DataExchange::{
            CloseClipboard, EnumClipboardFormats, GetClipboardData, OpenClipboard,
        };
        use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

        unsafe {
            if OpenClipboard(HWND(std::ptr::null_mut())).is_ok() {
                let mut result = None;
                let mut format: u32 = 0;

                // Enumerate all clipboard formats
                loop {
                    format = EnumClipboardFormats(format);
                    if format == 0 {
                        break;
                    }

                    if let Ok(data) = GetClipboardData(format) {
                        if !data.is_invalid() {
                            // Convert HANDLE to HGLOBAL for memory operations
                            let hglobal = windows::Win32::Foundation::HGLOBAL(data.0);
                            let ptr = GlobalLock(hglobal);
                            if !ptr.is_null() {
                                let size = GlobalSize(hglobal);
                                // Limit read size to prevent DoS attacks
                                let read_size = size.min(MAX_CLIPBOARD_READ_SIZE);
                                let bytes = std::slice::from_raw_parts(ptr as *const u8, read_size);

                                // Check for GIF magic bytes
                                if bytes.len() > 6
                                    && bytes[0] == b'G'
                                    && bytes[1] == b'I'
                                    && bytes[2] == b'F'
                                    && bytes[3] == b'8'
                                    && (bytes[4] == b'7' || bytes[4] == b'9')
                                    && bytes[5] == b'a'
                                {
                                    result = Some(bytes.to_vec());
                                }

                                let _ = GlobalUnlock(hglobal);
                            }
                        }
                        if result.is_some() {
                            break;
                        }
                    }
                }

                let _ = CloseClipboard();
                result
            } else {
                None
            }
        }
    }

    fn validate_image_dimensions(width: u32, height: u32) -> Result<u64, String> {
        if width == 0 || height == 0 {
            return Err("Image dimensions are zero".to_string());
        }

        let pixel_count = (width as u64)
            .checked_mul(height as u64)
            .ok_or_else(|| "Image dimensions overflow".to_string())?;
        if pixel_count > MAX_CLIPBOARD_IMAGE_PIXELS {
            return Err(format!(
                "Image too large: {}x{} ({} pixels), limit is {} pixels",
                width, height, pixel_count, MAX_CLIPBOARD_IMAGE_PIXELS
            ));
        }

        let raw_bytes = pixel_count
            .checked_mul(4)
            .ok_or_else(|| "Image raw byte size overflow".to_string())?;
        if raw_bytes > MAX_CLIPBOARD_IMAGE_RAW_BYTES {
            return Err(format!(
                "Image raw size too large: {} bytes, limit is {} bytes",
                raw_bytes, MAX_CLIPBOARD_IMAGE_RAW_BYTES
            ));
        }

        Ok(raw_bytes)
    }

    fn save_if_content_changed<F>(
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

    // ============================================================================
    // Unified Monitoring Loop Infrastructure
    // ============================================================================

    /// Core monitoring loop shared across all platforms.
    ///
    /// This function encapsulates the common monitoring logic:
    /// - Loop condition checking (is_running + epoch validation)
    /// - Clipboard context creation with retry
    /// - Content hashing and deduplication
    /// - Content persistence
    /// - Sleep interval management
    ///
    /// Platform-specific behavior is injected via `config.pre_check`.
    #[allow(dead_code)]
    fn run_monitoring_loop(
        app_handle: AppHandle,
        is_running: Arc<Mutex<bool>>,
        last_hash: Arc<Mutex<Option<u64>>>,
        monitor_epoch: Arc<AtomicU64>,
        worker_epoch: u64,
        config: MonitorConfig,
    ) {
        use std::thread;

        thread::spawn(move || {
            let mut cadence = MonitorCadence::new();

            while is_running.lock().map(|g| *g).unwrap_or(false)
                && monitor_epoch.load(Ordering::Relaxed) == worker_epoch
            {
                // Platform-specific pre-check (e.g., Windows GIF detection)
                if let Some(pre_check_fn) = config.pre_check {
                    if let Some(content) = pre_check_fn() {
                        let content_hash = content.hash_content();
                        let saved = Self::save_if_content_changed(&last_hash, content_hash, || {
                            Self::save_content_static(&app_handle, content)
                        });
                        thread::sleep(if saved {
                            cadence.sleep_after_activity()
                        } else {
                            cadence.sleep_after_idle()
                        });
                        continue;
                    }
                }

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
                            Self::save_content_static(&app_handle, content)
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

    /// Platform-specific monitoring implementation
    #[cfg(target_os = "windows")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        use std::thread;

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
                            Self::save_content_static(&app_handle, content)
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
                                Self::save_content_static(&app_handle, content)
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

    #[cfg(target_os = "macos")]
    fn start_platform_monitoring(&self, worker_epoch: u64) -> Result<(), String> {
        Self::run_monitoring_loop(
            self.app_handle.clone(),
            self.is_running.clone(),
            self.last_content_hash.clone(),
            self.monitor_epoch.clone(),
            worker_epoch,
            MonitorConfig::standard(),
        );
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
            MonitorConfig::standard(),
        );
        Ok(())
    }

    fn choose_content_from_candidates(
        text_candidate: Option<String>,
        image_candidate: Option<Vec<u8>>,
    ) -> Option<ClipboardContent> {
        if let Some(text) = text_candidate {
            if !text.trim().is_empty() {
                return Some(ClipboardContent::Text(text));
            }
        }

        image_candidate.map(ClipboardContent::Image)
    }

    fn read_clipboard_content(ctx: &mut arboard::Clipboard) -> Option<ClipboardContent> {
        #[cfg(target_os = "windows")]
        if let Some(file_list_content) = Self::read_windows_hdrop_file_content() {
            return Some(file_list_content);
        }

        let text_candidate = ctx.get_text().ok();
        if let Some(text) = text_candidate.as_ref() {
            if !text.trim().is_empty() {
                return Self::choose_content_from_candidates(text_candidate, None);
            }
        }

        let arboard_image_candidate = ctx
            .get_image()
            .ok()
            .and_then(|image| Self::image_to_png_bytes(&image).ok());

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
                    ClipboardContent::VideoFile { .. } => {}
                    ClipboardContent::AudioFile { .. } => {}
                    ClipboardContent::Text(_) => {}
                }
            }
        }

        #[cfg(target_os = "windows")]
        let image_candidate = arboard_image_candidate.or(windows_fallback_image_candidate);

        #[cfg(not(target_os = "windows"))]
        let image_candidate = arboard_image_candidate;

        Self::choose_content_from_candidates(text_candidate, image_candidate)
    }

    /// Core helper: encode raw RGBA bytes as PNG
    fn encode_rgba_as_png(rgba_bytes: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
        use image::ImageEncoder;
        use std::io::Cursor;

        let mut png_bytes = Vec::new();
        {
            let mut cursor = Cursor::new(&mut png_bytes);
            let encoder = image::codecs::png::PngEncoder::new(&mut cursor);
            encoder
                .write_image(rgba_bytes, width, height, image::ExtendedColorType::Rgba8)
                .map_err(|e| format!("Failed to encode PNG: {}", e))?;
        }
        Ok(png_bytes)
    }

    fn dynamic_image_to_png_bytes(image: &image::DynamicImage) -> Result<Vec<u8>, String> {
        let width = image.width();
        let height = image.height();
        let _ = Self::validate_image_dimensions(width, height)?;
        let rgba = image.to_rgba8();

        Self::encode_rgba_as_png(rgba.as_raw(), width, height)
    }

    #[cfg(target_os = "windows")]
    fn read_windows_image_fallback_content() -> Option<ClipboardContent> {
        use clipboard_win::Clipboard;

        let _clipboard_guard = Clipboard::new_attempts(3).ok()?;

        Self::read_windows_png_clipboard_content()
            .or_else(Self::read_windows_webp_clipboard_content)
            .or_else(Self::read_windows_dib_clipboard_content)
            .or_else(Self::read_windows_bitmap_clipboard_content)
    }

    fn is_webp_signature(bytes: &[u8]) -> bool {
        bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP"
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

        let image = image::load_from_memory(&bytes).ok()?;
        let png_bytes = Self::dynamic_image_to_png_bytes(&image).ok()?;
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
                || !Self::is_webp_signature(&bytes)
            {
                continue;
            }

            let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::WebP)
                .or_else(|_| image::load_from_memory(&bytes))
                .ok()?;
            let png_bytes = Self::dynamic_image_to_png_bytes(&image).ok()?;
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
            image::load_from_memory_with_format(&bmp_bytes, image::ImageFormat::Bmp).ok()?;
        let png_bytes = Self::dynamic_image_to_png_bytes(&image).ok()?;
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
            image::load_from_memory_with_format(&bmp_bytes, image::ImageFormat::Bmp).ok()?;
        let png_bytes = Self::dynamic_image_to_png_bytes(&image).ok()?;
        Some(ClipboardContent::Image(png_bytes))
    }

    #[cfg(target_os = "windows")]
    fn wrap_dib_with_bitmap_file_header(dib_bytes: &[u8]) -> Option<Vec<u8>> {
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
            if !path.exists() || !path.is_file() {
                continue;
            }
            if let Ok(meta) = fs::metadata(path) {
                if meta.len() as usize > MAX_CLIPBOARD_READ_SIZE {
                    continue;
                }
            }

            if Self::is_supported_image_file(path) {
                let bytes = match fs::read(path) {
                    Ok(bytes) => bytes,
                    Err(_) => continue,
                };
                if !is_valid_clipboard_size(&bytes) {
                    continue;
                }
                let extension = file_utils::get_extension_lowercase(path).unwrap_or_default();

                if extension == "gif"
                    && bytes.len() >= 6
                    && (bytes.starts_with(GIF87A_MAGIC) || bytes.starts_with(GIF89A_MAGIC))
                {
                    return Some(ClipboardContent::AnimatedGif(bytes));
                }

                if bytes.starts_with(PNG_MAGIC) {
                    return Some(ClipboardContent::Image(bytes));
                }

                let image = match image::load_from_memory(&bytes) {
                    Ok(image) => image,
                    Err(_) => continue,
                };
                let png_bytes = match Self::dynamic_image_to_png_bytes(&image) {
                    Ok(png_bytes) => png_bytes,
                    Err(_) => continue,
                };
                return Some(ClipboardContent::Image(png_bytes));
            }

            if Self::is_supported_video_file(path) {
                let bytes = match fs::read(path) {
                    Ok(bytes) => bytes,
                    Err(_) => continue,
                };
                if !is_valid_clipboard_size(&bytes) {
                    continue;
                }

                return Some(ClipboardContent::VideoFile {
                    data: bytes,
                    extension: file_utils::normalize_video_extension_from_path(path),
                });
            }

            if Self::is_supported_audio_file(path) {
                let bytes = match fs::read(path) {
                    Ok(bytes) => bytes,
                    Err(_) => continue,
                };
                if !is_valid_clipboard_size(&bytes) {
                    continue;
                }

                return Some(ClipboardContent::AudioFile {
                    data: bytes,
                    extension: file_utils::normalize_audio_extension_from_path(path),
                });
            }
        }

        None
    }

    #[cfg(target_os = "windows")]
    fn is_supported_image_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_image_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }

    #[cfg(target_os = "windows")]
    fn is_supported_video_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_video_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }

    #[cfg(target_os = "windows")]
    fn is_supported_audio_file(path: &std::path::Path) -> bool {
        file_utils::is_supported_audio_extension(
            file_utils::get_extension_lowercase(path).as_deref(),
        )
    }

    /// Helper function to convert arboard image to PNG bytes
    fn image_to_png_bytes(image_data: &arboard::ImageData) -> Result<Vec<u8>, String> {
        let width = u32::try_from(image_data.width)
            .map_err(|_| format!("Invalid image width: {}", image_data.width))?;
        let height = u32::try_from(image_data.height)
            .map_err(|_| format!("Invalid image height: {}", image_data.height))?;
        let bytes = &image_data.bytes;
        let expected_raw_len = Self::validate_image_dimensions(width, height)? as usize;
        if bytes.len() < expected_raw_len {
            return Err(format!(
                "Image byte buffer too short: expected at least {}, got {}",
                expected_raw_len,
                bytes.len()
            ));
        }
        let rgba_bytes = &bytes[..expected_raw_len];

        Self::encode_rgba_as_png(rgba_bytes, width, height)
    }

    fn build_clipboard_filename(extension: &str) -> String {
        let timestamp = Utc::now().timestamp_millis();
        let suffix = CLIPBOARD_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
        format!("clipboard_{}_{}.{}", timestamp, suffix, extension)
    }

    /// Ensure a media subdirectory exists in app data, returning its full path
    fn ensure_media_dir(
        app_handle: &AppHandle,
        dir_name: &str,
    ) -> Result<std::path::PathBuf, String> {
        app_handle
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to get app data directory: {}", e))
            .map(|path| path.join(dir_name))
            .and_then(|dir| {
                fs::create_dir_all(&dir)
                    .map_err(|e| format!("Failed to create {} directory: {}", dir_name, e))?;
                Ok(dir)
            })
    }

    /// Static version of save_clipboard_content that can be called from threads
    fn save_content_static(
        app_handle: &AppHandle,
        content: ClipboardContent,
    ) -> Result<(), String> {
        let saved_library_id = crate::database::with_database(app_handle, |db| {
            let lib_id = Self::get_clipboard_library_id(db)?;

            let (content_type, text_value, image_path, video_path, audio_path) = match content {
                ClipboardContent::Text(text) => {
                    if text.trim().is_empty() {
                        return Ok(None);
                    }
                    let app_data_dir = app_handle
                        .path()
                        .app_data_dir()
                        .map_err(|e| format!("Failed to get app data directory: {}", e))?;
                    db.create_text_content_replacing_duplicates(lib_id, &text, &app_data_dir)
                        .map_err(|e| {
                            format!("Failed to save deduplicated clipboard text: {}", e)
                        })?;

                    return Ok(Some(lib_id));
                }
                ClipboardContent::Image(data) => {
                    let images_dir = Self::ensure_media_dir(app_handle, CLIPBOARD_IMAGES_DIR)?;
                    let filename = Self::build_clipboard_filename("png");
                    let file_path = images_dir.join(&filename);

                    fs::write(&file_path, data)
                        .map_err(|e| format!("Failed to write image: {}", e))?;

                    (
                        CONTENT_TYPE_IMAGE.to_string(),
                        None,
                        Some(file_path.to_string_lossy().to_string()),
                        None,
                        None,
                    )
                }
                ClipboardContent::VideoFile { data, extension } => {
                    let videos_dir = Self::ensure_media_dir(app_handle, CLIPBOARD_VIDEOS_DIR)?;
                    let filename = Self::build_clipboard_filename(&extension);
                    let file_path = videos_dir.join(&filename);

                    fs::write(&file_path, data)
                        .map_err(|e| format!("Failed to write video: {}", e))?;

                    (
                        CONTENT_TYPE_VIDEO.to_string(),
                        None,
                        None,
                        Some(file_path.to_string_lossy().to_string()),
                        None,
                    )
                }
                ClipboardContent::AudioFile { data, extension } => {
                    let audios_dir = Self::ensure_media_dir(app_handle, CLIPBOARD_AUDIOS_DIR)?;
                    let filename = Self::build_clipboard_filename(&extension);
                    let file_path = audios_dir.join(&filename);

                    fs::write(&file_path, data)
                        .map_err(|e| format!("Failed to write audio: {}", e))?;

                    (
                        CONTENT_TYPE_AUDIO.to_string(),
                        None,
                        None,
                        None,
                        Some(file_path.to_string_lossy().to_string()),
                    )
                }
                ClipboardContent::AnimatedGif(data) => {
                    let images_dir = Self::ensure_media_dir(app_handle, CLIPBOARD_IMAGES_DIR)?;
                    let filename = Self::build_clipboard_filename("gif");
                    let file_path = images_dir.join(&filename);

                    fs::write(&file_path, data)
                        .map_err(|e| format!("Failed to write GIF: {}", e))?;

                    (
                        CONTENT_TYPE_IMAGE.to_string(),
                        None,
                        Some(file_path.to_string_lossy().to_string()),
                        None,
                        None,
                    )
                }
            };

            let input = CreateContentInput {
                library_id: lib_id,
                content_type,
                text_value,
                image_path,
                video_path,
                audio_path,
                note_text: None,
                note_image_path: None,
            };

            if db.create_content(input).is_ok() {
                Ok(Some(lib_id))
            } else {
                Ok(None)
            }
        })?;

        if let Some(lib_id) = saved_library_id {
            // IMPORTANT: keep follow-up work outside the database lock.
            // enforce_max_items_static() also re-enters with_database(), so calling it inside the
            // original closure deadlocks and leaves the frontend stuck on Loading....
            let _ = Self::enforce_max_items_static(app_handle, lib_id);
            let _ = app_handle.emit("clipboard://new", ());
        }

        Ok(())
    }

    /// Helper to get clipboard library ID
    fn get_clipboard_library_id(db: &Database) -> Result<i64, String> {
        let libraries = db
            .get_libraries()
            .map_err(|e| format!("Failed to get libraries: {}", e))?;

        if let Some(lib) = libraries
            .iter()
            .find(|l| l.library_type == CLIPBOARD_LIBRARY_TYPE)
        {
            return Ok(lib.id);
        }

        // Create if doesn't exist
        let input = CreateLibraryInput {
            name: CLIPBOARD_LIBRARY_NAME.to_string(),
            library_type: CLIPBOARD_LIBRARY_TYPE.to_string(),
        };

        let library = db
            .create_library(input)
            .map_err(|e| format!("Failed to create clipboard library: {}", e))?;

        db.update_library_position(crate::database::UpdateLibraryPositionInput {
            id: library.id,
            position: 0,
        })
        .map_err(|e| format!("Failed to update library position: {}", e))?;

        Ok(library.id)
    }
}

// Global clipboard manager instance
static CLIPBOARD_MANAGER: OnceLock<ClipboardManager> = OnceLock::new();

/// Initialize the global clipboard manager
pub fn init_clipboard_manager(app_handle: &AppHandle) {
    if CLIPBOARD_MANAGER
        .set(ClipboardManager::new(app_handle.clone()))
        .is_err()
    {
        eprintln!("[Clipboard] Clipboard manager is already initialized");
    }
}

/// Get the global clipboard manager
pub fn get_clipboard_manager() -> Result<&'static ClipboardManager, String> {
    CLIPBOARD_MANAGER
        .get()
        .ok_or_else(|| "Clipboard manager not initialized".to_string())
}

// ============================================================================
// Tauri Commands
// ============================================================================

#[tauri::command]
pub async fn start_clipboard_monitoring(_app_handle: AppHandle) -> Result<(), String> {
    let manager = get_clipboard_manager()?;
    manager.start()
}

#[tauri::command]
pub async fn stop_clipboard_monitoring() -> Result<(), String> {
    let manager = get_clipboard_manager()?;
    manager.stop()
}

#[tauri::command]
pub async fn is_clipboard_monitoring_enabled() -> Result<bool, String> {
    let manager = get_clipboard_manager()?;
    Ok(manager.is_running())
}

#[tauri::command]
pub async fn get_clipboard_max_items() -> Result<usize, String> {
    Ok(MAX_CLIPBOARD_ITEMS)
}

#[tauri::command]
pub async fn get_clipboard_text() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        use clipboard_win::get_clipboard_string;
        get_clipboard_string().map_err(|e| e.to_string())
    }

    #[cfg(target_os = "macos")]
    {
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            let string_type: id = NSString::alloc(nil).init_str("public.utf8-plain-text");
            let content: id = msg_send![pasteboard, stringForType: string_type];

            if content == nil {
                return Err("No text content in clipboard".to_string());
            }

            let text: *const i8 = msg_send![content, UTF8String];
            if text.is_null() {
                return Err("Failed to get clipboard text".to_string());
            }

            Ok(std::ffi::CStr::from_ptr(text).to_string_lossy().to_string())
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let mut ctx =
            arboard::Clipboard::new().map_err(|e| format!("Clipboard read failed: {}", e))?;
        ctx.get_text()
            .map_err(|e| format!("Clipboard read failed: {}", e))
    }
}

#[tauri::command]
pub async fn set_clipboard_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use clipboard_win::set_clipboard_string;
        set_clipboard_string(&text).map_err(|e| e.to_string())
    }

    #[cfg(target_os = "macos")]
    {
        use cocoa::appkit::NSPasteboard;
        use cocoa::base::{id, nil};
        use cocoa::foundation::NSString;
        use objc::{class, msg_send, sel, sel_impl};

        unsafe {
            let pasteboard: id = msg_send![class!(NSPasteboard), generalPasteboard];
            let _: id = msg_send![pasteboard, clearContents];
            let ns_string: id = NSString::alloc(nil).init_str(&text);
            let _: i32 = msg_send![pasteboard, setString: ns_string forType: NSString::alloc(nil).init_str("public.utf8-plain-text")];
            Ok(())
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let mut ctx =
            arboard::Clipboard::new().map_err(|e| format!("Clipboard write failed: {}", e))?;
        ctx.set_text(&text)
            .map_err(|e| format!("Clipboard write failed: {}", e))
    }
}

#[tauri::command]
pub async fn get_clipboard_image(_app_handle: AppHandle) -> Result<Option<String>, String> {
    // For now, image clipboard support is not fully implemented
    // It would require additional dependencies like the image crate
    // and more complex bitmap handling
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::{ClipboardContent, ClipboardManager, MonitorCadence};
    #[cfg(target_os = "windows")]
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    #[test]
    fn choose_content_prefers_non_empty_text_over_image() {
        let content = ClipboardManager::choose_content_from_candidates(
            Some("hello".to_string()),
            Some(vec![1, 2, 3]),
        );

        assert_eq!(content, Some(ClipboardContent::Text("hello".to_string())));
    }

    #[test]
    fn choose_content_falls_back_to_image_when_text_is_blank() {
        let content = ClipboardManager::choose_content_from_candidates(
            Some("   ".to_string()),
            Some(vec![4, 5, 6]),
        );

        assert_eq!(content, Some(ClipboardContent::Image(vec![4, 5, 6])));
    }

    #[test]
    fn choose_content_returns_none_for_blank_text_without_image() {
        let content = ClipboardManager::choose_content_from_candidates(Some("".to_string()), None);

        assert_eq!(content, None);
    }

    #[test]
    fn save_if_content_changed_does_not_update_hash_on_save_failure() {
        let last_hash = Arc::new(Mutex::new(None));
        let calls = Arc::new(AtomicUsize::new(0));

        ClipboardManager::save_if_content_changed(&last_hash, 42, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Err("save failed".to_string())
        });

        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            *last_hash.lock().expect("hash lock should be available"),
            None,
            "hash should not be updated when save fails"
        );
    }

    #[test]
    fn save_if_content_changed_updates_hash_only_after_success() {
        let last_hash = Arc::new(Mutex::new(None));
        let calls = Arc::new(AtomicUsize::new(0));

        ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        ClipboardManager::save_if_content_changed(&last_hash, 99, || {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });

        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "same hash should not trigger a second save after successful persistence"
        );
        assert_eq!(
            *last_hash.lock().expect("hash lock should be available"),
            Some(99)
        );
    }

    #[test]
    fn monitor_cadence_resets_to_fast_poll_after_activity() {
        let mut cadence = MonitorCadence::new();

        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        assert_eq!(cadence.sleep_after_activity(), Duration::from_millis(250));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
    }

    #[test]
    fn monitor_cadence_backs_off_during_extended_idle_periods() {
        let mut cadence = MonitorCadence::new();

        for _ in 0..4 {
            assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
        }

        for _ in 0..15 {
            assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(750));
        }

        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(1000));
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(1000));
    }

    #[test]
    fn monitor_cadence_uses_fast_retry_interval_after_errors() {
        let mut cadence = MonitorCadence::new();

        let _ = cadence.sleep_after_idle();
        let _ = cadence.sleep_after_idle();

        assert_eq!(
            cadence.sleep_after_retryable_error(),
            Duration::from_millis(250)
        );
        assert_eq!(cadence.sleep_after_idle(), Duration::from_millis(500));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_image_file_extensions_include_common_formats() {
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.png"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.jpg"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.jpeg"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.gif"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.webp"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.WEBP"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.bmp"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.tif"
        )));
        assert!(ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.tiff"
        )));
        assert!(!ClipboardManager::is_supported_image_file(Path::new(
            "C:/tmp/a.txt"
        )));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_video_file_extensions_include_common_formats() {
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.mp4"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.mov"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.mkv"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.avi"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.webm"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.m4v"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.wmv"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.flv"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.mpeg"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.mpg"
        )));
        assert!(ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.ts"
        )));
        assert!(!ClipboardManager::is_supported_video_file(Path::new(
            "C:/tmp/a.png"
        )));
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn supported_audio_file_extensions_include_common_formats() {
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.mp3"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.wav"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.m4a"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.flac"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.ogg"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.aac"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.opus"
        )));
        assert!(ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.wma"
        )));
        assert!(!ClipboardManager::is_supported_audio_file(Path::new(
            "C:/tmp/a.png"
        )));
    }

    #[test]
    fn webp_signature_detection_recognizes_valid_header() {
        let bytes = b"RIFF\x2A\x00\x00\x00WEBPVP8 ";
        assert!(ClipboardManager::is_webp_signature(bytes));
    }

    #[test]
    fn webp_signature_detection_rejects_invalid_header() {
        assert!(!ClipboardManager::is_webp_signature(b""));
        assert!(!ClipboardManager::is_webp_signature(b"NOTRiffHeader"));
        assert!(!ClipboardManager::is_webp_signature(
            b"RIFF\x2A\x00\x00\x00NOPEVP8 "
        ));
    }

    #[test]
    fn image_dimensions_validation_rejects_zero() {
        let result = ClipboardManager::validate_image_dimensions(0, 100);
        assert!(result.is_err());
    }

    #[test]
    fn image_dimensions_validation_rejects_over_limit_pixels() {
        let result = ClipboardManager::validate_image_dimensions(10000, 5000);
        assert!(result.is_err());
    }

    #[test]
    fn image_dimensions_validation_accepts_reasonable_size() {
        let result = ClipboardManager::validate_image_dimensions(1920, 1080);
        assert!(result.is_ok());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_with_bitmap_header_rejects_short_payload() {
        let wrapped = ClipboardManager::wrap_dib_with_bitmap_file_header(&[1, 2, 3]);
        assert!(wrapped.is_none());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn wrap_dib_with_bitmap_header_builds_bm_prefix() {
        let mut dib = vec![0u8; 44];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes()); // BITMAPINFOHEADER size
        dib[4..8].copy_from_slice(&1i32.to_le_bytes()); // width
        dib[8..12].copy_from_slice(&1i32.to_le_bytes()); // height
        dib[12..14].copy_from_slice(&1u16.to_le_bytes()); // planes
        dib[14..16].copy_from_slice(&24u16.to_le_bytes()); // bit count
        dib[20..24].copy_from_slice(&4u32.to_le_bytes()); // image size (1 row padded to 4 bytes)

        let wrapped =
            ClipboardManager::wrap_dib_with_bitmap_file_header(&dib).expect("DIB should wrap");
        assert!(wrapped.starts_with(b"BM"));
        assert_eq!(wrapped.len(), 58);
    }
}
