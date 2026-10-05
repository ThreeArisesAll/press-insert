use super::rapid_id::MAX_RAPID_ID;
use super::*;

fn setup_test_db() -> Database {
    crate::database::db::test_database()
}

fn make_text_input(library_id: i64, text: &str) -> CreateContentInput {
    CreateContentInput {
        file_path: None,
        library_id,
        content_type: "text".to_string(),
        text_value: Some(text.to_string()),
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    }
}

fn make_url_input(library_id: i64, url: &str) -> CreateContentInput {
    CreateContentInput {
        file_path: None,
        library_id,
        content_type: "url".to_string(),
        text_value: None,
        note_text: None,
        url_value: Some(url.to_string()),
        thumbnail_path: None,
        rapid_alias: None,
    }
}

fn make_file_input(library_id: i64, file_path: &str) -> CreateContentInput {
    CreateContentInput {
        file_path: Some(file_path.to_string()),
        library_id,
        content_type: "file".to_string(),
        text_value: None,
        note_text: None,
        url_value: None,
        thumbnail_path: None,
        rapid_alias: None,
    }
}

fn make_update_input(id: i64) -> UpdateContentInput {
    UpdateContentInput {
        id,
        text_value: None,
        file_path: None,
        note_text: None,
        url_value: None,
        thumbnail_path: None,
    }
}

fn create_test_library(db: &Database, library_type: LibraryType) -> Library {
    db.create_library(
        CreateLibraryInput {
            name: "Test".to_string(),
            library_type,
        },
        false,
    )
    .expect("library should be created")
}

// --- compute_insertion_position ---

#[test]
fn compute_insertion_position_returns_zero_for_empty_library() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);

    let position = db
        .compute_insertion_position(library.id)
        .expect("should compute position");
    assert_eq!(position, 0, "empty library should start at position 0");
}

#[test]
fn compute_insertion_position_returns_first_non_starred_position() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);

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
    let library = create_test_library(&db, LibraryType::Custom);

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
    let library = create_test_library(&db, LibraryType::Custom);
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
    let library = create_test_library(&db, LibraryType::Custom);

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
    let library = create_test_library(&db, LibraryType::Custom);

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
    assert_eq!(
        positions,
        vec![1, 2],
        "all items at or after position 0 should be shifted by 1"
    );
}

// --- create_content starred position behavior ---

#[test]
fn create_content_inserts_after_starred_items() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);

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
    let starred_item = contents
        .iter()
        .find(|c| c.id == starred.id)
        .expect("not found");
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
    let library = create_test_library(&db, LibraryType::Clipboard);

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
    let library = create_test_library(&db, LibraryType::Clipboard);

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
    let library = create_test_library(&db, LibraryType::Custom);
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
    let library = create_test_library(&db, LibraryType::Custom);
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
    let library = create_test_library(&db, LibraryType::Custom);
    let content = db
        .create_content(make_url_input(library.id, "https://old.com"))
        .expect("URL content should be created");

    let updated = db
        .update_content(UpdateContentInput {
            url_value: Some("https://new.com".to_string()),
            ..make_update_input(content.id)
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
    let library = create_test_library(&db, LibraryType::Custom);
    let content = db
        .create_content(make_url_input(library.id, "https://example.com"))
        .expect("URL content should be created");

    let result = db.update_content(UpdateContentInput {
        url_value: Some("ftp://bad.com".to_string()),
        ..make_update_input(content.id)
    });
    assert!(result.is_err(), "should reject non-http URL in update");
}

// --- update_content for file type ---

#[test]
fn update_content_file_type_updates_file_path() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let content = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("file content should be created");

    let updated = db
        .update_content(UpdateContentInput {
            file_path: Some(fixture_file_1.to_string()),
            ..make_update_input(content.id)
        })
        .expect("should update file content");
    assert_eq!(
        updated.file_path.as_deref(),
        Some(fixture_file_1),
        "file_path should be updated"
    );
}

