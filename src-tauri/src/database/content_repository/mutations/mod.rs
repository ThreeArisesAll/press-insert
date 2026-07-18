//! Write operations for content records.
//!
//! This module re-exports all content mutation operations from four focused
//! sub-modules:
//!
//! - [`create`] — content creation and deduplication
//! - [`update`] — content field updates, tags, positions, and media cleanup
//! - [`delete`] — content deletion with optional media cleanup
//! - [`rapid_id`] — rapid ID allocation, normalization, and index management

mod create;
mod delete;
mod rapid_id;
mod update;

use crate::database::*;
use crate::error::PressInsertError;

use sha2::Digest;

pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    super::media::validate_content_media_paths(&input)?;

    // Compute content_fingerprint for file-type content so that the
    // find-lost-files feature can recover manually-added files too.
    // validate_content_media_paths already confirmed the file exists, so
    // read failures here are rare (race condition / permission). On failure,
    // fingerprint stays None — the content is created without one, matching
    // pre-existing behavior (not recoverable by fingerprint, only by path).
    let fingerprint: Option<String> = if input.content_type == "file" {
        input
            .file_path
            .as_deref()
            .and_then(|path| std::fs::read(path).ok())
            .map(|bytes| format!("{:x}", sha2::Sha256::digest(&bytes)))
    } else {
        None
    };

    crate::database::with_database(&app_handle, |db| {
        let created_content = db.create_content(input)?;

        // Backfill content_fingerprint via UPDATE (create_content's INSERT
        // doesn't set it). Same Mutex lock guarantees no concurrent write.
        if let Some(ref fp) = fingerprint {
            db.conn.execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                rusqlite::params![fp, created_content.id],
            )?;
        }

        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            created_content.library_id,
            &app_data_dir,
        )?;
        Ok(db.get_content(created_content.id)?)
    })
}

pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        Ok(db.update_content_with_file_cleanup(input, &app_data_dir)?)
    })
}

pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.set_content_tags(input)?))
}

pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.update_content_position(input)?))
}

pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.update_contents_positions(input)?))
}

pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.update_content_starred(input)?))
}

pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.update_content_rapid_id(input)?))
}

pub async fn update_content_rapid_alias(
    app_handle: AppHandle,
    input: UpdateContentRapidAliasInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database(&app_handle, |db| Ok(db.update_content_rapid_alias(input)?))
}

pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        Ok(db.delete_content_with_file_cleanup(id, &app_data_dir)?)
    })
}

pub async fn clear_library_contents(
    app_handle: AppHandle,
    library_id: i64,
) -> Result<(), PressInsertError> {
    let app_data_dir = crate::database::app_data_dir(&app_handle)?;
    crate::database::with_database(&app_handle, |db| {
        let contents = db.get_contents(library_id)?;
        for content in contents {
            db.delete_content_with_file_cleanup(content.id, &app_data_dir)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests;
