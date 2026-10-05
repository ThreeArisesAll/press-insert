//! User preferences JSON store (`preferences.json`).

use std::path::Path;

use anyhow::{Context, Result};
use parking_lot::{Mutex, MutexGuard};

use super::shared::{atomic_write, data_dir, ensure_dir};
use crate::types::{PreferencesSnapshot, UserPreferences};

const PREFERENCES_FILE: &str = "preferences.json";

pub struct PreferencesStore {
    path: std::path::PathBuf,
    state: Mutex<PreferencesSnapshot>,
    // Separate from state: commit side effects may read the accepted prefs.
    updates: Mutex<()>,
}

impl PreferencesStore {
    pub fn new() -> Result<Self> {
        let dir = data_dir()?;
        ensure_dir(&dir)?;
        let path = dir.join(PREFERENCES_FILE);
        let prefs = if path.exists() {
            read_preferences(&path).unwrap_or_else(|e| {
                log::warn!(
                    "[prefs] load {} failed, using defaults: {}",
                    path.display(),
                    e
                );
                UserPreferences::default()
            })
        } else {
            UserPreferences::default()
        };
        Ok(Self {
            path,
            state: Mutex::new(PreferencesSnapshot { prefs, revision: 0 }),
            updates: Mutex::new(()),
        })
    }

    #[cfg(test)]
    pub(crate) fn for_test(path: std::path::PathBuf, prefs: UserPreferences) -> Self {
        Self {
            path,
            state: Mutex::new(PreferencesSnapshot { prefs, revision: 0 }),
            updates: Mutex::new(()),
        }
    }

    pub fn get(&self) -> UserPreferences {
        self.state.lock().prefs.clone()
    }

    pub(crate) fn snapshot(&self) -> PreferencesSnapshot {
        self.state.lock().clone()
    }

    pub(crate) fn lock_updates(&self) -> MutexGuard<'_, ()> {
        self.updates.lock()
    }

    /// Only the settings commit writes production preferences.
    pub(crate) fn write(&self, prefs: UserPreferences) -> Result<()> {
        let mut guard = self.state.lock();
        let json = serde_json::to_vec_pretty(&prefs).context("encode prefs failed")?;
        atomic_write(&self.path, &json)?;
        guard.prefs = prefs;
        guard.revision += 1;
        Ok(())
    }
}

fn read_preferences(path: &Path) -> Result<UserPreferences> {
    if !path.exists() {
        return Ok(UserPreferences::default());
    }
    let bytes = std::fs::read(path).with_context(|| format!("read failed: {}", path.display()))?;
    if bytes.is_empty() {
        return Ok(UserPreferences::default());
    }
    let prefs = serde_json::from_slice::<UserPreferences>(&bytes)
        .with_context(|| format!("decode failed: {}", path.display()))?;

    // issue #440: Old version may have written legacy default `streamingInsert:false` to preferences.json.
    // Deserialization migrates it to true in memory, but the migration marker must also be persisted,
    // otherwise every startup sees "old file" state and cannot represent user's subsequent manual
    // durable opt-out.
    let streaming_default_migrated = serde_json::from_slice::<serde_json::Value>(&bytes)
        .ok()
        .and_then(|value| {
            value
                .get("streamingInsertDefaultMigrated")
                .and_then(|flag| flag.as_bool())
        })
        .unwrap_or(false);
    if !streaming_default_migrated {
        match serde_json::to_vec_pretty(&prefs)
            .context("encode prefs failed")
            .and_then(|json| atomic_write(path, &json))
        {
            Ok(()) => log::info!("[prefs] migrated streamingInsert default marker"),
            Err(err) => log::warn!(
                "[prefs] failed to persist streamingInsert migration marker for {}: {}",
                path.display(),
                err
            ),
        }
    }

    Ok(prefs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn rapid_rules_commit_is_one_snapshot_and_survives_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prefs.json");
        let store = PreferencesStore::for_test(path.clone(), UserPreferences::default());
        let mut prefs = store.get();
        prefs.rapid_rules.separator = ", ".into();
        prefs.rapid_rules.sentence_end = "。".into();
        store.write(prefs.clone()).unwrap();
        let frozen = store.get().rapid_rules;
        assert_eq!(read_preferences(&path).unwrap().rapid_rules, frozen);
        let mut next = prefs.clone();
        next.rapid_rules.enabled = false;
        super::super::shared::with_atomic_write_fault(
            super::super::shared::AtomicWriteFault::BeforePublish,
            || assert!(store.write(next.clone()).is_err()),
        );
        assert_eq!(store.get().rapid_rules, frozen);
        store.write(next).unwrap();
        assert_eq!(
            store.get().rapid_rules.effective(),
            (String::new(), String::new())
        );
        assert_eq!(frozen.effective(), (", ".into(), "。".into()));
    }

    #[test]
    fn accepted_snapshot_advances_only_after_persistence_and_keeps_revision_off_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let store = PreferencesStore {
            path: path.clone(),
            state: Mutex::new(PreferencesSnapshot {
                prefs: UserPreferences::default(),
                revision: 0,
            }),
            updates: Mutex::new(()),
        };
        let mut prefs = store.get();
        prefs.microphone_device_name = "accepted-microphone".into();
        store.write(prefs.clone()).unwrap();
        assert_eq!(store.snapshot().prefs, prefs);
        assert_eq!(store.snapshot().revision, 1);
        let disk: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(disk["microphoneDeviceName"], "accepted-microphone");
        assert!(disk.get("revision").is_none());
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        let mut rejected = prefs.clone();
        rejected.microphone_device_name = "rejected-microphone".into();
        assert!(store.write(rejected).is_err());
        assert_eq!(store.snapshot().prefs, prefs);
        assert_eq!(store.snapshot().revision, 1);
    }

    #[test]
    fn legacy_streaming_insert_false_is_migrated_and_marker_is_persisted() {
        let tmp: PathBuf =
            std::env::temp_dir().join(format!("press-insert-prefs-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).expect("create temp dir");
        let path = tmp.join("preferences.json");
        fs::write(
            &path,
            r#"{
                "streamingInsert": false,
                "streamingInsertSaveClipboard": true
            }"#,
        )
        .expect("write legacy prefs");

        let prefs = read_preferences(&path).expect("read prefs");
        assert!(prefs.streaming_insert);
        assert!(prefs.streaming_insert_default_migrated);

        let saved: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).expect("read saved prefs"))
                .expect("decode saved prefs");
        assert_eq!(
            saved
                .get("streamingInsert")
                .and_then(|value| value.as_bool()),
            Some(true)
        );
        assert_eq!(
            saved
                .get("streamingInsertDefaultMigrated")
                .and_then(|value| value.as_bool()),
            Some(true)
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