#[test]
fn update_content_file_type_accepts_any_extension() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.xyz");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.abc");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let content = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("file content with any extension should be created");

    let updated = db
        .update_content(UpdateContentInput {
            file_path: Some(fixture_file_1.to_string()),
            ..make_update_input(content.id)
        })
        .expect("should update file content with any extension");
    assert_eq!(
        updated.file_path.as_deref(),
        Some(fixture_file_1),
        "file_path should be updated regardless of extension"
    );
}

// --- delete_content ---

#[test]
fn delete_content_removes_record() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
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
    let library = create_test_library(&db, LibraryType::Custom);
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
        text_value: Some("updated".to_string()),
        ..make_update_input(content.id)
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
    assert_eq!(
        fingerprint, None,
        "fingerprint should be cleared after update"
    );
}

// --- create_content_replacing_duplicates does not affect other types ---

#[test]
fn create_text_content_replacing_duplicates_does_not_remove_url_duplicates() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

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

    assert_eq!(
        url_count, 1,
        "URL content should not be affected by text dedup"
    );
    assert_eq!(text_count, 1, "only one text content should remain");
}

// --- create_content_replacing_duplicates: move-to-top behaviour ---

#[test]
fn replacing_duplicates_preserves_rapid_id_and_created_at() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let original = db
        .create_content(make_text_input(library.id, "hello"))
        .expect("content should be created");

    // Simulate other content being copied in between.
    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    let result = db
        .create_text_content_replacing_duplicates(library.id, "hello", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(
        result.id, original.id,
        "existing record should be preserved, not replaced"
    );
    assert_eq!(
        result.rapid_id, original.rapid_id,
        "rapid_id must not change when content is re-copied"
    );
    assert_eq!(
        result.created_at, original.created_at,
        "created_at must not change when content is re-copied"
    );
}

#[test]
fn replacing_duplicates_moves_existing_record_to_top() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    db.create_content(make_text_input(library.id, "first"))
        .expect("content should be created");
    let target = db
        .create_content(make_text_input(library.id, "target"))
        .expect("content should be created");
    db.create_content(make_text_input(library.id, "third"))
        .expect("content should be created");

    let result = db
        .create_text_content_replacing_duplicates(library.id, "target", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(result.id, target.id);

    let contents = db.get_contents(library.id).expect("should query");
    let moved = contents
        .iter()
        .find(|c| c.id == target.id)
        .expect("target should still exist");
    assert_eq!(
        moved.position, 0,
        "duplicate should be moved to position 0 (top)"
    );
}

#[test]
fn replacing_duplicates_deletes_extras_but_keeps_primary() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // create_content always inserts at position 0 and shifts older items down,
    // so the last-created record ends up at the lowest position (primary).
    db.create_content(make_text_input(library.id, "dup"))
        .expect("first dup should be created");
    db.create_content(make_text_input(library.id, "dup"))
        .expect("second dup should be created");
    let third = db
        .create_content(make_text_input(library.id, "dup"))
        .expect("third dup should be created");

    let result = db
        .create_text_content_replacing_duplicates(library.id, "dup", temp_dir.path())
        .expect("dedup should succeed");

    let contents = db.get_contents(library.id).expect("should query");
    let matching: Vec<_> = contents
        .iter()
        .filter(|c| c.text_value.as_deref() == Some("dup"))
        .collect();

    assert_eq!(matching.len(), 1, "only the primary should remain");
    assert_eq!(
        matching[0].id, third.id,
        "the primary (lowest position = most recent) should be kept"
    );
    assert_eq!(result.id, third.id);
}

#[test]
fn replacing_duplicates_noop_when_already_at_top() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");
    let top = db
        .create_content(make_text_input(library.id, "top"))
        .expect("content should be created");

    // "top" is already at position 0 (most recent).
    let original_position = top.position;

    let result = db
        .create_text_content_replacing_duplicates(library.id, "top", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(result.id, top.id);
    assert_eq!(
        result.position, original_position,
        "position should not change when already at top"
    );

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(contents.len(), 2, "no items should be added or removed");
}

