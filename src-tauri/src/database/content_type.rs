use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use rusqlite::Result as SqliteResult;
use serde::{Deserialize, Serialize};

/// Content type enumeration.
/// Represents the type of content stored in the database.
///
/// # Serialization
/// - JSON: serializes to lowercase strings ("text", "image", "video", "audio", "url", "pdf")
/// - SQLite: stored as TEXT, converted transparently via FromSql/ToSql
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    Text,
    Image,
    Video,
    Audio,
    Url,
    Pdf,
}

impl ContentType {
    /// Convert to string representation for database storage.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Image => "image",
            Self::Video => "video",
            Self::Audio => "audio",
            Self::Url => "url",
            Self::Pdf => "pdf",
        }
    }

    /// Parse from string, accepting case-insensitive input with whitespace trimming.
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "text" => Ok(Self::Text),
            "image" => Ok(Self::Image),
            "video" => Ok(Self::Video),
            "audio" => Ok(Self::Audio),
            "url" => Ok(Self::Url),
            "pdf" => Ok(Self::Pdf),
            other => Err(format!(
                "Invalid content_type '{}'. Supported values: text, image, video, audio, url, pdf",
                other
            )),
        }
    }

    /// Check if this is a text content type.
    pub fn is_text(self) -> bool {
        self == Self::Text
    }

    /// Check if this is a media content type (image, video, audio, url, or pdf).
    pub fn is_media(self) -> bool {
        matches!(self, Self::Image | Self::Video | Self::Audio | Self::Url | Self::Pdf)
    }

    /// Check if this type carries a text-like display value (Text or Url).
    pub fn is_text_like(self) -> bool {
        matches!(self, Self::Text | Self::Url)
    }

    /// Get the database column name for this type's media file path.
    /// Returns None for types that don't store files (Text, Url).
    pub fn media_column_name(self) -> Option<&'static str> {
        match self {
            Self::Image => Some("image_path"),
            Self::Video => Some("video_path"),
            Self::Audio => Some("audio_path"),
            Self::Pdf => Some("file_path"),
            Self::Text | Self::Url => None,
        }
    }

    /// Get the database column name for this type's primary text value.
    /// Returns None for file-based media types.
    pub fn value_column_name(self) -> Option<&'static str> {
        match self {
            Self::Text => Some("text_value"),
            Self::Url => Some("url_value"),
            Self::Image | Self::Video | Self::Audio | Self::Pdf => None,
        }
    }

    /// Get the default file extension for this media type.
    /// Returns None for non-file types.
    pub fn default_file_extension(self) -> Option<&'static str> {
        match self {
            Self::Image => Some("png"),
            Self::Video => Some("mp4"),
            Self::Audio => Some("wav"),
            Self::Pdf => Some("pdf"),
            Self::Text | Self::Url => None,
        }
    }

    /// Get the maximum allowed byte size for this type's media file.
    /// Returns None for non-file types.
    pub fn media_max_bytes(self) -> Option<usize> {
        match self {
            Self::Image => Some(64 * 1024 * 1024),       // 64 MiB
            Self::Video => Some(1024 * 1024 * 1024),      // 1 GiB
            Self::Audio => Some(256 * 1024 * 1024),       // 256 MiB
            Self::Pdf => Some(64 * 1024 * 1024),          // 64 MiB
            Self::Text | Self::Url => None,
        }
    }

    /// Human-readable name for this type's media kind, used in warnings/errors.
    /// Returns None for non-media types.
    pub fn media_kind_name(self) -> Option<&'static str> {
        match self {
            Self::Image => Some("image"),
            Self::Video => Some("video"),
            Self::Audio => Some("audio"),
            Self::Pdf => Some("pdf"),
            Self::Text | Self::Url => None,
        }
    }
}

impl std::fmt::Display for ContentType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// SQLite deserialization support for ContentType.
impl FromSql for ContentType {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        value.as_str().and_then(|s| {
            Self::from_str(s).map_err(|_| {
                FromSqlError::Other(Box::new(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "invalid content type",
                )))
            })
        })
    }
}

/// SQLite serialization support for ContentType.
impl ToSql for ContentType {
    fn to_sql(&self) -> SqliteResult<ToSqlOutput<'_>> {
        self.as_str().to_sql()
    }
}
