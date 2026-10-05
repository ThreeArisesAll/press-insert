use chrono::Utc;
use std::fs;
use std::path::{Component, Path, PathBuf};

pub(in crate::data_exchange) fn ensure_export_parent_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| {
            format!(
                "Failed to create export directory '{}': {}",
                parent.display(),
                e
            )
        })?;
    }
    Ok(())
}

pub(in crate::data_exchange) fn create_export_file(
    output_path: &Path,
) -> Result<tempfile::NamedTempFile, String> {
    ensure_export_parent_dir(output_path)?;
    let parent = output_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    tempfile::Builder::new()
        .prefix(".export-")
        .suffix(".zip.tmp")
        .tempfile_in(parent)
        .map_err(|error| format!("Failed to create export file: {error}"))
}

pub(in crate::data_exchange) fn cleanup_export_after_failure(
    staged: tempfile::NamedTempFile,
    error: String,
) -> String {
    let recovery_path = staged.path().to_path_buf();
    match staged.close() {
        Ok(()) => error,
        Err(cleanup_error) => format!(
            "{error}; temporary file cleanup failed: {cleanup_error}; recovery file: {}",
            recovery_path.display()
        ),
    }
}

pub(in crate::data_exchange) fn publish_export_file(
    staged: tempfile::NamedTempFile,
    output_path: &Path,
) -> Result<(), String> {
    #[cfg(test)]
    if FAIL_EXPORT_PUBLISH.with(|fault| fault.get()) {
        return Err(cleanup_export_after_failure(
            staged,
            "Failed to finalize export file (injected failure)".into(),
        ));
    }
    // persist atomically replaces the destination. On failure, explicitly close
    // the returned staged file so cleanup failure reports its recovery path.
    match staged.persist(output_path) {
        Ok(_) => Ok(()),
        Err(error) => {
            let message = format!(
                "Failed to finalize export file '{}': {}",
                output_path.display(),
                error.error
            );
            Err(cleanup_export_after_failure(error.file, message))
        }
    }
}

#[cfg(test)]
thread_local! { pub(super) static FAIL_EXPORT_PUBLISH: std::cell::Cell<bool> = const { std::cell::Cell::new(false) }; }

pub(in crate::data_exchange) fn resolve_export_output_file_name(output_path: &Path) -> String {
    output_path
        .file_name()
        .and_then(|v| v.to_str())
        .map(str::to_string)
        .unwrap_or_else(build_export_file_name)
}

pub(in crate::data_exchange) fn ensure_zip_output_path(path: &Path) -> PathBuf {
    if matches!(path.extension().and_then(|v| v.to_str()), Some(ext) if ext.eq_ignore_ascii_case("zip"))
    {
        path.to_path_buf()
    } else {
        let mut normalized = path.to_path_buf();
        normalized.set_extension("zip");
        normalized
    }
}

fn build_export_file_name() -> String {
    format!("press-insert-{}.zip", Utc::now().format("%Y%m%d-%H%M%S"))
}

#[cfg(target_os = "windows")]
fn system_critical_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::with_capacity(4);
    if let Some(var) = std::env::var_os("SystemRoot") {
        dirs.push(PathBuf::from(var));
    }
    if let Some(var) = std::env::var_os("ProgramFiles") {
        dirs.push(PathBuf::from(var));
    }
    if let Ok(var) = std::env::var("ProgramFiles(x86)") {
        dirs.push(PathBuf::from(var));
    }
    if let Some(var) = std::env::var_os("ProgramData") {
        dirs.push(PathBuf::from(var));
    }
    dirs
}

#[cfg(target_os = "macos")]
fn system_critical_dirs() -> Vec<PathBuf> {
    [
        "/System",
        "/usr",
        "/bin",
        "/sbin",
        "/Library",
        "/Applications",
    ]
    .map(PathBuf::from)
    .into()
}

pub(in crate::data_exchange) fn validate_export_path(path: &Path) -> Result<PathBuf, String> {
    // Check for unsafe path components. We must inspect the raw path string
    // because Rust's Path::components() normalizes away CurDir (.) and empty
    // segments from consecutive separators (//), making them undetectable.
    let path_str = path.as_os_str().as_encoded_bytes();

    // Detect "." as a standalone path segment and consecutive separators ("//").
    let has_cur_dir = path_str.starts_with(b"./") || path_str.windows(3).any(|w| w == b"/./");
    let has_empty_segment = path_str.windows(2).any(|w| w == b"//");
    let has_parent_dir = path.components().any(|c| matches!(c, Component::ParentDir));

    if has_cur_dir || has_empty_segment || has_parent_dir {
        return Err("Export file path contains unsafe path components".to_string());
    }

    if !path.is_absolute() {
        return Err("Export file path must be absolute".to_string());
    }

    // ponytail: simplified parent path canonicalization and critical dir check
    if let Some(parent) = path.parent() {
        if let Ok(resolved_parent) = fs::canonicalize(parent) {
            for critical_dir in system_critical_dirs() {
                let canonical_critical =
                    fs::canonicalize(&critical_dir).unwrap_or_else(|_| critical_dir.clone());
                if resolved_parent.starts_with(&canonical_critical) {
                    return Err(format!(
                        "Export file path must not be inside a system directory ({})",
                        critical_dir.display()
                    ));
                }
            }
        }
    }

    Ok(path.to_path_buf())
}

#[cfg(test)]
mod publish_tests {
    use super::*;
    use std::io::Write;

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_replace_preserves_old_open_handle_and_publishes_new_bytes() {
        use std::io::Read;
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("backup.zip");
        fs::write(&target, b"old backup").unwrap();
        let mut old_handle = fs::File::open(&target).unwrap();
        let mut staged = create_export_file(&target).unwrap();
        staged.write_all(b"new backup").unwrap();
        publish_export_file(staged, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new backup");
        let mut old = Vec::new();
        old_handle.read_to_end(&mut old).unwrap();
        assert_eq!(old, b"old backup");
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_occupied_target_preserves_old_backup_on_failed_replace() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join("backup.zip");
        fs::write(&target, b"old backup").unwrap();
        let _occupied = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&target)
            .unwrap();
        let mut staged = create_export_file(&target).unwrap();
        staged.write_all(b"new backup").unwrap();
        assert!(publish_export_file(staged, &target).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"old backup");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }
}
