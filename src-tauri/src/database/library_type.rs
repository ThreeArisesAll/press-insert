use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use rusqlite::Result as SqliteResult;
use serde::{Deserialize, Serialize};

/// Library type enumeration.
/// Represents the type of a library in the database.
///
/// # Serialization
/// - JSON: serializes to lowercase strings ("clipboard", "custom")
/// - SQLite: stored as TEXT, converted transparently via FromSql/ToSql
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LibraryType {
    Clipboard,
    Custom,
}

impl LibraryType {
    /// Convert to string representation for database storage.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Clipboard => "clipboard",
            Self::Custom => "custom",
        }
    }

    /// Parse from string, accepting case-insensitive input with whitespace trimming.
    pub fn from_str(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "clipboard" => Ok(Self::Clipboard),
            "custom" => Ok(Self::Custom),
            other => Err(format!(
                "Invalid library_type '{}'. Supported values: clipboard, custom",
                other
            )),
        }
    }

    /// Check if this is the clipboard library type.
    pub fn is_clipboard(self) -> bool {
        self == Self::Clipboard
    }

    /// Check if this is a custom library type.
    pub fn is_custom(self) -> bool {
        self == Self::Custom
    }
}

impl std::fmt::Display for LibraryType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

/// SQLite deserialization support for LibraryType.
impl FromSql for LibraryType {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        value.as_str().and_then(|s| {
            Self::from_str(s).map_err(|_| {
                FromSqlError::Other(Box::new(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "invalid library type",
                )))
            })
        })
    }
}

/// SQLite serialization support for LibraryType.
impl ToSql for LibraryType {
    fn to_sql(&self) -> SqliteResult<ToSqlOutput<'_>> {
        self.as_str().to_sql()
    }
}
