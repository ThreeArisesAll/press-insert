use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use rusqlite::Result as SqliteResult;
use serde::{Deserialize, Serialize};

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
    fn as_str(self) -> &'static str {
        match self {
            Self::Clipboard => "clipboard",
            Self::Custom => "custom",
        }
    }

    pub fn is_clipboard(self) -> bool {
        self == Self::Clipboard
    }

    pub fn is_custom(self) -> bool {
        self == Self::Custom
    }
}

impl std::fmt::Display for LibraryType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

impl FromSql for LibraryType {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()?.trim().to_ascii_lowercase().as_str() {
            "clipboard" => Ok(LibraryType::Clipboard),
            "custom" => Ok(LibraryType::Custom),
            _ => Err(FromSqlError::Other(Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "invalid library type",
            )))),
        }
    }
}

impl ToSql for LibraryType {
    fn to_sql(&self) -> SqliteResult<ToSqlOutput<'_>> {
        self.as_str().to_sql()
    }
}
