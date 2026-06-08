use chrono::Utc;
use tauri::AppHandle;
use tauri::Manager;

use super::super::{
    events::emit_progress, parse_db_tags, ExportAppInfo, ExportContent,
    ExportCustomLibrariesJsonResult, ExportImageResolution, ExportLibrary, ExportPayload,
    MissingImagePolicy, EXPORT_FORMAT, EXPORT_VERSION,
};
use crate::database::LibraryType;
use crate::services;
use super::media::{
    push_export_warning, resolve_export_audio_content, resolve_export_image_content,
    resolve_export_video_content,
};
use crate::ErrorContext;

pub(in crate::data_exchange) fn build_export_payload(
    app_handle: &AppHandle,
    pretty: bool,
    missing_image_policy: MissingImagePolicy,
) -> Result<ExportCustomLibrariesJsonResult, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .context("Failed to get app data directory")?;

    let library_count = services::count_custom_libraries(app_handle)?;
    let total_content_count = services::count_custom_contents(app_handle)?;
    let library_rows = services::get_custom_libraries_for_export(app_handle)?;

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

    for (library_id, library_name, position, created_at, updated_at) in library_rows.iter() {
        let rows = services::get_contents_for_export(app_handle, *library_id)?;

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
                    library_name,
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
                    library_name,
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
                    library_name,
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
                is_starred: is_starred == 1,
                position: c_position,
                created_at: c_created,
                updated_at: c_updated,
                url_value,
                thumbnail_path,
            });
        }

        libraries.push(ExportLibrary {
            name: library_name.to_string(),
            library_type: LibraryType::Custom,
            position: *position,
            created_at: *created_at,
            updated_at: *updated_at,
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
    .context("Failed to serialize export JSON")?;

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
