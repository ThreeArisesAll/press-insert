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
use tauri::AppHandle;

pub async fn create_content(
    app_handle: AppHandle,
    input: CreateContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    super::media::validate_content_media_paths(&input, &app_data_dir)?;
    crate::database::with_database(&app_handle, |db| {
        let created_content = db
            .create_content(input)
            .map_err(|error| format!("Failed to create content: {}", error))?;
        crate::database::enforce_library_item_limit_with_cleanup(
            db,
            created_content.library_id,
            &app_data_dir,
        )?;
        db.get_content(created_content.id)
            .map_err(|error| format!("Failed to read created content: {}", error))
    })
}

pub async fn update_content(
    app_handle: AppHandle,
    input: UpdateContentInput,
) -> Result<Content, String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.update_content_with_image_cleanup(input, &app_data_dir)
    })
}

pub async fn set_content_tags(
    app_handle: AppHandle,
    input: UpdateContentTagsInput,
) -> Result<SetContentTagsResult, String> {
    crate::database::with_database(&app_handle, |db| {
        db.set_content_tags(input)
            .map_err(|error| format!("Failed to set content tags: {}", error))
    })
}

pub async fn update_content_position(
    app_handle: AppHandle,
    input: UpdateContentPositionInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_position(input)
            .map_err(|error| format!("Failed to update content position: {}", error))
    })
}

pub async fn update_contents_positions(
    app_handle: AppHandle,
    input: UpdateContentPositionsInput,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_contents_positions(input)
            .map_err(|error| format!("Failed to update content positions: {}", error))
    })
}

pub async fn update_content_starred(
    app_handle: AppHandle,
    input: UpdateContentStarredInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_starred(input)
            .map_err(|error| format!("Failed to update content starred status: {}", error))
    })
}

pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_rapid_id(input)
            .map_err(|error| format!("Failed to update content Rapid ID: {}", error))
    })
}

pub async fn delete_content(app_handle: AppHandle, id: i64) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        db.delete_content_with_image_cleanup(id, &app_data_dir)
    })
}

