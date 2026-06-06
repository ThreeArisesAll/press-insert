use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use rusqlite::Result as SqliteResult;
use serde::{Deserialize, Serialize};

/// Content type enumeration.
/// Represents the type of content stored in the database.
///
/// # Serialization
/// - JSON: serializes to lowercase strings ("text", "image", "video", "audio")
/// - SQLite: stored as TEXT, converted transparently via FromSql/ToSql
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    Text,
    Image,
    Video,
    Audio,
    Url,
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
            other => Err(format!(
                "Invalid content_type '{}'. Supported values: text, image, video, audio, url",
                other
            )),
        }
    }

    /// Check if this is a text content type.
    pub fn is_text(self) -> bool {
        self == Self::Text
    }

    /// Check if this is a media content type (image, video, audio, or url).
    pub fn is_media(self) -> bool {
        matches!(self, Self::Image | Self::Video | Self::Audio | Self::Url)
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
