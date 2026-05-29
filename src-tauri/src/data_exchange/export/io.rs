use chrono::Utc;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub(in crate::data_exchange) fn write_json_field<W: Write, T: Serialize>(
    writer: &mut W,
    first_field: &mut bool,
    key: &str,
    value: &T,
) -> Result<(), String> {
    if !*first_field {
        writer
            .write_all(b",")
            .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    }
    *first_field = false;
    serde_json::to_writer(&mut *writer, key)
        .map_err(|e| format!("Failed to serialize export JSON key: {}", e))?;
    writer
        .write_all(b":")
        .map_err(|e| format!("Failed to write export JSON: {}", e))?;
    serde_json::to_writer(&mut *writer, value)
        .map_err(|e| format!("Failed to serialize export JSON value: {}", e))?;
    Ok(())
}

pub(in crate::data_exchange) fn ensure_export_parent_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                format!(
                    "Failed to create export directory '{}': {}",
                    parent.display(),
                    e
                )
            })?;
        }
    }
    Ok(())
}

pub(in crate::data_exchange) fn build_temp_export_path(path: &Path) -> PathBuf {
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("press-insert-export.zip");
    path.with_file_name(format!("{}.tmp", file_name))
}

pub(in crate::data_exchange) fn resolve_export_output_file_name(output_path: &Path) -> String {
    output_path
        .file_name()
        .and_then(|value| value.to_str())
        .map(|value| value.to_string())
        .unwrap_or_else(build_export_file_name)
}

pub(in crate::data_exchange) fn ensure_zip_output_path(path: &Path) -> PathBuf {
    let is_zip = path
        .extension()
        .and_then(|value| value.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if is_zip {
        return path.to_path_buf();
    }

    let mut normalized = path.to_path_buf();
    normalized.set_extension("zip");
    normalized
}

pub(in crate::data_exchange) fn build_export_file_name() -> String {
    format!("press-insert-{}.zip", Utc::now().format("%Y%m%d-%H%M%S"))
}

#[cfg(target_os = "windows")]
fn system_critical_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(sys_root) = std::env::var_os("SystemRoot") {
        dirs.push(PathBuf::from(sys_root));
    }
    if let Some(prog_files) = std::env::var_os("ProgramFiles") {
        dirs.push(PathBuf::from(prog_files));
    }
    if let Ok(prog_files_x86) = std::env::var("ProgramFiles(x86)") {
        dirs.push(PathBuf::from(prog_files_x86));
    }
    if let Some(prog_data) = std::env::var_os("ProgramData") {
        dirs.push(PathBuf::from(prog_data));
    }
    dirs
}

#[cfg(target_os = "macos")]
fn system_critical_dirs() -> Vec<PathBuf> {
    vec![
        PathBuf::from("/System"),
        PathBuf::from("/usr"),
        PathBuf::from("/bin"),
        PathBuf::from("/sbin"),
        PathBuf::from("/Library"),
        PathBuf::from("/Applications"),
    ]
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn system_critical_dirs() -> Vec<PathBuf> {
    vec![
        PathBuf::from("/usr"),
        PathBuf::from("/bin"),
        PathBuf::from("/sbin"),
        PathBuf::from("/etc"),
        PathBuf::from("/lib"),
        PathBuf::from("/boot"),
        PathBuf::from("/var"),
    ]
}

pub(in crate::data_exchange) fn validate_export_path(path: &Path) -> Result<PathBuf, String> {
    // Check for unsafe path components. We must inspect the raw path string
    // because Rust's Path::components() normalizes away CurDir (.) and empty
    // segments from consecutive separators (//), making them undetectable.
    let path_str = path.as_os_str().as_encoded_bytes();

    // Detect "." as a standalone path segment (e.g. "/tmp/./file" or "./file").
    // A CurDir segment appears as "/./" or "./" at the start.
    let has_cur_dir = if path_str.starts_with(b"./") {
        true
    } else {
        // Search for "/./" in the path (not just any "." which could be part of a filename)
        let mut i = 0;
        let mut found = false;
        while i + 2 < path_str.len() {
            if path_str[i] == b'/'
                && path_str[i + 1] == b'.'
                && (path_str[i + 2] == b'/'
                    || i + 2 == path_str.len() - 1 && path_str[i + 2] != b'.')
            {
                found = true;
                break;
            }
            i += 1;
        }
        found
    };

    // Detect consecutive separators ("//") which produce empty path segments.
    let has_empty_segment = path_str.windows(2).any(|w| w == b"//");

    // Also use components() for ParentDir ("..") which IS preserved by the iterator.
    let has_parent_dir = path.components().any(|c| matches!(c, Component::ParentDir));

    if has_cur_dir || has_empty_segment || has_parent_dir {
        return Err("Export file path contains unsafe path components".to_string());
    }

    if !path.is_absolute() {
        return Err("Export file path must be absolute".to_string());
    }

    let canonical_parent = if let Some(parent) = path.parent() {
        match fs::canonicalize(parent) {
            Ok(p) => Some(p),
            Err(_) => None,
        }
    } else {
        None
    };

    if let Some(resolved_parent) = &canonical_parent {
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

    Ok(path.to_path_buf())
}