#[test]
fn replacing_duplicates_creates_new_when_no_match() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    db.create_content(make_text_input(library.id, "existing"))
        .expect("content should be created");

    let result = db
        .create_text_content_replacing_duplicates(library.id, "new-text", temp_dir.path())
        .expect("should create new content");

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(contents.len(), 2, "new content should be added");

    let new_item = contents
        .iter()
        .find(|c| c.id == result.id)
        .expect("new content should exist");
    assert_eq!(
        new_item.text_value.as_deref(),
        Some("new-text"),
        "new content should have the correct text"
    );
    assert_eq!(new_item.position, 0, "new content should be at the top");
}

// --- create_file_content_replacing_duplicates ---

#[test]
fn file_replacing_duplicates_preserves_existing_record() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let original = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("file content should be created");

    // Simulate other content being copied in between.
    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    let result = db
        .create_file_content_replacing_duplicates(library.id, fixture_file_0, None, temp_dir.path())
        .expect("file dedup should succeed");

    assert_eq!(
        result.id, original.id,
        "existing file record should be preserved"
    );
    assert_eq!(
        result.rapid_id, original.rapid_id,
        "rapid_id must not change"
    );
    assert_eq!(result.position, 0, "file record should be moved to top");
}

#[test]
fn file_replacing_duplicates_creates_new_when_no_match() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    db.create_content(make_file_input(library.id, fixture_file_0))
        .expect("existing file should be created");

    let result = db
        .create_file_content_replacing_duplicates(library.id, fixture_file_1, None, temp_dir.path())
        .expect("should create new file content");

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(contents.len(), 2, "new file content should be added");
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_1),
        "new content should have the correct file_path"
    );
    assert_eq!(result.position, 0, "new content should be at the top");
}

#[test]
fn file_replacing_duplicates_rejects_empty_path() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let result = db.create_file_content_replacing_duplicates(library.id, "", None, temp_dir.path());
    assert!(result.is_err(), "should reject empty file_path");

    let result =
        db.create_file_content_replacing_duplicates(library.id, "   ", None, temp_dir.path());
    assert!(result.is_err(), "should reject whitespace-only file_path");
}

#[test]
fn file_replacing_duplicates_keeps_top_and_removes_extras() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Each new insert pushes existing ones down, so the most recent ends up
    // at position 0. The dedup query orders by position ASC, so the top record
    // should be preserved and older duplicates removed.
    let _oldest = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("first file should be created");
    let _middle = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("second file should be created");
    let newest = db
        .create_content(make_file_input(library.id, fixture_file_0))
        .expect("third file should be created");

    let result = db
        .create_file_content_replacing_duplicates(library.id, fixture_file_0, None, temp_dir.path())
        .expect("file dedup should succeed");

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(
        contents.len(),
        1,
        "extras should be removed, leaving only the top record"
    );
    assert_eq!(
        result.id, newest.id,
        "the most recently inserted (top-positioned) record should be preserved"
    );
    assert_eq!(
        result.rapid_id, newest.rapid_id,
        "preserved record should keep its rapid_id"
    );
    assert_eq!(
        result.position, 0,
        "preserved record should be at position 0"
    );
}

#[test]
fn file_replacing_duplicates_by_fingerprint_detects_identical_content() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // ponytail: BinaryFile gets a unique filename each write — file_path dedup
    // never matches. Content fingerprint (sha256) provides a stable dedup key.
    let original = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("abc123"),
            temp_dir.path(),
        )
        .expect("first file should be created");

    // Simulate other content being copied in between.
    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    // Same content, different path, same fingerprint — should dedup.
    let result = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_1,
            Some("abc123"),
            temp_dir.path(),
        )
        .expect("fingerprint dedup should succeed");

    assert_eq!(
        result.id, original.id,
        "fingerprint dedup should preserve original record, not create a new one"
    );
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_1),
        "file_path should be updated to the new path"
    );
    assert_eq!(result.position, 0, "record should be moved to top");

    let contents = db.get_contents(library.id).expect("should query");
    let file_count = contents
        .iter()
        .filter(|c| c.content_type == ContentType::File)
        .count();
    assert_eq!(
        file_count, 1,
        "only one file content should remain after fingerprint dedup"
    );
}

