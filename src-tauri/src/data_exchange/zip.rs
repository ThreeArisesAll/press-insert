use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::path::Path;
use zip::ZipArchive;

use super::{
    EXPORT_BUNDLE_MANIFEST_FILE, FALLBACK_ZIP_MEMORY_LIMIT_BYTES, MAX_IMPORT_SIZE,
    ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR, ZIP_MEMORY_LIMIT_RATIO_NUMERATOR, ZIP_READ_CHUNK_BYTES,
};

pub(super) fn looks_like_zip_payload(bytes: &[u8]) -> bool {
    matches!(
        bytes.get(0..4),
        Some([0x50, 0x4B, 0x03, 0x04])
            | Some([0x50, 0x4B, 0x05, 0x06])
            | Some([0x50, 0x4B, 0x07, 0x08])
    )
}

fn has_file_extension(file_name: &str, expected_ext: &str) -> bool {
    Path::new(file_name)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case(expected_ext))
        .unwrap_or(false)
}

pub(super) fn ensure_supported_import_file_extension(
    file_name: Option<&str>,
) -> Result<(), String> {
    let Some(name) = file_name.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(());
    };

    if has_file_extension(name, "zip") || has_file_extension(name, "cpq") {
        return Ok(());
    }

    Err(format!(
        "Unsupported import file '{}'. Only .zip and .cpq files are supported.",
        name
    ))
}

pub(super) fn normalize_bundle_entry_key(name: &str) -> Result<String, String> {
    let normalized = name.replace('\\', "/");
    if normalized.trim().is_empty() {
        return Err("ZIP contains an empty entry name".to_string());
    }
    if normalized.starts_with('/') || normalized.contains("..") {
        return Err(format!("ZIP entry '{}' is not allowed", name));
    }
    Ok(normalized)
}

#[cfg(target_os = "windows")]
fn detect_device_memory_bytes() -> Option<u64> {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: GlobalMemoryStatusEx requires a valid mutable pointer to MEMORYSTATUSEX.
    // `status` is fully initialized and lives for the duration of the call.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok();
    if ok {
        Some(status.ullTotalPhys)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
fn detect_device_memory_bytes() -> Option<u64> {
    use std::ffi::CString;
    use std::mem;

    let name = CString::new("hw.memsize").ok()?;
    let mut value: u64 = 0;
    let mut size: libc::size_t = mem::size_of::<u64>() as libc::size_t;

    // SAFETY: sysctlbyname with hw.memsize writes a u64 to value.
    // The buffer is correctly sized and the call has no side effects on other state.
    let result = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            &mut value as *mut _ as *mut libc::c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };

    if result == 0 {
        Some(value)
    } else {
        None
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn detect_device_memory_bytes() -> Option<u64> {
    None
}

fn zip_total_uncompressed_limit_bytes() -> usize {
    let detected = detect_device_memory_bytes().and_then(|total| {
        total
            .checked_mul(ZIP_MEMORY_LIMIT_RATIO_NUMERATOR)
            .and_then(|value| value.checked_div(ZIP_MEMORY_LIMIT_RATIO_DENOMINATOR))
    });
    detected
        .and_then(|value| usize::try_from(value).ok())
        .unwrap_or(FALLBACK_ZIP_MEMORY_LIMIT_BYTES)
}

fn format_megabytes(bytes: usize) -> String {
    format!("{:.1}", bytes as f64 / (1024.0 * 1024.0))
}

fn read_zip_entry_with_total_limit<R: Read>(
    reader: &mut R,
    entry_name: &str,
    total_uncompressed: &mut usize,
    max_total_uncompressed: usize,
) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    let mut chunk = [0u8; ZIP_READ_CHUNK_BYTES];
    loop {
        let read = reader
            .read(&mut chunk)
            .map_err(|e| format!("Failed to read ZIP entry '{}': {}", entry_name, e))?;
        if read == 0 {
            break;
        }

        *total_uncompressed = total_uncompressed.saturating_add(read);
        if *total_uncompressed > max_total_uncompressed {
            return Err(format!(
                "This import ZIP expands to {} MB, which exceeds the safe limit of {} MB for this device. Please reduce the import size and try again.",
                format_megabytes(*total_uncompressed),
                format_megabytes(max_total_uncompressed)
            ));
        }

        data.extend_from_slice(&chunk[..read]);
    }

    Ok(data)
}

pub(super) fn parse_zip_bundle_payload_with_limit(
    bytes: &[u8],
    max_total_uncompressed: usize,
) -> Result<(String, HashMap<String, Vec<u8>>), String> {
    let cursor = Cursor::new(bytes);
    let mut archive = ZipArchive::new(cursor).map_err(|e| format!("Invalid ZIP archive: {}", e))?;
    let mut manifest_json: Option<String> = None;
    let mut assets: HashMap<String, Vec<u8>> = HashMap::new();
    let mut total_uncompressed = 0usize;

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", index, e))?;
        if entry.is_dir() {
            continue;
        }

        let entry_name = normalize_bundle_entry_key(entry.name())?;
        let data = read_zip_entry_with_total_limit(
            &mut entry,
            &entry_name,
            &mut total_uncompressed,
            max_total_uncompressed,
        )?;

        if entry_name.to_ascii_lowercase().ends_with(".json") {
            if entry_name != EXPORT_BUNDLE_MANIFEST_FILE {
                return Err(format!(
                    "ZIP contains unsupported JSON entry '{}'. Only '{}' is allowed",
                    entry_name, EXPORT_BUNDLE_MANIFEST_FILE
                ));
            }
            if manifest_json.is_some() {
                return Err(format!(
                    "ZIP contains duplicate manifest entry '{}'",
                    EXPORT_BUNDLE_MANIFEST_FILE
                ));
            }
            let json_text = String::from_utf8(data).map_err(|e| {
                format!(
                    "ZIP manifest '{}' is not valid UTF-8 JSON: {}",
                    entry_name, e
                )
            })?;
            if json_text.len() > MAX_IMPORT_SIZE {
                return Err(format!(
                    "Import JSON is too large. Maximum supported size is {} MB",
                    MAX_IMPORT_SIZE / (1024 * 1024)
                ));
            }
            manifest_json = Some(json_text);
            continue;
        }

        if assets.insert(entry_name.clone(), data).is_some() {
            return Err(format!("ZIP contains duplicate entry '{}'", entry_name));
        }
    }

    let json_data = manifest_json.ok_or_else(|| {
        "ZIP import missing manifest JSON file. Expected a Press Insert export manifest."
            .to_string()
    })?;
    Ok((json_data, assets))
}

pub(super) fn parse_zip_bundle_payload(
    bytes: &[u8],
) -> Result<(String, HashMap<String, Vec<u8>>), String> {
    parse_zip_bundle_payload_with_limit(bytes, zip_total_uncompressed_limit_bytes())
}
