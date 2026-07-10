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

    /// Ensure every content record has a valid, unique rapid_id.
    ///
    /// Scans all records ordered by `created_at`. Records whose rapid_id is
    /// NULL, non-positive, exceeds `MAX_RAPID_ID`, or is a duplicate of an
    /// earlier record are reassigned to the next available value. Valid unique
    /// rapid_ids are kept unchanged. Wraps around to scan from 1 when the next
    /// value would exceed `MAX_RAPID_ID`.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if rapid_id space is exhausted.
    pub(in crate::database) fn normalize_content_rapid_ids(&self) -> SqliteResult<()> {
        let mut row_stmt = self.conn.prepare(
            "SELECT id, rapid_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, Option<i64>)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<_>>>()?;

        let mut seen: HashSet<i64> = HashSet::new();
        let mut max_rapid_id = 0_i64;
        let mut pending: Vec<i64> = Vec::new();

        for (content_id, rapid_id) in &rows {
            match rapid_id {
                Some(v) if *v > 0 && *v <= MAX_RAPID_ID && seen.insert(*v) => {
                    max_rapid_id = max_rapid_id.max(*v);
                }
                _ => pending.push(*content_id),
            }
        }

        if pending.is_empty() {
            return Ok(());
        }

        let mut next = if seen.is_empty() { 1 } else { max_rapid_id + 1 };

        for content_id in pending {
            while seen.contains(&next) {
                next += 1;
            }
            if next > MAX_RAPID_ID {
                next = 1;
                while seen.contains(&next) {
                    next += 1;
                }
                if next > MAX_RAPID_ID {
                    return Err(rusqlite::Error::InvalidParameterName(
                        "Rapid ID space exhausted".to_string(),
                    ));
                }
            }
            self.conn.execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![next, content_id],
            )?;
            seen.insert(next);
            next += 1;
        }

        Ok(())
    }

    /// Create database indexes for the contents table.
    ///
    /// Drops the legacy `idx_contents_library_rapid_id` index if it exists,
    /// then creates:
    /// - `idx_contents_rapid_id` (unique) on `rapid_id`
    /// - `idx_contents_library_position` on `(library_id, position)`
    /// - `idx_contents_library_fingerprint` on `(library_id, content_fingerprint)`
    /// - `idx_contents_rapid_alias_lower` (unique) on `LOWER(rapid_alias)`
    pub(in crate::database) fn create_content_indexes(&self) -> SqliteResult<()> {
        self.conn.execute_batch(
            "DROP INDEX IF EXISTS idx_contents_library_rapid_id;
             CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id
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
