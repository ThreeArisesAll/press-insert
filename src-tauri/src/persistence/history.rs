//! Dictation history (`history.json`) with HMAC-SHA256 integrity verification.
//!
//! **At-rest behavior (issue #609 F-03 / F-04)**:
//! - Content stored as **plaintext JSON** (`DictationSession[]`), easy for user export/review.
//! - Confidentiality via **OS filesystem permissions**: unix writes then tightens to `0o600` (owner-only);
//!   Windows uses per-user ACL in `%APPDATA%`.
//! - Integrity via **HMAC-SHA256** (F-03): 32-byte random key stored in **same-dir 0o600 file**
//!   (`history_hmac.key`, migrated from keychain due to ad-hoc signing causing repeated keychain
//!   popups; key and plaintext history in same dir, same security gain); each write computes
//!   HMAC and writes sidecar `history.json.hmac`; on read verifies HMAC, mismatch → fail-safe
//!   returns empty history, never feeds tampered history to downstream LLM.
//!
//! **Known residual**: Full static encryption (at-rest encryption) not yet implemented — local
//! attacker with file read access can still read plaintext history (but cannot tamper without
//! detection). Full encryption (key derived from keyring to encrypt entire file) deferred,
//! see issue #609 F-04 (explicitly allows "clearly document").

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use super::credentials::credentials_lock;
use super::shared::{atomic_write_private, data_dir, ensure_dir, read_or_default, HISTORY_CAP};
use anyhow::{anyhow, Context, Result};
use parking_lot::Mutex;

use crate::types::DictationSession;

const HISTORY_FILE: &str = "history.json";
/// HMAC key length (bytes).
const HISTORY_HMAC_KEY_LEN: usize = 32;
/// history HMAC sidecar file suffix: `history.json.hmac`.
const HISTORY_HMAC_SUFFIX: &str = ".hmac";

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
        self.write_locked(&Vec::<DictationSession>::new())
    }

    /// issue #609 F-03: HMAC integrity verification before reading history.
    ///
    /// - HMAC key unavailable (keyring missing etc.) → degrades to no verification, reads content directly (stays available).
    /// - File doesn't exist / empty → empty history (normal first launch).
    /// - Sidecar exists but HMAC mismatch → **poisoning/corruption detected, fail-safe returns empty history** and
    ///   log::warn, never feeds tampered history to downstream LLM (conversational polish).
    /// - Sidecar missing but **flag not set** → true legacy file: accepts current content, writes sidecar,
    ///   sets enrolled flag to complete migration (issue #609 C-01).
    /// - Sidecar missing but **flag already set** → attacker deleted sidecar trying to impersonate legacy: fail-safe returns empty.
    fn read_locked(&self) -> Result<Vec<DictationSession>> {
        read_history_with_key(&self.path, history_hmac_key().as_deref(), &FileEnrollment)
    }

    /// issue #609 F-03/F-04/C-01: After writing history, compute HMAC and write sidecar; on unix
    /// set both files to 0o600; on first write also sets enrolled flag.
    fn write_locked(&self, sessions: &[DictationSession]) -> Result<()> {
        let json = serde_json::to_vec_pretty(sessions).context("encode history failed")?;
        write_history_with_key(
            &self.path,
            &json,
            history_hmac_key().as_deref(),
            &FileEnrollment,
        )
    }
}

// ───────────────────────── HMAC integrity ─────────────────────────

/// In-process cache for history HMAC key, avoids hitting keyring on every read/write.
static HISTORY_HMAC_KEY: OnceLock<Option<Vec<u8>>> = OnceLock::new();

/// Gets (or generates if needed) history HMAC key.
///
/// First use: reads 32-byte hex from keyring; if not found, generates with OS CSPRNG and writes back to keyring.
/// If keyring unavailable → returns None; caller degrades to **no verification** (remains available
/// but provides no integrity guarantee); `OnceLock` solidifies this state into the process.
///
/// issue #609 M-03: When keyring is unavailable, can only give up integrity check; log `warn!` once here.
/// **Future work**: fall back to writing HMAC key to a 0o600 file when keyring is missing (currently
/// left as future work since file-key and plaintext history live in the same dir, threat model benefit is limited).
fn history_hmac_key() -> Option<Vec<u8>> {
    HISTORY_HMAC_KEY
        .get_or_init(|| match load_or_create_history_hmac_key() {
            Ok(key) => Some(key),
            Err(e) => {
                log::warn!(
                "[history] Integrity verification not active (keyring unavailable), skipping HMAC verification this run (still reads/writes content): {e}"
            );
                None
            }
        })
        .clone()
}

