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
// `From<String>` / `From<&str>` let old `Result<T, String>` code use `?` in
// functions returning `Result<T, PressInsertError>`. These wrap the string in
// `PressInsertError::Internal` — no type information is lost.
//
// The reverse direction (`From<PressInsertError> for String`) was **removed**
// to prevent accidental type-information collapse. Functions still returning
// `Result<T, String>` must explicitly convert via `.map_err(|e| e.to_string())`
// or `.context("…")` (the `ErrorContext` trait).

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

// NOTE: `From<PressInsertError> for String` was removed to prevent
// type-information collapse. Functions still returning `Result<T, String>`
// must explicitly convert `PressInsertError` via `.map_err(|e| e.to_string())`
// or `.context("…")` (the ErrorContext trait). This makes every error-shape
// conversion a conscious decision rather than a silent `?` coercion.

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
