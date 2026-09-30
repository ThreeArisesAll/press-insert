use std::collections::HashMap;

use super::super::zip::normalize_bundle_entry_key;
use super::super::{hash_hex, ExportMedia, NormalizedMedia, MAX_FILE_BYTES};

fn too_large_err(kind: &str, max_bytes: usize) -> String {
    format!(
        "{} too large. Maximum supported {} size is {} bytes",
        kind, kind, max_bytes
    )
}

pub(in crate::data_exchange) fn decode_binary_bytes(
    bytes: Vec<u8>,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
) -> Result<NormalizedMedia, String> {
    if bytes.is_empty() {
        return Err(format!("{} data cannot be empty", kind));
    }
    if bytes.len() > max_bytes {
        return Err(too_large_err(kind, max_bytes));
    }

    let sha = hash_hex(&bytes);
    if let Some(value) = expected_sha {
        let trimmed = value.trim();
        if !trimmed.is_empty() && trimmed.to_lowercase() != sha {
            return Err(format!(
                "{} SHA256 does not match the provided checksum",
                kind
            ));
        }
    }

    Ok(NormalizedMedia {
        bytes,
        mime,
        sha256: sha,
    })
}

pub(in crate::data_exchange) fn decode_binary_bundle_file(
    file_path: &str,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedMedia, String> {
    let assets = bundle_assets.ok_or_else(|| {
        format!(
            "{} payload references external file '{}', but no ZIP bundle was provided",
            kind, file_path
        )
    })?;
    let normalized_path = normalize_bundle_entry_key(file_path)?;
    let bytes = assets.get(&normalized_path).cloned().ok_or_else(|| {
        format!(
            "{} payload references missing ZIP entry '{}'",
            kind, normalized_path
        )
    })?;
    // Older app exports omitted MIME despite keeping a typed ZIP entry name.
    let mime = mime.or_else(|| crate::file_utils::infer_mime(&normalized_path));
    decode_binary_bytes(bytes, expected_sha, mime, max_bytes, kind)
}

pub(in crate::data_exchange) fn decode_media_payload(
    media: ExportMedia,
    max_bytes: usize,
    kind: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedMedia, String> {
    if let Some(file_path) = media.file {
        return decode_binary_bundle_file(
            &file_path,
            media.sha256.as_deref(),
            media.mime,
            max_bytes,
            kind,
            bundle_assets,
        );
    }

    Err(format!(
        "{} payload is invalid: expected 'file' field referencing a ZIP entry",
        kind
    ))
}

pub(in crate::data_exchange) fn decode_media_payload_simple(
    media: ExportMedia,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedMedia, String> {
    decode_media_payload(media, MAX_FILE_BYTES, "Media", bundle_assets)
}
