//! Shared path helpers and atomic I/O utilities used by all persistence stores.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use std::io::Write;

/// Hard cap on history entries and recordings count.
pub(crate) const HISTORY_CAP: usize = 200;

// ───────────────────────── path helpers ─────────────────────────

const DESKTOP_E2E_ENV: &str = "PRESSINSERT_DESKTOP_E2E";
const E2E_DATA_DIR_ENV: &str = "PRESSINSERT_E2E_DATA_DIR";
const E2E_CREDENTIAL_NAMESPACE_ENV: &str = "PRESSINSERT_E2E_CREDENTIAL_NAMESPACE";

fn required_e2e_value(name: &str, value: Option<&str>) -> Result<String> {
    value
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .with_context(|| {
            format!(
                "{name} must be set when {DESKTOP_E2E_ENV}=1; refusing to use production storage"
            )
        })
}

fn e2e_settings(
    desktop_e2e: Option<&str>,
    data_dir: Option<&str>,
    credential_namespace: Option<&str>,
) -> Result<Option<(PathBuf, String)>> {
    if desktop_e2e != Some("1") {
        return Ok(None);
    }
    Ok(Some((
        PathBuf::from(required_e2e_value(E2E_DATA_DIR_ENV, data_dir)?),
        required_e2e_value(E2E_CREDENTIAL_NAMESPACE_ENV, credential_namespace)?,
    )))
}

fn current_e2e_settings() -> Result<Option<(PathBuf, String)>> {
    e2e_settings(
        std::env::var(DESKTOP_E2E_ENV).ok().as_deref(),
        std::env::var(E2E_DATA_DIR_ENV).ok().as_deref(),
        std::env::var(E2E_CREDENTIAL_NAMESPACE_ENV).ok().as_deref(),
    )
}

/// Returns the isolated desktop-E2E data root. E2E mode fails closed when the
/// harness did not provide one, so persistence cannot fall back to production.
pub(crate) fn e2e_data_dir_override() -> Result<Option<PathBuf>> {
    Ok(current_e2e_settings()?.map(|(data_dir, _)| data_dir))
}

/// Applies the desktop-E2E namespace to a credential service name. Production
/// service names remain byte-for-byte unchanged.
pub(crate) fn credential_service_name(service: &str) -> Result<String> {
    Ok(match current_e2e_settings()? {
        Some((_, namespace)) => format!("{service}.e2e.{namespace}"),
        None => service.to_string(),
    })
}

#[cfg(test)]
pub(crate) fn data_dir() -> Result<PathBuf> {
    static TEST_DATA_DIR: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
    let dir = TEST_DATA_DIR.get_or_init(|| {
        tempfile::Builder::new()
            .prefix("press-insert-tests-")
            .tempdir()
            .expect("create isolated persistence test directory")
    });
    Ok(dir.path().to_path_buf())
}

#[cfg(all(not(test), target_os = "macos"))]
pub(crate) fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = e2e_data_dir_override()? {
        return Ok(dir);
    }
    let home = std::env::var("HOME").context("HOME not set")?;
    Ok(PathBuf::from(home)
        .join("Library")
        .join("Application Support")
        .join("PressInsert"))
}

#[cfg(all(not(test), target_os = "windows"))]
pub(crate) fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = e2e_data_dir_override()? {
        return Ok(dir);
    }
    let appdata = std::env::var("APPDATA").context("APPDATA not set")?;
    Ok(PathBuf::from(appdata).join("PressInsert"))
}

#[cfg(all(not(test), unix, not(target_os = "macos")))]
pub(crate) fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = e2e_data_dir_override()? {
        return Ok(dir);
    }
    if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
        if !xdg.is_empty() {
            return Ok(PathBuf::from(xdg).join("PressInsert"));
        }
    }
    let home = std::env::var("HOME").context("HOME not set")?;
    Ok(PathBuf::from(home)
        .join(".local")
        .join("share")
        .join("PressInsert"))
}

pub(crate) fn ensure_dir(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir).with_context(|| format!("create dir failed: {}", dir.display()))?;
    Ok(())
}

