use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use serde_json::Value;
use std::collections::HashMap;

use crate::database::ContentType;

use super::super::zip::{
    ensure_supported_import_file_extension, looks_like_zip_payload, parse_zip_bundle_payload,
};
use super::super::{
    ExportImage, ExportPayload, LegacyPayload, NormalizedContent, NormalizedLibrary,
    NormalizedPayload, EXPORT_FORMAT, EXPORT_VERSION, MAX_IMPORT_SIZE,
    MIN_SUPPORTED_EXPORT_VERSION,
};
use super::decode::{decode_audio_payload, decode_image_payload, decode_video_payload};
use crate::ErrorContext;

pub(in crate::data_exchange) fn detect_and_normalize_import_input(
    json_data: Option<&str>,
    file_name: Option<&str>,
    file_data_base64: Option<&str>,
) -> Result<NormalizedPayload, String> {
    if json_data
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .is_some()
    {
        return Err("JSON import is no longer supported. Please import a .zip file.".to_string());
    }

    if let Some(encoded) = file_data_base64 {
        ensure_supported_import_file_extension(file_name)?;

        let trimmed = encoded.trim();
        if trimmed.is_empty() {
            return Err("Import file data cannot be empty".to_string());
        }

        let bytes = BASE64_ENGINE
            .decode(trimmed.as_bytes())
            .context("Invalid import file base64 content")?;

        if looks_like_zip_payload(&bytes) {
            let (json_text, assets) = parse_zip_bundle_payload(&bytes)?;
            return detect_and_normalize_payload_with_assets(&json_text, Some(&assets));
        }

        return Err(
            "Unsupported import file content. Please import a Press Insert .zip bundle."
                .to_string(),
        );
    }

    Err(format!(
        "Import file content is required{}. Please choose a .zip file.",
        file_name
            .map(|name| format!(" for '{}'", name))
            .unwrap_or_default()
    ))
}

