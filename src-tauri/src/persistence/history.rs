//! History is a single versioned envelope: the exact payload bytes and their HMAC
//! are published together. Corrupt and old split-file histories fail closed and
//! remain untouched for explicit user recovery; no migration or unsigned fallback.

use super::credentials::credentials_lock;
use super::shared::{atomic_write_private, data_dir, ensure_dir, HISTORY_CAP};
use crate::types::DictationSession;
use anyhow::{anyhow, Context, Result};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

const HISTORY_FILE: &str = "history.json";
const HISTORY_HMAC_KEY_LEN: usize = 32;

pub struct HistoryStore {
    path: PathBuf,
    lock: Mutex<()>,
}

impl HistoryStore {
    pub fn new() -> Result<Self> {
        let dir = data_dir()?;
        ensure_dir(&dir)?;
        Ok(Self {
            path: dir.join(HISTORY_FILE),
            lock: Mutex::new(()),
        })
    }

    pub fn list(&self) -> Result<Vec<DictationSession>> {
        let _guard = self.lock.lock();
        self.read_locked()
    }

    pub fn append(&self, session: DictationSession) -> Result<()> {
        self.append_with_retention(session, 0, None)
    }

    /// `retention_days == 0` matches old append behavior (no time-based cleanup).
    /// `> 0` prunes sessions older than N days after appending new entry; cleanup happens inline
    /// at write time, no background polling needed. Then subject to entry count cap:
    /// - `max_entries == None` → HISTORY_CAP (200)
    /// - `max_entries == Some(n)` → clamp to 5..=HISTORY_CAP, avoids user filling 0 / extremely large values.
    pub fn append_with_retention(
        &self,
        session: DictationSession,
        retention_days: u32,
        max_entries: Option<u32>,
    ) -> Result<()> {
        let _guard = self.lock.lock();
        let mut sessions = self.read_locked()?;
        // Prepend so the newest session is at index 0, matching the Swift impl.
        sessions.insert(0, session);
        if retention_days > 0 {
            let cutoff = chrono::Utc::now() - chrono::Duration::days(i64::from(retention_days));
            sessions.retain(|s| {
                chrono::DateTime::parse_from_rfc3339(&s.created_at)
                    .map(|t| t.with_timezone(&chrono::Utc) >= cutoff)
                    // Parsing failure → conservatively retain, avoid losing history due to bad timestamps.
                    .unwrap_or(true)
            });
        }
        let cap = max_entries
            .map(|n| (n as usize).clamp(5, HISTORY_CAP))
            .unwrap_or(HISTORY_CAP);
        if sessions.len() > cap {
            sessions.truncate(cap);
        }
        self.write_locked(&sessions)
    }

    /// Returns sessions within last N minutes (newest-first). `minutes == 0` → empty Vec,
    /// caller uses this to skip conversational polish path.
    pub fn recent_within_minutes(&self, minutes: u32) -> Result<Vec<DictationSession>> {
        if minutes == 0 {
            return Ok(Vec::new());
        }
        let _guard = self.lock.lock();
        let sessions = self.read_locked()?;
        let cutoff = chrono::Utc::now() - chrono::Duration::minutes(i64::from(minutes));
        // sessions is newest-first; sessions beyond the window are all older, take_while suffices.
        let filtered: Vec<DictationSession> = sessions
            .into_iter()
            .take_while(|s| {
                chrono::DateTime::parse_from_rfc3339(&s.created_at)
                    .map(|t| t.with_timezone(&chrono::Utc) >= cutoff)
                    .unwrap_or(false)
            })
            .collect();
        Ok(filtered)
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        let _guard = self.lock.lock();
        let mut sessions = self.read_locked()?;
        let original_len = sessions.len();
        sessions.retain(|s| s.id != id);
        if sessions.len() == original_len {
            return Ok(());
        }
        self.write_locked(&sessions)
    }

    pub fn clear(&self) -> Result<()> {
        let _guard = self.lock.lock();
        self.read_locked()?;
        self.write_locked(&[])
    }

    fn ensure_no_legacy_files(&self) -> Result<()> {
        for name in ["history.json.hmac", ".history_hmac_enrolled.v1"] {
            anyhow::ensure!(!self.path.with_file_name(name).try_exists()?, "Legacy history recovery files are present; archive them before starting new history");
        }
        Ok(())
    }

