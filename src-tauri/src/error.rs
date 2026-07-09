use serde::Serialize;
use thiserror::Error;

/// Structured error type for all PressInsert operations.
///
/// Each variant carries enough context for the frontend to display
/// actionable feedback and for logs to pinpoint the root cause.
#[derive(Debug, Error)]
pub enum PressInsertError {
    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Validation error: {message}")]
    Validation { message: String },

    #[error("Not found: {resource} with id {id}")]
    NotFound { resource: String, id: String },

    #[error("Permission denied: {0}")]
    PermissionDenied(String),

    #[error("Internal error: {0}")]
    Internal(String),
}

// Manual Serialize — thiserror doesn't derive Serialize, and the
// `#[from]` fields contain foreign error types that aren't Serialize.
// Serialize as a plain string: the frontend rejects to `String(error)`,
// so an object shape shows `[object Object]`; a string shows the message.
// ponytail: to_string() keeps the thiserror Display prefix ("Database error:",
// etc.) — useful context for users, and the clean-message stripping never
// shipped (it was buried in an object nobody read correctly).
impl Serialize for PressInsertError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

// Bridge: LibraryError -> PressInsertError
impl From<crate::database::LibraryError> for PressInsertError {
    fn from(e: crate::database::LibraryError) -> Self {
        match e {
            crate::database::LibraryError::LimitExceeded => PressInsertError::PermissionDenied(
                "Library limit exceeded. Free users can create only one custom library."
                    .to_string(),
            ),
            crate::database::LibraryError::InvalidInput(message) => {
                PressInsertError::Validation { message }
            }
            crate::database::LibraryError::Database(db_err) => PressInsertError::Database(db_err),
        }
    }
}

// String errors -> PressInsertError::Internal (bridge for gradual migration)
impl From<String> for PressInsertError {
    fn from(s: String) -> Self {
        PressInsertError::Internal(s)
    }
}

impl From<&str> for PressInsertError {
    fn from(s: &str) -> Self {
        PressInsertError::Internal(s.to_string())
    }
}

// Bridge: PressInsertError -> String (allows `?` in functions returning Result<T, String>)
impl From<PressInsertError> for String {
    fn from(e: PressInsertError) -> Self {
        e.to_string()
    }
}
