//! Rapid ID management for content records.
//!
//! This module contains rapid ID allocation, validation, repair, and index
//! creation logic.

use crate::database::*;
use crate::database::constants::MAX_RAPID_ALIAS_LENGTH;
use rusqlite::OptionalExtension;
use std::collections::HashSet;

/// Maximum valid value for rapid_id. Equivalent to `Number.MAX_SAFE_INTEGER` in JavaScript.
pub(super) const MAX_RAPID_ID: i64 = 9_007_199_254_740_991;

impl Database {
    /// Allocate the next available rapid_id for a new content record.
    ///
    /// Returns `MAX(rapid_id) + 1`. If that exceeds `MAX_RAPID_ID`, performs a
    /// linear scan from 1 to find the first unused slot.
    pub(super) fn allocate_next_rapid_id(&self) -> SqliteResult<i64> {
        let mut next_rapid_id: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(rapid_id), 0) + 1 FROM contents",
            [],
            |row| row.get(0),
        )?;

        if next_rapid_id > MAX_RAPID_ID {
            let mut candidate: i64 = 1;
            loop {
                let exists: Option<i64> = self
                    .conn
                    .query_row(
                        "SELECT id FROM contents WHERE rapid_id = ?1",
                        params![candidate],
                        |row| row.get(0),
                    )
                    .optional()?;
                if exists.is_none() {
                    next_rapid_id = candidate;
                    break;
                }
                candidate += 1;
                if candidate > MAX_RAPID_ID {
                    return Err(rusqlite::Error::InvalidParameterName(
                        "Rapid ID space exhausted".to_string(),
                    ));
                }
            }
        }

        Ok(next_rapid_id)
    }

    /// Ensure every content record has a valid, unique rapid_id.
    ///
    /// Scans all records ordered by `created_at`. Records with a missing,
    /// zero, or negative rapid_id are assigned the next available value.
    /// Existing valid rapid_ids are kept unchanged. Wraps around to scan from
    /// 1 when the next value would exceed `MAX_RAPID_ID`.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if rapid_id space is exhausted.
    pub(in crate::database) fn ensure_content_rapid_ids(&self) -> SqliteResult<()> {
        let mut row_stmt = self.conn.prepare(
            "SELECT id, rapid_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, Option<i64>)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<(i64, Option<i64>)>>>()?;

        let mut seen_rapid_ids: HashSet<i64> = HashSet::new();
        let mut max_rapid_id = 0_i64;
        let mut pending_assignments: Vec<i64> = Vec::new();

        for (content_id, current_rapid_id) in &rows {
            match current_rapid_id {
                Some(value) if *value > 0 && seen_rapid_ids.insert(*value) => {
                    if *value > max_rapid_id {
                        max_rapid_id = *value;
                    }
                }
                _ => pending_assignments.push(*content_id),
            }
        }

        let mut next_rapid_id = if seen_rapid_ids.is_empty() {
            1
        } else {
            max_rapid_id + 1
        };

        for content_id in pending_assignments {
            while seen_rapid_ids.contains(&next_rapid_id) {
                next_rapid_id += 1;
            }
            if next_rapid_id > MAX_RAPID_ID {
                next_rapid_id = 1;
                while seen_rapid_ids.contains(&next_rapid_id) {
                    next_rapid_id += 1;
                }
                if next_rapid_id > MAX_RAPID_ID {
                    return Err(rusqlite::Error::InvalidParameterName(
                        "Rapid ID space exhausted".to_string(),
                    ));
                }
            }
            self.conn.execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![next_rapid_id, content_id],
            )?;
            seen_rapid_ids.insert(next_rapid_id);
            next_rapid_id += 1;
        }

        Ok(())
    }

    /// Repair content records that have out-of-range or duplicate rapid_ids.
    ///
    /// Scans all records ordered by `created_at`. Records whose rapid_id is
    /// non-positive, exceeds `MAX_RAPID_ID`, or is a duplicate of an earlier
    /// record are reassigned to the next available value. Valid unique
    /// rapid_ids are kept unchanged.
    ///
    /// # Errors
    ///
    /// Returns `InvalidParameterName` if rapid_id space is exhausted.
    pub(in crate::database) fn repair_out_of_range_and_duplicate_rapid_ids(
        &self,
    ) -> SqliteResult<()> {
        let mut row_stmt = self.conn.prepare(
            "SELECT id, rapid_id
             FROM contents
             ORDER BY created_at ASC, id ASC",
        )?;
        let rows: Vec<(i64, i64)> = row_stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<SqliteResult<Vec<(i64, i64)>>>()?;

        let mut seen_rapid_ids: HashSet<i64> = HashSet::new();
        let mut needs_repair: Vec<i64> = Vec::new();

        for (content_id, current_rapid_id) in &rows {
            let is_out_of_range = *current_rapid_id <= 0 || *current_rapid_id > MAX_RAPID_ID;
            let is_duplicate = !seen_rapid_ids.insert(*current_rapid_id);

            if is_out_of_range || is_duplicate {
                needs_repair.push(*content_id);
            }
        }

        if needs_repair.is_empty() {
            return Ok(());
        }

        let mut next_rapid_id: i64 = if seen_rapid_ids.is_empty() {
            1
        } else {
            let mut max_seen = 0_i64;
            for id in &seen_rapid_ids {
                if *id > max_seen {
                    max_seen = *id;
                }
            }
            max_seen + 1
        };

        for content_id in needs_repair {
            while seen_rapid_ids.contains(&next_rapid_id) || next_rapid_id > MAX_RAPID_ID {
                if next_rapid_id > MAX_RAPID_ID {
                    next_rapid_id = 1;
                } else {
                    next_rapid_id += 1;
                }
            }
            self.conn.execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![next_rapid_id, content_id],
            )?;
            seen_rapid_ids.insert(next_rapid_id);
            next_rapid_id += 1;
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
    pub(in crate::database) fn create_content_indexes(&self) -> SqliteResult<()> {
        self.conn
            .execute("DROP INDEX IF EXISTS idx_contents_library_rapid_id", [])?;
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id
             ON contents(rapid_id)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_contents_library_position
             ON contents(library_id, position)",
            [],
        )?;
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_contents_library_fingerprint
             ON contents(library_id, content_fingerprint)",
            [],
        )?;
        self.conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_alias_lower
             ON contents(LOWER(rapid_alias)) WHERE rapid_alias IS NOT NULL",
            [],
        )?;

        Ok(())
    }
}

/// Validate a rapid alias string. Returns the trimmed value on success.
///
/// Rules: non-empty, only `[a-zA-Z0-9_-]`, at least 1 ASCII letter,
/// max `MAX_RAPID_ALIAS_LENGTH` chars. Empty string is treated as None
/// (clearing the alias).
pub(super) fn validate_rapid_alias(alias: &Option<String>) -> Result<Option<String>, rusqlite::Error> {
    let Some(value) = alias else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().any(|ch| !(ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')) {
        return Err(rusqlite::Error::InvalidParameterName(
            "Rapid Alias can only contain English letters, digits, hyphens, and underscores".to_string(),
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
