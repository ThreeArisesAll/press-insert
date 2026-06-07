use rusqlite::{params, Transaction};

use crate::database::ContentType;

use super::super::export::{build_content_fingerprint, compute_payload_key_from_db_row};
use super::super::{
    ContentMediaPaths, DbContentRowRefs, ExistingFingerprintRecord, FileHashCache,
    InsertContentRowMeta, NormalizedContent, MISSING_AUDIO_SENTINEL, MISSING_IMAGE_SENTINEL,
    MISSING_VIDEO_SENTINEL,
};
use crate::ErrorContext;

pub(in crate::data_exchange) fn payload_key_for_content(content: &NormalizedContent) -> String {
    let tags_part = content.tags.join(",");
    let note_text_part = content
        .note_text
        .as_deref()
        .unwrap_or_default()
        .trim()
        .to_string();
    match content.content_type {
        ContentType::Text => {
            let text_part = content
                .text_value
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", text_part, note_text_part, tags_part)
        }
        ContentType::Image => {
            let image_part = content
                .image
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_IMAGE_SENTINEL.to_string());
            format!("{}|{}|{}", image_part, note_text_part, tags_part)
        }
        ContentType::Video => {
            let video_part = content
                .video
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_VIDEO_SENTINEL.to_string());
            format!("{}|{}|{}", video_part, note_text_part, tags_part)
        }
        ContentType::Audio => {
            let audio_part = content
                .audio
                .as_ref()
                .map(|value| value.sha256.clone())
                .unwrap_or_else(|| MISSING_AUDIO_SENTINEL.to_string());
            format!("{}|{}|{}", audio_part, note_text_part, tags_part)
        }
        ContentType::Url => {
            let url_part = content
                .url_value
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", url_part, note_text_part, tags_part)
        }
        ContentType::Pdf => {
            let file_part = content
                .file_path
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_string();
            format!("{}|{}|{}", file_part, note_text_part, tags_part)
        }
    }
}

pub(in crate::data_exchange) fn insert_content_row(
    tx: &Transaction<'_>,
    library_id: i64,
    content: &NormalizedContent,
    meta: InsertContentRowMeta<'_>,
    paths: ContentMediaPaths,
) -> Result<(), String> {
    let tags_json = serde_json::to_string(&content.tags)
        .context("Failed to serialize content tags")?;
    tx.execute(
        "INSERT INTO contents (
            rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, content_fingerprint,
            is_starred, position, created_at, updated_at, url_value, thumbnail_path
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
        params![
            meta.rapid_id,
            library_id,
            content.content_type,
            if content.content_type == ContentType::Text {
                content.text_value.clone()
            } else {
                None
            },
            if content.content_type == ContentType::Image {
                paths.image_path
            } else {
                None
            },
            if content.content_type == ContentType::Video {
                paths.video_path
            } else {
                None
            },
            if content.content_type == ContentType::Audio {
                paths.audio_path
            } else {
                None
            },
            if content.content_type.is_text() || content.content_type.is_media() {
                content.note_text.clone()
            } else {
                None
            },
            tags_json,
            meta.content_fingerprint,
            if content.is_starred { 1 } else { 0 },
            meta.position,
            content.created_at.unwrap_or(meta.now),
            content.updated_at.unwrap_or(meta.now),
            if content.content_type == ContentType::Url {
                content.url_value.clone()
            } else {
                None
            },
            if content.content_type == ContentType::Url {
                paths.thumbnail_path
            } else {
                None
            },
        ],
    )
    .context("Failed to insert imported content")?;

    Ok(())
}

pub(in crate::data_exchange) fn load_existing_fingerprints(
    tx: &Transaction<'_>,
    library_id: i64,
    hash_cache: &mut FileHashCache,
) -> Result<std::collections::HashMap<String, ExistingFingerprintRecord>, String> {
    let mut stmt = tx
        .prepare(
            "SELECT id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, content_fingerprint, url_value
             FROM contents
             WHERE library_id = ?1",
        )
        .context("Failed to prepare existing content query")?;

    let rows = stmt
        .query_map(params![library_id], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, Option<String>>(4)?,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, Option<String>>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<String>>(9)?,
            ))
        })
        .context("Failed to query existing contents")?
        .collect::<Result<Vec<_>, _>>()
        .context("Failed to load existing contents")?;

    let mut fingerprints = std::collections::HashMap::new();
    for (
        id,
        content_type,
        text_value,
        image_path,
        video_path,
        audio_path,
        note_text,
        tags,
        content_fingerprint,
        url_value,
    ) in rows
    {
        let ct = ContentType::from_str(&content_type)
            .context("Invalid content_type in database")?;
        let fingerprint = if let Some(value) = content_fingerprint {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                let payload_key = compute_payload_key_from_db_row(
                    hash_cache,
                    ct,
                    DbContentRowRefs {
                        text_value: text_value.as_deref(),
                        image_path: image_path.as_deref(),
                        video_path: video_path.as_deref(),
                        audio_path: audio_path.as_deref(),
                        note_text: note_text.as_deref(),
                        tags_json: tags.as_deref(),
                        url_value: url_value.as_deref(),
                        file_path: None,
                    },
                );
                let computed = build_content_fingerprint(ct, &payload_key);
                tx.execute(
                    "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                    params![computed, id],
                )
                .context("Failed to persist missing content fingerprint")?;
                computed
            } else {
                trimmed.to_string()
            }
        } else {
            let payload_key = compute_payload_key_from_db_row(
                hash_cache,
                ct,
                DbContentRowRefs {
                    text_value: text_value.as_deref(),
                    image_path: image_path.as_deref(),
                    video_path: video_path.as_deref(),
                    audio_path: audio_path.as_deref(),
                    note_text: note_text.as_deref(),
                    tags_json: tags.as_deref(),
                    url_value: url_value.as_deref(),
                    file_path: None,
                },
            );
            let computed = build_content_fingerprint(ct, &payload_key);
            tx.execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params![computed, id],
            )
            .context("Failed to persist content fingerprint")?;
            computed
        };
        fingerprints
            .entry(fingerprint)
            .or_insert(ExistingFingerprintRecord {
                id,
                paths: ContentMediaPaths {
                    image_path,
                    video_path,
                    audio_path,
                    thumbnail_path: None,
                },
            });
    }

    Ok(fingerprints)
}
