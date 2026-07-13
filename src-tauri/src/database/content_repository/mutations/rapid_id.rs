//! Rapid ID management for content records.
//!
//! This module contains rapid ID allocation, normalization, and index
//! creation logic.

use crate::database::constants::MAX_RAPID_ALIAS_LENGTH;
use crate::database::*;
use std::collections::HashSet;

/// Maximum valid value for rapid_id. Equivalent to `Number.MAX_SAFE_INTEGER` in JavaScript.
pub(super) const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

impl Database {
    /// Allocate the next available rapid_id for a new content record.
    ///
    /// Returns `MAX(rapid_id) + 1`. If that exceeds `MAX_RAPID_ID`, loads all
    /// existing rapid_ids into a `HashSet` and scans from 1 for the first gap.
    pub(super) fn allocate_next_rapid_id(&self) -> SqliteResult<i64> {
        let max_rapid_id: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(rapid_id), 0) FROM contents",
            [],
            |row| row.get(0),
        )?;

        if max_rapid_id < MAX_RAPID_ID {
            return Ok(max_rapid_id + 1);
        }

        // ponytail: full-table load only when MAX_RAPID_ID exceeded (9 quadrillion records — theoretical)
        let used: HashSet<i64> = {
            let mut stmt = self.conn.prepare("SELECT rapid_id FROM contents")?;
            let ids = stmt
                .query_map([], |row| row.get(0))?
                .collect::<SqliteResult<HashSet<_>>>()?;
            ids
        };

        (1..=MAX_RAPID_ID)
            .find(|id| !used.contains(id))
            .ok_or_else(|| {
                rusqlite::Error::InvalidParameterName("Rapid ID space exhausted".to_string())
            })
    }

    /// Create database indexes for the contents table.
    ///
    /// Creates:
    /// - `idx_contents_rapid_id` (unique) on `rapid_id`
    /// - `idx_contents_library_position` on `(library_id, position)`
    /// - `idx_contents_library_fingerprint` on `(library_id, content_fingerprint)`
    /// - `idx_contents_rapid_alias_lower` (unique) on `LOWER(rapid_alias)`
    pub(in crate::database) fn create_content_indexes(&self) -> SqliteResult<()> {
        self.conn.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id
             ON contents(rapid_id);
             CREATE INDEX IF NOT EXISTS idx_contents_library_position
             ON contents(library_id, position);
             CREATE INDEX IF NOT EXISTS idx_contents_library_fingerprint
             ON contents(library_id, content_fingerprint);
             CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_alias_lower
             ON contents(LOWER(rapid_alias)) WHERE rapid_alias IS NOT NULL;",
        )
    }
}

/// Validate a rapid alias string. Returns the trimmed value on success.
///
/// Rules: non-empty, only `[a-zA-Z0-9_-]`, at least 1 ASCII letter,
/// max `MAX_RAPID_ALIAS_LENGTH` chars. Empty string is treated as None
/// (clearing the alias).
pub(super) fn validate_rapid_alias(
    alias: &Option<String>,
) -> Result<Option<String>, rusqlite::Error> {
    let Some(value) = alias else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed
        .chars()
        .any(|ch| !(ch.is_ascii_alphanumeric() || ch == '-' || ch == '_'))
    {
        return Err(rusqlite::Error::InvalidParameterName(
            "Rapid Alias can only contain English letters, digits, hyphens, and underscores"
                .to_string(),
        ));
    }
    if !trimmed.chars().any(|ch| ch.is_ascii_alphabetic()) {
        return Err(rusqlite::Error::InvalidParameterName(
            "Rapid Alias must contain at least one English letter".to_string(),
        ));
    }
    if trimmed.chars().count() > MAX_RAPID_ALIAS_LENGTH {
        return Err(rusqlite::Error::InvalidParameterName(format!(
            "Rapid Alias too long. Maximum length is {} characters",
            MAX_RAPID_ALIAS_LENGTH
        )));
    }
    Ok(Some(trimmed.to_string()))
}