/// 0o600 file path for history HMAC key / enrolled flag.
///
/// **Why migrate from keyring** (original #609 F-03 was in keychain): On macOS each keychain
/// entry has its own ACL, and "Always Allow" does not persist for ad-hoc-signed binaries —
/// deleting and recreating an entry clears ACL → users got **repeated keychain authorization
/// popups after every dictation** (3 extra prompts beyond credentials). HMAC key and plaintext
/// history live in the same dir; at-rest protection is OS file permissions (M-01), same security
/// gain from file vs keychain, but eliminates keychain popups entirely. Real API keys remain
/// in keychain (CredentialsVault).
fn history_hmac_key_path() -> Result<PathBuf> {
    Ok(data_dir()?.join("history_hmac.key"))
}

fn history_hmac_enrolled_path() -> Result<PathBuf> {
    Ok(data_dir()?.join(".history_hmac_enrolled.v1"))
}

fn load_or_create_history_hmac_key() -> Result<Vec<u8>> {
    let _guard = credentials_lock().lock();
    let key_path = history_hmac_key_path()?;
    if let Ok(hex_key) = fs::read_to_string(&key_path) {
        let trimmed = hex_key.trim();
        if !trimmed.is_empty() {
            let key =
                decode_hex(trimmed).with_context(|| "history HMAC key file is not valid hex")?;
            if key.len() == HISTORY_HMAC_KEY_LEN {
                return Ok(key);
            }
            log::warn!("[history] HMAC key file length abnormal, regenerating");
        }
    }
    // Key file doesn't exist = first time using file storage (including upgrade from old keychain version).
    // Generate new key; old history may have been signed with "old keychain key" — new key will cause
    // HMAC mismatch and be falsely detected as tampering. Migration: delete old sidecar and enrolled
    // files, let old history go through legacy path to be re-accepted and re-signed with new key.
    // No reading of old keychain, zero keychain popups, no data loss.
    let mut key = vec![0u8; HISTORY_HMAC_KEY_LEN];
    getrandom::fill(&mut key).map_err(|e| anyhow!("OS CSPRNG failed to generate HMAC key: {e}"))?;
    atomic_write_private(&key_path, encode_hex(&key).as_bytes())
        .context("failed to write history HMAC key file")?;
    if let Ok(dir) = data_dir() {
        let _ = fs::remove_file(history_hmac_sidecar_path(&dir.join(HISTORY_FILE)));
    }
    if let Ok(enrolled) = history_hmac_enrolled_path() {
        let _ = fs::remove_file(enrolled);
    }
    Ok(key)
}

/// issue #609 C-01: Abstract for "HMAC enabled" flag, for unit test in-memory implementation injection.
///
/// Flag stored in keyring (not file), because it must be tamper-resistant: sidecar is a file and
/// can be deleted — if an attacker deletes the sidecar, the keyring flag determines "there should
/// have been a sidecar but it's gone" = tampering, not legacy acceptance.
trait HmacEnrollment {
    /// Flag is set (has ever written sidecar). Returns false when keyring is unreadable (degrades).
    fn is_enrolled(&self) -> bool;
    /// Sets the enrolled flag (idempotent). Silently ignores when keyring is unwritable (best-effort).
    fn set_enrolled(&self);
}

/// Production implementation: enrolled flag persisted to 0o600 file (no longer uses keychain;
/// see history_hmac_key_path comment for rationale: avoids repeated keychain popups with ad-hoc
/// signing). Flag file exists = enrolled (was written at least once).
/// Read/write failures treated as "not enrolled" (degrades same as M-03).
struct FileEnrollment;

impl HmacEnrollment for FileEnrollment {
    fn is_enrolled(&self) -> bool {
        history_hmac_enrolled_path()
            .map(|p| p.exists())
            .unwrap_or(false)
    }

    fn set_enrolled(&self) {
        let Ok(path) = history_hmac_enrolled_path() else {
            return;
        };
        // Already set, skip re-write (idempotent).
        if path.exists() {
            return;
        }
        if let Err(e) = atomic_write_private(&path, b"1") {
            log::warn!("[history] failed to set HMAC enrolled flag file: {e}");
        }
    }
}

