use rusqlite::{params, Transaction};

use crate::{database::ContentType, ErrorContext};

use super::super::{
    export::{build_content_fingerprint, compute_payload_key_from_db_row},
    ContentMediaPaths, DbContentRowRefs, FileHashCache, InsertContentRowMeta, NormalizedContent,
    MISSING_FILE_SENTINEL,
};

pub(in crate::data_exchange) fn payload_key_for_content(content: &NormalizedContent) -> String {
    let note_text_part = content.note_text.as_deref().unwrap_or_default().trim();
    let type_part: &str = match content.content_type {
        ContentType::Text => content.text_value.as_deref().unwrap_or_default().trim(),
        ContentType::File => content
            .file
            .as_ref()
            .map(|v| v.sha256.as_str())
            .unwrap_or(MISSING_FILE_SENTINEL),
        ContentType::Url => content.url_value.as_deref().unwrap_or_default().trim(),
    };
    serde_json::json!([type_part, note_text_part, content.tags]).to_string()
}

pub(in crate::data_exchange) fn insert_content_row(
    tx: &Transaction<'_>,
    library_id: i64,
    content: &NormalizedContent,
    meta: InsertContentRowMeta<'_>,
    paths: ContentMediaPaths,
) -> Result<(), String> {
    let tags_json =
        serde_json::to_string(&content.tags).context("Failed to serialize content tags")?;
    tx.execute(
        "INSERT INTO contents (
            rapid_id, library_id, content_type, text_value, file_path, note_text, tags, content_fingerprint,
            is_starred, position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias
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
            if content.content_type == ContentType::File {
                paths.file_path
            } else {
                None
            },
            if content.content_type.is_text() || content.content_type.is_file() {
                content.note_text.clone()
            } else {
                None
            },
            tags_json,
            // Recovery hashes do not encode import comparison metadata.
            if content.content_type == ContentType::File {
                content.file.as_ref().map(|file| file.sha256.as_str())
            } else {
                Some(meta.content_fingerprint)
            },
            content.is_starred,
            meta.position,
            content.created_at.unwrap_or(meta.now),
            content.updated_at.unwrap_or(meta.now),
            if content.content_type == ContentType::Url {
                content.url_value.clone()
            } else {
                None
            },
            if matches!(content.content_type, ContentType::Url | ContentType::File) {
                paths.thumbnail_path
            } else {
                None
            },
            paths.thumbnail_fingerprint,
            content.rapid_alias,
        ],
    )
    .context("Failed to insert imported content")?;

    Ok(())
}

pub(in crate::data_exchange) fn load_existing_fingerprints(
    tx: &Transaction<'_>,
    library_id: i64,
    hash_cache: &mut FileHashCache,
) -> Result<std::collections::HashSet<String>, String> {
    // Import comparison keys are derived from current fields. The stored
    // fingerprint may be a raw recovery hash or a legacy import composite.
    let mut stmt = tx
        .prepare(
            "SELECT id, content_type, text_value, file_path, note_text, tags, content_fingerprint, url_value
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
            ))
        })
        .context("Failed to query existing contents")?;

    let mut fingerprints = std::collections::HashSet::new();
    for row in rows {
        let (
            id,
            content_type,
            text_value,
            file_path,
            note_text,
            tags,
            recovery_fingerprint,
            url_value,
        ) = row.context("Failed to load existing content")?;
        let ct = ContentType::parse(&content_type).context("Invalid content_type in database")?;
        let payload_key = compute_payload_key_from_db_row(
            hash_cache,
            ct,
            DbContentRowRefs {
                text_value: text_value.as_deref(),
                file_path: file_path.as_deref(),
                note_text: note_text.as_deref(),
                tags_json: tags.as_deref(),
                url_value: url_value.as_deref(),
            },
        );
        // Retain the existing backfill behavior without storing comparison
        // metadata in the recovery column or overwriting legacy hashes.
        if ct == ContentType::File
            && recovery_fingerprint
                .as_deref()
                .unwrap_or_default()
                .trim()
                .is_empty()
        {
            if let Some(file_hash) = file_path
                .as_deref()
                .and_then(|path| hash_cache.get_or_compute(path))
            {
                tx.execute(
                    "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                    params![file_hash, id],
                )
                .context("Failed to backfill file recovery fingerprint")?;
            }
        }
        fingerprints.insert(build_content_fingerprint(ct, &payload_key));
    }
    Ok(fingerprints)
}
