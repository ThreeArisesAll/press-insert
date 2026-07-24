//! Vocabulary / hotword dictionary store (`dictionary.json`).
//!
//! Mirrors Swift `Sources/PressInsertPersistence/DictionaryStore.swift` by name.
//! Lets legacy vocabulary seamlessly inherit after upgrades. **Do NOT** rename to `vocab.json`,
//! or user data will be lost.

use std::path::PathBuf;

use anyhow::{anyhow, Context, Result};
use parking_lot::Mutex;
use uuid::Uuid;

use super::shared::{atomic_write, data_dir, ensure_dir, read_or_default};
use crate::types::DictionaryEntry;

/// Mirrors Swift `Sources/PressInsertPersistence/DictionaryStore.swift` by name.
const VOCAB_FILE: &str = "dictionary.json";

pub struct DictionaryStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl DictionaryStore {
    pub fn new() -> Result<Self> {
        let dir = data_dir()?;
        ensure_dir(&dir)?;
        Ok(Self {
            path: dir.join(VOCAB_FILE),
            lock: Mutex::new(()),
        })
    }

    pub fn list(&self) -> Result<Vec<DictionaryEntry>> {
        let _guard = self.lock.lock();
        self.read_locked()
    }

    pub fn add(&self, phrase: String, note: Option<String>) -> Result<DictionaryEntry> {
        let _guard = self.lock.lock();
        let mut entries = self.read_locked()?;
        let entry = DictionaryEntry {
            id: Uuid::new_v4().to_string(),
            phrase,
            note,
            enabled: true,
            hits: 0,
            created_at: chrono::Utc::now().to_rfc3339(),
        };
        entries.insert(0, entry.clone());
        self.write_locked(&entries)?;
        Ok(entry)
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let _guard = self.lock.lock();
        let mut entries = self.read_locked()?;
        let before = entries.len();
        entries.retain(|e| e.id != id);
        if entries.len() == before {
            return Ok(());
        }
        self.write_locked(&entries)
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> Result<()> {
        let _guard = self.lock.lock();
        let mut entries = self.read_locked()?;
        let mut found = false;
        for entry in entries.iter_mut() {
            if entry.id == id {
                entry.enabled = enabled;
                found = true;
                break;
            }
        }
        if !found {
            return Err(anyhow!("dictionary entry {} not found", id));
        }
        self.write_locked(&entries)
    }

    /// Scans final text and accumulates `hits` for each enabled entry by occurrence count.
    ///
    /// Matching is case-insensitive substring scan: "Hello hello HELLO" counts as 3 hits.
    /// Returns total hit count accumulated this run, for caller to record in history.dictionary_entry_count.
    pub fn record_hits(&self, text: &str) -> Result<u64> {
        if text.is_empty() {
            return Ok(0);
        }
        let _guard = self.lock.lock();
        let mut entries = self.read_locked()?;
        if entries.is_empty() {
            return Ok(0);
        }
        let haystack = text.to_lowercase();
        let mut total: u64 = 0;
        let mut changed = false;
        for entry in entries.iter_mut() {
            if !entry.enabled {
                continue;
            }
            let needle = entry.phrase.trim().to_lowercase();
            if needle.is_empty() {
                continue;
            }
            let count = count_occurrences(&haystack, &needle);
            if count > 0 {
                entry.hits = entry.hits.saturating_add(count);
                total = total.saturating_add(count);
                changed = true;
            }
        }
        if changed {
            self.write_locked(&entries)?;
        }
        Ok(total)
    }

    fn read_locked(&self) -> Result<Vec<DictionaryEntry>> {
        read_or_default::<Vec<DictionaryEntry>>(&self.path)
    }

    fn write_locked(&self, entries: &[DictionaryEntry]) -> Result<()> {
        let json = serde_json::to_vec_pretty(entries).context("encode vocab failed")?;
        atomic_write(&self.path, &json)
    }
}

/// Counts non-overlapping occurrences of `needle` in `haystack`. Both inputs should already be lowercased by caller.
fn count_occurrences(haystack: &str, needle: &str) -> u64 {
    // ponytail: str::matches is already non-overlapping; empty pattern would over-count, guard it.
    if needle.is_empty() {
        return 0;
    }
    haystack.matches(needle).count() as u64
}

#[cfg(test)]
mod tests {
    use super::count_occurrences;

    #[test]
    fn count_occurrences_non_overlapping_and_empty_guard() {
        assert_eq!(count_occurrences("hello hello HELLO", "hello"), 2);
        assert_eq!(count_occurrences("aaa", "aa"), 1); // non-overlapping
        assert_eq!(count_occurrences("abc", ""), 0); // empty needle guarded
        assert_eq!(count_occurrences("", "x"), 0);
    }
}