    fn read_locked(&self) -> Result<Vec<DictationSession>> {
        self.ensure_no_legacy_files()?;
        if !self.path.try_exists()? {
            return Ok(Vec::new());
        }
        let key = load_or_create_history_hmac_key(&self.path)?;
        read_history_with_key(&self.path, &key)
    }

    fn write_locked(&self, sessions: &[DictationSession]) -> Result<()> {
        self.ensure_no_legacy_files()?;
        let key = load_or_create_history_hmac_key(&self.path)?;
        write_history_with_key(&self.path, sessions, &key)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct HistoryEnvelope {
    version: u32,
    payload: String,
    hmac: String,
}

fn load_or_create_history_hmac_key(history_path: &Path) -> Result<Vec<u8>> {
    let _guard = credentials_lock().lock();
    let key_path = history_path.with_file_name("history_hmac.key");
    match fs::read_to_string(&key_path) {
        Ok(hex) => {
            let key = decode_hex(hex.trim())
                .map_err(|_| anyhow!("History key is invalid; recovery files were preserved"))?;
            anyhow::ensure!(
                key.len() == HISTORY_HMAC_KEY_LEN,
                "History key has invalid length; recovery files were preserved"
            );
            Ok(key)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            anyhow::ensure!(
                !history_path.try_exists()?,
                "History key is missing; recovery files were preserved"
            );
            let mut key = vec![0; HISTORY_HMAC_KEY_LEN];
            getrandom::fill(&mut key).map_err(|_| anyhow!("History key generation failed"))?;
            atomic_write_private(&key_path, encode_hex(&key).as_bytes())?;
            Ok(key)
        }
        Err(error) => Err(error).context("History key read failed; recovery files were preserved"),
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn decode_hex(s: &str) -> Result<Vec<u8>> {
    anyhow::ensure!(s.is_ascii() && s.len().is_multiple_of(2), "Invalid hex");
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(Into::into))
        .collect()
}

fn compute_history_hmac(key: &[u8], bytes: &[u8]) -> String {
    use hmac::{Hmac, Mac};
    let mut mac = <Hmac<sha2::Sha256> as Mac>::new_from_slice(key).expect("HMAC key");
    mac.update(bytes);
    encode_hex(&mac.finalize().into_bytes())
}

fn read_history_with_key(path: &Path, key: &[u8]) -> Result<Vec<DictationSession>> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error).context("History read failed"),
    };
    // Error messages deliberately omit serde errors: those can echo payload values.
    let envelope: HistoryEnvelope = serde_json::from_slice(&bytes).map_err(|_| anyhow!(
        "History format is invalid or obsolete; original files were preserved. Archive history.json, history.json.hmac and .history_hmac_enrolled.v1 before starting new history"))?;
    anyhow::ensure!(
        envelope.version == 1,
        "Unsupported history version; original file was preserved"
    );
    use subtle::ConstantTimeEq;
    let expected = compute_history_hmac(key, envelope.payload.as_bytes());
    anyhow::ensure!(
        bool::from(expected.as_bytes().ct_eq(envelope.hmac.as_bytes())),
        "History integrity check failed; original file was preserved"
    );
    serde_json::from_str(&envelope.payload)
        .map_err(|_| anyhow!("History payload is invalid; original file was preserved"))
}

fn write_history_with_key(path: &Path, sessions: &[DictationSession], key: &[u8]) -> Result<()> {
    let payload = serde_json::to_string(sessions).context("Encode history failed")?;
    let hmac = compute_history_hmac(key, payload.as_bytes());
    let bytes = serde_json::to_vec(&HistoryEnvelope {
        version: 1,
        payload,
        hmac,
    })?;
    atomic_write_private(path, &bytes)
}

#[cfg(test)]
mod tests {
    use super::super::shared::{with_atomic_write_fault, AtomicWriteFault};
    use super::*;

    fn session(id: &str) -> DictationSession {
        serde_json::from_value(serde_json::json!({
            "id": id, "createdAt": chrono::Utc::now().to_rfc3339(),
            "rawTranscript":"sensitive-test-marker", "finalText":"你好。", "mode":"light",
            "insertStatus":"inserted"
        }))
        .unwrap()
    }

    fn store(dir: &Path) -> HistoryStore {
        HistoryStore {
            path: dir.join(HISTORY_FILE),
            lock: Mutex::new(()),
        }
    }

