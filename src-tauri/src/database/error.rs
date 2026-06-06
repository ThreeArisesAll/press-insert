/// Error types for library operations
#[derive(Debug)]
pub enum LibraryError {
    /// User has exceeded the allowed number of custom libraries
    LimitExceeded,
    /// Input payload is invalid
    InvalidInput(String),
    /// Database error occurred
    Database(rusqlite::Error),
}

impl std::fmt::Display for LibraryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            LibraryError::LimitExceeded => {
                write!(
                    f,
                    "Library limit exceeded. Free users can create only one custom library."
                )
            }
            LibraryError::InvalidInput(message) => write!(f, "{}", message),
            LibraryError::Database(e) => write!(f, "Database error: {}", e),
        }
    }
}

impl From<rusqlite::Error> for LibraryError {
    fn from(e: rusqlite::Error) -> Self {
        LibraryError::Database(e)
    }
}