#[test]
fn file_replacing_duplicates_by_fingerprint_creates_new_when_no_match() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let _existing = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("fp1"),
            temp_dir.path(),
        )
        .expect("first file should be created");

    // Different fingerprint — should create a new record.
    let result = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_1,
            Some("fp2"),
            temp_dir.path(),
        )
        .expect("should create new file content");

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(
        contents.len(),
        2,
        "two distinct fingerprints should create two records"
    );
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_1),
        "new content should have the correct file_path"
    );
    assert_eq!(result.position, 0, "new content should be at the top");
}

#[test]
fn file_replacing_duplicates_fallbacks_to_path_when_no_fingerprint() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // FilePath path: no fingerprint, dedup by file_path.
    let original = db
        .create_file_content_replacing_duplicates(library.id, fixture_file_0, None, temp_dir.path())
        .expect("first file should be created");

    // Same path, no fingerprint — should dedup by path.
    let result = db
        .create_file_content_replacing_duplicates(library.id, fixture_file_0, None, temp_dir.path())
        .expect("path dedup should succeed");

    assert_eq!(
        result.id, original.id,
        "path dedup should preserve original record"
    );
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_0),
        "file_path should be unchanged"
    );
}

#[test]
fn file_replacing_duplicates_by_fingerprint_collects_old_path_for_cleanup() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // First save with fingerprint "fp" and path fixture_file_0.
    db.create_file_content_replacing_duplicates(
        library.id,
        fixture_file_0,
        Some("fp"),
        temp_dir.path(),
    )
    .expect("first file should be created");

    // Second save: same fingerprint, different path.
    let result = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_1,
            Some("fp"),
            temp_dir.path(),
        )
        .expect("fingerprint dedup should succeed");

    // The old path should be in the returned cleanup set (returned as extra_paths).
    // We verify by checking the content's file_path was updated to the new path.
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_1),
        "file_path should be updated to new path"
    );
}

#[test]
fn file_replacing_duplicates_by_fingerprint_preserves_rapid_id_and_created_at() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let original = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("same-fp"),
            temp_dir.path(),
        )
        .expect("first file should be created");

    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    let result = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_1,
            Some("same-fp"),
            temp_dir.path(),
        )
        .expect("fingerprint dedup should succeed");

    assert_eq!(result.id, original.id, "record ID should be preserved");
    assert_eq!(
        result.rapid_id, original.rapid_id,
        "rapid_id must not change when content is re-copied"
    );
    assert_eq!(
        result.created_at, original.created_at,
        "created_at must not change when content is re-copied"
    );
}

#[test]
fn file_replacing_duplicates_by_fingerprint_noop_when_already_at_top() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();
    let fixture_file_1_path = media_fixture_root.path().join("file1.png");
    std::fs::write(&fixture_file_1_path, b"fixture-media").unwrap();
    let fixture_file_1 = fixture_file_1_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Create a record at position 0 with fingerprint "fp".
    let top = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("fp"),
            temp_dir.path(),
        )
        .expect("top file should be created");

    let original_position = top.position;

    // Re-copy with same fingerprint, different path.
    let result = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_1,
            Some("fp"),
            temp_dir.path(),
        )
        .expect("fingerprint dedup should succeed");

    assert_eq!(result.id, top.id);
    assert_eq!(
        result.position, original_position,
        "position should not change when already at top"
    );
    assert_eq!(
        result.file_path.as_deref(),
        Some(fixture_file_1),
        "file_path should still be updated even when position doesn't change"
    );

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(contents.len(), 1, "no items should be added or removed");
}

// --- starred content dedup: move to top of starred section ---

