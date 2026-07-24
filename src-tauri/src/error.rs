use serde::{Serialize, Serializer};
use thiserror::Error;

/// Structured error type for all PressInsert operations.
///
/// Each variant carries enough context for the frontend to display
/// actionable feedback and for logs to pinpoint the root cause.
///
/// **IPC serialization:** Serializes as `{ "kind": "Database", "message": "..." }`
/// so the frontend can differentiate error types (e.g. `NotFound` vs
/// `PermissionDenied`) and react accordingly. Previously this collapsed to a
/// plain string, which made structured error handling impossible on the JS side.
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

impl PressInsertError {
    /// Returns the variant name as a stable string tag for IPC serialization.
    ///
    /// The frontend uses this to differentiate error types without parsing
    /// the human-readable message.
    pub fn kind(&self) -> &'static str {
        match self {
            Self::Database(_) => "Database",
            Self::Io(_) => "Io",
            Self::Validation { .. } => "Validation",
            Self::NotFound { .. } => "NotFound",
            Self::PermissionDenied(_) => "PermissionDenied",
            Self::Internal(_) => "Internal",
        }
    }
}

/// Serialize as a structured object `{ kind, message }` so the frontend can
/// differentiate error types across the IPC boundary.
///
/// Tauri rejects the `invoke()` promise with the serialized value. By
/// producing an object (not a string), the frontend can inspect `error.kind`
/// to decide how to handle the error (e.g. show a different UI for `NotFound`
/// vs `PermissionDenied`).
impl Serialize for PressInsertError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        use serde::ser::SerializeStruct;

        let mut state = serializer.serialize_struct("PressInsertError", 2)?;
        state.serialize_field("kind", self.kind())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

// ── Bridge impls for gradual migration ─────────────────────────────────────
//
// These allow `?` to work in functions that are still mid-migration:
//   * `From<String>` / `From<&str>` — lets old `Result<T, String>` code use `?`
//     in functions returning `Result<T, PressInsertError>`.
//   * `From<PressInsertError> for String` — lets functions still returning
//     `Result<T, String>` use `?` on `PressInsertError` results.
//
// Once all Tauri commands are migrated to `PressInsertError`, the
// `From<PressInsertError> for String` impl should be removed to prevent
// accidental type-information collapse.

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

impl From<PressInsertError> for String {
    fn from(e: PressInsertError) -> Self {
        e.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialize_produces_structured_object() {
        let err = PressInsertError::NotFound {
            resource: "library".into(),
            id: "42".into(),
        };
        let json = serde_json::to_value(&err).unwrap();
        assert_eq!(json["kind"], "NotFound");
        assert_eq!(json["message"], "Not found: library with id 42");
    }

    #[test]
    fn kind_returns_stable_tag() {
        assert_eq!(
            PressInsertError::Database(rusqlite::Error::QueryReturnedNoRows).kind(),
            "Database"
        );
        assert_eq!(
            PressInsertError::Io(std::io::Error::new(std::io::ErrorKind::NotFound, "x")).kind(),
            "Io"
        );
        assert_eq!(
            PressInsertError::Validation {
                message: "bad".into()
            }
            .kind(),
            "Validation"
        );
        assert_eq!(
            PressInsertError::NotFound {
                resource: "r".into(),
                id: "1".into()
            }
            .kind(),
            "NotFound"
        );
        assert_eq!(
            PressInsertError::PermissionDenied("denied".to_string()).kind(),
            "PermissionDenied"
        );
        assert_eq!(
            PressInsertError::Internal("oops".to_string()).kind(),
            "Internal"
        );
    }

    #[test]
    fn from_string_creates_internal() {
        let err: PressInsertError = "something broke".into();
        assert!(matches!(err, PressInsertError::Internal(s) if s == "something broke"));
    }
}
