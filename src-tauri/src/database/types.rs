/// Type alias for library identifiers.
///
/// This is a transparent alias for `i64`. It provides documentation and
/// some compile-time protection against passing the wrong ID type, but
/// is fully interconvertible with `i64` and compatible with serde.
pub type LibraryId = i64;

/// Type alias for content identifiers.
///
/// This is a transparent alias for `i64`. It provides documentation and
/// some compile-time protection against passing the wrong ID type, but
/// is fully interconvertible with `i64` and compatible with serde.
pub type ContentId = i64;