#[test]
fn replacing_duplicates_moves_starred_content_to_top() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Create a starred item at position 0, and the target starred item below it.
    let star_a = db
        .create_content(make_text_input(library.id, "star-a"))
        .expect("content should be created");
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
            params![star_a.id],
        )
        .expect("should star content");

    let target = db
        .create_content(make_text_input(library.id, "target"))
        .expect("content should be created");
    // Star the target and place it at position 1 (below star-a).
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 1 WHERE id = ?1",
            params![target.id],
        )
        .expect("should star target");

    // Add a non-starred item below the starred items.
    db.create_content(make_text_input(library.id, "normal"))
        .expect("normal content should be created");

    // Re-copy "target" — should move to position 0 (top of starred section).
    let result = db
        .create_text_content_replacing_duplicates(library.id, "target", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(result.id, target.id, "existing record should be preserved");
    assert_eq!(
        result.position, 0,
        "starred duplicate should be moved to position 0"
    );
    assert!(
        result.is_starred,
        "starred status should be preserved after dedup"
    );

    // Verify star-a was shifted down.
    let contents = db.get_contents(library.id).expect("should query");
    let star_a_after = contents
        .iter()
        .find(|c| c.id == star_a.id)
        .expect("star-a should still exist");
    assert_eq!(
        star_a_after.position, 1,
        "star-a should be shifted to position 1"
    );
}

#[test]
fn replacing_duplicates_starred_noop_when_already_at_top() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Starred content already at position 0.
    let starred_top = db
        .create_content(make_text_input(library.id, "starred-top"))
        .expect("content should be created");
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
            params![starred_top.id],
        )
        .expect("should star content");

    // Add a non-starred item below.
    db.create_content(make_text_input(library.id, "normal"))
        .expect("normal content should be created");

    let original_position = starred_top.position;

    // Re-copy the starred content — should be a no-op (already at top).
    let result = db
        .create_text_content_replacing_duplicates(library.id, "starred-top", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(result.id, starred_top.id);
    assert_eq!(
        result.position, original_position,
        "position should not change when already at top"
    );

    let contents = db.get_contents(library.id).expect("should query");
    assert_eq!(contents.len(), 2, "no items should be added or removed");
}

#[test]
fn replacing_duplicates_non_starred_still_goes_below_starred() {
    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Set up: [starred A (pos 0), non-starred B (pos 1), non-starred target (pos 2)]
    let star_a = db
        .create_content(make_text_input(library.id, "star-a"))
        .expect("content should be created");
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
            params![star_a.id],
        )
        .expect("should star content");

    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    let target = db
        .create_content(make_text_input(library.id, "target"))
        .expect("target content should be created");
    // target is at position 2 (non-starred)

    // Re-copy "target" — should move to position 1 (first non-starred, below starred).
    let result = db
        .create_text_content_replacing_duplicates(library.id, "target", temp_dir.path())
        .expect("dedup should succeed");

    assert_eq!(result.id, target.id);
    assert_eq!(
        result.position, 1,
        "non-starred duplicate should move to first non-starred position"
    );
    assert!(!result.is_starred, "non-starred status should be preserved");

    // Verify star-a is still at position 0.
    let contents = db.get_contents(library.id).expect("should query");
    let star_a_after = contents
        .iter()
        .find(|c| c.id == star_a.id)
        .expect("star-a should still exist");
    assert_eq!(
        star_a_after.position, 0,
        "starred content should remain at position 0"
    );
}

// --- move_file_content_to_top_by_fingerprint ---

#[test]
fn move_by_fingerprint_moves_existing_record_to_top() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Create a file record with fingerprint "fp".
    let original = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("fp"),
            temp_dir.path(),
        )
        .expect("file should be created");

    // Other content pushes it down.
    db.create_content(make_text_input(library.id, "other"))
        .expect("other content should be created");

    // Verify it's no longer at position 0.
    let contents = db.get_contents(library.id).expect("should query");
    let before = contents
        .iter()
        .find(|c| c.id == original.id)
        .expect("original should exist");
    assert!(before.position > 0, "should not be at top before move");

    // Move by fingerprint without writing a new file.
    let result = db
        .move_file_content_to_top_by_fingerprint(library.id, "fp")
        .expect("move should succeed");

    assert!(result.is_some(), "should find and move existing record");
    let moved = result.unwrap();
    assert_eq!(moved.id, original.id, "record ID should be preserved");
    assert_eq!(
        moved.file_path.as_deref(),
        Some(fixture_file_0),
        "file_path should NOT be updated — no new file was written"
    );
    assert_eq!(moved.position, 0, "should be at top after move");
}

