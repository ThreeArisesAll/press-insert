use serde::Serialize;
use thiserror::Error;

/// Structured error type for all Press Insert operations.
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
// We serialize the Display string as the error message.
impl Serialize for PressInsertError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        use serde::ser::SerializeMap;

        let (kind, message) = match self {
            PressInsertError::Database(e) => ("Database", e.to_string()),
            PressInsertError::Io(e) => ("Io", e.to_string()),
            PressInsertError::Validation { message } => ("Validation", message.clone()),
            PressInsertError::NotFound { resource, id } => {
                ("NotFound", format!("{} with id {}", resource, id))
            }
            PressInsertError::PermissionDenied(msg) => ("PermissionDenied", msg.clone()),
            PressInsertError::Internal(msg) => ("Internal", msg.clone()),
        };

        let mut map = serializer.serialize_map(Some(2))?;
        map.serialize_entry("kind", kind)?;
        map.serialize_entry("message", &message)?;
        map.end()
    }
}

// Bridge: LibraryError -> PressInsertError
impl From<crate::database::LibraryError> for PressInsertError {
    fn from(e: crate::database::LibraryError) -> Self {
        match e {
            crate::database::LibraryError::LimitExceeded => PressInsertError::PermissionDenied(
                "Library limit exceeded. Free users can create only one custom library.".to_string(),
            ),
            crate::database::LibraryError::InvalidInput(message) => {
                PressInsertError::Validation { message }
            }
            crate::database::LibraryError::Database(db_err) => {
                PressInsertError::Database(db_err)
            }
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