/// Recordings archive directory: `<data_dir>/recordings/`.
/// Only has content when user enables `prefs.record_audio_for_debug` (one `<session_id>.wav` per session).
/// Also subject to `history_retention_days` cleanup (old recordings pruned when new ones are written).
pub fn recordings_root() -> Result<PathBuf> {
    let dir = data_dir()?.join("recordings");
    ensure_dir(&dir)?;
    Ok(dir)
}

/// Dual-cap cleanup of `recordings/*.wav`:
/// - `retention_days > 0` → deletes entries older than N days (reuses history retention logic).
/// - `max_entries == Some(n)` → keeps newest n entries by mtime in reverse order (clamped to 1..=HISTORY_CAP);
///   `None` falls back to HISTORY_CAP (200) hard cap to prevent unbounded growth.
///
/// Caller: before creating each new recording. Failures only log a warn, never affect main path.
pub fn prune_recordings(retention_days: u32, max_entries: Option<u32>) -> Result<()> {
    let dir = match data_dir() {
        Ok(d) => d.join("recordings"),
        Err(_) => return Ok(()),
    };
    if !dir.exists() {
        return Ok(());
    }

    // Step 1: Cleanup by day. Only scan .wav files, keeping consistent with step 2;
    // files with unreadable metadata are treated as "expired" — orphaned files from
    // fs corruption or future format inconsistencies should be recycled rather than accumulated indefinitely.
    if retention_days > 0 {
        let cutoff = std::time::SystemTime::now()
            - std::time::Duration::from_secs(u64::from(retention_days) * 24 * 3600);
        for entry in fs::read_dir(&dir).context("read recordings dir")?.flatten() {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("wav") {
                continue;
            }
            let modified = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .unwrap_or(std::time::UNIX_EPOCH);
            if modified < cutoff {
                if let Err(err) = fs::remove_file(&path) {
                    log::warn!("[recordings] prune (days) remove failed for {path:?}: {err}");
                }
            }
        }
    }

    // Step 2: Cleanup by count. Remaining wavs sorted by mtime descending; delete those exceeding cap.
    let cap = max_entries
        .map(|n| (n as usize).clamp(1, HISTORY_CAP))
        .unwrap_or(HISTORY_CAP);
    let mut entries: Vec<(PathBuf, std::time::SystemTime)> = fs::read_dir(&dir)
        .context("read recordings dir")?
        .flatten()
        .filter_map(|e| {
            let path = e.path();
            // Only look at .wav to avoid accidentally deleting future archive file types.
            if path.extension().and_then(|ext| ext.to_str()) != Some("wav") {
                return None;
            }
            let modified = e.metadata().ok()?.modified().ok()?;
            Some((path, modified))
        })
        .collect();
    if entries.len() <= cap {
        return Ok(());
    }
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.1));
    for (path, _) in entries.into_iter().skip(cap) {
        if let Err(err) = fs::remove_file(&path) {
            log::warn!(
                "[recordings] prune (count) remove failed for {:?}: {err}",
                path
            );
        }
    }
    Ok(())
}

/// Recording file path for a single session. Does not guarantee the file exists
/// (`DictationSession.has_audio_recording` determines if the file was written).
/// Frontend uses `read_audio_recording` IPC to read the byte stream for HTMLAudio.
pub fn recording_path_for_session(session_id: &str) -> Result<PathBuf> {
    Ok(recordings_root()?.join(format!("{session_id}.wav")))
}

// ───────────────────────── atomic I/O ─────────────────────────

/// Atomic write: sync a unique `.publish-*` first, then replace the
/// target path. The unique suffix lets concurrent writers each own their own
/// tmp file, so a parallel rename never finds its source already taken.
///
/// `private` tightens the tmp file to 0o600 (unix) **before** rename (issue #609 M-01):
/// avoids a world-readable window between rename and chmod. Used for the history.json
/// envelope (plaintext/integrity data); other configs pass `false`.
pub(crate) fn atomic_write(path: &Path, contents: &[u8]) -> Result<()> {
    atomic_write_impl(path, contents, false)
}