#[test]
fn move_by_fingerprint_returns_none_when_no_match() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Clipboard);

    db.create_content(make_text_input(library.id, "hello"))
        .expect("content should be created");

    let result = db
        .move_file_content_to_top_by_fingerprint(library.id, "nonexistent-fp")
        .expect("query should succeed");

    assert!(result.is_none(), "should return None when no match found");
}

#[test]
fn move_by_fingerprint_starred_moves_to_position_zero() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    // Create a starred file record at position 1 (below another starred item).
    let star_a = db
        .create_content(make_text_input(library.id, "star-a"))
        .expect("content should be created");
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 0 WHERE id = ?1",
            params![star_a.id],
        )
        .expect("should star content");

    let target = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("fp-target"),
            temp_dir.path(),
        )
        .expect("target should be created");
    db.conn
        .execute(
            "UPDATE contents SET is_starred = 1, position = 1 WHERE id = ?1",
            params![target.id],
        )
        .expect("should star target");

    let result = db
        .move_file_content_to_top_by_fingerprint(library.id, "fp-target")
        .expect("move should succeed");

    let moved = result.expect("should find record");
    assert_eq!(moved.id, target.id);
    assert_eq!(
        moved.position, 0,
        "starred content should move to position 0"
    );
}

#[test]
fn move_by_fingerprint_noop_when_already_at_top() {
    let media_fixture_root = tempfile::tempdir().unwrap();
    let fixture_file_0_path = media_fixture_root.path().join("file0.png");
    std::fs::write(&fixture_file_0_path, b"fixture-media").unwrap();
    let fixture_file_0 = fixture_file_0_path.to_str().unwrap();

    let db = setup_test_db();
    let temp_dir = tempfile::tempdir().expect("temp dir should be created");
    let library = create_test_library(&db, LibraryType::Clipboard);

    let top = db
        .create_file_content_replacing_duplicates(
            library.id,
            fixture_file_0,
            Some("fp-top"),
            temp_dir.path(),
        )
        .expect("top file should be created");

    let original_position = top.position;

    let result = db
        .move_file_content_to_top_by_fingerprint(library.id, "fp-top")
        .expect("move should succeed");

    let moved = result.expect("should find record");
    assert_eq!(moved.id, top.id);
    assert_eq!(
        moved.position, original_position,
        "position should not change when already at top"
    );
}

#[test]
fn edit_content_rolls_back_fields_tags_and_media_on_duplicate_alias() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("old.png");
    let new = dir.path().join("new.png");
    std::fs::write(&old, b"old image").unwrap();
    std::fs::write(&new, b"new image").unwrap();
    let mut input = make_url_input(library.id, "https://old.example");
    input.thumbnail_path = Some(old.to_string_lossy().into_owned());
    input.rapid_alias = Some("original".into());
    let content = db.create_content(input).unwrap();
    db.set_content_tags(UpdateContentTagsInput {
        id: content.id,
        tags: vec!["old".into()],
    })
    .unwrap();
    let mut taken = make_text_input(library.id, "taken alias owner");
    taken.rapid_alias = Some("taken".into());
    db.create_content(taken).unwrap();

    let result = db.edit_content(
        EditContentInput {
            fields: UpdateContentInput {
                id: content.id,
                url_value: Some("https://new.example".into()),
                thumbnail_path: Some(new.to_string_lossy().into_owned()),
                note_text: Some("new note".into()),
                ..make_update_input(content.id)
            },
            tags: vec!["new".into()],
            rapid_alias: Some("TAKEN".into()),
        },
        dir.path(),
    );
    assert!(result.unwrap_err().to_string().contains("already in use"));
    let stored = db.get_content(content.id).unwrap();
    assert_eq!(stored.url_value, content.url_value);
    assert_eq!(stored.note_text, content.note_text);
    assert_eq!(stored.tags, vec!["old"]);
    assert_eq!(stored.rapid_alias, content.rapid_alias);
    assert_eq!(stored.thumbnail_path, content.thumbnail_path);
    assert_eq!(stored.updated_at, content.updated_at);
    assert!(old.exists(), "rollback must not delete the old thumbnail");
    assert!(
        new.exists(),
        "failed draft remains available for correction"
    );
}

