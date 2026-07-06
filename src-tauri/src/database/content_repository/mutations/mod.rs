//! Write operations for content records.
//!
//! This module re-exports all content mutation operations from four focused
//! sub-modules:
//!
//! - [`create`] — content creation and deduplication
//! - [`update`] — content field updates, tags, positions, and media cleanup
//! - [`delete`] — content deletion with optional media cleanup
//! - [`rapid_id`] — rapid ID allocation, repair, and index management

mod create;
mod delete;
mod rapid_id;
mod update;

use crate::database::*;
use crate::error::PressInsertError;
use tauri::AppHandle;

pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })?;
    super::media::validate_content_media_paths(&input, &app_data_dir)?;
    crate::database::with_database_write(&app_handle, |db| {
        let created_content = db
            .create_content(input)
            .map_err(PressInsertError::Database)?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            created_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(created_content.id)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, PressInsertError> {
    let app_data_dir = app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })?;
    crate::database::with_database_write(&app_handle, |db| {
        db.update_content_with_image_cleanup(input, &app_data_dir)
            .map_err(PressInsertError::Internal)
    })
}

pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.set_content_tags(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.update_content_position(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.update_contents_positions(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.update_content_starred(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.update_content_rapid_id(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn update_content_rapid_alias(
    app_handle: AppHandle,
    input: UpdateContentRapidAliasInput,
) -> Result<Content, PressInsertError> {
    crate::database::with_database_write(&app_handle, |db| {
        db.update_content_rapid_alias(input)
            .map_err(PressInsertError::Database)
    })
}

pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), PressInsertError> {
    let app_data_dir = app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })?;
    crate::database::with_database_write(&app_handle, |db| {
        db.delete_content_with_image_cleanup(id, &app_data_dir)
            .map_err(PressInsertError::Internal)
    })
}

pub async fn clear_library_contents(
    app_handle: AppHandle,
    library_id: i64,
) -> Result<(), PressInsertError> {
    let app_data_dir = app_handle.path().app_data_dir().map_err(|error| {
        PressInsertError::Internal(format!("Failed to get app data directory: {}", error))
    })?;
    crate::database::with_database_write(&app_handle, |db| {
        let contents = db
            .get_contents_by_library(library_id)
            .map_err(PressInsertError::Database)?;
        for content in contents {
            db.delete_content_with_image_cleanup(content.id, &app_data_dir)
                .map_err(PressInsertError::Internal)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests;
