use chrono::Utc;
use rusqlite::params;
use tauri::AppHandle;
use tauri::Manager;

use super::super::{
    db::open_db_connection, events::emit_progress, parse_db_tags, ExportAppInfo, ExportContent,
    ExportCustomLibrariesJsonResult, ExportImageResolution, ExportLibrary, ExportPayload,
    MissingImagePolicy, EXPORT_FORMAT, EXPORT_VERSION,
};
use super::media::{
    push_export_warning, resolve_export_audio_content, resolve_export_image_content,
    resolve_export_video_content,
};

pub(in crate::data_exchange) fn build_export_payload(
    app_handle: &AppHandle,
    pretty: bool,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesJsonResult, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to get app data directory: {}", e))?;
    let conn = open_db_connection(app_handle)?;

    let library_count: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM libraries WHERE library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom libraries: {}", e))?;

    let total_content_count: usize = conn
        .query_row(
            "SELECT COUNT(*)
             FROM contents c
             JOIN libraries l ON c.library_id = l.id
             WHERE l.library_type = 'custom'",
            [],
            |row| row.get(0),
        )
        .map_err(|e| format!("Failed to count custom contents: {}", e))?;

    let mut library_stmt = conn
        .prepare(
            "SELECT id, name, position, created_at, updated_at
             FROM libraries
             WHERE library_type = 'custom'
             ORDER BY position ASC, id ASC",
        )
        .map_err(|e| format!("Failed to prepare custom library query: {}", e))?;

    let library_rows = library_stmt
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
            ))
        })
        .map_err(|e| format!("Failed to query custom libraries: {}", e))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed to load custom libraries: {}", e))?;

    let mut libraries = Vec::with_capacity(library_rows.len());
    let mut image_count = 0usize;
    let mut video_count = 0usize;
    let mut audio_count = 0usize;
    let mut skipped_image_count = 0usize;
    let mut skipped_video_count = 0usize;
    let mut skipped_audio_count = 0usize;
    let mut exported_content_count = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut processed_contents = 0usize;

    for (library_id, library_name, position, created_at, updated_at) in library_rows {
        let mut content_stmt = conn
            .prepare(
                "SELECT rapid_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path
                 FROM contents
                 WHERE library_id = ?1
                 ORDER BY position ASC, id ASC",
            )
            .map_err(|e| format!("Failed to prepare content query: {}", e))?;

        let rows = content_stmt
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
                    row.get::<_, i32>(8)? == 1,
                    row.get::<_, i64>(9)?,
                    row.get::<_, i64>(10)?,
                    row.get::<_, i64>(11)?,
                    row.get::<_, Option<String>>(12)?,
                    row.get::<_, Option<String>>(13)?,
                ))
            })
            .map_err(|e| format!("Failed to query contents for '{}': {}", library_name, e))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to load contents for '{}': {}", library_name, e))?;

        let mut contents = Vec::with_capacity(rows.len());
        for (
            rapid_id,
            content_type,
            text_value,
            image_path,
            video_path,
            audio_path,
            note_text,
            tags_json,
            is_starred,
            c_position,
            c_created,
            c_updated,
            url_value,
            thumbnail_path,
        ) in rows
        {
            let tags = parse_db_tags(tags_json.as_deref());
            let image = if content_type == "image" {
                match resolve_export_image_content(
                    &library_name,
                    rapid_id,
                    image_path.as_deref(),
                    missing_image_policy,
                    &app_data_dir,
                )? {
                    ExportImageResolution::Include(value) => {
                        image_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_image_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };
            let video = if content_type == "video" {
                match resolve_export_video_content(
                    &library_name,
                    rapid_id,
                    video_path.as_deref(),
                    missing_image_policy,
                    &app_data_dir,
                )? {
                    ExportImageResolution::Include(value) => {
                        video_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_video_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };
            let audio = if content_type == "audio" {
                match resolve_export_audio_content(
                    &library_name,
                    rapid_id,
                    audio_path.as_deref(),
                    missing_image_policy,
                    &app_data_dir,
                )? {
                    ExportImageResolution::Include(value) => {
                        audio_count += 1;
                        Some(value)
                    }
                    ExportImageResolution::Skip(warning) => {
                        skipped_audio_count += 1;
                        push_export_warning(&mut warnings, warning);
                        processed_contents += 1;
                        emit_progress(
                            app_handle,
                            "export",
                            "encode",
                            processed_contents,
                            total_content_count.max(1),
                            format!(
                                "Skipping content {} of {}",
                                processed_contents,
                                total_content_count.max(1)
                            ),
                        );
                        continue;
                    }
                }
            } else {
                None
            };

            exported_content_count += 1;
            processed_contents += 1;
            emit_progress(
                app_handle,
                "export",
                "encode",
                processed_contents,
                total_content_count.max(1),
                format!(
                    "Encoding content {} of {}",
                    processed_contents,
                    total_content_count.max(1)
                ),
            );

            contents.push(ExportContent {
                rapid_id,
                content_type,
                text_value,
                image,
                video,
                audio,
                note_text,
                tags,
                is_starred,
                position: c_position,
                created_at: c_created,
                updated_at: c_updated,
                url_value,
                thumbnail_path,
            });
        }

        libraries.push(ExportLibrary {
            name: library_name,
            library_type: "custom".to_string(),
            position,
            created_at,
            updated_at,
            contents,
        });
    }

    let payload = ExportPayload {
        format: EXPORT_FORMAT.to_string(),
        version: EXPORT_VERSION,
        exported_at: Utc::now().timestamp(),
        app: ExportAppInfo {
            name: "Press Insert".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
        },
        libraries,
    };

    let json_data = if pretty {
        serde_json::to_string_pretty(&payload)
    } else {
        serde_json::to_string(&payload)
    }
    .map_err(|e| format!("Failed to serialize export JSON: {}", e))?;

    Ok(ExportCustomLibrariesJsonResult {
        json_data,
        file_name: format!("press-insert-{}.json", Utc::now().format("%Y%m%d-%H%M%S")),
        library_count,
        content_count: exported_content_count,
        image_count,
        video_count,
        audio_count,
        skipped_image_count,
        skipped_video_count,
        skipped_audio_count,
        warnings,
    })
}
