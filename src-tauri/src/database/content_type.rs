use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use rusqlite::Result as SqliteResult;
use serde::{Deserialize, Serialize};

/// # Serialization
/// - JSON: serializes to lowercase strings ("text", "url", "file")
/// - SQLite: stored as TEXT, converted transparently via FromSql/ToSql
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    Text,
    Url,
    File,
}

impl ContentType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Url => "url",
            Self::File => "file",
        }
    }

    /// Parse from string, accepting case-insensitive input with whitespace trimming.
    /// Also accepts legacy type names ("image", "video", "audio", "pdf") and maps
    /// them to File for backward compatibility with older exports and databases.
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "text" => Ok(Self::Text),
            "url" => Ok(Self::Url),
            // Legacy type names mapped to File for backward compatibility
            "file" | "image" | "video" | "audio" | "pdf" => Ok(Self::File),
            other => Err(format!(
                "Invalid content_type '{}'. Supported values: text, url, file",
                other
            )),
        }
    }

    pub fn is_text(self) -> bool {
        self == Self::Text
    }

    pub fn is_file(self) -> bool {
        self == Self::File
    }

    /// Text or Url — types that carry a text-like display value.
    pub fn is_text_like(self) -> bool {
        matches!(self, Self::Text | Self::Url)
    }
}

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

impl ToSql for ContentType {
    fn to_sql(&self) -> SqliteResult<ToSqlOutput<'_>> {
        self.as_str().to_sql()
    }
}
