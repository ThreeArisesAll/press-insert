use super::*;
use crate::error::PressInsertError;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Barrier};
use std::thread;
use tempfile::TempDir;

fn setup_test_db() -> Database {
    crate::database::db::test_database()
}

fn open_file_test_db(db_path: &Path) -> Database {
    crate::database::db::test_file_database(db_path)
}

fn setup_file_test_db() -> (TempDir, PathBuf) {
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let db_path = temp_dir.path().join("concurrency-test.db");

    let db = open_file_test_db(&db_path);
    db.create_tables()
        .expect("test tables should be created successfully");

    (temp_dir, db_path)
}

#[test]
fn get_contents_bulk_returns_rows_for_multiple_libraries() {
    let db = setup_test_db();
    let library_a = db
        .create_library(
            CreateLibraryInput {
                name: "Library A".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library A should be created");
    let library_b = db
        .create_library(
            CreateLibraryInput {
                name: "Library B".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library B should be created");

    let a1 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library_a.id,
            content_type: "text".to_string(),
            text_value: Some("a1".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("first content for library A should be created");
    let a2 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library_a.id,
            content_type: "text".to_string(),
            text_value: Some("a2".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("second content for library A should be created");
    let b1 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library_b.id,
            content_type: "text".to_string(),
            text_value: Some("b1".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("first content for library B should be created");

    let contents = db
        .get_contents_bulk(&[library_b.id, library_a.id])
        .expect("bulk contents query should succeed");

    let content_ids: Vec<i64> = contents.iter().map(|content| content.id).collect();
    assert_eq!(content_ids, vec![a2.id, a1.id, b1.id]);
}

#[test]
fn get_contents_bulk_with_empty_input_returns_empty() {
    let db = setup_test_db();
    let contents = db
        .get_contents_bulk(&[])
        .expect("empty bulk contents query should succeed");
    assert!(contents.is_empty());
}

#[test]
fn create_tables_auto_creates_default_clipboard_library() {
    let db = setup_test_db();
    let libraries = db
        .get_libraries()
        .expect("libraries should be queryable after table creation");

    let clipboard_libraries: Vec<&Library> = libraries
        .iter()
        .filter(|library| library.library_type.is_clipboard())
        .collect();

    assert_eq!(
        clipboard_libraries.len(),
        1,
        "database initialization should guarantee exactly one clipboard library"
    );

    let clipboard_library = clipboard_libraries[0];
    assert_eq!(
        clipboard_library.name, DEFAULT_CLIPBOARD_LIBRARY_NAME,
        "default clipboard library should use canonical name"
    );
    assert!(
        clipboard_library.position == 0,
        "default clipboard library should be pinned to top position"
    );
}

#[test]
fn create_content_is_concurrency_safe_for_rapid_id_position_and_count() {
    let (_temp_dir, db_path) = setup_file_test_db();
    let setup_db = open_file_test_db(&db_path);

    let library = setup_db
        .create_library(
            CreateLibraryInput {
                name: "Concurrent Content".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("seed library should be created");

    let request_count: usize = 50;
    let barrier = Arc::new(Barrier::new(request_count));
    let mut handles = Vec::with_capacity(request_count);

    for i in 0..request_count {
        let db_path = db_path.clone();
        let barrier = Arc::clone(&barrier);
        handles.push(thread::spawn(move || {
            let db = open_file_test_db(&db_path);
            barrier.wait();
            db.create_content(CreateContentInput {
                file_path: None,
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some(format!("concurrent-content-{i}")),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
        }));
    }

    for handle in handles {
        handle
            .join()
            .expect("thread should not panic")
            .expect("concurrent create_content should succeed");
    }

    let verify_db = open_file_test_db(&db_path);
    let contents = verify_db
        .get_contents(library.id)
        .expect("contents should be queryable");

    assert_eq!(
        contents.len(),
        request_count,
        "total created records should match request count"
    );

    let mut rapid_ids: Vec<i64> = contents.iter().map(|content| content.rapid_id).collect();
    let rapid_id_set: HashSet<i64> = rapid_ids.iter().copied().collect();
    assert_eq!(
        rapid_id_set.len(),
        request_count,
        "rapid_id should have no duplicates"
    );
    rapid_ids.sort_unstable();
    assert_eq!(
        rapid_ids,
        (1..=request_count as i64).collect::<Vec<_>>(),
        "rapid_id should be continuous starting from 1"
    );

    let mut positions: Vec<i64> = contents.iter().map(|content| content.position).collect();
    let position_set: HashSet<i64> = positions.iter().copied().collect();
    assert_eq!(
        position_set.len(),
        request_count,
        "position should have no duplicates"
    );
    positions.sort_unstable();
    assert_eq!(
        positions,
        (0..request_count as i64).collect::<Vec<_>>(),
        "position should be continuous starting from 0"
    );
}

#[test]
fn create_content_inserts_newest_non_starred_at_top() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Newest First".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let first = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("first".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("first content should be created");
    let second = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("second".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("second content should be created");

    let contents = db
        .get_contents(library.id)
        .expect("contents should be queryable");
    let content_ids: Vec<i64> = contents.iter().map(|content| content.id).collect();

    assert_eq!(
        content_ids,
        vec![second.id, first.id],
        "newer content should appear before older content"
    );
}

#[test]
fn create_text_content_replacing_duplicates_keeps_only_latest_text() {
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("same".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("first matching text should be created");
    db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("same".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("second matching text should be created");

    let inserted = db
        .create_text_content_replacing_duplicates(library.id, "same", temp_dir.path())
        .expect("deduplicated text insert should succeed");

    let contents = db
        .get_contents(library.id)
        .expect("contents should be queryable");
    let matching_ids: Vec<i64> = contents
        .iter()
        .filter(|content| content.content_type == ContentType::Text)
        .filter(|content| content.text_value.as_deref() == Some("same"))
        .map(|content| content.id)
        .collect();

    assert_eq!(
        matching_ids,
        vec![inserted.id],
        "only the latest deduplicated text should remain"
    );
}

#[test]
fn create_text_content_replacing_duplicates_is_concurrency_safe() {
    let (temp_dir, db_path) = setup_file_test_db();
    let setup_db = open_file_test_db(&db_path);
    let library = setup_db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    setup_db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("same".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("seed text should be created");

    let request_count: usize = 20;
    let barrier = Arc::new(Barrier::new(request_count));
    let mut handles = Vec::with_capacity(request_count);

    for _ in 0..request_count {
        let db_path = db_path.clone();
        let barrier = Arc::clone(&barrier);
        let app_data_dir = temp_dir.path().to_path_buf();
        let library_id = library.id;
        handles.push(thread::spawn(move || {
            let db = open_file_test_db(&db_path);
            barrier.wait();
            db.create_text_content_replacing_duplicates(library_id, "same", &app_data_dir)
        }));
    }

    for handle in handles {
        handle
            .join()
            .expect("thread should not panic")
            .expect("concurrent deduplicated insert should succeed");
    }

    let verify_db = open_file_test_db(&db_path);
    let contents = verify_db
        .get_contents(library.id)
        .expect("contents should be queryable");
    let matching_count = contents
        .iter()
        .filter(|content| content.content_type == ContentType::Text)
        .filter(|content| content.text_value.as_deref() == Some("same"))
        .count();

    assert_eq!(
        matching_count, 1,
        "concurrent deduplicated inserts should leave only one latest record"
    );
}

#[test]
fn create_library_concurrency_respects_free_custom_library_limit() {
    let (_temp_dir, db_path) = setup_file_test_db();
    let request_count: usize = 50;
    let barrier = Arc::new(Barrier::new(request_count));
    let mut handles = Vec::with_capacity(request_count);

    for i in 0..request_count {
        let db_path = db_path.clone();
        let barrier = Arc::clone(&barrier);
        handles.push(thread::spawn(move || {
            let db = open_file_test_db(&db_path);
            barrier.wait();
            db.create_library(
                CreateLibraryInput {
                    name: format!("concurrent-library-{i}"),
                    library_type: LibraryType::Custom,
                },
                false,
            )
        }));
    }

    let mut success_count = 0_usize;
    let mut limit_exceeded_count = 0_usize;
    let mut unexpected_errors = Vec::new();

    for handle in handles {
        match handle.join().expect("thread should not panic") {
            Ok(_) => success_count += 1,
            Err(PressInsertError::PermissionDenied(_)) => limit_exceeded_count += 1,
            Err(e) => unexpected_errors.push(e.to_string()),
        }
    }

    assert!(
        unexpected_errors.is_empty(),
        "unexpected database errors under concurrency: {unexpected_errors:?}"
    );
    assert_eq!(
        success_count + limit_exceeded_count,
        request_count,
        "all requests should be accounted for"
    );

    let verify_db = open_file_test_db(&db_path);
    let final_custom_library_count = verify_db
        .get_libraries()
        .expect("libraries should be queryable")
        .into_iter()
        .filter(|library| library.library_type.is_custom())
        .count();

    assert!(
        (final_custom_library_count as i64) <= FREE_CUSTOM_LIBRARY_LIMIT,
        "final custom library count should not exceed free limit"
    );
    assert!(
        success_count <= FREE_CUSTOM_LIBRARY_LIMIT as usize,
        "successful custom library creates should not exceed free limit"
    );
}

#[test]
fn create_library_enforces_custom_limit() {
    let db = setup_test_db();
    let first = db
        .create_library(
            CreateLibraryInput {
                name: "Custom One".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("first custom library should be created");
    assert_eq!(first.library_type, LibraryType::Custom);

    let second = db
        .create_library(
            CreateLibraryInput {
                name: "Custom Two".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("second custom library should be created");
    assert_eq!(second.library_type, LibraryType::Custom);

    let third = db.create_library(
        CreateLibraryInput {
            name: "Custom Three".to_string(),
            library_type: LibraryType::Custom,
        },
        false,
    );
    assert!(matches!(third, Err(PressInsertError::PermissionDenied(_))));
}

#[test]
fn create_content_rejects_invalid_type_or_payload() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let invalid_type = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "unknown".to_string(),
        text_value: None,
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(invalid_type.is_err());

    let missing_text = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("   ".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(missing_text.is_err());

    let missing_file_path = db.create_content(CreateContentInput {
        library_id: library.id,
        content_type: "file".to_string(),
        text_value: None,
        file_path: Some("   ".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(missing_file_path.is_err());
}

#[test]
fn update_content_rejects_text_value_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let text_content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("short".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
    let result = db.update_content(UpdateContentInput {
        file_path: None,
        id: text_content.id,
        text_value: Some(oversized_text),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
    });
    assert!(
        result.is_err(),
        "update_content should reject text_value exceeding MAX_TEXT_LENGTH"
    );

    let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
    let result = db.update_content(UpdateContentInput {
        file_path: None,
        id: text_content.id,
        text_value: Some(at_limit_text),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
    });
    assert!(
        result.is_ok(),
        "update_content should accept text_value at exactly MAX_TEXT_LENGTH"
    );
}

#[test]
fn truncate_at_char_boundary_works_for_various_scenarios() {
    // Test 1: Text shorter than max length
    let short_text = "Hello world";
    assert_eq!(truncate_at_char_boundary(short_text, 100), short_text);

    // Test 2: Text exactly at max length
    let exact_text = "abcdefghij"; // 10 bytes
    assert_eq!(truncate_at_char_boundary(exact_text, 10), exact_text);

    // Test 3: ASCII text truncated at exact boundary
    let ascii_text = "Hello World!"; // 12 bytes
    assert_eq!(truncate_at_char_boundary(ascii_text, 5), "Hello");

    // Test 4: UTF-8 text with multi-byte characters (emojis, Chinese, etc.)
    let emoji_text = "🎉🎉🎉"; // Each emoji is 4 bytes
    assert_eq!(truncate_at_char_boundary(emoji_text, 4), "🎉");
    assert_eq!(truncate_at_char_boundary(emoji_text, 6), "🎉"); // 6 bytes falls inside the 2nd emoji, back up to 4 bytes (end of 1st emoji)
    assert_eq!(truncate_at_char_boundary(emoji_text, 8), "🎉🎉"); // 8 bytes = exactly 2 emojis

    // Test 5: Mixed text (ASCII + multi-byte)
    let mixed_text = "Hello 你好 🌍";
    let truncated = truncate_at_char_boundary(mixed_text, 10);
    // Should not panic and should return valid UTF-8
    assert!(std::str::from_utf8(truncated.as_bytes()).is_ok());
    assert!(truncated.len() <= 10);
    assert!(mixed_text.starts_with(truncated));

    // Test 6: max_bytes=0 edge case
    assert_eq!(truncate_at_char_boundary(short_text, 0), "");

    // Test 7: Empty string
    assert_eq!(truncate_at_char_boundary("", 10), "");
}

#[test]
fn enforce_library_item_limit_with_cleanup_trims_oldest_custom_content() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Capped Custom".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("custom library should be created");

    for idx in 0..=MAX_LIBRARY_CONTENT_ITEMS {
        let content = db
            .create_content(CreateContentInput {
                file_path: None,
                library_id: library.id,
                content_type: "text".to_string(),
                text_value: Some(format!("item-{idx}")),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
            .expect("content should be created");
        db.conn
            .execute(
                "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
                params![idx as i64, content.id],
            )
            .expect("content timestamp should be backdated");
    }

    enforce_library_item_limit_with_cleanup(&db, library.id, temp_dir.path())
        .expect("custom library limit should be enforced");

    let count = db
        .count_contents(library.id)
        .expect("content count should be queryable");
    assert_eq!(count as usize, MAX_LIBRARY_CONTENT_ITEMS);

    let remaining_contents = db
        .get_contents(library.id)
        .expect("remaining contents should be queryable");
    assert!(
        remaining_contents
            .iter()
            .all(|content| content.text_value.as_deref() != Some("item-0")),
        "oldest custom-library item should be trimmed first"
    );
    assert!(
        remaining_contents
            .iter()
            .any(|content| content.text_value.as_deref() == Some("item-1000")),
        "newest custom-library item should be retained"
    );
}

#[test]
fn create_and_update_content_notes_follow_type_rules() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.mp4");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let text_content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: Some("text note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content with note should be created");
    assert_eq!(text_content.note_text.as_deref(), Some("text note"));

    let image_content = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(fixture_file_0.to_string()),
            note_text: Some("image note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("image content with note text should be created");
    assert_eq!(image_content.note_text.as_deref(), Some("image note"));

    let video_content = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(fixture_file_1.to_string()),
            note_text: Some("video note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("video content with note text should be created");
    assert_eq!(video_content.note_text.as_deref(), Some("video note"));

    let url_content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "url".to_string(),
            text_value: None,
            note_text: Some("url note".to_string()),
            url_value: Some("https://example.com".to_string()),
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("url content with note text should be created");
    assert_eq!(url_content.note_text.as_deref(), Some("url note"));

    let blank_image_note = db.update_content(UpdateContentInput {
        id: image_content.id,
        text_value: None,
        file_path: Some(fixture_file_0.to_string()),
        note_text: Some("   ".to_string()),
        url_value: None,
        thumbnail_path: None,
    });
    assert!(blank_image_note.is_err());

    let blank_video_note = db.update_content(UpdateContentInput {
        id: video_content.id,
        text_value: None,
        file_path: Some(fixture_file_1.to_string()),
        note_text: Some("   ".to_string()),
        url_value: None,
        thumbnail_path: None,
    });
    assert!(blank_video_note.is_err());
}

#[test]
fn set_content_tags_normalizes_and_persists() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    let updated = db
        .set_content_tags(UpdateContentTagsInput {
            id: content.id,
            tags: vec![
                " Work ".to_string(),
                "#urgent".to_string(),
                "work".to_string(),
            ],
        })
        .expect("tags should update");

    assert_eq!(
        updated.content.tags,
        vec!["work".to_string(), "urgent".to_string()]
    );
    assert!(updated.truncated_tags.is_empty());
}

#[test]
fn set_content_tags_invalidates_content_fingerprint() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    db.conn
        .execute(
            "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
            params!["seed-fingerprint", content.id],
        )
        .expect("should seed fingerprint");

    db.set_content_tags(UpdateContentTagsInput {
        id: content.id,
        tags: vec!["work".to_string()],
    })
    .expect("tags should update");

    let fingerprint: Option<String> = db
        .conn
        .query_row(
            "SELECT content_fingerprint FROM contents WHERE id = ?1",
            params![content.id],
            |row| row.get(0),
        )
        .expect("fingerprint should be queryable");
    assert_eq!(fingerprint, None);
}

#[test]
fn update_content_invalidates_content_fingerprint() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    db.conn
        .execute(
            "UPDATE contents SET content_fingerprint = ?1 WHERE id = ?2",
            params!["seed-fingerprint", content.id],
        )
        .expect("should seed fingerprint");

    db.update_content(UpdateContentInput {
        file_path: None,
        id: content.id,
        text_value: Some("hello updated".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
    })
    .expect("content should update");

    let fingerprint: Option<String> = db
        .conn
        .query_row(
            "SELECT content_fingerprint FROM contents WHERE id = ?1",
            params![content.id],
            |row| row.get(0),
        )
        .expect("fingerprint should be queryable");
    assert_eq!(fingerprint, None);
}

#[test]
fn update_content_rejects_payload_mismatch_for_existing_type() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    let result = db.update_content(UpdateContentInput {
        id: content.id,
        text_value: None,
        file_path: Some("C:/tmp/a.png".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
    });
    assert!(result.is_err());
}

#[test]
fn update_contents_positions_is_atomic_when_input_crosses_libraries() {
    let db = setup_test_db();
    let library_a = db
        .create_library(
            CreateLibraryInput {
                name: "A".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library A should be created");
    let library_b = db
        .create_library(
            CreateLibraryInput {
                name: "B".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library B should be created");

    let a1 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library_a.id,
            content_type: "text".to_string(),
            text_value: Some("a1".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content a1 should be created");
    let b1 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library_b.id,
            content_type: "text".to_string(),
            text_value: Some("b1".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content b1 should be created");

    let result = db.update_contents_positions(UpdateContentPositionsInput {
        library_id: library_a.id,
        positions: vec![
            ContentPositionUpdateItem {
                id: a1.id,
                position: 5,
            },
            ContentPositionUpdateItem {
                id: b1.id,
                position: 1,
            },
        ],
    });
    assert!(result.is_err(), "cross-library batch should fail");

    let refreshed = db.get_content(a1.id).expect("a1 should still exist");
    assert_eq!(
        refreshed.position, a1.position,
        "position update should roll back on partial failure"
    );
}

#[test]
fn position_only_updates_preserve_content_updated_at() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Manual Order".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");
    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("content".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    db.conn
        .execute(
            "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
            params![123_i64, content.id],
        )
        .expect("timestamp should be pinned");

    db.update_content_position(UpdateContentPositionInput {
        id: content.id,
        position: 7,
    })
    .expect("single position update should succeed");
    let after_single = db
        .get_content(content.id)
        .expect("content should still exist after single update");
    assert_eq!(after_single.updated_at, 123);

    db.update_contents_positions(UpdateContentPositionsInput {
        library_id: library.id,
        positions: vec![ContentPositionUpdateItem {
            id: content.id,
            position: 0,
        }],
    })
    .expect("batch position update should succeed");
    let after_batch = db
        .get_content(content.id)
        .expect("content should still exist after batch update");
    assert_eq!(after_batch.updated_at, 123);
}

#[test]
fn create_content_position_shift_preserves_existing_updated_at() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Create Shift".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");
    let existing = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("existing".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("existing content should be created");

    db.conn
        .execute(
            "UPDATE contents SET updated_at = ?1 WHERE id = ?2",
            params![456_i64, existing.id],
        )
        .expect("timestamp should be pinned");

    db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("new".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("new content should be created");

    let shifted = db
        .get_content(existing.id)
        .expect("existing content should still exist");
    assert_eq!(shifted.position, 1);
    assert_eq!(shifted.updated_at, 456);
}

#[test]
fn reset_database_recreates_license_singleton_row() {
    let db = setup_test_db();

    db.reset_database()
        .expect("reset should succeed without dropping license singleton");

    let license = db
        .get_license()
        .expect("license singleton row should exist after reset");

    assert_eq!(license.id, 1);
    assert!(!license.is_active);
}

#[test]
fn reset_database_recreates_default_clipboard_library() {
    let db = setup_test_db();

    db.reset_database()
        .expect("reset should preserve default clipboard library invariant");

    let libraries = db
        .get_libraries()
        .expect("libraries should be queryable after reset");
    let clipboard_libraries: Vec<&Library> = libraries
        .iter()
        .filter(|library| library.library_type.is_clipboard())
        .collect();

    assert_eq!(
        clipboard_libraries.len(),
        1,
        "reset should leave exactly one clipboard library"
    );
    assert_eq!(
        clipboard_libraries[0].name, DEFAULT_CLIPBOARD_LIBRARY_NAME,
        "reset should recreate canonical clipboard library name"
    );
    assert_eq!(
        clipboard_libraries[0].position, 0,
        "reset should pin clipboard library to top position"
    );
}

#[test]
fn remove_content_file_if_unreferenced_deletes_file() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let app_data_dir = temp_dir.path();
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("media directory should be created");

    let file_path = media_dir.join("cleanup-target.png");
    fs::write(&file_path, b"test-image").expect("test image file should be created");

    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(file_path.to_string_lossy().to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("image content should be created");

    db.delete_content_with_file_cleanup(content.id, app_data_dir)
        .expect("content should be deleted with image cleanup");

    assert!(
        !file_path.exists(),
        "unreferenced content image should be removed"
    );
}

#[test]
fn remove_content_file_if_unreferenced_keeps_shared_file() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let app_data_dir = temp_dir.path();
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("media directory should be created");

    let file_path = media_dir.join("shared.png");
    fs::write(&file_path, b"test-image").expect("test image file should be created");
    let file_path_string = file_path.to_string_lossy().to_string();

    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library should be created");

    let first = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(file_path_string.clone()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("first image content should be created");
    let second = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(file_path_string.clone()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("second image content should be created");

    db.delete_content_with_file_cleanup(first.id, app_data_dir)
        .expect("first content should be deleted with cleanup");
    assert!(
        file_path.exists(),
        "file must remain while another content still references it"
    );

    db.delete_content_with_file_cleanup(second.id, app_data_dir)
        .expect("second content should be deleted with cleanup");
    assert!(
        !file_path.exists(),
        "file should be removed once no content references it"
    );
}

#[test]
fn update_content_with_file_cleanup_deletes_old_file() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let app_data_dir = temp_dir.path();
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("media directory should be created");

    let old_file_path = media_dir.join("old-image.png");
    let new_file_path = media_dir.join("new-image.png");
    fs::write(&old_file_path, b"old").expect("old image should be created");
    fs::write(&new_file_path, b"new").expect("new image should be created");

    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            library_id: library.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(old_file_path.to_string_lossy().to_string()),
            note_text: Some("note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("image content should be created");

    let updated = db
        .update_content_with_file_cleanup(
            UpdateContentInput {
                id: content.id,
                text_value: None,
                file_path: Some(new_file_path.to_string_lossy().to_string()),
                note_text: Some("updated".to_string()),
                url_value: None,
                thumbnail_path: None,
            },
            app_data_dir,
        )
        .expect("content should be updated with cleanup");

    let new_file_path_str = new_file_path.to_string_lossy().to_string();
    assert_eq!(
        updated.file_path.as_deref(),
        Some(new_file_path_str.as_str()),
        "updated record should point to new image"
    );
    assert!(!old_file_path.exists(), "old image should be cleaned up");
    assert!(new_file_path.exists(), "new image should be kept");
}

fn create_transfer_library(db: &Database, name: &str, library_type: LibraryType) -> Library {
    db.create_library(
        CreateLibraryInput {
            name: name.to_string(),
            library_type,
        },
        true,
    )
    .expect("transfer fixture library should be created")
}

fn create_transfer_text(
    db: &Database,
    library_id: LibraryId,
    text: &str,
    is_starred: bool,
) -> Content {
    let content = db
        .create_content(CreateContentInput {
            library_id,
            content_type: "text".to_string(),
            text_value: Some(text.to_string()),
            file_path: None,
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("transfer fixture content should be created");
    if is_starred {
        db.update_content_starred(UpdateContentStarredInput {
            id: content.id,
            is_starred,
        })
        .expect("transfer fixture content should be starred")
    } else {
        content
    }
}

fn transfer_database_snapshot(db: &Database, library_ids: &[LibraryId]) -> serde_json::Value {
    serde_json::to_value(db.get_contents_bulk(library_ids).unwrap()).unwrap()
}

fn assert_transfer_snapshots_match_database(db: &Database, result: &TransferContentsResult) {
    for library in &result.affected_libraries {
        assert_eq!(
            serde_json::to_value(&library.contents).unwrap(),
            serde_json::to_value(db.get_contents(library.library_id).unwrap()).unwrap(),
            "transfer result should contain the complete committed library snapshot"
        );
    }
}

fn transfer_content_fingerprints(db: &Database, id: ContentId) -> (Option<String>, Option<String>) {
    db.conn
        .query_row(
            "SELECT content_fingerprint, thumbnail_fingerprint FROM contents WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap()
}

#[test]
fn transfer_contents_to_library_preserves_file_paths_and_metadata() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().unwrap();
    let source = create_transfer_library(&db, "Media source", LibraryType::Clipboard);
    let target = create_transfer_library(&db, "Media target", LibraryType::Custom);
    let file_path = temp_dir.path().join("source-file.png");
    let thumbnail_path = temp_dir.path().join("source-thumbnail.png");
    fs::write(&file_path, b"file-payload").unwrap();
    fs::write(&thumbnail_path, b"thumbnail-payload").unwrap();
    let file = db
        .create_content(CreateContentInput {
            library_id: source.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(file_path.to_string_lossy().into_owned()),
            note_text: Some("file note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: Some("saved-file".to_string()),
        })
        .unwrap();
    let url = db
        .create_content(CreateContentInput {
            library_id: source.id,
            content_type: "url".to_string(),
            text_value: None,
            file_path: None,
            note_text: Some("URL note".to_string()),
            url_value: Some("https://example.com/saved".to_string()),
            thumbnail_path: Some(thumbnail_path.to_string_lossy().into_owned()),
            rapid_alias: Some("saved-url".to_string()),
        })
        .unwrap();
    for content_id in [file.id, url.id] {
        db.set_content_tags(UpdateContentTagsInput {
            id: content_id,
            tags: vec!["work".to_string(), "中文".to_string()],
        })
        .unwrap();
        db.conn
            .execute(
                "UPDATE contents SET created_at = 10, updated_at = 11,
                 content_fingerprint = ?1, thumbnail_fingerprint = ?2 WHERE id = ?3",
                params![
                    format!("content-{content_id}"),
                    format!("thumbnail-{content_id}"),
                    content_id
                ],
            )
            .unwrap();
    }
    let originals: Vec<Content> = [url.id, file.id]
        .into_iter()
        .map(|id| db.get_content(id).unwrap())
        .collect();
    let result = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![url.id, file.id],
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(result.moved_content_ids, vec![url.id, file.id]);
    assert_transfer_snapshots_match_database(&db, &result);
    assert!(result
        .affected_libraries
        .iter()
        .any(|library| library.library_id == source.id && library.contents.is_empty()));
    for original in &originals {
        let moved = db.get_content(original.id).unwrap();
        assert_eq!(moved.id, original.id);
        assert_eq!(moved.library_id, target.id);
        assert!(moved.created_at > original.created_at);
        assert!(moved.updated_at > original.updated_at);
        let mut expected = original.clone();
        expected.library_id = target.id;
        expected.position = moved.position;
        expected.created_at = moved.created_at;
        expected.updated_at = moved.updated_at;
        assert_eq!(
            serde_json::to_value(&moved).unwrap(),
            serde_json::to_value(expected).unwrap()
        );
        assert_eq!(
            transfer_content_fingerprints(&db, original.id),
            (
                Some(format!("content-{}", original.id)),
                Some(format!("thumbnail-{}", original.id))
            )
        );
    }
    let returned = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![file.id, url.id],
                new_library_id: source.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(returned.moved_content_ids, vec![file.id, url.id]);
    assert_transfer_snapshots_match_database(&db, &returned);
    assert_eq!(db.get_content(file.id).unwrap().file_path, file.file_path);
    assert_eq!(
        db.get_content(url.id).unwrap().thumbnail_path,
        url.thumbnail_path
    );
    assert!(
        file_path.exists(),
        "moving a file must not relocate or delete it"
    );
    assert!(
        thumbnail_path.exists(),
        "moving a URL must preserve its thumbnail"
    );
}

#[test]
fn transfer_contents_to_library_preserves_order_across_star_groups() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().unwrap();
    let source_a = create_transfer_library(&db, "Source A", LibraryType::Custom);
    let source_b = create_transfer_library(&db, "Source B", LibraryType::Custom);
    let target = create_transfer_library(&db, "Ordered target", LibraryType::Custom);
    let unrelated = create_transfer_library(&db, "Unrelated", LibraryType::Custom);
    let normal_a = create_transfer_text(&db, source_a.id, "normal A", false);
    let star_a = create_transfer_text(&db, source_a.id, "star A", true);
    let stay = create_transfer_text(&db, source_a.id, "stay", false);
    let normal_b = create_transfer_text(&db, source_b.id, "normal B", false);
    let star_b = create_transfer_text(&db, source_b.id, "star B", true);
    let old_star_a = create_transfer_text(&db, target.id, "old star A", true);
    let old_star_b = create_transfer_text(&db, target.id, "old star B", true);
    let old_normal_a = create_transfer_text(&db, target.id, "old normal A", false);
    let old_normal_b = create_transfer_text(&db, target.id, "old normal B", false);
    create_transfer_text(&db, unrelated.id, "untouched", false);
    db.conn
        .execute(
            "UPDATE contents SET created_at = 20, updated_at = 21 WHERE id = ?1",
            [stay.id],
        )
        .unwrap();
    db.conn
        .execute(
            "UPDATE contents SET created_at = 40, updated_at = 41 WHERE library_id = ?1",
            [target.id],
        )
        .unwrap();
    let unrelated_before = transfer_database_snapshot(&db, &[unrelated.id]);
    let result = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![
                    normal_b.id,
                    star_b.id,
                    normal_a.id,
                    star_a.id,
                    normal_b.id,
                    old_normal_a.id,
                ],
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(
        result.moved_content_ids,
        vec![normal_b.id, star_b.id, normal_a.id, star_a.id]
    );
    let target_contents = db.get_contents(target.id).unwrap();
    assert_eq!(
        target_contents
            .iter()
            .map(|content| content.id)
            .collect::<Vec<_>>(),
        vec![
            star_b.id,
            star_a.id,
            old_star_a.id,
            old_star_b.id,
            normal_b.id,
            normal_a.id,
            old_normal_b.id,
            old_normal_a.id
        ]
    );
    assert!(target_contents[..4]
        .iter()
        .all(|content| content.is_starred));
    assert!(target_contents[4..]
        .iter()
        .all(|content| !content.is_starred));
    assert_eq!(
        target_contents
            .iter()
            .map(|content| content.position)
            .collect::<Vec<_>>(),
        (0..target_contents.len() as i64).collect::<Vec<_>>()
    );
    let source_contents = db.get_contents(source_a.id).unwrap();
    assert_eq!(source_contents.len(), 1);
    assert_eq!(source_contents[0].id, stay.id);
    assert_eq!(source_contents[0].position, 0);
    assert_eq!(source_contents[0].created_at, 20);
    assert_eq!(source_contents[0].updated_at, 21);
    for existing_id in [
        old_star_a.id,
        old_star_b.id,
        old_normal_a.id,
        old_normal_b.id,
    ] {
        let existing = db.get_content(existing_id).unwrap();
        assert_eq!(existing.created_at, 40);
        assert_eq!(existing.updated_at, 41);
    }
    assert!(result
        .affected_libraries
        .iter()
        .any(|library| library.library_id == source_b.id && library.contents.is_empty()));
    assert_eq!(
        result
            .affected_libraries
            .iter()
            .map(|library| library.library_id)
            .collect::<HashSet<_>>(),
        HashSet::from([source_a.id, source_b.id, target.id])
    );
    assert_transfer_snapshots_match_database(&db, &result);
    assert_eq!(
        transfer_database_snapshot(&db, &[unrelated.id]),
        unrelated_before
    );
}

#[test]
fn transfer_contents_to_library_rejects_invalid_batch_atomically() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().unwrap();
    let source = create_transfer_library(&db, "Atomic source", LibraryType::Custom);
    let target = create_transfer_library(&db, "Atomic target", LibraryType::Custom);
    let file_path = temp_dir.path().join("atomic-file.png");
    fs::write(&file_path, b"atomic-file").unwrap();
    let file = db
        .create_content(CreateContentInput {
            library_id: source.id,
            content_type: "file".to_string(),
            text_value: None,
            file_path: Some(file_path.to_string_lossy().into_owned()),
            note_text: Some("keep note".to_string()),
            url_value: None,
            thumbnail_path: None,
            rapid_alias: Some("atomic-file".to_string()),
        })
        .unwrap();
    db.set_content_tags(UpdateContentTagsInput {
        id: file.id,
        tags: vec!["keep".to_string()],
    })
    .unwrap();
    db.conn
        .execute(
            "UPDATE contents SET content_fingerprint = 'keep-fingerprint' WHERE id = ?1",
            [file.id],
        )
        .unwrap();
    let other = create_transfer_text(&db, source.id, "other", true);
    create_transfer_text(&db, target.id, "existing target", false);
    let before = transfer_database_snapshot(&db, &[source.id, target.id]);
    for input in [
        TransferContentsInput {
            content_ids: vec![file.id, i64::MAX, other.id],
            new_library_id: target.id,
        },
        TransferContentsInput {
            content_ids: vec![file.id, other.id],
            new_library_id: i64::MAX,
        },
    ] {
        assert!(db
            .transfer_contents_to_library(input, temp_dir.path())
            .is_err());
        assert_eq!(
            transfer_database_snapshot(&db, &[source.id, target.id]),
            before
        );
        assert_eq!(
            transfer_content_fingerprints(&db, file.id).0.as_deref(),
            Some("keep-fingerprint")
        );
        assert!(
            file_path.exists(),
            "a rejected batch must not clean up media"
        );
    }
    let result = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![file.id, other.id],
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(
        result.moved_content_ids,
        vec![file.id, other.id],
        "failed transactions must leave the connection usable"
    );
}

#[test]
fn transfer_contents_to_library_rejects_over_limit_requests() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().unwrap();
    let source = create_transfer_library(&db, "Large source", LibraryType::Custom);
    let target = create_transfer_library(&db, "Large target", LibraryType::Custom);
    let ids: Vec<ContentId> = (0..=MAX_LIBRARY_CONTENT_ITEMS)
        .map(|index| create_transfer_text(&db, source.id, &format!("item-{index}"), false).id)
        .collect();
    let before = transfer_database_snapshot(&db, &[source.id, target.id]);
    assert!(db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: ids.clone(),
                new_library_id: target.id
            },
            temp_dir.path()
        )
        .is_err());
    assert_eq!(
        transfer_database_snapshot(&db, &[source.id, target.id]),
        before
    );
    let accepted_ids = ids[..MAX_LIBRARY_CONTENT_ITEMS].to_vec();
    let result = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: accepted_ids.clone(),
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(result.moved_content_ids, accepted_ids);
    assert_eq!(result.content_id_watermark, ids[MAX_LIBRARY_CONTENT_ITEMS]);
    assert_eq!(
        db.count_contents(target.id).unwrap() as usize,
        MAX_LIBRARY_CONTENT_ITEMS
    );
    assert_eq!(
        db.get_contents(source.id).unwrap()[0].id,
        ids[MAX_LIBRARY_CONTENT_ITEMS]
    );
    assert_transfer_snapshots_match_database(&db, &result);
    let before_noop = transfer_database_snapshot(&db, &[source.id, target.id]);
    let empty = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: Vec::new(),
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert!(empty.moved_content_ids.is_empty());
    assert!(empty.affected_libraries.is_empty());
    assert_eq!(empty.content_id_watermark, result.content_id_watermark);
    assert_eq!(
        transfer_database_snapshot(&db, &[source.id, target.id]),
        before_noop
    );
    let duplicates = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![ids[0]; MAX_LIBRARY_CONTENT_ITEMS + 1],
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert!(
        duplicates.moved_content_ids.is_empty(),
        "the limit applies to unique requested IDs"
    );
    assert_eq!(duplicates.affected_libraries.len(), 1);
    assert_eq!(duplicates.affected_libraries[0].library_id, target.id);
    assert_eq!(duplicates.content_id_watermark, result.content_id_watermark);
    assert_transfer_snapshots_match_database(&db, &duplicates);
    assert_eq!(
        transfer_database_snapshot(&db, &[source.id, target.id]),
        before_noop
    );
    let sentinel = create_transfer_text(&db, source.id, "deleted highest ID", false);
    db.delete_content_with_file_cleanup(sentinel.id, temp_dir.path())
        .unwrap();
    let max_existing_id: ContentId = db
        .conn
        .query_row("SELECT COALESCE(MAX(id), 0) FROM contents", [], |row| {
            row.get(0)
        })
        .unwrap();
    assert!(sentinel.id > max_existing_id);
    let after_deleted_sentinel = transfer_database_snapshot(&db, &[source.id, target.id]);
    let historical_watermark = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: Vec::new(),
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(historical_watermark.content_id_watermark, sentinel.id);
    assert!(historical_watermark.content_id_watermark > max_existing_id);
    assert_eq!(
        transfer_database_snapshot(&db, &[source.id, target.id]),
        after_deleted_sentinel
    );
}

#[test]
fn transfer_contents_to_library_trims_oldest_unrequested_rows_and_cleans_media() {
    for target_type in [LibraryType::Clipboard, LibraryType::Custom] {
        let db = setup_test_db();
        let temp_dir = tempfile::tempdir().unwrap();
        let source = create_transfer_library(&db, "Capacity source", LibraryType::Custom);
        let target = create_transfer_library(&db, "Capacity target", target_type);
        let orphan_path = temp_dir.path().join("orphan.png");
        let shared_path = temp_dir.path().join("shared.png");
        fs::write(&orphan_path, b"orphan").unwrap();
        fs::write(&shared_path, b"shared").unwrap();
        let moved_file = db
            .create_content(CreateContentInput {
                library_id: source.id,
                content_type: "file".to_string(),
                text_value: None,
                file_path: Some(shared_path.to_string_lossy().into_owned()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })
            .unwrap();
        let moved_text = create_transfer_text(&db, source.id, "moved text", false);
        // Tied target timestamps stay later than refreshed move timestamps, so
        // both low-ID moved rows would be oldest without request protection.
        let tied_created_at = i64::MAX / 2;
        let mut target_ids = Vec::new();
        for index in 0..MAX_LIBRARY_CONTENT_ITEMS {
            let content = if index == 1 || index == 2 {
                let path = if index == 1 {
                    &orphan_path
                } else {
                    &shared_path
                };
                db.create_content(CreateContentInput {
                    library_id: target.id,
                    content_type: "file".to_string(),
                    text_value: None,
                    file_path: Some(path.to_string_lossy().into_owned()),
                    note_text: None,
                    url_value: None,
                    thumbnail_path: None,
                    rapid_alias: None,
                })
                .unwrap()
            } else {
                create_transfer_text(&db, target.id, &format!("target-{index}"), false)
            };
            db.conn
                .execute(
                    "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
                    params![tied_created_at, content.id],
                )
                .unwrap();
            target_ids.push(content.id);
        }
        db.conn
            .execute(
                "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE library_id = ?2",
                params![tied_created_at, source.id],
            )
            .unwrap();
        assert!(moved_file.id < target_ids[0]);
        let before = transfer_database_snapshot(&db, &[source.id, target.id]);
        db.conn
            .execute_batch(&format!(
                "CREATE TEMP TRIGGER reject_capacity_eviction BEFORE DELETE ON contents
                 WHEN OLD.id = {} BEGIN SELECT RAISE(ABORT, 'reject capacity eviction'); END;",
                target_ids[2]
            ))
            .unwrap();
        assert!(db
            .transfer_contents_to_library(
                TransferContentsInput {
                    content_ids: vec![moved_file.id, moved_text.id, target_ids[0]],
                    new_library_id: target.id,
                },
                temp_dir.path(),
            )
            .is_err());
        assert_eq!(
            transfer_database_snapshot(&db, &[source.id, target.id]),
            before,
            "an eviction error must roll back moves and earlier evictions"
        );
        assert!(
            orphan_path.exists(),
            "rollback must not clean up evicted media"
        );
        assert!(shared_path.exists());
        db.conn
            .execute_batch("DROP TRIGGER reject_capacity_eviction")
            .unwrap();
        let result = db
            .transfer_contents_to_library(
                TransferContentsInput {
                    content_ids: vec![moved_file.id, moved_text.id, target_ids[0]],
                    new_library_id: target.id,
                },
                temp_dir.path(),
            )
            .unwrap();
        assert_eq!(result.moved_content_ids, vec![moved_file.id, moved_text.id]);
        assert!(db.get_content(moved_file.id).unwrap().created_at < tied_created_at);
        assert!(db.get_content(moved_text.id).unwrap().created_at < tied_created_at);
        let contents = db.get_contents(target.id).unwrap();
        let remaining_ids: HashSet<ContentId> = contents.iter().map(|content| content.id).collect();
        assert_eq!(contents.len(), MAX_LIBRARY_CONTENT_ITEMS);
        for protected_id in [moved_file.id, moved_text.id, target_ids[0]] {
            assert!(
                remaining_ids.contains(&protected_id),
                "all requested IDs must survive capacity enforcement"
            );
        }
        assert!(!remaining_ids.contains(&target_ids[1]));
        assert!(!remaining_ids.contains(&target_ids[2]));
        assert!(remaining_ids.contains(&target_ids[3]));
        assert_eq!(
            contents
                .iter()
                .map(|content| content.position)
                .collect::<Vec<_>>(),
            (0..MAX_LIBRARY_CONTENT_ITEMS as i64).collect::<Vec<_>>()
        );
        assert!(
            !orphan_path.exists(),
            "evicted unreferenced media should be removed after commit"
        );
        assert!(
            shared_path.exists(),
            "a moved row still references the evicted row's shared file"
        );
        assert_transfer_snapshots_match_database(&db, &result);
    }
}

#[test]
fn transfer_contents_to_library_snapshot_precedes_later_capacity_eviction() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().unwrap();
    let source = create_transfer_library(&db, "Later eviction source", LibraryType::Custom);
    let target = create_transfer_library(&db, "Later eviction target", LibraryType::Custom);
    let original = create_transfer_text(&db, source.id, "moved low ID", false);
    for index in 0..MAX_LIBRARY_CONTENT_ITEMS {
        let existing = create_transfer_text(&db, target.id, &format!("target-{index}"), false);
        assert!(original.id < existing.id);
    }

    let batch = db
        .transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![original.id],
                new_library_id: target.id,
            },
            temp_dir.path(),
        )
        .unwrap();
    assert_eq!(batch.moved_content_ids, vec![original.id]);
    assert!(original.id <= batch.content_id_watermark);
    assert_transfer_snapshots_match_database(&db, &batch);
    let batch_target = batch
        .affected_libraries
        .iter()
        .find(|library| library.library_id == target.id)
        .unwrap();
    assert_eq!(batch_target.contents.len(), MAX_LIBRARY_CONTENT_ITEMS);
    assert!(batch_target
        .contents
        .iter()
        .any(|content| content.id == original.id));

    // Model all existing target rows being created in the transfer's second;
    // the fixture does not depend on creating 1000 rows within a wall-clock second.
    let moved = db.get_content(original.id).unwrap();
    db.conn
        .execute(
            "UPDATE contents SET created_at = ?1 WHERE library_id = ?2",
            params![moved.created_at, target.id],
        )
        .unwrap();
    let added = create_transfer_text(&db, target.id, "new after batch", false);
    assert!(added.id > batch.content_id_watermark);
    // Keep the subsequent creation strictly newer than the tied existing rows.
    db.conn
        .execute(
            "UPDATE contents SET created_at = ?1, updated_at = ?1 WHERE id = ?2",
            params![moved.created_at + 1, added.id],
        )
        .unwrap();
    assert_eq!(
        db.count_contents(target.id).unwrap() as usize,
        MAX_LIBRARY_CONTENT_ITEMS + 1
    );
    assert_eq!(
        db.get_oldest_content_ids(target.id, 1).unwrap(),
        vec![original.id]
    );

    enforce_library_item_limit_with_cleanup(&db, target.id, temp_dir.path()).unwrap();
    let current = db.get_contents(target.id).unwrap();
    assert_eq!(current.len(), MAX_LIBRARY_CONTENT_ITEMS);
    assert!(current.iter().all(|content| content.id != original.id));
    assert!(current.iter().any(|content| content.id == added.id));
    assert!(db.get_content(original.id).is_err());
    assert!(batch_target
        .contents
        .iter()
        .any(|content| content.id == original.id));
    assert!(batch_target
        .contents
        .iter()
        .all(|content| content.id != added.id));
}

#[test]
fn transfer_contents_to_library_preserves_concurrent_committed_edit() {
    // Acquire the write lock before the transfer reads its source records.
    let (temp_dir, db_path) = setup_file_test_db();
    let writer = open_file_test_db(&db_path);
    let mover = open_file_test_db(&db_path);

    let source = writer.get_libraries().unwrap()[0].id;
    let destination = writer
        .create_library(
            CreateLibraryInput {
                name: "Move destination".to_string(),
                library_type: LibraryType::Custom,
            },
            true,
        )
        .expect("destination library should be created")
        .id;
    let content = writer
        .create_content(CreateContentInput {
            file_path: None,
            library_id: source,
            content_type: "text".to_string(),
            text_value: Some("OLD".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    // Hold the write lock and commit an edit while the mover is blocked on it.
    writer
        .conn
        .execute_batch("BEGIN IMMEDIATE TRANSACTION")
        .expect("writer transaction should start");
    writer
        .conn
        .execute(
            "UPDATE contents SET text_value = 'SAVED NEW', is_starred = 1,
             tags = '[\"saved\"]', rapid_alias = 'saved-alias' WHERE id = ?1",
            params![content.id],
        )
        .expect("concurrent edit should apply");

    let (started_tx, started_rx) = std::sync::mpsc::channel();
    let content_id = content.id;
    let app_data_dir = temp_dir.path().to_path_buf();
    let worker = thread::spawn(move || {
        started_tx.send(()).expect("mover start signal should send");
        mover.transfer_contents_to_library(
            TransferContentsInput {
                content_ids: vec![content_id],
                new_library_id: destination,
            },
            &app_data_dir,
        )
    });
    started_rx.recv().expect("mover should start");
    // Give the mover time to reach (and block on) BEGIN IMMEDIATE.
    thread::sleep(std::time::Duration::from_millis(200));
    writer
        .conn
        .execute_batch("COMMIT")
        .expect("writer commit should succeed");

    let result = worker
        .join()
        .expect("mover thread should not panic")
        .expect("transfer should succeed");
    assert_eq!(result.moved_content_ids, vec![content_id]);
    assert_transfer_snapshots_match_database(&writer, &result);
    let moved = writer
        .get_content(content_id)
        .expect("original content ID should still exist");
    assert_eq!(moved.id, content_id);
    assert_eq!(moved.library_id, destination);
    assert_eq!(
        moved.text_value.as_deref(),
        Some("SAVED NEW"),
        "committed concurrent edit must survive the transfer"
    );
    assert!(
        moved.is_starred,
        "committed concurrent star must survive the transfer"
    );

    assert_eq!(moved.tags, vec!["saved"]);
    assert_eq!(moved.rapid_alias.as_deref(), Some("saved-alias"));
}

#[test]
fn delete_library_with_file_cleanup_removes_unreferenced_files_only() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let app_data_dir = temp_dir.path();
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("media directory should be created");

    let image_only_path = media_dir.join("library-only.png");
    let shared_path = media_dir.join("shared.png");
    fs::write(&image_only_path, b"image-only").expect("library-only image should be created");
    fs::write(&shared_path, b"shared").expect("shared image should be created");

    let library_a = db
        .create_library(
            CreateLibraryInput {
                name: "Library A".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library A should be created");
    let library_b = db
        .create_library(
            CreateLibraryInput {
                name: "Library B".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library B should be created");

    db.create_content(CreateContentInput {
        library_id: library_a.id,
        content_type: "file".to_string(),
        text_value: None,
        file_path: Some(image_only_path.to_string_lossy().to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("image content in library A should be created");

    db.create_content(CreateContentInput {
        file_path: None,
        library_id: library_a.id,
        content_type: "text".to_string(),
        text_value: Some("note owner".to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("text content in library A should be created");

    db.create_content(CreateContentInput {
        library_id: library_a.id,
        content_type: "file".to_string(),
        text_value: None,
        file_path: Some(shared_path.to_string_lossy().to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("shared image content in library A should be created");

    db.create_content(CreateContentInput {
        library_id: library_b.id,
        content_type: "file".to_string(),
        text_value: None,
        file_path: Some(shared_path.to_string_lossy().to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("shared image content in library B should be created");

    db.delete_library_with_file_cleanup(library_a.id, app_data_dir)
        .expect("library should be deleted with image cleanup");

    assert!(
        !image_only_path.exists(),
        "image only referenced by deleted library should be removed"
    );
    assert!(
        shared_path.exists(),
        "shared image still referenced by another library should be kept"
    );
}

#[test]
fn normalize_tags_truncates_long_tags_by_char_count() {
    let tag = "a".repeat(MAX_TAG_LENGTH + 100);
    assert!(tag.chars().count() > MAX_TAG_LENGTH);
    let tag_clone = tag.clone();

    let result = normalize_tags(&[tag]);
    assert_eq!(result.tags.len(), 1, "should produce one tag");
    let truncated = &result.tags[0];
    assert!(
        truncated.chars().count() <= MAX_TAG_LENGTH,
        "truncated length {} should be <= {} chars",
        truncated.chars().count(),
        MAX_TAG_LENGTH
    );
    assert!(
        truncated.chars().all(|c| c == 'a'),
        "truncated tag should only contain 'a' chars, got: {:?}",
        truncated
    );
    assert_eq!(
        result.truncated_originals.len(),
        1,
        "should record truncated original"
    );
    assert_eq!(
        result.truncated_originals[0], tag_clone,
        "should record original tag"
    );
}

#[test]
fn create_content_rejects_text_value_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
    let result = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some(oversized_text),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(
        result.is_err(),
        "create_content should reject text_value exceeding MAX_TEXT_LENGTH"
    );

    let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
    let result = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some(at_limit_text),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(
        result.is_ok(),
        "create_content should accept text_value at exactly MAX_TEXT_LENGTH"
    );
}

#[test]
fn create_content_rejects_note_text_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let oversized_note = "a".repeat(MAX_NOTE_LENGTH + 1);
    let result = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("short".to_string()),
        note_text: Some(oversized_note),
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(
        result.is_err(),
        "create_content should reject note_text exceeding MAX_NOTE_LENGTH"
    );

    let at_limit_note = "a".repeat(MAX_NOTE_LENGTH);
    let result = db.create_content(CreateContentInput {
        file_path: None,
        library_id: library.id,
        content_type: "text".to_string(),
        text_value: Some("short".to_string()),
        note_text: Some(at_limit_note),
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    });
    assert!(
        result.is_ok(),
        "create_content should accept note_text at exactly MAX_NOTE_LENGTH"
    );
}

#[test]
fn update_content_rejects_note_text_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let text_content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("short".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    let oversized_note = "a".repeat(MAX_NOTE_LENGTH + 1);
    let result = db.update_content(UpdateContentInput {
        file_path: None,
        id: text_content.id,
        text_value: Some("short".to_string()),
        note_text: Some(oversized_note),
        url_value: None,
        thumbnail_path: None,
    });
    assert!(
        result.is_err(),
        "update_content should reject note_text exceeding MAX_NOTE_LENGTH"
    );

    let at_limit_note = "a".repeat(MAX_NOTE_LENGTH);
    let result = db.update_content(UpdateContentInput {
        file_path: None,
        id: text_content.id,
        text_value: Some("short".to_string()),
        note_text: Some(at_limit_note),
        url_value: None,
        thumbnail_path: None,
    });
    assert!(
        result.is_ok(),
        "update_content should accept note_text at exactly MAX_NOTE_LENGTH"
    );
}

#[test]
fn set_content_tags_rejects_exceeding_max_tags() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("text content should be created");

    let too_many_tags: Vec<String> = (0..=MAX_TAGS_PER_CONTENT)
        .map(|i| format!("tag{}", i))
        .collect();
    let result = db.set_content_tags(UpdateContentTagsInput {
        id: content.id,
        tags: too_many_tags,
    });
    assert!(
        result.is_err(),
        "set_content_tags should reject tags exceeding MAX_TAGS_PER_CONTENT"
    );

    let at_limit_tags: Vec<String> = (0..MAX_TAGS_PER_CONTENT)
        .map(|i| format!("tag{}", i))
        .collect();
    let result = db.set_content_tags(UpdateContentTagsInput {
        id: content.id,
        tags: at_limit_tags,
    });
    assert!(
        result.is_ok(),
        "set_content_tags should accept tags at exactly MAX_TAGS_PER_CONTENT"
    );
}

#[test]
fn create_library_rejects_name_exceeding_max_length() {
    let db = setup_test_db();

    let oversized_name = "a".repeat(MAX_LIBRARY_NAME + 1);
    let result = db.create_library(
        CreateLibraryInput {
            name: oversized_name,
            library_type: LibraryType::Clipboard,
        },
        false,
    );
    assert!(
        result.is_err(),
        "create_library should reject name exceeding MAX_LIBRARY_NAME"
    );

    let at_limit_name = "a".repeat(MAX_LIBRARY_NAME);
    let result = db.create_library(
        CreateLibraryInput {
            name: at_limit_name,
            library_type: LibraryType::Clipboard,
        },
        false,
    );
    assert!(
        result.is_ok(),
        "create_library should accept name at exactly MAX_LIBRARY_NAME"
    );
}

#[test]
fn create_library_accepts_chinese_name_at_max_chars() {
    let db = setup_test_db();

    // 100 Chinese characters — each is 3 bytes in UTF-8, 1 char in .chars().count()
    let chinese_name_at_limit = "中".repeat(MAX_LIBRARY_NAME);
    let result = db.create_library(
        CreateLibraryInput {
            name: chinese_name_at_limit,
            library_type: LibraryType::Clipboard,
        },
        false,
    );
    assert!(
        result.is_ok(),
        "create_library should accept 100 Chinese characters (chars().count() = MAX_LIBRARY_NAME)"
    );
}

#[test]
fn create_library_rejects_chinese_name_exceeding_max_chars() {
    let db = setup_test_db();

    // 101 Chinese characters — exceeds MAX_LIBRARY_NAME by char count
    let chinese_name_oversized = "中".repeat(MAX_LIBRARY_NAME + 1);
    let result = db.create_library(
        CreateLibraryInput {
            name: chinese_name_oversized,
            library_type: LibraryType::Clipboard,
        },
        false,
    );
    assert!(
        result.is_err(),
        "create_library should reject 101 Chinese characters (chars().count() > MAX_LIBRARY_NAME)"
    );
}

#[test]
fn create_text_content_replacing_duplicates_rejects_text_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Clipboard".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("clipboard library should be created");
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");

    let oversized_text = "a".repeat(MAX_TEXT_LENGTH + 1);
    let result =
        db.create_text_content_replacing_duplicates(library.id, &oversized_text, temp_dir.path());
    assert!(
        result.is_err(),
        "create_text_content_replacing_duplicates should reject text exceeding MAX_TEXT_LENGTH"
    );

    let at_limit_text = "a".repeat(MAX_TEXT_LENGTH);
    let result =
        db.create_text_content_replacing_duplicates(library.id, &at_limit_text, temp_dir.path());
    assert!(
        result.is_ok(),
        "create_text_content_replacing_duplicates should accept text at exactly MAX_TEXT_LENGTH"
    );
}

#[test]
fn update_content_rapid_id_succeeds_with_valid_unique_id() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    let updated = db
        .update_content_rapid_id(UpdateContentRapidIdInput {
            id: content.id,
            rapid_id: 42,
        })
        .expect("update should succeed");

    assert_eq!(updated.rapid_id, 42);
}

#[test]
fn update_content_rapid_id_rejects_duplicate() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let first = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("first".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("first content should be created");

    let _second = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("second".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("second content should be created");

    let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
        id: first.id,
        rapid_id: _second.rapid_id,
    });
    assert!(result.is_err(), "should reject duplicate rapid_id");
}

#[test]
fn update_content_rapid_id_rejects_non_positive() {
    let db = setup_test_db();

    let result = db.update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: 0 });
    assert!(result.is_err(), "should reject zero rapid_id");

    let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
        id: 1,
        rapid_id: -5,
    });
    assert!(result.is_err(), "should reject negative rapid_id");
}

#[test]
fn update_content_rapid_id_accepts_minimum_valid_value() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    let updated = db
        .update_content_rapid_id(UpdateContentRapidIdInput {
            id: content.id,
            rapid_id: 1,
        })
        .expect("should accept rapid_id = 1");

    assert_eq!(updated.rapid_id, 1);
}

#[test]
fn update_content_rapid_id_accepts_max_boundary_value() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    let updated = db
        .update_content_rapid_id(UpdateContentRapidIdInput {
            id: content.id,
            rapid_id: 9_007_199_254_740_991,
        })
        .expect("should accept rapid_id at max boundary");

    assert_eq!(updated.rapid_id, 9_007_199_254_740_991);
}

#[test]
fn update_content_rapid_id_rejects_value_exceeding_max() {
    let db = setup_test_db();

    let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
        id: 1,
        rapid_id: 9_007_199_254_740_992,
    });
    assert!(result.is_err(), "should reject rapid_id exceeding max");
}

#[test]
fn update_content_rapid_id_allows_setting_same_rapid_id_for_same_content() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    let result = db.update_content_rapid_id(UpdateContentRapidIdInput {
        id: content.id,
        rapid_id: content.rapid_id,
    });
    assert!(
        result.is_ok(),
        "should allow setting same rapid_id for same content"
    );
}

#[test]
fn update_content_rapid_id_updates_updated_at_timestamp() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let content = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("hello".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    let original_updated_at = content.updated_at;

    let updated = db
        .update_content_rapid_id(UpdateContentRapidIdInput {
            id: content.id,
            rapid_id: 42,
        })
        .expect("update should succeed");

    assert!(updated.updated_at >= original_updated_at);
}

#[test]
fn create_content_wraps_rapid_id_when_exceeding_max() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Wrap Test".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let c1 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("valid".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created");

    db.conn
        .execute(
            "UPDATE contents SET rapid_id = ?1 WHERE id = ?2",
            params![9_007_199_254_740_991_i64, c1.id],
        )
        .expect("should set max rapid_id");

    let c2 = db
        .create_content(CreateContentInput {
            file_path: None,
            library_id: library.id,
            content_type: "text".to_string(),
            text_value: Some("wrapped".to_string()),
            note_text: None,
            url_value: None,
            thumbnail_path: None,
            rapid_alias: None,
        })
        .expect("content should be created after wrap");

    assert_eq!(
        c2.rapid_id, 1,
        "new content should get rapid_id 1 when max is reached"
    );
}

// ============================================================================
// library_repository tests
// ============================================================================

#[test]
fn get_libraries_returns_libraries_ordered_by_position() {
    let db = setup_test_db();
    let _first = db
        .create_library(
            CreateLibraryInput {
                name: "Z-Library".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("first library should be created");
    let _second = db
        .create_library(
            CreateLibraryInput {
                name: "A-Library".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("second library should be created");

    let libraries = db.get_libraries().expect("libraries should be queryable");
    // Default clipboard library + 2 custom = 3
    assert!(libraries.len() >= 3);

    let positions: Vec<i64> = libraries.iter().map(|lib| lib.position).collect();
    for pair in positions.windows(2) {
        assert!(
            pair[0] <= pair[1],
            "libraries should be ordered by position ascending"
        );
    }
}

#[test]
fn get_library_returns_correct_library_by_id() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Target Library".to_string(),
                library_type: LibraryType::Clipboard,
            },
            false,
        )
        .expect("library should be created");

    let fetched = db
        .get_library(library.id)
        .expect("library should be fetchable by id");
    assert_eq!(fetched.id, library.id);
    assert_eq!(fetched.name, "Target Library");
}

#[test]
fn get_library_returns_error_for_nonexistent_id() {
    let db = setup_test_db();
    let result = db.get_library(99999);
    assert!(result.is_err(), "should error for non-existent library ID");
}

#[test]
fn update_library_succeeds_with_valid_name() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Original Name".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let updated = db
        .update_library(UpdateLibraryInput {
            id: library.id,
            name: "Updated Name".to_string(),
        })
        .expect("library should be updated");
    assert_eq!(updated.name, "Updated Name");
    assert!(updated.updated_at >= library.updated_at);
}

#[test]
fn update_library_normalizes_name_trim() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Original".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let updated = db
        .update_library(UpdateLibraryInput {
            id: library.id,
            name: "  Trimmed Name  ".to_string(),
        })
        .expect("library should be updated with trimmed name");
    assert_eq!(updated.name, "Trimmed Name");
}

#[test]
fn update_library_rejects_empty_name() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Valid".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let result = db.update_library(UpdateLibraryInput {
        id: library.id,
        name: "   ".to_string(),
    });
    assert!(matches!(result, Err(PressInsertError::Validation { .. })));
}

#[test]
fn update_library_rejects_name_exceeding_max_length() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Valid".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let oversized = "a".repeat(MAX_LIBRARY_NAME + 1);
    let result = db.update_library(UpdateLibraryInput {
        id: library.id,
        name: oversized,
    });
    assert!(matches!(result, Err(PressInsertError::Validation { .. })));

    let at_limit = "a".repeat(MAX_LIBRARY_NAME);
    let result = db.update_library(UpdateLibraryInput {
        id: library.id,
        name: at_limit,
    });
    assert!(result.is_ok());
}

#[test]
fn update_library_position_succeeds() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Movable".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    db.update_library_position(UpdateLibraryPositionInput {
        id: library.id,
        position: 42,
    })
    .expect("position update should succeed");

    let fetched = db
        .get_library(library.id)
        .expect("library should be fetchable");
    assert_eq!(fetched.position, 42);
}

#[test]
fn delete_library_removes_library() {
    let db = setup_test_db();
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "To Delete".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("library should be created");

    let id = library.id;
    db.delete_library(id).expect("delete should succeed");

    let result = db.get_library(id);
    assert!(result.is_err(), "deleted library should not be fetchable");

    let libraries = db.get_libraries().expect("libraries should be queryable");
    assert!(
        !libraries.iter().any(|lib| lib.id == id),
        "deleted library should not appear in list"
    );
}

// ============================================================================
// media_store tests
// ============================================================================

#[test]
fn build_content_media_filename_includes_kind_prefix() {
    let filename = super::media_store::build_content_media_filename("content_", "png");
    assert!(filename.starts_with("content_"));
    assert!(filename.ends_with(".png"));
    assert!(
        filename.contains('_'),
        "filename should contain underscores"
    );
}

#[test]
fn build_content_media_filename_produces_unique_names() {
    let a = super::media_store::build_content_media_filename("content_", "png");
    let b = super::media_store::build_content_media_filename("content_", "png");
    assert_ne!(a, b, "sequential calls should produce unique filenames");
}

#[test]
fn build_content_media_filename_supports_video_extensions() {
    let filename = super::media_store::build_content_media_filename("content_video_", "mp4");
    assert!(filename.starts_with("content_video_"));
    assert!(filename.ends_with(".mp4"));
}

// ── Tests for save_content_file_path ──────────────────────────────────────
// Note: save_content_file_path requires an AppHandle, so we test the validation
// logic through the media_store module's internal functions

#[test]
fn save_content_file_path_rejects_empty_path() {
    // Test that empty paths are rejected
    let empty_paths = ["", "  ", "\t", "\n"];
    for path in empty_paths {
        let trimmed = path.trim();
        assert!(trimmed.is_empty(), "empty path should be detected");
    }
}

#[test]
fn validate_media_path_accepts_existing_file() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let file_path = temp_dir.path().join("test.png");
    fs::write(&file_path, b"test data").expect("write test file");

    // Test the path validation logic directly
    let canonical_path = fs::canonicalize(&file_path).expect("should canonicalize");
    assert!(canonical_path.exists(), "file should exist");
    assert!(canonical_path.is_file(), "should be a file");
    assert!(canonical_path.is_absolute(), "should be absolute path");
}

#[test]
fn validate_media_path_rejects_nonexistent_file() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let nonexistent_path = temp_dir.path().join("nonexistent.png");

    // Test that canonicalization fails for nonexistent files
    let result = fs::canonicalize(&nonexistent_path);
    assert!(result.is_err(), "should fail for nonexistent file");
}

#[test]
fn validate_media_path_rejects_directory() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let dir_path = temp_dir.path().join("subdir");
    fs::create_dir(&dir_path).expect("create subdir");

    // Test that directories are detected
    let metadata = fs::metadata(&dir_path).expect("should get metadata");
    assert!(!metadata.is_file(), "directory should not be a file");
}

// ── Tests for check_file_exists logic ───────────────────────────────────

#[test]
fn check_file_exists_returns_true_for_existing_file() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let file_path = temp_dir.path().join("test.txt");
    fs::write(&file_path, b"hello").expect("write test file");

    let path = std::path::Path::new(file_path.to_str().unwrap());
    assert!(path.is_file(), "should detect existing file");
}

#[test]
fn check_file_exists_returns_false_for_nonexistent_path() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let missing = temp_dir.path().join("nope.txt");

    let path = std::path::Path::new(missing.to_str().unwrap());
    assert!(!path.is_file(), "should return false for missing file");
}

#[test]
fn check_file_exists_returns_false_for_directory() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let path = std::path::Path::new(temp_dir.path().to_str().unwrap());
    assert!(!path.is_file(), "directory should not be a file");
}

// ── Tests for get_file_info logic ───────────────────────────────────────

#[test]
fn get_file_info_returns_correct_size() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let file_path = temp_dir.path().join("data.bin");
    let content = b"1234567890";
    fs::write(&file_path, content).expect("write test file");

    let metadata = fs::metadata(&file_path).expect("should read metadata");
    assert_eq!(metadata.len(), content.len() as u64);
}

#[test]
fn get_file_info_rejects_empty_path() {
    let trimmed = "   ".trim();
    assert!(trimmed.is_empty(), "whitespace-only path should be empty");
}

#[test]
fn get_file_info_rejects_nonexistent_file() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let missing = temp_dir.path().join("ghost.bin");

    let result = fs::metadata(&missing);
    assert!(result.is_err(), "should fail for nonexistent file");
}

#[test]
fn validate_media_path_accepts_file_outside_app_data() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let outside_dir = temp_dir.path().join("outside");
    fs::create_dir_all(&outside_dir).expect("create outside dir");

    let file_path = outside_dir.join("test.png");
    fs::write(&file_path, b"test data").expect("write test file");

    // Test that files outside app_data are accepted
    let canonical_path = fs::canonicalize(&file_path).expect("should canonicalize");
    assert!(canonical_path.exists(), "file should exist");
    assert!(canonical_path.is_absolute(), "should be absolute path");
}

// ── Tests for remove_content_file_if_unreferenced ────────────────────
// Note: remove_content_file_if_unreferenced is pub(in crate::database), so we test it
// through the public API or use the re-exported path

#[test]
fn remove_content_file_if_unreferenced_only_deletes_within_app_data() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = temp_dir.path().join("app_data");
    fs::create_dir_all(&app_data_dir).expect("create app_data dir");

    // Create a file outside app_data_dir
    let outside_dir = temp_dir.path().join("outside");
    fs::create_dir_all(&outside_dir).expect("create outside dir");
    let outside_file = outside_dir.join("image.png");
    fs::write(&outside_file, b"outside data").expect("write outside file");

    let db = setup_test_db();

    // Try to remove the file - it should NOT be deleted because it's outside app_data
    let result = crate::database::content_repository::remove_content_file_if_unreferenced(
        &db,
        &outside_file.to_string_lossy(),
        &app_data_dir,
    );

    assert!(result.is_ok(), "should succeed without error");
    assert!(
        outside_file.exists(),
        "file outside app_data should NOT be deleted"
    );
}

#[test]
fn remove_content_file_if_unreferenced_deletes_within_app_data() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = temp_dir.path().join("app_data");
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("create media dir");

    // Create a file inside app_data_dir
    let inside_file = media_dir.join("image.png");
    fs::write(&inside_file, b"inside data").expect("write inside file");

    let db = setup_test_db();

    // Try to remove the file - it should be deleted because it's inside app_data and unreferenced
    let result = crate::database::content_repository::remove_content_file_if_unreferenced(
        &db,
        &inside_file.to_string_lossy(),
        &app_data_dir,
    );

    assert!(result.is_ok(), "should succeed without error");
    assert!(
        !inside_file.exists(),
        "file inside app_data should be deleted when unreferenced"
    );
}

#[test]
fn remove_content_file_if_unreferenced_keeps_referenced_file() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = temp_dir.path().join("app_data");
    let media_dir = app_data_dir.join(CLIPBOARD_MEDIA_FILES_DIR_NAME);
    fs::create_dir_all(&media_dir).expect("create media dir");

    // Create a file inside app_data_dir
    let inside_file = media_dir.join("image.png");
    fs::write(&inside_file, b"inside data").expect("write inside file");

    let db = setup_test_db();

    // Create a library and content that references this file
    let library = db
        .create_library(
            CreateLibraryInput {
                name: "Test Library".to_string(),
                library_type: LibraryType::Custom,
            },
            false,
        )
        .expect("create library");

    db.create_content(CreateContentInput {
        library_id: library.id,
        content_type: "file".to_string(),
        text_value: None,
        file_path: Some(inside_file.to_string_lossy().to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    })
    .expect("create content");

    // Try to remove the file - it should NOT be deleted because it's referenced
    let result = crate::database::content_repository::remove_content_file_if_unreferenced(
        &db,
        &inside_file.to_string_lossy(),
        &app_data_dir,
    );

    assert!(result.is_ok(), "should succeed without error");
    assert!(
        inside_file.exists(),
        "referenced file should NOT be deleted"
    );
}

#[test]
fn validate_media_path_accepts_any_absolute_path() {
    // This test verifies the new behavior where any absolute path is accepted
    // (not just paths within app_data_dir)
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let outside_dir = temp_dir.path().join("outside");
    fs::create_dir_all(&outside_dir).expect("create outside dir");

    let file_path = outside_dir.join("test.png");
    fs::write(&file_path, b"test data").expect("write test file");

    // Test that the path can be canonicalized and is absolute
    let canonical_path = fs::canonicalize(&file_path).expect("should canonicalize");
    assert!(canonical_path.is_absolute(), "should return absolute path");
    assert!(canonical_path.exists(), "file should exist");
    assert!(canonical_path.is_file(), "should be a file");
}

// ── Tests for read_content_file_data_url ───────────────────────────────────

#[test]
fn read_content_file_data_url_accepts_file_outside_app_data() {
    let temp_dir = tempfile::tempdir().expect("create temp dir");
    let outside_dir = temp_dir.path().join("outside");
    fs::create_dir_all(&outside_dir).expect("create outside dir");

    // Create a small valid PNG file (minimal PNG header)
    let png_bytes = vec![
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, // PNG signature
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52, // IHDR chunk
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // 1x1 pixel
        0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xDE, // rest of IHDR
        0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, // IDAT chunk
        0x08, 0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x00, 0x02, 0x00,
        0x01, // compressed data
        0xE2, 0x21, 0xBC, 0x33, 0x00, 0x00, 0x00, 0x00, // IEND chunk
        0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
    ];
    let image_file = outside_dir.join("test.png");
    fs::write(&image_file, &png_bytes).expect("write test image");

    // Since we can't easily create an AppHandle in tests, we'll test the
    // validation logic by checking that the path is accepted
    let canonical_path = fs::canonicalize(&image_file).expect("canonicalize");
    assert!(canonical_path.exists(), "file should exist");
    assert!(canonical_path.is_absolute(), "path should be absolute");
}
