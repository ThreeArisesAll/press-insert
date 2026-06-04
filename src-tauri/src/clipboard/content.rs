//! Clipboard content types, format detection helpers, and constants.
//!
//! Defines the ClipboardContent enum representing all supported clipboard
//! data variants, content-size validation, and magic-byte signature detection
//! used during clipboard reading.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

// ============================================================================
// Constants
// ============================================================================

/// Name of the clipboard-history library stored in the database.
pub const CLIPBOARD_LIBRARY_NAME: &str = "Clipboard History";

/// Type identifier for the clipboard-history library.
pub const CLIPBOARD_LIBRARY_TYPE: &str = "clipboard";

/// Maximum clipboard read size (1 GiB) to prevent DoS attacks.
pub const MAX_CLIPBOARD_READ_SIZE: usize = 1024 * 1024 * 1024;

/// Sub-directory name for clipboard image files.
pub const CLIPBOARD_IMAGES_DIR: &str = "clipboard_images";

/// Sub-directory name for clipboard video files.
pub const CLIPBOARD_VIDEOS_DIR: &str = "clipboard_videos";

/// Sub-directory name for clipboard audio files.
pub const CLIPBOARD_AUDIOS_DIR: &str = "clipboard_audios";

/// Database content-type label for images.
pub const CONTENT_TYPE_IMAGE: &str = "image";

/// Database content-type label for videos.
pub const CONTENT_TYPE_VIDEO: &str = "video";

/// Database content-type label for audio.
pub const CONTENT_TYPE_AUDIO: &str = "audio";

/// Database content-type label for URLs.
pub const CONTENT_TYPE_URL: &str = "url";

// Magic byte signatures

/// PNG magic byte header.
pub const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// GIF87a magic byte header.
pub const GIF87A_MAGIC: &[u8] = b"GIF87a";

/// GIF89a magic byte header.
pub const GIF89A_MAGIC: &[u8] = b"GIF89a";

// ============================================================================
// Clipboard Content Type
// ============================================================================

/// Represents a single clipboard entry with its raw data variant.
#[derive(Debug, Clone, PartialEq)]
pub enum ClipboardContent {
    /// Plain text content.
    Text(String),
    /// Image content as encoded bytes (typically PNG).
    Image(Vec<u8>),
    /// Video file data with its original file extension.
    VideoFile {
        /// Raw file bytes.
        data: Vec<u8>,
        /// File extension without the leading dot, e.g. "mp4".
        extension: String,
    },
    /// Audio file data with its original file extension.
    AudioFile {
        /// Raw file bytes.
        data: Vec<u8>,
        /// File extension without the leading dot, e.g. "mp3".
        extension: String,
    },
    /// Animated GIF raw data (preserved as-is to avoid arboard decoding).
    AnimatedGif(Vec<u8>),
    /// URL content.
    Url(String),
}

impl ClipboardContent {
    /// Compute a content hash for deduplication.
    ///
    /// The hash covers the raw bytes for binary content and the string value
    /// for text, making it suitable to detect identical clipboard entries.
    pub fn hash_content(&self) -> u64 {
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
            ClipboardContent::Url(u) => u.hash(&mut hasher),
        }
        hasher.finish()
    }
}

// ============================================================================
// Helper Functions
// ============================================================================

/// Returns true if the byte buffer has a non-empty, valid size for clipboard content.
pub fn is_valid_clipboard_size(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.len() <= MAX_CLIPBOARD_READ_SIZE
}

/// Returns true if the byte slice starts with a valid GIF87a or GIF89a header.
pub fn has_gif_signature(bytes: &[u8]) -> bool {
    bytes.starts_with(GIF87A_MAGIC) || bytes.starts_with(GIF89A_MAGIC)
}

/// Returns true if the byte slice has a valid WebP RIFF header.
pub fn is_webp_signature(bytes: &[u8]) -> bool {
    bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP"
}

/// Returns true if the text is a URL (starts with http:// or https://).
pub fn is_url_text(text: &str) -> bool {
    let trimmed = text.trim();
    trimmed.starts_with("http://") || trimmed.starts_with("https://")
}

/// Read a file if it exists and its size is within the allowed limit.
/// Only available on Windows where HDROP file references may need resolution.
#[cfg(target_os = "windows")]
pub fn try_read_file(path: &std::path::Path) -> Option<Vec<u8>> {
    let bytes = std::fs::read(path).ok()?;
    if !is_valid_clipboard_size(&bytes) {
        return None;
    }
    Some(bytes)
}