    #[test]
    fn history_restart_append_delete_clear_retention_and_cap() {
        let dir = tempfile::tempdir().unwrap();
        let first = store(dir.path());
        first.append(session("old")).unwrap();
        let restarted = store(dir.path());
        assert_eq!(restarted.list().unwrap()[0].id, "old");
        for i in 0..205 {
            restarted.append(session(&i.to_string())).unwrap();
        }
        let items = restarted.list().unwrap();
        assert_eq!(items.len(), 200);
        assert_eq!(items[0].id, "204");
        restarted.delete("204").unwrap();
        assert_eq!(restarted.list().unwrap()[0].id, "203");
        let mut expired = session("expired");
        expired.created_at = (chrono::Utc::now() - chrono::Duration::days(30)).to_rfc3339();
        restarted.append(expired).unwrap();
        restarted
            .append_with_retention(session("new"), 7, Some(5))
            .unwrap();
        assert_eq!(restarted.list().unwrap().len(), 5);
        assert!(restarted.list().unwrap().iter().all(|s| s.id != "expired"));
        restarted.clear().unwrap();
        assert!(store(dir.path()).list().unwrap().is_empty());
    }

    #[test]
    fn corruption_blocks_all_mutations_and_preserves_recovery_material() {
        let dir = tempfile::tempdir().unwrap();
        let history = store(dir.path());
        history.append(session("old")).unwrap();
        let mut envelope: HistoryEnvelope =
            serde_json::from_slice(&fs::read(&history.path).unwrap()).unwrap();
        envelope.hmac = "invalid".into();
        fs::write(&history.path, serde_json::to_vec(&envelope).unwrap()).unwrap();
        let original = fs::read(&history.path).unwrap();
        for result in [
            history.list().map(|_| ()),
            history.append(session("new")),
            history.delete("old"),
            history.clear(),
        ] {
            let error = result.unwrap_err().to_string();
            assert!(!error.contains("sensitive-test-marker"));
            assert_eq!(fs::read(&history.path).unwrap(), original);
        }
    }

    #[test]
    fn write_and_publish_interruptions_preserve_old_history_and_staging() {
        for fault in [
            AtomicWriteFault::DuringWrite,
            AtomicWriteFault::BeforePublish,
        ] {
            let dir = tempfile::tempdir().unwrap();
            let history = store(dir.path());
            history.append(session("old")).unwrap();
            let old = fs::read(&history.path).unwrap();
            with_atomic_write_fault(fault, || assert!(history.append(session("new")).is_err()));
            assert_eq!(fs::read(&history.path).unwrap(), old);
            assert_eq!(store(dir.path()).list().unwrap()[0].id, "old");
            assert!(fs::read_dir(dir.path())
                .unwrap()
                .flatten()
                .any(|entry| entry.file_name().to_string_lossy().starts_with(".publish-")));
        }
    }

    #[test]
    fn old_files_missing_or_invalid_keys_are_never_rewritten() {
        let dir = tempfile::tempdir().unwrap();
        let history = store(dir.path());
        let old = serde_json::to_vec(&vec![session("old")]).unwrap();
        fs::write(&history.path, &old).unwrap();
        let sidecar = dir.path().join("history.json.hmac");
        fs::write(&sidecar, b"old-hmac").unwrap();
        assert!(history.append(session("new")).is_err());
        assert!(!dir.path().join("history_hmac.key").exists());
        for key in ["bad", &encode_hex(&[7; 32])] {
            fs::write(dir.path().join("history_hmac.key"), key).unwrap();
            assert!(history.append(session("new")).is_err());
            assert_eq!(fs::read(&history.path).unwrap(), old);
            assert_eq!(fs::read(&sidecar).unwrap(), b"old-hmac");
        }
    }

    #[cfg(unix)]
    #[test]
    fn history_is_private_before_publication() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let history = store(dir.path());
        history.append(session("new")).unwrap();
        for path in [&history.path, &dir.path().join("history_hmac.key")] {
            assert_eq!(
                fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }
    #[test]
    fn orphaned_legacy_checksum_blocks_new_history_without_discarding_recovery_material() {
        let root = tempfile::tempdir().unwrap();
        let history = store(root.path());
        let sidecar = root.path().join("history.json.hmac");
        fs::write(&sidecar, b"orphaned-checksum").unwrap();
        assert!(history.list().is_err());
        assert!(history.append(session("new")).is_err());
        assert!(history.clear().is_err());
        assert!(!history.path.exists());
        assert_eq!(fs::read(sidecar).unwrap(), b"orphaned-checksum");
    }
}