pub(crate) fn atomic_write_private(path: &Path, contents: &[u8]) -> Result<()> {
    atomic_write_impl(path, contents, true)
}

fn atomic_write_impl(path: &Path, contents: &[u8], private: bool) -> Result<()> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    ensure_dir(parent)?;
    let mut staged = tempfile::Builder::new()
        .prefix(".publish-")
        .tempfile_in(parent)?;
    let prepared: Result<()> = (|| {
        #[cfg(unix)]
        if private {
            use std::os::unix::fs::PermissionsExt;
            staged
                .as_file()
                .set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        #[cfg(not(unix))]
        let _ = private;
        #[cfg(test)]
        if ATOMIC_WRITE_FAULT.with(|fault| fault.get() == Some(AtomicWriteFault::DuringWrite)) {
            staged.write_all(&contents[..contents.len() / 2])?;
            anyhow::bail!("Injected write failure");
        }
        staged.write_all(contents)?;
        staged.as_file().sync_all()?;
        #[cfg(test)]
        if ATOMIC_WRITE_FAULT.with(|fault| fault.get() == Some(AtomicWriteFault::BeforePublish)) {
            anyhow::bail!("Injected publication interruption");
        }
        Ok(())
    })();
    if let Err(error) = prepared {
        let recovery = staged.keep().context("Retain interrupted write failed")?.1;
        return Err(error)
            .with_context(|| format!("Write failed; recovery file: {}", recovery.display()));
    }
    if let Err(error) = staged.persist(path) {
        let recovery = error
            .file
            .keep()
            .context("Retain unpublished file failed")?
            .1;
        return Err(error.error)
            .with_context(|| format!("Publication failed; recovery file: {}", recovery.display()));
    }
    // No fallible work after publish: a failed acknowledgement must not leave
    // preference memory behind a successfully replaced file. File sync plus
    // atomic replacement does not promise power-loss durability of the directory.
    Ok(())
}

#[cfg(test)]
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum AtomicWriteFault {
    DuringWrite,
    BeforePublish,
}
#[cfg(test)]
thread_local! {
    static ATOMIC_WRITE_FAULT: std::cell::Cell<Option<AtomicWriteFault>> = const { std::cell::Cell::new(None) };
}
#[cfg(test)]
pub(crate) fn with_atomic_write_fault(fault: AtomicWriteFault, action: impl FnOnce()) {
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            ATOMIC_WRITE_FAULT.with(|f| f.set(None));
        }
    }
    ATOMIC_WRITE_FAULT.with(|f| f.set(Some(fault)));
    let _reset = Reset;
    action();
}

pub(crate) fn read_or_default<T: for<'de> serde::Deserialize<'de> + Default>(
    path: &Path,
) -> Result<T> {
    if !path.exists() {
        return Ok(T::default());
    }
    let bytes = fs::read(path).with_context(|| format!("read failed: {}", path.display()))?;
    if bytes.is_empty() {
        return Ok(T::default());
    }
    serde_json::from_slice::<T>(&bytes)
        .with_context(|| format!("decode failed: {}", path.display()))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::{data_dir, e2e_settings};

    #[test]
    fn persistence_tests_use_an_isolated_temporary_data_directory() {
        let dir = data_dir().expect("resolve test data directory");
        assert!(dir.starts_with(std::env::temp_dir()));
        assert!(dir
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with("press-insert-tests-")));
    }

    #[test]
    fn desktop_e2e_storage_override_fails_closed() {
        let error = e2e_settings(Some("1"), None, Some("run-1")).unwrap_err();
        assert!(error
            .to_string()
            .contains("refusing to use production storage"));
        let error = e2e_settings(Some("1"), Some("/tmp/e2e"), None).unwrap_err();
        assert!(error
            .to_string()
            .contains("PRESSINSERT_E2E_CREDENTIAL_NAMESPACE"));
        assert_eq!(e2e_settings(None, None, None).unwrap(), None);
        assert_eq!(
            e2e_settings(Some("1"), Some("/tmp/e2e"), Some("run-1")).unwrap(),
            Some((PathBuf::from("/tmp/e2e"), "run-1".to_string()))
        );
    }
}