pub async fn clear_library_contents(app_handle: AppHandle, library_id: i64) -> Result<(), String> {
    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to get app data directory: {}", error))?;
    crate::database::with_database(&app_handle, |db| {
        let contents = db.get_contents_by_library(library_id).map_err(|error| {
            format!(
                "Failed to get contents for library {}: {}",
                library_id, error
            )
        })?;
        for content in contents {
            db.delete_content_with_image_cleanup(content.id, &app_data_dir)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::rapid_id::MAX_RAPID_ID;
    use rusqlite::Connection;

    fn setup_test_db() -> Database {
        let conn = Connection::open_in_memory().expect("in-memory sqlite should open");
        conn.execute("PRAGMA foreign_keys = ON", [])
            .expect("foreign keys should enable");
        let db = Database { conn };
        db.create_tables()
            .expect("test tables should be created successfully");
        db
    }

    fn make_text_input(library_id: i64, text: &str) -> CreateContentInput {
        CreateContentInput {
            library_id,
            content_type: "text".to_string(),
            text_value: Some(text.to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        }
    }

    fn make_url_input(library_id: i64, url: &str) -> CreateContentInput {
        CreateContentInput {
            library_id,
            content_type: "url".to_string(),
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: Some(url.to_string()),
            thumbnail_path: None,
        }
    }

    // --- compute_insertion_position ---

    #[test]
    fn compute_insertion_position_returns_zero_for_empty_library() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(position, 0, "empty library should start at position 0");
    }

    #[test]
    fn compute_insertion_position_returns_first_non_starred_position() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let starred = db
            .create_content(make_text_input(library.id, "starred"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
                params![starred.id],
            )
            .expect("should star content");

        let non_starred = db
            .create_content(make_text_input(library.id, "normal"))
            .expect("content should be created");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(
            position, non_starred.position,
            "should return first non-starred position"
        );
    }

    #[test]
    fn compute_insertion_position_returns_max_plus_one_when_all_starred() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c1 = db
            .create_content(make_text_input(library.id, "starred1"))
            .expect("content should be created");
        let c2 = db
            .create_content(make_text_input(library.id, "starred2"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1 WHERE id IN (?1, ?2)",
                params![c1.id, c2.id],
            )
            .expect("should star contents");

        let position = db
            .compute_insertion_position(library.id)
            .expect("should compute position");
        assert_eq!(
            position, 2,
            "all-starred library should return MAX(position) + 1"
        );
    }

    // --- allocate_next_rapid_id ---

    #[test]
    fn allocate_next_rapid_id_returns_one_for_empty_database() {
        let db = setup_test_db();
        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should allocate rapid_id");
        assert_eq!(rapid_id, 1, "empty database should start at rapid_id 1");
    }

    #[test]
    fn allocate_next_rapid_id_returns_max_plus_one() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        db.create_content(make_text_input(library.id, "first"))
            .expect("content should be created");

        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should allocate rapid_id");
        assert_eq!(rapid_id, 2, "should return MAX(rapid_id) + 1");
    }

    #[test]
    fn allocate_next_rapid_id_wraps_when_max_exceeded() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let c = db
            .create_content(make_text_input(library.id, "max"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
                params![MAX_RAPID_ID, c.id],
            )
            .expect("should set max rapid_id");

        let rapid_id = db
            .allocate_next_rapid_id()
            .expect("should wrap and find slot");
        assert_eq!(rapid_id, 1, "should wrap to first available slot");
    }

    // --- shift_positions_for_insert ---

    #[test]
    fn shift_positions_for_insert_shifts_existing_items() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        // Manually insert two items at known positions to avoid create_content side effects
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, position, created_at, updated_at)
                 VALUES (1, ?1, 'text', 'first', 0, 1, 1)",
                params![library.id],
            )
            .expect("should insert first");
        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, position, created_at, updated_at)
                 VALUES (2, ?1, 'text', 'second', 1, 1, 1)",
                params![library.id],
            )
            .expect("should insert second");

        db.shift_positions_for_insert(library.id, 0)
            .expect("should shift positions");

        let positions: Vec<i64> = {
            let mut stmt = db
                .conn
                .prepare("SELECT position FROM contents WHERE library_id = ?1 ORDER BY rapid_id")
                .expect("should prepare");
            stmt.query_map(params![library.id], |row| row.get(0))
                .expect("should query")
                .filter_map(|r| r.ok())
                .collect()
        };
        assert_eq!(positions, vec![1, 2], "all items at or after position 0 should be shifted by 1");
    }

    // --- create_content starred position behavior ---

    #[test]
    fn create_content_inserts_after_starred_items() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");

        let starred = db
            .create_content(make_text_input(library.id, "starred"))
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
                params![starred.id],
            )
            .expect("should star content");

        let new_content = db
            .create_content(make_text_input(library.id, "new"))
            .expect("new content should be created");

        let contents = db.get_contents(library.id).expect("should query");
        let starred_item = contents.iter().find(|c| c.id == starred.id).expect("not found");
        let new_item = contents
            .iter()
            .find(|c| c.id == new_content.id)
            .expect("not found");

        assert_eq!(
            starred_item.position, 0,
            "starred item should stay at position 0"
        );
        assert!(
            new_item.position > 0,
            "new non-starred item should be inserted after starred items"
        );
    }

    // --- create_url_content_replacing_duplicates ---

    #[test]
    fn create_url_content_replacing_duplicates_keeps_only_latest_url() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        db.create_content(make_url_input(library.id, "https://example.com"))
            .expect("first URL should be created");
        db.create_content(make_url_input(library.id, "https://example.com"))
            .expect("second URL should be created");

        let inserted = db
            .create_url_content_replacing_duplicates(library.id, "https://example.com", temp_dir.path())
            .expect("deduplicated URL insert should succeed");

        let contents = db.get_contents(library.id).expect("should query");
        let matching: Vec<_> = contents
            .iter()
            .filter(|c| c.content_type == ContentType::Url)
            .filter(|c| c.url_value.as_deref() == Some("https://example.com"))
            .collect();

        assert_eq!(matching.len(), 1, "only one URL should remain after dedup");
        assert_eq!(matching[0].id, inserted.id);
    }

    #[test]
    fn create_url_content_replacing_duplicates_rejects_invalid_url() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        let result = db.create_url_content_replacing_duplicates(
            library.id,
            "ftp://example.com",
            temp_dir.path(),
        );
        assert!(result.is_err(), "should reject non-http URL");

        let result = db.create_url_content_replacing_duplicates(library.id, "", temp_dir.path());
        assert!(result.is_err(), "should reject empty URL");
    }

    // --- update_content_starred ---

    #[test]
    fn update_content_starred_toggles_starred_status() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");
        assert!(!content.is_starred, "new content should not be starred");

        let starred = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: true,
            })
            .expect("should star content");
        assert!(starred.is_starred, "content should be starred after toggle");

        let unstarred = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: false,
            })
            .expect("should unstar content");
        assert!(
            !unstarred.is_starred,
            "content should not be starred after second toggle"
        );
    }

    #[test]
    fn update_content_starred_updates_updated_at() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");

        let original_updated_at = content.updated_at;
        let updated = db
            .update_content_starred(UpdateContentStarredInput {
                id: content.id,
                is_starred: true,
            })
            .expect("should star content");
        assert!(
            updated.updated_at >= original_updated_at,
            "updated_at should be updated when starring"
        );
    }

    // --- update_content for URL type ---

    #[test]
    fn update_content_url_type_updates_url_value() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_url_input(library.id, "https://old.com"))
            .expect("URL content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: Some("https://new.com".to_string()),
                thumbnail_path: None,
            })
            .expect("should update URL content");
        assert_eq!(
            updated.url_value.as_deref(),
            Some("https://new.com"),
            "url_value should be updated"
        );
    }

    #[test]
    fn update_content_url_type_rejects_invalid_url() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_url_input(library.id, "https://example.com"))
            .expect("URL content should be created");

        let result = db.update_content(UpdateContentInput {
            id: content.id,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: Some("ftp://bad.com".to_string()),
            thumbnail_path: None,
        });
        assert!(result.is_err(), "should reject non-http URL in update");
    }

    // --- update_content for image/video/audio types ---

    #[test]
    fn update_content_image_type_updates_image_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "image".to_string(),
                text_value: None,
                image_path: Some("/old/image.png".to_string()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("image content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: Some("/new/image.png".to_string()),
                video_path: None,
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update image content");
        assert_eq!(
            updated.image_path.as_deref(),
            Some("/new/image.png"),
            "image_path should be updated"
        );
    }

    #[test]
    fn update_content_video_type_updates_video_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "video".to_string(),
                text_value: None,
                image_path: None,
                video_path: Some("/old/video.mp4".to_string()),
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("video content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: Some("/new/video.mp4".to_string()),
                audio_path: None,
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update video content");
        assert_eq!(
            updated.video_path.as_deref(),
            Some("/new/video.mp4"),
            "video_path should be updated"
        );
    }

    #[test]
    fn update_content_audio_type_updates_audio_path() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(CreateContentInput {
                library_id: library.id,
                content_type: "audio".to_string(),
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: Some("/old/audio.wav".to_string()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("audio content should be created");

        let updated = db
            .update_content(UpdateContentInput {
                id: content.id,
                text_value: None,
                image_path: None,
                video_path: None,
                audio_path: Some("/new/audio.wav".to_string()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
            })
            .expect("should update audio content");
        assert_eq!(
            updated.audio_path.as_deref(),
            Some("/new/audio.wav"),
            "audio_path should be updated"
        );
    }

    // --- delete_content ---

    #[test]
    fn delete_content_removes_record() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "to-delete"))
            .expect("content should be created");

        db.delete_content(content.id)
            .expect("should delete content");

        let result = db.get_content(content.id);
        assert!(result.is_err(), "deleted content should not be found");
    }

    // --- update_content invalidates fingerprint ---

    #[test]
    fn update_content_clears_content_fingerprint() {
        let db = setup_test_db();
        let library = db
            .create_library(CreateLibraryInput {
                name: "Test".to_string(),
                library_type: "custom".to_string(),
            })
            .expect("library should be created");
        let content = db
            .create_content(make_text_input(library.id, "hello"))
            .expect("content should be created");

        db.conn
            .execute(
                "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
                params!["test-fingerprint", content.id],
            )
            .expect("should seed fingerprint");

        db.update_content(UpdateContentInput {
            id: content.id,
            text_value: Some("updated".to_string()),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
        })
        .expect("should update content");

        let fingerprint: Option<String> = db
            .conn
            .query_row(
                "SELECT content_fingerprint FROM contents WHERE id = ?1",
                params![content.id],
                |row| row.get(0),
            )
            .expect("should query");
        assert_eq!(fingerprint, None, "fingerprint should be cleared after update");
    }

    // --- create_content_replacing_duplicates does not affect other types ---

    #[test]
    fn create_text_content_replacing_duplicates_does_not_remove_url_duplicates() {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().expect("temp dir should be created");
        let library = db
            .create_library(CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: "clipboard".to_string(),
            })
            .expect("library should be created");

        // Create a URL content with the same value as the text we'll deduplicate
        db.create_content(make_url_input(library.id, "https://same-value.com"))
            .expect("URL content should be created");

        // Create text content with "https://same-value.com" as text
        db.create_content(make_text_input(library.id, "https://same-value.com"))
            .expect("text content should be created");

        db.create_text_content_replacing_duplicates(
            library.id,
            "https://same-value.com",
            temp_dir.path(),
        )
        .expect("deduplicated text insert should succeed");

        let contents = db.get_contents(library.id).expect("should query");
        let url_count = contents
            .iter()
            .filter(|c| c.content_type == ContentType::Url)
            .count();
        let text_count = contents
            .iter()
            .filter(|c| {
                c.content_type == ContentType::Text
                    && c.text_value.as_deref() == Some("https://same-value.com")
            })
            .count();

        assert_eq!(url_count, 1, "URL content should not be affected by text dedup");
        assert_eq!(text_count, 1, "only one text content should remain");
    }
}
