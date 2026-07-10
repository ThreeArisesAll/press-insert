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

pub(in crate::data_exchange) fn build_temp_export_path(path: &Path) -> PathBuf {
    path.with_file_name(format!(
        "{}.tmp",
        path.file_name()
            .and_then(|v| v.to_str())
            .unwrap_or("press-insert-export.zip")
    ))
}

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

pub(in crate::data_exchange) fn build_export_file_name() -> String {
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