pub(in crate::data_exchange) fn detect_and_normalize_payload_with_assets(
    json_data: &str,
    bundle_assets: Option<&HashMap<String, Vec<u8>>>,
) -> Result<NormalizedPayload, String> {
    if bundle_assets.is_none() && json_data.len() > MAX_IMPORT_SIZE {
        return Err(format!(
            "Import file is too large. Maximum supported size is {} MB",
            MAX_IMPORT_SIZE / (1024 * 1024)
        ));
    }

    let value: Value = serde_json::from_str(json_data)
        .context("Invalid JSON file. Parse error")?;
    let object = value
        .as_object()
        .ok_or_else(|| "Invalid JSON format: expected top-level object".to_string())?;

    let format = object
        .get("format")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let version = object
        .get("version")
        .and_then(Value::as_u64)
        .map(|v| v as u32);

    if format == EXPORT_FORMAT {
        let parsed: ExportPayload = serde_json::from_value(value)
            .context(format!("Invalid {} payload", EXPORT_FORMAT))?;
        if parsed.version < MIN_SUPPORTED_EXPORT_VERSION || parsed.version > EXPORT_VERSION {
            return Err(format!(
                "Unsupported JSON version: {}. Supported versions are {}-{}",
                parsed.version, MIN_SUPPORTED_EXPORT_VERSION, EXPORT_VERSION
            ));
        }

        let mut libraries = Vec::with_capacity(parsed.libraries.len());
        for (lib_idx, library) in parsed.libraries.into_iter().enumerate() {
            if !library.library_type.is_custom() {
                return Err(format!(
                    "Unsupported library type '{}' at index {}",
                    library.library_type, lib_idx
                ));
            }

            let mut contents = Vec::with_capacity(library.contents.len());
            for (content_idx, content) in library.contents.into_iter().enumerate() {
                match content.content_type.as_str() {
                    "text" => contents.push(NormalizedContent {
                        content_type: ContentType::Text,
                        text_value: content.text_value,
                        url_value: None,
                        note_text: content.note_text,
                        tags: crate::database::normalize_tags(&content.tags).tags,
                        image: None,
                        video: None,
                        audio: None,
                        thumbnail_path: None,
                        file_path: None,
                        is_starred: content.is_starred,
                        position: content.position,
                        created_at: Some(content.created_at),
                        updated_at: Some(content.updated_at),
                    }),
                    "image" => {
                        let image = content.image.ok_or_else(|| {
                            format!(
                                "Missing image payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_image_payload(image, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Image,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: Some(decoded),
                            video: None,
                            audio: None,
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    "video" => {
                        let video = content.video.ok_or_else(|| {
                            format!(
                                "Missing video payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_video_payload(video, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Video,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: None,
                            video: Some(decoded),
                            audio: None,
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    "audio" => {
                        let audio = content.audio.ok_or_else(|| {
                            format!(
                                "Missing audio payload at library {}, content {}",
                                lib_idx, content_idx
                            )
                        })?;
                        let decoded = decode_audio_payload(audio, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Audio,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: None,
                            video: None,
                            audio: Some(decoded),
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred,
                            position: content.position,
                            created_at: Some(content.created_at),
                            updated_at: Some(content.updated_at),
                        });
                    }
                    "url" => contents.push(NormalizedContent {
                        content_type: ContentType::Url,
                        text_value: None,
                        url_value: content.url_value,
                        note_text: content.note_text,
                        tags: crate::database::normalize_tags(&content.tags).tags,
                        image: None,
                        video: None,
                        audio: None,
                        thumbnail_path: content.thumbnail_path,
                        file_path: None,
                        is_starred: content.is_starred,
                        position: content.position,
                        created_at: Some(content.created_at),
                        updated_at: Some(content.updated_at),
                    }),
                    other => {
                        return Err(format!(
                            "Unsupported content type '{}' at library {}, content {}",
                            other, lib_idx, content_idx
                        ));
                    }
                }
            }

            libraries.push(NormalizedLibrary {
                name: library.name,
                position: library.position,
                created_at: Some(library.created_at),
                updated_at: Some(library.updated_at),
                contents,
            });
        }

        return Ok(NormalizedPayload {
            detected_format: EXPORT_FORMAT.to_string(),
            version,
            libraries,
        });
    }

    if object.contains_key("libraries") {
        let parsed: LegacyPayload = serde_json::from_value(value)
            .context("Unsupported legacy import structure")?;

        let mut libraries = Vec::with_capacity(parsed.libraries.len());
        for (lib_idx, library) in parsed.libraries.into_iter().enumerate() {
            if let Some(kind) = library.library_type {
                if !kind.is_custom() {
                    return Err(format!(
                        "Unsupported library type '{}' at index {}",
                        kind, lib_idx
                    ));
                }
            }

            let mut contents = Vec::with_capacity(library.contents.len());
            for (content_idx, content) in library.contents.into_iter().enumerate() {
                match content.content_type.as_str() {
                    "text" => contents.push(NormalizedContent {
                        content_type: ContentType::Text,
                        text_value: content.text_value,
                        url_value: None,
                        note_text: content.note_text,
                        tags: crate::database::normalize_tags(&content.tags).tags,
                        image: None,
                        video: None,
                        audio: None,
                        thumbnail_path: None,
                        file_path: None,
                        is_starred: content.is_starred.unwrap_or(false),
                        position: content.position.unwrap_or(content_idx as i64),
                        created_at: content.created_at,
                        updated_at: content.updated_at,
                    }),
                    "image" => {
                        let image = if let Some(image) = content.image {
                            image
                        } else {
                            ExportImage {
                                base64: Some(content.image_base64.ok_or_else(|| {
                                    format!(
                                        "Missing image payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.image_mime,
                                sha256: content.image_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_image_payload(image, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Image,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: Some(decoded),
                            video: None,
                            audio: None,
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    "video" => {
                        let video = if let Some(video) = content.video {
                            video
                        } else {
                            ExportImage {
                                base64: Some(content.video_base64.ok_or_else(|| {
                                    format!(
                                        "Missing video payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.video_mime,
                                sha256: content.video_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_video_payload(video, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Video,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: None,
                            video: Some(decoded),
                            audio: None,
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    "audio" => {
                        let audio = if let Some(audio) = content.audio {
                            audio
                        } else {
                            ExportImage {
                                base64: Some(content.audio_base64.ok_or_else(|| {
                                    format!(
                                        "Missing audio payload at library {}, content {}",
                                        lib_idx, content_idx
                                    )
                                })?),
                                file: None,
                                mime: content.audio_mime,
                                sha256: content.audio_sha256,
                                original_path: None,
                            }
                        };
                        let decoded = decode_audio_payload(audio, bundle_assets)?;
                        contents.push(NormalizedContent {
                            content_type: ContentType::Audio,
                            text_value: None,
                            url_value: None,
                            note_text: content.note_text,
                            tags: crate::database::normalize_tags(&content.tags).tags,
                            image: None,
                            video: None,
                            audio: Some(decoded),
                            thumbnail_path: None,
                            file_path: None,
                            is_starred: content.is_starred.unwrap_or(false),
                            position: content.position.unwrap_or(content_idx as i64),
                            created_at: content.created_at,
                            updated_at: content.updated_at,
                        });
                    }
                    other => {
                        return Err(format!(
                            "Unsupported content type '{}' at library {}, content {}",
                            other, lib_idx, content_idx
                        ));
                    }
                }
            }

            libraries.push(NormalizedLibrary {
                name: library.name,
                position: library.position.unwrap_or(lib_idx as i64),
                created_at: library.created_at,
                updated_at: library.updated_at,
                contents,
            });
        }

        return Ok(NormalizedPayload {
            detected_format: "legacy".to_string(),
            version: None,
            libraries,
        });
    }

    Err("Unsupported import format. Expected Press Insert ZIP manifest".to_string())
}