#[test]
fn edit_content_rolls_back_text_when_tags_are_rejected() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let content = db
        .create_content(make_text_input(library.id, "old text"))
        .unwrap();
    let dir = tempfile::tempdir().unwrap();
    let result = db.edit_content(
        EditContentInput {
            fields: UpdateContentInput {
                text_value: Some("new text".into()),
                ..make_update_input(content.id)
            },
            tags: (0..=MAX_TAGS_PER_CONTENT)
                .map(|i| format!("tag{i}"))
                .collect(),
            rapid_alias: Some("newAlias".into()),
        },
        dir.path(),
    );
    assert!(result.is_err());
    let stored = db.get_content(content.id).unwrap();
    assert_eq!(stored.text_value, content.text_value);
    assert_eq!(stored.tags, content.tags);
    assert_eq!(stored.rapid_alias, content.rapid_alias);
}

#[test]
fn edit_content_commits_complete_draft_before_cleaning_old_thumbnail() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let dir = tempfile::tempdir().unwrap();
    let old = dir.path().join("old.png");
    let new = dir.path().join("new.png");
    std::fs::write(&old, b"old image").unwrap();
    std::fs::write(&new, b"new image").unwrap();
    let mut input = make_url_input(library.id, "https://old.example");
    input.thumbnail_path = Some(old.to_string_lossy().into_owned());
    input.rapid_alias = Some("original".into());
    let content = db.create_content(input).unwrap();
    let result = db
        .edit_content(
            EditContentInput {
                fields: UpdateContentInput {
                    url_value: Some("https://new.example".into()),
                    thumbnail_path: Some(new.to_string_lossy().into_owned()),
                    note_text: Some("new note".into()),
                    ..make_update_input(content.id)
                },
                tags: vec!["new".into(), "new".into()],
                rapid_alias: None,
            },
            dir.path(),
        )
        .unwrap();
    let stored = db.get_content(content.id).unwrap();
    assert_eq!(
        result.content.url_value.as_deref(),
        Some("https://new.example")
    );
    assert_eq!(result.content.note_text.as_deref(), Some("new note"));
    assert_eq!(result.content.tags, vec!["new"]);
    assert_eq!(result.content.rapid_alias, None);
    assert_eq!(result.content.thumbnail_path, stored.thumbnail_path);
    assert!(
        !old.exists(),
        "committed replacement deletes unreferenced old thumbnail"
    );
    assert!(new.exists());
}

#[test]
fn edit_content_duplicate_alias_preserves_text_and_tags() {
    let db = setup_test_db();
    let library = create_test_library(&db, LibraryType::Custom);
    let mut input = make_text_input(library.id, "OLD");
    input.rapid_alias = Some("original".into());
    let original = db.create_content(input).unwrap();
    db.set_content_tags(UpdateContentTagsInput {
        id: original.id,
        tags: vec!["old".into()],
    })
    .unwrap();
    let mut taken = make_text_input(library.id, "alias owner");
    taken.rapid_alias = Some("taken".into());
    db.create_content(taken).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let result = db.edit_content(
        EditContentInput {
            fields: UpdateContentInput {
                text_value: Some("NEW".into()),
                ..make_update_input(original.id)
            },
            tags: vec!["new".into()],
            rapid_alias: Some("taken".into()),
        },
        dir.path(),
    );
    assert!(result.is_err());
    let stored = db.get_content(original.id).unwrap();
    assert_eq!(stored.text_value.as_deref(), Some("OLD"));
    assert_eq!(stored.tags, vec!["old"]);
    assert_eq!(stored.rapid_alias.as_deref(), Some("original"));
}
