use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use std::collections::HashMap;

use super::super::zip::normalize_bundle_entry_key;
use super::super::{
    hash_hex, ExportImage, NormalizedImage, MAX_AUDIO_BYTES, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES,
};
use crate::ErrorContext;

pub(in crate::data_exchange) fn decode_binary_bytes(
    bytes: Vec<u8>,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
) -> Result<NormalizedImage, String> {
    if bytes.is_empty() {
        return Err(format!("{} data cannot be empty", kind));
    }
    if bytes.len() > max_bytes {
        return Err(format!(
            "{} too large. Maximum supported {} size is {} bytes",
            kind, kind, max_bytes
        ));
    }

    let sha = hash_hex(&bytes);
    if let Some(value) = expected_sha {
        if !value.trim().is_empty() && value.trim().to_lowercase() != sha {
            return Err(format!(
                "{} SHA256 does not match the provided checksum",
                kind
            ));
        }
    }

    Ok(NormalizedImage {
        bytes,
        mime,
        sha256: sha,
        restore_path,
    })
}

pub(in crate::data_exchange) fn decode_binary_payload(
    base64_data: &str,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
) -> Result<NormalizedImage, String> {
    if base64_data.trim().is_empty() {
        return Err(format!("{} base64 data cannot be empty", kind));
    }

    let approx_size = (base64_data.len() / 4) * 3;
    if approx_size > max_bytes {
        return Err(format!(
            "{} too large. Maximum supported {} size is {} bytes",
            kind, kind, max_bytes
        ));
    }

    let bytes = BASE64_ENGINE
        .decode(base64_data.as_bytes())
        .context(format!("Invalid {} base64 content", kind))?;

    decode_binary_bytes(bytes, expected_sha, mime, max_bytes, kind, restore_path)
}

pub(in crate::data_exchange) fn decode_binary_bundle_file(
    file_path: &str,
    expected_sha: Option<&str>,
    mime: Option<String>,
    max_bytes: usize,
    kind: &str,
    restore_path: Option<String>,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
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
    decode_binary_bytes(bytes, expected_sha, mime, max_bytes, kind, restore_path)
}

pub(in crate::data_exchange) fn decode_media_payload(
    media: ExportImage,
    max_bytes: usize,
    kind: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    let restore_path = media
        .original_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(|path| path.to_string());

    if let Some(base64_data) = media.base64 {
        return decode_binary_payload(
            &base64_data,
            media.sha256.as_deref(),
            media.mime,
            max_bytes,
            kind,
            restore_path,
        );
    }

    if let Some(file_path) = media.file {
        return decode_binary_bundle_file(
            &file_path,
            media.sha256.as_deref(),
            media.mime,
            max_bytes,
            kind,
            restore_path,
            bundle_assets,
        );
    }

    Err(format!(
        "{} payload is invalid: expected 'base64' or 'file'",
        kind
    ))
}

pub(in crate::data_exchange) fn decode_image_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_IMAGE_BYTES, "Image", bundle_assets)
}

pub(in crate::data_exchange) fn decode_video_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_VIDEO_BYTES, "Video", bundle_assets)
}

pub(in crate::data_exchange) fn decode_audio_payload(
    media: ExportImage,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedImage, String> {
    decode_media_payload(media, MAX_AUDIO_BYTES, "Audio", bundle_assets)
}