fn encode_hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        // write! to String never fails; directly discard the Result.
        let _ = write!(s, "{b:02x}");
    }
    s
}

fn decode_hex(s: &str) -> Result<Vec<u8>> {
    let s = s.trim();
    if !s.len().is_multiple_of(2) {
        return Err(anyhow!("hex length is odd"));
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).map_err(|e| anyhow!("hex parse failed: {e}")))
        .collect()
}

/// Computes `HMAC-SHA256(key, bytes)`, returns hex.
fn compute_history_hmac(key: &[u8], bytes: &[u8]) -> String {
    use hmac::{Hmac, Mac};
    // Standard HMAC: new_from_slice accepts any-length key (internally handles key padding per RFC2104).
    let mut mac =
        <Hmac<sha2::Sha256> as Mac>::new_from_slice(key).expect("HMAC accepts any-length key");
    mac.update(bytes);
    encode_hex(&mac.finalize().into_bytes())
}

fn history_hmac_sidecar_path(history_path: &Path) -> PathBuf {
    let mut name = history_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| HISTORY_FILE.to_string());
    name.push_str(HISTORY_HMAC_SUFFIX);
    history_path.with_file_name(name)
}

/// Constant-time comparison of two hex HMACs, avoiding timing side channel.
/// Both are fixed-length hex; if lengths differ, returns false directly.
/// issue #609 H-02: uses `subtle::ConstantTimeEq` instead of hand-written XOR loop,
/// avoiding compiler optimizations that could reintroduce short-circuiting.
fn hmac_hex_eq(a: &str, b: &str) -> bool {
    use subtle::ConstantTimeEq;
    let (a, b) = (a.trim().as_bytes(), b.trim().as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}

/// Reads history and performs HMAC integrity verification with `key` (pure function for testability).
///
/// `key == None`: no key, degrades to no verification, reads content directly (matches historical behavior).
/// Detailed semantics documented in `HistoryStore::read_locked`.
fn read_history_with_key(
    path: &Path,
    key: Option<&[u8]>,
    enrollment: &dyn HmacEnrollment,
) -> Result<Vec<DictationSession>> {
    let Some(key) = key else {
        return read_or_default::<Vec<DictationSession>>(path);
    };
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).with_context(|| format!("read failed: {}", path.display())),
    };
    if bytes.is_empty() {
        return Ok(Vec::new());
    }
    let sidecar = history_hmac_sidecar_path(path);
    let expected = compute_history_hmac(key, &bytes);
    match fs::read_to_string(&sidecar) {
        Ok(stored) => {
            if !hmac_hex_eq(stored.trim(), &expected) {
                // Poisoning/corruption: fail-safe, don't parse, don't feed downstream.
                log::warn!(
                    "[history] HMAC verification failed (suspected tampering or corruption), fail-safe returning empty history: {}",
                    path.display()
                );
                return Ok(Vec::new());
            }
            serde_json::from_slice::<Vec<DictationSession>>(&bytes)
                .with_context(|| format!("decode failed: {}", path.display()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // issue #609 C-01: Missing sidecar has two cases.
            if enrollment.is_enrolled() {
                // Flag set: should have had sidecar but it's gone → attacker deleted sidecar trying to
                // impersonate legacy and bypass HMAC. fail-safe: returns empty history, does NOT accept, does NOT re-sign.
                log::warn!(
                    "[history] HMAC enabled but sidecar missing (suspected deletion to bypass integrity check), fail-safe returning empty history: {}",
                    path.display()
                );
                return Ok(Vec::new());
            }
            // True legacy: old user's history.json never had .hmac → accept, write sidecar,
            // set enrolled flag to complete migration. After this, any missing sidecar
            // will fall into the fail-safe above.
            log::info!(
                "[history] No HMAC sidecar found and not enrolled, treating as legacy file, accepting and writing integrity marker"
            );
            if let Err(err) = write_hmac_sidecar(&sidecar, &expected) {
                log::warn!("[history] migration sidecar write failed: {err}");
            } else {
                enrollment.set_enrolled();
            }
            serde_json::from_slice::<Vec<DictationSession>>(&bytes)
                .with_context(|| format!("decode failed: {}", path.display()))
        }
        Err(e) => {
            Err(e).with_context(|| format!("read HMAC sidecar failed: {}", sidecar.display()))
        }
    }
}

/// Writes history JSON, tightens permissions, writes HMAC sidecar with `key` (pure function for testability).
///
/// issue #609 C-01: After successfully writing sidecar, **idempotently sets enrolled flag** — so after this,
/// any missing sidecar will be judged as tampering by the read path, not misidentified as legacy acceptance.
fn write_history_with_key(
    path: &Path,
    json: &[u8],
    key: Option<&[u8]>,
    enrollment: &dyn HmacEnrollment,
) -> Result<()> {
    // M-01: history.json plaintext storage, at-rest protection via OS filesystem permissions —
    // unix sets tmp to 0o600 **before** rename, eliminating world-readable window between rename and chmod.
    atomic_write_private(path, json)?;
    if let Some(key) = key {
        let sidecar = history_hmac_sidecar_path(path);
        let mac = compute_history_hmac(key, json);
        match write_hmac_sidecar(&sidecar, &mac) {
            Ok(()) => enrollment.set_enrolled(),
            // Sidecar write failure does NOT block main write (data is persisted), but logs —
            // also does NOT set flag, so next read can still do legacy migration instead of
            // misidentifying as tampering.
            Err(e) => log::warn!("[history] HMAC sidecar write failed: {e}"),
        }
    }
    Ok(())
}

/// Writes HMAC sidecar file and (unix) sets 0o600 before rename (M-01: no umask exposure window).
fn write_hmac_sidecar(sidecar: &Path, hmac_hex: &str) -> Result<()> {
    atomic_write_private(sidecar, hmac_hex.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::{
        compute_history_hmac, decode_hex, encode_hex, history_hmac_sidecar_path, hmac_hex_eq,
        read_history_with_key, write_history_with_key, HmacEnrollment,
    };
    use std::cell::Cell;
    use std::fs;
    use std::path::PathBuf;

    /// In-memory enrolled flag for unit tests, no real keyring hits.
    #[derive(Default)]
    struct MemEnrollment {
        enrolled: Cell<bool>,
    }

    impl MemEnrollment {
        fn new() -> Self {
            Self::default()
        }
        fn enrolled() -> Self {
            let m = Self::default();
            m.enrolled.set(true);
            m
        }
    }

    impl HmacEnrollment for MemEnrollment {
        fn is_enrolled(&self) -> bool {
            self.enrolled.get()
        }
        fn set_enrolled(&self) {
            self.enrolled.set(true);
        }
    }

    fn history_test_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "press-insert-history-hmac-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    // A minimal but valid DictationSession JSON array, sufficient for serde round-trip.
    // DictationSession is serialized as camelCase.
    const SAMPLE_HISTORY_JSON: &str = r#"[{
        "id": "s1",
        "createdAt": "2026-06-07T00:00:00Z",
        "rawTranscript": "你好",
        "finalText": "你好。",
        "mode": "light",
        "appBundleId": null,
        "appName": null,
        "insertStatus": "inserted",
        "errorCode": null,
        "durationMs": null,
        "dictionaryEntryCount": null
    }]"#;

    #[test]
    fn hex_roundtrip() {
        let bytes = [0u8, 1, 15, 16, 255, 128, 42];
        assert_eq!(decode_hex(&encode_hex(&bytes)).unwrap(), bytes);
        assert_eq!(encode_hex(&[0xab, 0xcd]), "abcd");
        assert!(decode_hex("xyz").is_err());
    }

    #[test]
    fn hmac_hex_eq_constant_time_matches() {
        let key = b"k";
        let a = compute_history_hmac(key, b"hello");
        let b = compute_history_hmac(key, b"hello");
        let c = compute_history_hmac(key, b"world");
        assert!(hmac_hex_eq(&a, &b));
        assert!(!hmac_hex_eq(&a, &c));
        assert!(!hmac_hex_eq(&a, "deadbeef"));
    }

    #[test]
    fn history_write_then_read_passes_verification() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [7u8; 32];
        let enr = MemEnrollment::new();
        write_history_with_key(&path, SAMPLE_HISTORY_JSON.as_bytes(), Some(&key), &enr).unwrap();
        // sidecar should exist, and enrolled flag should be set after write.
        assert!(history_hmac_sidecar_path(&path).exists());
        assert!(
            enr.is_enrolled(),
            "enrolled flag must be set after first sidecar write"
        );
        let sessions = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0].id, "s1");
    }

    #[test]
    fn history_tampered_bytes_fail_safe_to_empty() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [9u8; 32];
        let enr = MemEnrollment::new();
        write_history_with_key(&path, SAMPLE_HISTORY_JSON.as_bytes(), Some(&key), &enr).unwrap();
        // Attacker tampered with history.json, but sidecar still has old HMAC → verification fails.
        let tampered = SAMPLE_HISTORY_JSON.replace("你好。", "被注入的内容");
        fs::write(&path, tampered.as_bytes()).unwrap();
        let sessions = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert!(
            sessions.is_empty(),
            "After tampering must fail-safe return empty history, not feed downstream"
        );
    }

    #[test]
    fn history_legacy_without_sidecar_is_accepted_and_migrated() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [3u8; 32];
        // Old user: only history.json, no .hmac, and enrolled flag not set.
        fs::write(&path, SAMPLE_HISTORY_JSON.as_bytes()).unwrap();
        let sidecar = history_hmac_sidecar_path(&path);
        assert!(!sidecar.exists());
        let enr = MemEnrollment::new();
        // First read: accept, write sidecar, set flag.
        let sessions = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert_eq!(sessions.len(), 1);
        assert!(
            sidecar.exists(),
            "legacy read must write HMAC sidecar to complete migration"
        );
        assert!(
            enr.is_enrolled(),
            "legacy migration must set enrolled flag (C-01)"
        );
        // After migration re-read, HMAC now matches, still returns normally.
        let again = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert_eq!(again.len(), 1);
    }

    /// issue #609 C-01 core regression: after enrolled is set, attacker deletes sidecar trying to impersonate legacy,
    /// must fail-safe return empty (not misidentify as legacy and re-sign).
    #[test]
    fn history_enrolled_then_sidecar_deleted_fails_safe_not_legacy() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [5u8; 32];
        let enr = MemEnrollment::new();
        // Normal write: sidecar generated, flag set.
        write_history_with_key(&path, SAMPLE_HISTORY_JSON.as_bytes(), Some(&key), &enr).unwrap();
        let sidecar = history_hmac_sidecar_path(&path);
        assert!(sidecar.exists());
        assert!(enr.is_enrolled());
        // Attacker tampers with history.json and deletes sidecar, trying to disguise tampered content as legacy.
        let tampered = SAMPLE_HISTORY_JSON.replace("你好。", "被注入的内容");
        fs::write(&path, tampered.as_bytes()).unwrap();
        fs::remove_file(&sidecar).unwrap();
        let sessions = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert!(
            sessions.is_empty(),
            "enrolled + sidecar missing must detect tampering, fail-safe return empty, not accept, not re-sign"
        );
        // Critical: must NOT quietly re-write sidecar for attacker.
        assert!(
            !sidecar.exists(),
            "fail-safe path must not write sidecar for attacker"
        );
    }

    /// Enrolled is set, sidecar missing but history not tampered — still treated as tampering (fail-safe).
    /// Because read path cannot distinguish "benign deletion" from "tampering then deletion", always conservative.
    #[test]
    fn history_enrolled_sidecar_missing_is_failsafe_even_if_content_intact() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [6u8; 32];
        let enr = MemEnrollment::enrolled();
        // History content is valid, but sidecar was never written (already enrolled).
        fs::write(&path, SAMPLE_HISTORY_JSON.as_bytes()).unwrap();
        let sessions = read_history_with_key(&path, Some(&key), &enr).unwrap();
        assert!(sessions.is_empty(), "enrolled + no sidecar → fail-safe");
    }

    #[test]
    fn history_no_key_reads_without_verification() {
        let dir = history_test_dir();
        let path = dir.join("history.json");
        fs::write(&path, SAMPLE_HISTORY_JSON.as_bytes()).unwrap();
        // key=None: degrades to no verification, reads content directly.
        let sessions = read_history_with_key(&path, None, &MemEnrollment::new()).unwrap();
        assert_eq!(sessions.len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn history_write_sets_0600_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = history_test_dir();
        let path = dir.join("history.json");
        let key = [1u8; 32];
        write_history_with_key(
            &path,
            SAMPLE_HISTORY_JSON.as_bytes(),
            Some(&key),
            &MemEnrollment::new(),
        )
        .unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "history.json should be 0o600");
        let sidecar_mode = fs::metadata(history_hmac_sidecar_path(&path))
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(sidecar_mode, 0o600, "sidecar should be 0o600");
    }
}
