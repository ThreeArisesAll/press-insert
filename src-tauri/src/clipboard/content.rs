//! Clipboard content types, format detection helpers, and constants.
//!
//! Defines the ClipboardContent enum representing all supported clipboard
//! data variants, content-size validation, and magic-byte signature detection
//! used during clipboard reading.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

/// Maximum clipboard read size (1 GiB) to prevent DoS attacks.
pub const MAX_CLIPBOARD_READ_SIZE: usize = 1024 * 1024 * 1024;

/// Sub-directory name for clipboard media files (unified for all media types).
pub const CLIPBOARD_MEDIA_FILES_DIR: &str = "clipboard_media_files";

/// Sentinel prefix for test-only clipboard writes. The clipboard monitor
/// skips text starting with this prefix to prevent test pollution of the
/// clipboard history database when tests run while the app is live.
pub const CLIPBOARD_TEST_SENTINEL: &str = "__pi_test__";

/// PNG magic byte header.
pub const PNG_MAGIC: &[u8] = &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

const GIF87A_MAGIC: &[u8] = b"GIF87a";
const GIF89A_MAGIC: &[u8] = b"GIF89a";

/// Represents a single clipboard entry with its raw data variant.
#[derive(Debug, Clone, PartialEq)]
pub enum ClipboardContent {
    /// Plain text content.
    Text(String),
    /// Binary file data (image, video, audio, animated GIF, etc.).
    BinaryFile {
        /// Raw file bytes.
        data: Vec<u8>,
        /// File extension without the leading dot, e.g. "png", "mp4", "mp3".
        extension: String,
    },
    /// URL content.
    Url(String),
    /// A reference to an existing file on disk (e.g. from Finder/Explorer
    /// copy). Stores the absolute path without copying the file, matching
    /// the UI `save_content_file_path` contract.
    FilePath(String),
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
            ClipboardContent::BinaryFile { data, extension } => {
                data.hash(&mut hasher);
                extension.hash(&mut hasher);
            }
            ClipboardContent::Url(u) => u.hash(&mut hasher),
            ClipboardContent::FilePath(p) => p.hash(&mut hasher),
        }
        hasher.finish()
    }
}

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
