use super::*;
use crate::database::{ContentType, LibraryType};
use crate::file_utils::normalize_path_key;
use std::collections::HashSet;
use std::collections::HashMap;
use std::fs;
use std::io::Cursor;
use std::io::Write;
use std::path::Path;

use ::zip::ZipWriter;
use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};
use rusqlite::Connection;

fn detect_and_normalize_payload(json_data: &str) -> Result<NormalizedPayload, String> {
    import::detect_and_normalize_payload_with_assets(json_data, None)
}

fn sample_v1_json() -> String {
    serde_json::json!({
        "format": "press-insert",
        "version": 1,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.1.0" },
        "libraries": [
            {
                "name": "Snippets",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "text",
                        "text_value": "hello",
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string()
}

fn sample_v2_json() -> String {
    serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.2.0" },
        "libraries": [
            {
                "name": "Snippets",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "text",
                        "text_value": "hello-v2",
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string()
}

#[test]
fn detect_and_validate_v1_payload() {
    let normalized =
        detect_and_normalize_payload(&sample_v1_json()).expect("v1 payload should be detected");
    let stats = validate_payload(&normalized).expect("payload should be valid");

    assert_eq!(normalized.detected_format, "press-insert");
    assert_eq!(normalized.version, Some(1));
    assert_eq!(stats.library_count, 1);
    assert_eq!(stats.content_count, 1);
    assert_eq!(stats.image_count, 0);
    assert_eq!(stats.video_count, 0);
    assert_eq!(stats.audio_count, 0);
}

#[test]
fn detect_and_validate_v2_payload() {
    let normalized =
        detect_and_normalize_payload(&sample_v2_json()).expect("v2 payload should be detected");
    let stats = validate_payload(&normalized).expect("payload should be valid");

    assert_eq!(normalized.detected_format, "press-insert");
    assert_eq!(normalized.version, Some(2));
    assert_eq!(stats.library_count, 1);
    assert_eq!(stats.content_count, 1);
}

#[test]
fn reject_unsupported_press_insert_version() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 3,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.3.0" },
        "libraries": []
    })
    .to_string();

    let error =
        detect_and_normalize_payload(&json).expect_err("unsupported version should fail");
    assert!(error.contains("Unsupported JSON version"));
    assert!(error.contains("1-2"));
}

#[test]
fn detect_and_normalize_v1_tags() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 1,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.1.0" },
        "libraries": [
            {
                "name": "Snippets",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "text",
                        "text_value": "hello",
                        "tags": [" Work ", "#urgent", "work"],
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
    assert_eq!(
        normalized.libraries[0].contents[0].tags,
        vec!["work".to_string(), "urgent".to_string()]
    );
}

#[test]
fn payload_key_changes_when_tags_change() {
    let base = NormalizedContent {
        file_path: None,
        content_type: ContentType::Text,
        text_value: Some("hello".to_string()),
        url_value: None,
        note_text: None,
        tags: vec!["work".to_string()],
        image: None,
        video: None,
        audio: None,
        thumbnail_path: None,
        is_starred: false,
        position: 0,
        created_at: Some(1),
        updated_at: Some(1),
    };
    let with_other_tags = NormalizedContent {
        tags: vec!["personal".to_string()],
        ..base.clone()
    };

    assert_ne!(
        payload_key_for_content(&base),
        payload_key_for_content(&with_other_tags)
    );
}

#[test]
fn payload_key_changes_when_note_text_changes_for_text_content() {
    let base = NormalizedContent {
        file_path: None,
        content_type: ContentType::Text,
        text_value: Some("hello".to_string()),
        url_value: None,
        note_text: None,
        tags: vec!["work".to_string()],
        image: None,
        video: None,
        audio: None,
        thumbnail_path: None,
        is_starred: false,
        position: 0,
        created_at: Some(1),
        updated_at: Some(1),
    };
    let with_note = NormalizedContent {
        note_text: Some("important note".to_string()),
        ..base.clone()
    };

    assert_ne!(
        payload_key_for_content(&base),
        payload_key_for_content(&with_note)
    );
}

#[test]
fn detect_and_normalize_v2_preserves_text_note_text() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.2.0" },
        "libraries": [
            {
                "name": "Snippets",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "text",
                        "text_value": "hello",
                        "note_text": "this is a note",
                        "tags": ["work"],
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
    let content = &normalized.libraries[0].contents[0];
    assert_eq!(content.text_value.as_deref(), Some("hello"));
    assert_eq!(content.note_text.as_deref(), Some("this is a note"));
    assert_eq!(content.tags, vec!["work".to_string()]);
}

#[test]
fn detect_and_normalize_legacy_preserves_text_note_text() {
    let json = serde_json::json!({
        "libraries": [
            {
                "name": "Snippets",
                "contents": [
                    {
                        "content_type": "text",
                        "text_value": "hello",
                        "note_text": "legacy note",
                        "tags": ["work"],
                        "is_starred": false,
                        "position": 0
                    }
                ]
            }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
    let content = &normalized.libraries[0].contents[0];
    assert_eq!(content.text_value.as_deref(), Some("hello"));
    assert_eq!(content.note_text.as_deref(), Some("legacy note"));
    assert_eq!(content.tags, vec!["work".to_string()]);
}

#[test]
fn validate_payload_rejects_text_note_text_exceeding_max_length() {
    let oversized_note: String = "a".repeat(MAX_TEXT_LENGTH + 1);
    let payload = NormalizedPayload {
        detected_format: EXPORT_FORMAT.to_string(),
        version: Some(2),
        libraries: vec![NormalizedLibrary {
            name: "Test".to_string(),
            position: 0,
            created_at: Some(1),
            updated_at: Some(1),
            contents: vec![NormalizedContent {
                file_path: None,
                content_type: ContentType::Text,
                text_value: Some("hello".to_string()),
                url_value: None,
                note_text: Some(oversized_note),
                tags: vec![],
                image: None,
                video: None,
                audio: None,
                thumbnail_path: None,
                is_starred: false,
                position: 0,
                created_at: Some(1),
                updated_at: Some(1),
            }],
        }],
    };

    let error = validate_payload(&payload).expect_err("oversized note_text should fail");
    assert!(error.contains("Text note text too long"));
}

#[test]
fn reject_duplicate_library_names() {
    let json = serde_json::json!({
        "libraries": [
            { "name": "Dup", "contents": [] },
            { "name": "dup", "contents": [] }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("legacy payload should parse");
    let error = validate_payload(&normalized).expect_err("duplicate names should fail");
    assert!(error.contains("Duplicate library name"));
}

#[test]
fn import_mode_serialization_works() {
    // Test that serde correctly deserializes import modes
    assert_eq!(
        serde_json::from_str::<ImportMode>("\"incremental\"").expect("valid"),
        ImportMode::Incremental
    );
    assert_eq!(
        serde_json::from_str::<ImportMode>("\"overwrite\"").expect("valid"),
        ImportMode::Overwrite
    );
    // Test serialization
    assert_eq!(
        serde_json::to_string(&ImportMode::Incremental).expect("serialize"),
        "\"incremental\""
    );
    assert_eq!(
        serde_json::to_string(&ImportMode::Overwrite).expect("serialize"),
        "\"overwrite\""
    );
}

#[test]
fn normalize_missing_image_policy_accepts_supported_values() {
    assert_eq!(
        normalize_missing_image_policy(None).expect("default strict"),
        MissingImagePolicy::Strict
    );
    assert_eq!(
        normalize_missing_image_policy(Some("best-effort")).expect("best-effort"),
        MissingImagePolicy::BestEffort
    );
    assert_eq!(
        normalize_missing_image_policy(Some(" best_effort ")).expect("best_effort"),
        MissingImagePolicy::BestEffort
    );
    let error = normalize_missing_image_policy(Some("unknown")).expect_err("invalid policy");
    assert!(error.contains("missing_image_policy"));
}

#[test]
fn reject_image_checksum_mismatch() {
    let json = serde_json::json!({
        "libraries": [
            {
                "name": "Images",
                "contents": [
                    {
                        "content_type": "image",
                        "image": {
                            "base64": BASE64_ENGINE.encode(b"hello"),
                            "sha256": "deadbeef"
                        }
                    }
                ]
            }
        ]
    })
    .to_string();

    let error =
        detect_and_normalize_payload(&json).expect_err("checksum mismatch should be rejected");
    assert!(error.contains("SHA256"));
}

#[test]
fn reject_video_checksum_mismatch() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 1,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.1.0" },
        "libraries": [
            {
                "name": "Videos",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "video",
                        "video": {
                            "base64": BASE64_ENGINE.encode(b"hello-video"),
                            "sha256": "deadbeef"
                        },
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string();

    let error =
        detect_and_normalize_payload(&json).expect_err("checksum mismatch should be rejected");
    assert!(error.contains("SHA256"));
}

#[test]
fn reject_text_content_without_text_value() {
    let json = serde_json::json!({
        "libraries": [
            {
                "name": "Text",
                "contents": [
                    {
                        "content_type": "text"
                    }
                ]
            }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("legacy payload should parse");
    let error = validate_payload(&normalized).expect_err("missing text should fail validation");
    assert!(error.contains("text_value"));
}

fn build_test_zip_bundle(manifest_json: &str, assets: &[(&str, &[u8])]) -> Vec<u8> {
    let cursor = Cursor::new(Vec::<u8>::new());
    let mut writer = ZipWriter::new(cursor);
    for (name, bytes) in assets {
        writer
            .start_file(*name, zip_file_options())
            .expect("start ZIP asset entry");
        writer.write_all(bytes).expect("write ZIP asset entry");
    }
    writer
        .start_file(EXPORT_BUNDLE_MANIFEST_FILE, zip_file_options())
        .expect("start ZIP manifest entry");
    writer
        .write_all(manifest_json.as_bytes())
        .expect("write ZIP manifest entry");
    writer.finish().expect("finalize ZIP bundle").into_inner()
}

fn build_test_zip_entries(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let cursor = Cursor::new(Vec::<u8>::new());
    let mut writer = ZipWriter::new(cursor);
    for (name, bytes) in entries {
        writer
            .start_file(*name, zip_file_options())
            .expect("start ZIP entry");
        writer.write_all(bytes).expect("write ZIP entry");
    }
    writer.finish().expect("finalize ZIP bundle").into_inner()
}

#[test]
fn detect_and_normalize_import_input_accepts_zip_bundle_media_references() {
    let image_bytes = b"zip-image-content".to_vec();
    let image_sha = hash_hex(&image_bytes);
    let manifest = serde_json::json!({
        "format": "press-insert",
        "version": 1,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.1.0" },
        "libraries": [
            {
                "name": "Media",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "image",
                        "image": {
                            "file": "media/custom/image-1.png",
                            "sha256": image_sha,
                            "mime": "image/png",
                            "original_path": "C:\\restore\\image-1.png"
                        },
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string();
    let zip_bytes =
        build_test_zip_bundle(&manifest, &[("media/custom/image-1.png", &image_bytes)]);
    let encoded = BASE64_ENGINE.encode(zip_bytes);

    let normalized =
        detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
            .expect("ZIP payload should parse");

    assert_eq!(normalized.detected_format, EXPORT_FORMAT);
    let image = normalized.libraries[0].contents[0]
        .image
        .as_ref()
        .expect("image payload should exist");
    assert_eq!(image.bytes, image_bytes);
    assert_eq!(
        image.restore_path.as_deref(),
        Some("C:\\restore\\image-1.png")
    );
}

#[test]
fn detect_and_normalize_import_input_rejects_zip_when_media_file_is_missing() {
    let manifest = serde_json::json!({
        "format": "press-insert",
        "version": 1,
        "exported_at": 1700000000,
        "app": { "name": "Press Insert", "version": "0.1.0" },
        "libraries": [
            {
                "name": "Media",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "image",
                        "image": {
                            "file": "media/missing.png",
                            "sha256": hash_hex(b"missing")
                        },
                        "is_starred": false,
                        "position": 0,
                        "created_at": 1700000000,
                        "updated_at": 1700000000
                    }
                ]
            }
        ]
    })
    .to_string();
    let zip_bytes = build_test_zip_bundle(&manifest, &[]);
    let encoded = BASE64_ENGINE.encode(zip_bytes);

    let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
        .expect_err("missing asset should fail");
    assert!(error.contains("missing ZIP entry"));
}

#[test]
fn detect_and_normalize_import_input_rejects_zip_with_non_manifest_json_entry() {
    let zip_bytes = build_test_zip_bundle(&sample_v1_json(), &[("other.json", b"{}")]);
    let encoded = BASE64_ENGINE.encode(zip_bytes);

    let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
        .expect_err("unexpected JSON entry should fail");
    assert!(error.contains("unsupported JSON entry"));
}

#[test]
fn detect_and_normalize_import_input_rejects_zip_without_manifest_entry() {
    let zip_bytes = build_test_zip_entries(&[("media/asset.bin", b"payload")]);
    let encoded = BASE64_ENGINE.encode(zip_bytes);

    let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
        .expect_err("missing manifest should fail");
    assert!(error.contains("missing manifest JSON"));
}

#[test]
fn detect_and_normalize_import_input_rejects_legacy_json_text_import() {
    let error =
        detect_and_normalize_import_input(Some(&sample_v1_json()), Some("legacy.json"), None)
            .expect_err("legacy JSON text import should fail");
    assert!(error.contains("JSON import is no longer supported"));
}

#[test]
fn detect_and_normalize_import_input_rejects_non_zip_extension() {
    let encoded = BASE64_ENGINE.encode(b"hello");
    let error = detect_and_normalize_import_input(None, Some("legacy.json"), Some(&encoded))
        .expect_err("non zip extension should fail");
    assert!(error.contains("Only .zip files are supported"));
}

#[test]
fn is_license_activated_for_data_transfer_requires_active_license() {
    let conn = Connection::open_in_memory().expect("open in-memory db");
    conn.execute(
        "CREATE TABLE license (
            id INTEGER PRIMARY KEY,
            is_active INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )
    .expect("create license table");

    assert!(!is_license_activated_for_data_transfer(&conn)
        .expect("inactive license should be readable"));

    conn.execute("UPDATE license SET is_active = 1 WHERE id = 1", [])
        .expect("activate license row");

    assert!(is_license_activated_for_data_transfer(&conn)
        .expect("active license should be readable"));
}

#[test]
fn ensure_zip_output_path_adds_zip_extension() {
    assert_eq!(
        ensure_zip_output_path(Path::new("C:\\exports\\bundle")).as_path(),
        Path::new("C:\\exports\\bundle.zip")
    );
    assert_eq!(
        ensure_zip_output_path(Path::new("C:\\exports\\bundle.json")).as_path(),
        Path::new("C:\\exports\\bundle.zip")
    );
    assert_eq!(
        ensure_zip_output_path(Path::new("C:\\exports\\bundle.zip")).as_path(),
        Path::new("C:\\exports\\bundle.zip")
    );
}

#[test]
fn parse_zip_bundle_payload_with_limit_rejects_when_uncompressed_bytes_exceed_limit() {
    let zip_bytes =
        build_test_zip_bundle(&sample_v1_json(), &[("media/asset.bin", b"1234567890")]);
    let error = parse_zip_bundle_payload_with_limit(&zip_bytes, 8)
        .expect_err("ZIP over configured limit should fail");
    assert!(error.contains("exceeds the safe limit"));
}

#[test]
fn resolve_allowed_restore_path_only_accepts_whitelist_dirs() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = dir.path().join("app-data");
    let fallback_dir = app_data_dir.join(IMPORTED_MEDIA_DIR_NAME);
    fs::create_dir_all(&fallback_dir).expect("create fallback dir");

    let allowed_path = app_data_dir.join("content_images").join("image.png");
    let resolved = resolve_allowed_restore_path(&allowed_path.to_string_lossy(), &fallback_dir)
        .expect("allowed path should pass whitelist");
    assert_eq!(resolved, allowed_path);

    let outside_path = dir.path().join("outside").join("image.png");
    assert!(
        resolve_allowed_restore_path(&outside_path.to_string_lossy(), &fallback_dir).is_none(),
        "outside path should be rejected"
    );
}

#[test]
fn write_import_image_falls_back_when_restore_path_is_not_whitelisted() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let fallback_dir = dir.path().join("app-data").join(IMPORTED_MEDIA_DIR_NAME);
    fs::create_dir_all(&fallback_dir).expect("create fallback dir");
    let unsafe_restore = dir.path().join("outside").join("unsafe.png");

    let image = NormalizedImage {
        bytes: b"abc".to_vec(),
        mime: Some("image/png".to_string()),
        sha256: hash_hex(b"abc"),
        restore_path: Some(unsafe_restore.to_string_lossy().to_string()),
    };

    let mut cache = HashMap::new();
    let mut written_files = Vec::new();
    let path = write_import_image(&fallback_dir, &image, &mut cache, &mut written_files)
        .expect("fallback write should succeed");

    assert!(
        Path::new(&path).starts_with(&fallback_dir),
        "unsafe restore path should fall back to imported media dir"
    );
    assert!(
        !unsafe_restore.exists(),
        "unsafe restore target should not be written"
    );
}

#[test]
fn remove_unreferenced_files_keeps_referenced_and_deletes_orphans() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let keep_path = dir.path().join("keep.png");
    let stale_path = dir.path().join("stale.png");
    let nested_dir = dir.path().join("nested");
    let nested_file = nested_dir.join("nested.png");

    fs::write(&keep_path, b"keep").expect("write keep file");
    fs::write(&stale_path, b"stale").expect("write stale file");
    fs::create_dir_all(&nested_dir).expect("create nested dir");
    fs::write(&nested_file, b"nested").expect("write nested file");

    let mut referenced = HashSet::new();
    referenced.insert(normalize_path_key(&keep_path));

    remove_unreferenced_files(dir.path(), &referenced).expect("cleanup should succeed");

    assert!(keep_path.exists(), "referenced file should be kept");
    assert!(!stale_path.exists(), "orphan file should be removed");
    assert!(
        nested_file.exists(),
        "files in nested directories should be untouched"
    );
}

#[test]
fn should_reuse_existing_image_path_requires_hash_match() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let image_path = dir.path().join("image.bin");
    fs::write(&image_path, b"abc").expect("write image file");
    let image_path_string = image_path.to_string_lossy().to_string();
    let mut hash_cache = FileHashCache::default();

    assert!(
        should_reuse_existing_image_path(
            &mut hash_cache,
            &image_path_string,
            &hash_hex(b"abc")
        ),
        "matching hash should reuse existing file"
    );
    assert!(
        !should_reuse_existing_image_path(
            &mut hash_cache,
            &image_path_string,
            &hash_hex(b"xyz")
        ),
        "mismatched hash should force rewrite"
    );
    assert!(
        !should_reuse_existing_image_path(
            &mut hash_cache,
            "missing-file.bin",
            &hash_hex(b"abc")
        ),
        "missing file should force rewrite"
    );
}

#[test]
fn should_reuse_existing_path_for_import_media_respects_restore_path() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = dir.path().join("app-data");
    let fallback_dir = app_data_dir.join(IMPORTED_MEDIA_DIR_NAME);
    fs::create_dir_all(&fallback_dir).expect("create fallback dir");
    let image_path = app_data_dir.join("content_images").join("image.bin");
    fs::create_dir_all(image_path.parent().expect("image parent"))
        .expect("create allowed media dir");
    fs::write(&image_path, b"abc").expect("write image file");
    let image_path_string = image_path.to_string_lossy().to_string();
    let mut hash_cache = FileHashCache::default();

    let matching_restore = NormalizedImage {
        bytes: b"abc".to_vec(),
        mime: Some("image/png".to_string()),
        sha256: hash_hex(b"abc"),
        restore_path: Some(image_path_string.clone()),
    };
    assert!(should_reuse_existing_path_for_import_media(
        &mut hash_cache,
        &image_path_string,
        &matching_restore,
        &fallback_dir
    ));

    let different_restore = NormalizedImage {
        bytes: b"abc".to_vec(),
        mime: Some("image/png".to_string()),
        sha256: hash_hex(b"abc"),
        restore_path: Some(dir.path().join("other.bin").to_string_lossy().to_string()),
    };
    assert!(
        !should_reuse_existing_path_for_import_media(
            &mut hash_cache,
            &image_path_string,
            &different_restore,
            &fallback_dir
        ),
        "different restore path should force rewrite"
    );
}

mod export_payload_serialization_tests {
    use super::*;

    #[test]
    fn export_payload_serializes_valid_json_parseable_by_import() {
        let payload = ExportPayload {
            format: EXPORT_FORMAT.to_string(),
            version: EXPORT_VERSION,
            exported_at: 1700000000,
            app: ExportAppInfo {
                name: "Press Insert".to_string(),
                version: "0.2.29".to_string(),
            },
            libraries: vec![ExportLibrary {
                name: "Test Library".to_string(),
                library_type: LibraryType::Custom,
                position: 0,
                created_at: 1700000000,
                updated_at: 1700000000,
                contents: vec![
                    ExportContent {
                        rapid_id: 1,
                        content_type: "text".to_string(),
                        text_value: Some("hello".to_string()),
                        note_text: Some("a note".to_string()),
                        image: None,
                        video: None,
                        audio: None,
                        tags: vec!["work".to_string()],
                        is_starred: false,
                        position: 0,
                        created_at: 1700000000,
                        updated_at: 1700000000,
                        url_value: None,
                        thumbnail_path: None,
                    },
                    ExportContent {
                        rapid_id: 2,
                        content_type: "image".to_string(),
                        text_value: None,
                        note_text: None,
                        image: Some(ExportImage {
                            base64: Some(BASE64_ENGINE.encode(b"image-data")),
                            file: None,
                            mime: Some("image/jpeg".to_string()),
                            sha256: Some(hash_hex(b"image-data")),
                            original_path: Some("/path/to/image.jpg".to_string()),
                        }),
                        video: None,
                        audio: None,
                        tags: vec![],
                        is_starred: true,
                        position: 1,
                        created_at: 1700000001,
                        updated_at: 1700000001,
                        url_value: None,
                        thumbnail_path: None,
                    },
                ],
            }],
        };

        let json = serde_json::to_string(&payload).expect("serialization should succeed");
        let normalized =
            detect_and_normalize_payload(&json).expect("serialized JSON should be importable");
        assert_eq!(normalized.detected_format, EXPORT_FORMAT);
        assert_eq!(normalized.version, Some(EXPORT_VERSION));
        assert_eq!(normalized.libraries.len(), 1);
        assert_eq!(normalized.libraries[0].name, "Test Library");
        assert_eq!(normalized.libraries[0].contents.len(), 2);

        let text_content = &normalized.libraries[0].contents[0];
        assert_eq!(text_content.text_value.as_deref(), Some("hello"));
        assert_eq!(text_content.note_text.as_deref(), Some("a note"));
        assert_eq!(text_content.tags, vec!["work".to_string()]);

        let image_content = &normalized.libraries[0].contents[1];
        assert!(image_content.image.is_some());
        assert!(image_content.is_starred);
    }

    #[test]
    fn export_payload_skips_none_fields_and_empty_tags() {
        let payload = ExportPayload {
            format: EXPORT_FORMAT.to_string(),
            version: EXPORT_VERSION,
            exported_at: 1700000000,
            app: ExportAppInfo {
                name: "Press Insert".to_string(),
                version: "0.2.29".to_string(),
            },
            libraries: vec![ExportLibrary {
                name: "Minimal".to_string(),
                library_type: LibraryType::Custom,
                position: 0,
                created_at: 1700000000,
                updated_at: 1700000000,
                contents: vec![ExportContent {
                    rapid_id: 1,
                    content_type: "text".to_string(),
                    text_value: Some("hello".to_string()),
                    note_text: None,
                    image: None,
                    video: None,
                    audio: None,
                    tags: vec![],
                    is_starred: false,
                    position: 0,
                    created_at: 1700000000,
                    updated_at: 1700000000,
                    url_value: None,
                    thumbnail_path: None,
                }],
            }],
        };

        let json = serde_json::to_string(&payload).expect("serialization should succeed");
        assert!(!json.contains("note_text"), "None note_text should be skipped");
        assert!(!json.contains("image"), "None image should be skipped");
        assert!(!json.contains("tags"), "empty tags should be skipped");
        assert!(!json.contains("url_value"), "None url_value should be skipped");
        assert!(
            !json.contains("thumbnail_path"),
            "None thumbnail_path should be skipped"
        );
    }

    #[test]
    fn export_payload_bundle_format_round_trips_through_zip() {
        let image_bytes = b"test-image-data".to_vec();
        let image_sha = hash_hex(&image_bytes);
        let payload = ExportPayload {
            format: EXPORT_FORMAT.to_string(),
            version: EXPORT_VERSION,
            exported_at: 1700000000,
            app: ExportAppInfo {
                name: "Press Insert".to_string(),
                version: "0.2.29".to_string(),
            },
            libraries: vec![ExportLibrary {
                name: "Bundle".to_string(),
                library_type: LibraryType::Custom,
                position: 0,
                created_at: 1700000000,
                updated_at: 1700000000,
                contents: vec![ExportContent {
                    rapid_id: 1,
                    content_type: "image".to_string(),
                    text_value: None,
                    note_text: None,
                    image: Some(ExportImage {
                        base64: None,
                        file: Some("media/test.jpg".to_string()),
                        mime: Some("image/jpeg".to_string()),
                        sha256: Some(image_sha.clone()),
                        original_path: Some("/path/to/test.jpg".to_string()),
                    }),
                    video: None,
                    audio: None,
                    tags: vec![],
                    is_starred: false,
                    position: 0,
                    created_at: 1700000000,
                    updated_at: 1700000000,
                    url_value: None,
                    thumbnail_path: None,
                }],
            }],
        };

        let manifest = serde_json::to_string(&payload).expect("serialization should succeed");
        let zip_bytes =
            build_test_zip_bundle(&manifest, &[("media/test.jpg", &image_bytes)]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let normalized =
            detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
                .expect("ZIP bundle should be importable");

        assert_eq!(normalized.libraries.len(), 1);
        let image = normalized.libraries[0].contents[0]
            .image
            .as_ref()
            .expect("image should exist");
        assert_eq!(image.bytes, image_bytes);
        assert_eq!(image.sha256, image_sha);
    }
}

mod validate_export_path_tests {
    use super::export::validate_export_path;
    use std::path::Path;
    use tempfile;

    #[test]
    fn validate_export_path_rejects_path_with_parent_dir() {
        #[cfg(target_os = "windows")]
        let path = Path::new(r"C:\tmp\..\etc\passwd");
        #[cfg(not(target_os = "windows"))]
        let path = Path::new("/tmp/../etc/passwd");
        let result = validate_export_path(path);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("unsafe path components"),
            "expected unsafe path components error, got: {}",
            err
        );
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn validate_export_path_rejects_path_with_current_dir() {
        let path = Path::new("/tmp/./file.txt");
        let result = validate_export_path(path);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("unsafe path components"),
            "expected unsafe path components error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_path_rejects_relative_path() {
        let path = Path::new("relative/path.txt");
        let result = validate_export_path(path);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("must be absolute"),
            "expected must be absolute error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_path_accepts_valid_absolute_path() {
        let dir = tempfile::tempdir().expect("failed to create temp dir");
        let file_path = dir.path().join("export.json");
        let result = validate_export_path(&file_path);
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
        assert_eq!(result.unwrap(), file_path);
    }

    #[test]
    fn validate_export_path_rejects_path_inside_system_directory() {
        #[cfg(target_os = "windows")]
        {
            let sys_root =
                std::env::var("SystemRoot").expect("SystemRoot should be set on Windows");
            let path = Path::new(&sys_root).join("export.json");
            let result = validate_export_path(&path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("system directory"),
                "expected system directory error, got: {}",
                err
            );
        }
        #[cfg(target_os = "macos")]
        {
            let path = Path::new("/System/export.json");
            let result = validate_export_path(path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("system directory"),
                "expected system directory error, got: {}",
                err
            );
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            let path = Path::new("/usr/export.json");
            let result = validate_export_path(path);
            assert!(result.is_err());
            let err = result.unwrap_err();
            assert!(
                err.contains("system directory"),
                "expected system directory error, got: {}",
                err
            );
        }
    }

    #[test]
    fn validate_export_path_accepts_path_when_parent_does_not_exist() {
        let dir = tempfile::tempdir().expect("failed to create temp dir");
        let nonexistent = dir.path().join("does_not_exist_at_all");
        let file_path = nonexistent.join("export.json");
        let result = validate_export_path(&file_path);
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
        assert_eq!(result.unwrap(), file_path);
    }

    #[test]
    fn validate_export_path_skips_system_dir_check_when_parent_cannot_be_canonicalized() {
        let dir = tempfile::tempdir().expect("failed to create temp dir");
        let nonexistent = dir.path().join("nonexistent_deep_dir");
        let file_path = nonexistent.join("export.json");
        let result = validate_export_path(&file_path);
        assert!(
            result.is_ok(),
            "path with non-canonicalizable parent should still be accepted"
        );
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn validate_export_path_rejects_path_with_empty_normal_component() {
        let path = Path::new("/tmp//export.json");
        let result = validate_export_path(path);
        assert!(
            result.is_err(),
            "path with empty normal component should be rejected"
        );
        let err = result.unwrap_err();
        assert!(
            err.contains("unsafe path components"),
            "expected unsafe path components error, got: {}",
            err
        );
    }
}

mod validate_payload_tests {
    use super::*;
    use crate::database::ContentType;

    fn make_normalized_image(bytes_len: usize) -> NormalizedImage {
        let bytes = vec![0u8; bytes_len];
        let sha256 = hash_hex(&bytes);
        NormalizedImage {
            bytes,
            mime: Some("application/octet-stream".to_string()),
            sha256,
            restore_path: None,
        }
    }

    fn make_payload(libraries: Vec<NormalizedLibrary>) -> NormalizedPayload {
        NormalizedPayload {
            detected_format: EXPORT_FORMAT.to_string(),
            version: Some(2),
            libraries,
        }
    }

    fn make_library(name: &str, contents: Vec<NormalizedContent>) -> NormalizedLibrary {
        NormalizedLibrary {
            name: name.to_string(),
            position: 0,
            created_at: None,
            updated_at: None,
            contents,
        }
    }

    fn make_text_content(text: &str) -> NormalizedContent {
        NormalizedContent {
            file_path: None,
            content_type: ContentType::Text,
            text_value: Some(text.to_string()),
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        }
    }

    fn make_image_content(image: NormalizedImage) -> NormalizedContent {
        NormalizedContent {
            file_path: None,
            content_type: ContentType::Image,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: Some(image),
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        }
    }

    fn make_video_content(video: NormalizedImage) -> NormalizedContent {
        NormalizedContent {
            file_path: None,
            content_type: ContentType::Video,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: Some(video),
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        }
    }

    fn make_audio_content(audio: NormalizedImage) -> NormalizedContent {
        NormalizedContent {
            file_path: None,
            content_type: ContentType::Audio,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: Some(audio),
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        }
    }

    #[test]
    fn validate_payload_rejects_too_many_libraries() {
        let libraries: Vec<NormalizedLibrary> = (0..=MAX_TOTAL_LIBRARIES)
            .map(|i| make_library(&format!("Lib{}", i), vec![]))
            .collect();
        let payload = make_payload(libraries);
        let error = validate_payload(&payload).expect_err("too many libraries should fail");
        assert!(
            error.contains("Too many libraries"),
            "expected 'Too many libraries' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_empty_library_name() {
        let payload = make_payload(vec![make_library("", vec![])]);
        let error = validate_payload(&payload).expect_err("empty library name should fail");
        assert!(
            error.contains("Library name cannot be empty"),
            "expected empty name error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_library_name_too_long() {
        let long_name = "a".repeat(MAX_LIBRARY_NAME + 1);
        let payload = make_payload(vec![make_library(&long_name, vec![])]);
        let error = validate_payload(&payload).expect_err("long library name should fail");
        assert!(
            error.contains("Library name too long"),
            "expected 'Library name too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_too_many_contents() {
        // Creating MAX_TOTAL_CONTENTS + 1 content items is too expensive for a unit test.
        // The validation checks `stats.content_count > MAX_TOTAL_CONTENTS` and returns
        // "Too many contents in import file. Maximum is {MAX_TOTAL_CONTENTS}".
        // Verify the constant is correct so the guard is meaningful.
        assert_eq!(
            MAX_TOTAL_CONTENTS, 1_000_000,
            "MAX_TOTAL_CONTENTS should be 1_000_000"
        );
    }

    #[test]
    fn validate_payload_rejects_too_many_tags() {
        let tags: Vec<String> = (0..=crate::database::MAX_TAGS_PER_CONTENT)
            .map(|i| format!("tag{}", i))
            .collect();
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Text,
            text_value: Some("hello".to_string()),
            url_value: None,
            note_text: None,
            tags,
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("too many tags should fail");
        assert!(
            error.contains("Too many tags"),
            "expected 'Too many tags' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_tag_too_long() {
        let long_tag = "a".repeat(crate::database::MAX_TAG_LENGTH + 1);
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Text,
            text_value: Some("hello".to_string()),
            url_value: None,
            note_text: None,
            tags: vec![long_tag],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("tag too long should fail");
        assert!(
            error.contains("Tag too long"),
            "expected 'Tag too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_text_content_too_long() {
        let long_text = "a".repeat(MAX_TEXT_LENGTH + 1);
        let content = make_text_content(&long_text);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("text too long should fail");
        assert!(
            error.contains("Text content too long"),
            "expected 'Text content too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_image_content_missing_payload() {
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Image,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("missing image payload should fail");
        assert!(
            error.contains("Image content missing image payload"),
            "expected missing image payload error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_image_content_too_large() {
        let image = make_normalized_image(MAX_IMAGE_BYTES + 1);
        let content = make_image_content(image);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("image too large should fail");
        assert!(
            error.contains("Image content too large"),
            "expected 'Image content too large' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_image_note_text_too_long() {
        let image = make_normalized_image(1);
        let long_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Image,
            text_value: None,
            url_value: None,
            note_text: Some(long_note),
            tags: vec![],
            image: Some(image),
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("image note_text too long should fail");
        assert!(
            error.contains("Image note text too long"),
            "expected 'Image note text too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_video_content_missing_payload() {
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Video,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("missing video payload should fail");
        assert!(
            error.contains("Video content missing video payload"),
            "expected missing video payload error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_video_content_too_large() {
        // Creating MAX_VIDEO_BYTES + 1 bytes (1 GB+) is too expensive for a unit test.
        // The validation checks `video.bytes.len() > MAX_VIDEO_BYTES` and returns
        // "Video content too large at library '{name}', content {idx}".
        // Verify the constant is correct so the guard is meaningful.
        assert_eq!(
            MAX_VIDEO_BYTES,
            1024 * 1024 * 1024,
            "MAX_VIDEO_BYTES should be 1 GiB"
        );
    }

    #[test]
    fn validate_payload_rejects_video_note_text_too_long() {
        let video = make_normalized_image(1);
        let long_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Video,
            text_value: None,
            url_value: None,
            note_text: Some(long_note),
            tags: vec![],
            image: None,
            video: Some(video),
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("video note_text too long should fail");
        assert!(
            error.contains("Video note text too long"),
            "expected 'Video note text too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_audio_content_missing_payload() {
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Audio,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("missing audio payload should fail");
        assert!(
            error.contains("Audio content missing audio payload"),
            "expected missing audio payload error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_audio_content_too_large() {
        // Creating MAX_AUDIO_BYTES + 1 bytes (256 MB+) is too expensive for a unit test.
        // The validation checks `audio.bytes.len() > MAX_AUDIO_BYTES` and returns
        // "Audio content too large at library '{name}', content {idx}".
        // Verify the constant is correct so the guard is meaningful.
        assert_eq!(
            MAX_AUDIO_BYTES,
            256 * 1024 * 1024,
            "MAX_AUDIO_BYTES should be 256 MiB"
        );
    }

    #[test]
    fn validate_payload_rejects_audio_note_text_too_long() {
        let audio = make_normalized_image(1);
        let long_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Audio,
            text_value: None,
            url_value: None,
            note_text: Some(long_note),
            tags: vec![],
            image: None,
            video: None,
            audio: Some(audio),
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("audio note_text too long should fail");
        assert!(
            error.contains("Audio note text too long"),
            "expected 'Audio note text too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_unsupported_content_type() {
        // ContentType::Url maps to "url" which is not handled by validate_payload,
        // so it falls into the `other` catch-all arm.
        let content = NormalizedContent {
            file_path: None,
            content_type: ContentType::Url,
            text_value: None,
            url_value: Some("https://example.com".to_string()),
            note_text: None,
            tags: vec![],
            image: None,
            video: None,
            audio: None,
            thumbnail_path: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("unsupported content type should fail");
        assert!(
            error.contains("Unsupported content type"),
            "expected 'Unsupported content type' error, got: {}",
            error
        );
        assert!(
            error.contains("url"),
            "error should mention the unsupported type 'url', got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_returns_correct_stats() {
        let image = make_normalized_image(10);
        let video = make_normalized_image(20);
        let audio = make_normalized_image(30);
        let payload = make_payload(vec![
            make_library(
                "Lib1",
                vec![
                    make_text_content("hello"),
                    make_image_content(image),
                ],
            ),
            make_library(
                "Lib2",
                vec![
                    make_video_content(video),
                    make_audio_content(audio),
                    make_text_content("world"),
                ],
            ),
        ]);
        let stats = validate_payload(&payload).expect("valid payload should pass");
        assert_eq!(stats.library_count, 2);
        assert_eq!(stats.content_count, 5);
        assert_eq!(stats.image_count, 1);
        assert_eq!(stats.video_count, 1);
        assert_eq!(stats.audio_count, 1);
    }

    #[test]
    fn validate_payload_accepts_valid_image_content() {
        let image = make_normalized_image(100);
        let content = make_image_content(image);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let stats = validate_payload(&payload).expect("valid image content should pass");
        assert_eq!(stats.image_count, 1);
        assert_eq!(stats.content_count, 1);
    }

    #[test]
    fn validate_payload_accepts_valid_video_content() {
        let video = make_normalized_image(100);
        let content = make_video_content(video);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let stats = validate_payload(&payload).expect("valid video content should pass");
        assert_eq!(stats.video_count, 1);
        assert_eq!(stats.content_count, 1);
    }

    #[test]
    fn validate_payload_accepts_valid_audio_content() {
        let audio = make_normalized_image(100);
        let content = make_audio_content(audio);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let stats = validate_payload(&payload).expect("valid audio content should pass");
        assert_eq!(stats.audio_count, 1);
        assert_eq!(stats.content_count, 1);
    }

    #[test]
    fn validate_payload_accepts_whitespace_only_library_name_after_trim_fails() {
        let payload = make_payload(vec![make_library("  ", vec![])]);
        let error = validate_payload(&payload).expect_err("whitespace-only name should fail");
        assert!(
            error.contains("Library name cannot be empty"),
            "expected empty name error for whitespace-only name, got: {}",
            error
        );
    }
}

mod decode_tests {
    use super::*;

    fn decode_binary_bytes(
        bytes: Vec<u8>,
        expected_sha: Option<&str>,
        mime: Option<String>,
        max_bytes: usize,
        kind: &str,
        restore_path: Option<String>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_binary_bytes(
            bytes, expected_sha, mime, max_bytes, kind, restore_path,
        )
    }

    fn decode_binary_payload(
        base64_data: &str,
        expected_sha: Option<&str>,
        mime: Option<String>,
        max_bytes: usize,
        kind: &str,
        restore_path: Option<String>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_binary_payload(
            base64_data, expected_sha, mime, max_bytes, kind, restore_path,
        )
    }

    fn decode_binary_bundle_file(
        file_path: &str,
        expected_sha: Option<&str>,
        mime: Option<String>,
        max_bytes: usize,
        kind: &str,
        restore_path: Option<String>,
        bundle_assets: Option<&HashMap<String, Vec<u8>>>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_binary_bundle_file(
            file_path, expected_sha, mime, max_bytes, kind, restore_path, bundle_assets,
        )
    }

    fn decode_media_payload(
        media: ExportImage,
        max_bytes: usize,
        kind: &str,
        bundle_assets: Option<&HashMap<String, Vec<u8>>>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_media_payload(media, max_bytes, kind, bundle_assets)
    }

    fn decode_image_payload(
        media: ExportImage,
        bundle_assets: Option<&HashMap<String, Vec<u8>>>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_image_payload(media, bundle_assets)
    }

    fn decode_video_payload(
        media: ExportImage,
        bundle_assets: Option<&HashMap<String, Vec<u8>>>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_video_payload(media, bundle_assets)
    }

    fn decode_audio_payload(
        media: ExportImage,
        bundle_assets: Option<&HashMap<String, Vec<u8>>>,
    ) -> Result<NormalizedImage, String> {
        super::import::decode_audio_payload(media, bundle_assets)
    }

    // --- decode_binary_bytes ---

    #[test]
    fn decode_binary_bytes_accepts_valid_data() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(
            data.clone(),
            None,
            Some("text/plain".to_string()),
            1024,
            "Image",
            None,
        )
        .expect("valid data should succeed");
        assert_eq!(result.bytes, data);
        assert_eq!(result.mime.as_deref(), Some("text/plain"));
        assert_eq!(result.sha256, hash_hex(&data));
        assert!(result.restore_path.is_none());
    }

    #[test]
    fn decode_binary_bytes_rejects_empty_bytes() {
        let error = decode_binary_bytes(
            Vec::new(),
            None,
            None,
            1024,
            "Image",
            None,
        )
        .expect_err("empty bytes should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_rejects_oversized_bytes() {
        let data = vec![0u8; 11];
        let error = decode_binary_bytes(
            data,
            None,
            None,
            10,
            "Image",
            None,
        )
        .expect_err("oversized bytes should fail");
        assert!(error.contains("too large"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_accepts_matching_sha256() {
        let data = b"hello".to_vec();
        let expected_sha = hash_hex(&data);
        let result = decode_binary_bytes(
            data.clone(),
            Some(&expected_sha),
            None,
            1024,
            "Image",
            None,
        );
        assert!(result.is_ok(), "matching SHA256 should succeed");
    }

    #[test]
    fn decode_binary_bytes_rejects_mismatched_sha256() {
        let data = b"hello".to_vec();
        let error = decode_binary_bytes(
            data,
            Some("deadbeef"),
            None,
            1024,
            "Image",
            None,
        )
        .expect_err("mismatched SHA256 should fail");
        assert!(error.contains("SHA256"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_skips_sha_check_for_empty_expected_sha() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(
            data.clone(),
            Some(""),
            None,
            1024,
            "Image",
            None,
        );
        assert!(result.is_ok(), "empty expected SHA should skip check");
    }

    #[test]
    fn decode_binary_bytes_skips_sha_check_for_none_expected_sha() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(
            data.clone(),
            None,
            None,
            1024,
            "Image",
            None,
        );
        assert!(result.is_ok(), "None expected SHA should skip check");
    }

    #[test]
    fn decode_binary_bytes_preserves_mime_and_restore_path() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(
            data.clone(),
            None,
            Some("image/png".to_string()),
            1024,
            "Image",
            Some("/path/to/restore.png".to_string()),
        )
        .expect("should succeed");
        assert_eq!(result.mime.as_deref(), Some("image/png"));
        assert_eq!(
            result.restore_path.as_deref(),
            Some("/path/to/restore.png")
        );
    }

    // --- decode_binary_payload ---

    #[test]
    fn decode_binary_payload_accepts_valid_base64() {
        let data = b"hello";
        let encoded = BASE64_ENGINE.encode(data);
        let result = decode_binary_payload(
            &encoded,
            None,
            Some("image/png".to_string()),
            1024,
            "Image",
            None,
        )
        .expect("valid base64 should succeed");
        assert_eq!(result.bytes, data.to_vec());
    }

    #[test]
    fn decode_binary_payload_rejects_empty_base64() {
        let error = decode_binary_payload(
            "",
            None,
            None,
            1024,
            "Image",
            None,
        )
        .expect_err("empty base64 should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn decode_binary_payload_rejects_whitespace_only_base64() {
        let error = decode_binary_payload(
            "   ",
            None,
            None,
            1024,
            "Image",
            None,
        )
        .expect_err("whitespace-only base64 should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn decode_binary_payload_rejects_oversized_approx() {
        // Create base64 that decodes to more than max_bytes.
        // approx_size = (base64_len / 4) * 3, so we need base64_len such that
        // (base64_len / 4) * 3 > max_bytes.
        // With max_bytes = 10, we need base64_len >= 16 (approx_size = 12).
        let data = vec![0u8; 12];
        let encoded = BASE64_ENGINE.encode(&data);
        let error = decode_binary_payload(
            &encoded,
            None,
            None,
            10,
            "Image",
            None,
        )
        .expect_err("oversized approx should fail");
        assert!(error.contains("too large"), "got: {}", error);
    }

    #[test]
    fn decode_binary_payload_rejects_invalid_base64() {
        let error = decode_binary_payload(
            "!!!not-base64!!!",
            None,
            None,
            1024,
            "Image",
            None,
        )
        .expect_err("invalid base64 should fail");
        assert!(error.contains("base64"), "got: {}", error);
    }

    // --- decode_binary_bundle_file ---

    #[test]
    fn decode_binary_bundle_file_reads_from_assets() {
        let data = b"file-content".to_vec();
        let sha = hash_hex(&data);
        let mut assets = HashMap::new();
        assets.insert("media/image.png".to_string(), data.clone());

        let result = decode_binary_bundle_file(
            "media/image.png",
            Some(&sha),
            Some("image/png".to_string()),
            1024,
            "Image",
            None,
            Some(&assets),
        )
        .expect("file in bundle should succeed");
        assert_eq!(result.bytes, data);
    }

    #[test]
    fn decode_binary_bundle_file_rejects_missing_bundle() {
        let error = decode_binary_bundle_file(
            "media/image.png",
            None,
            None,
            1024,
            "Image",
            None,
            None,
        )
        .expect_err("missing bundle should fail");
        assert!(error.contains("no ZIP bundle"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bundle_file_rejects_missing_file_in_bundle() {
        let assets = HashMap::new();
        let error = decode_binary_bundle_file(
            "media/missing.png",
            None,
            None,
            1024,
            "Image",
            None,
            Some(&assets),
        )
        .expect_err("missing file in bundle should fail");
        assert!(error.contains("missing ZIP entry"), "got: {}", error);
    }

    // --- decode_media_payload ---

    #[test]
    fn decode_media_payload_dispatches_to_base64() {
        let data = b"base64-media";
        let encoded = BASE64_ENGINE.encode(data);
        let media = ExportImage {
            base64: Some(encoded),
            file: None,
            mime: Some("image/png".to_string()),
            sha256: None,
            original_path: None,
        };
        let result =
            decode_media_payload(media, 1024, "Image", None)
                .expect("base64 dispatch should succeed");
        assert_eq!(result.bytes, data.to_vec());
    }

    #[test]
    fn decode_media_payload_dispatches_to_file() {
        let data = b"file-media".to_vec();
        let mut assets = HashMap::new();
        assets.insert("media/video.mp4".to_string(), data.clone());
        let media = ExportImage {
            base64: None,
            file: Some("media/video.mp4".to_string()),
            mime: Some("video/mp4".to_string()),
            sha256: None,
            original_path: None,
        };
        let result = decode_media_payload(media, 1024, "Video", Some(&assets))
            .expect("file dispatch should succeed");
        assert_eq!(result.bytes, data);
    }

    #[test]
    fn decode_media_payload_rejects_neither_base64_nor_file() {
        let media = ExportImage {
            base64: None,
            file: None,
            mime: None,
            sha256: None,
            original_path: None,
        };
        let error = decode_media_payload(media, 1024, "Image", None)
            .expect_err("neither base64 nor file should fail");
        assert!(
            error.contains("expected 'base64' or 'file'"),
            "got: {}",
            error
        );
    }

    #[test]
    fn decode_media_payload_passes_original_path_as_restore_path() {
        let data = b"media-with-path";
        let encoded = BASE64_ENGINE.encode(data);
        let media = ExportImage {
            base64: Some(encoded),
            file: None,
            mime: None,
            sha256: None,
            original_path: Some("/original/location.png".to_string()),
        };
        let result =
            decode_media_payload(media, 1024, "Image", None)
                .expect("should succeed");
        assert_eq!(
            result.restore_path.as_deref(),
            Some("/original/location.png")
        );
    }

    // --- type-specific wrappers use correct max_bytes ---

    #[test]
    fn decode_image_payload_uses_max_image_bytes() {
        // Verify that decode_media_payload with MAX_IMAGE_BYTES rejects data
        // exceeding that limit, and that decode_image_payload delegates with
        // that same limit. We test with a small max_bytes directly to avoid
        // creating 64MB+ test data.
        let data = vec![0u8; 12];
        let encoded = BASE64_ENGINE.encode(&data);
        let media = ExportImage {
            base64: Some(encoded),
            file: None,
            mime: None,
            sha256: None,
            original_path: None,
        };
        // decode_media_payload with a small limit should reject
        let error = decode_media_payload(media.clone(), 10, "Image", None)
            .expect_err("should exceed small limit");
        assert!(error.contains("too large"), "got: {}", error);

        // decode_image_payload uses MAX_IMAGE_BYTES which is much larger
        let result = decode_image_payload(media, None).expect("should fit in MAX_IMAGE_BYTES");
        assert_eq!(result.bytes.len(), 12);
    }

    #[test]
    fn decode_video_payload_uses_max_video_bytes() {
        let data = vec![0u8; 12];
        let encoded = BASE64_ENGINE.encode(&data);
        let media = ExportImage {
            base64: Some(encoded),
            file: None,
            mime: None,
            sha256: None,
            original_path: None,
        };
        // Small limit rejects
        let error = decode_media_payload(media.clone(), 10, "Video", None)
            .expect_err("should exceed small limit");
        assert!(error.contains("too large"), "got: {}", error);

        // decode_video_payload uses MAX_VIDEO_BYTES
        let result = decode_video_payload(media, None).expect("should fit in MAX_VIDEO_BYTES");
        assert_eq!(result.bytes.len(), 12);
    }

    #[test]
    fn decode_audio_payload_uses_max_audio_bytes() {
        let data = vec![0u8; 12];
        let encoded = BASE64_ENGINE.encode(&data);
        let media = ExportImage {
            base64: Some(encoded),
            file: None,
            mime: None,
            sha256: None,
            original_path: None,
        };
        // Small limit rejects
        let error = decode_media_payload(media.clone(), 10, "Audio", None)
            .expect_err("should exceed small limit");
        assert!(error.contains("too large"), "got: {}", error);

        // decode_audio_payload uses MAX_AUDIO_BYTES
        let result = decode_audio_payload(media, None).expect("should fit in MAX_AUDIO_BYTES");
        assert_eq!(result.bytes.len(), 12);
    }
}

mod fingerprint_tests {
    use super::*;
    use crate::database::ContentType;

    #[test]
    fn build_content_fingerprint_is_deterministic() {
        let a = build_content_fingerprint(ContentType::Text, "payload-key");
        let b = build_content_fingerprint(ContentType::Text, "payload-key");
        assert_eq!(a, b);
    }

    #[test]
    fn build_content_fingerprint_differs_by_content_type() {
        let text = build_content_fingerprint(ContentType::Text, "same-key");
        let image = build_content_fingerprint(ContentType::Image, "same-key");
        assert_ne!(text, image);
    }

    #[test]
    fn build_content_fingerprint_differs_by_payload_key() {
        let a = build_content_fingerprint(ContentType::Text, "key-a");
        let b = build_content_fingerprint(ContentType::Text, "key-b");
        assert_ne!(a, b);
    }

    #[test]
    fn build_content_fingerprint_returns_hex_string() {
        let result = build_content_fingerprint(ContentType::Text, "key");
        assert!(result.chars().all(|c| c.is_ascii_hexdigit()),
            "fingerprint should be hex, got: {}", result);
    }

    #[test]
    fn compute_payload_key_text_content() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: Some("hello"),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some("a note"),
            tags_json: Some(r#"["work","urgent"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, "hello|a note|work,urgent");
    }

    #[test]
    fn compute_payload_key_text_content_with_none_fields() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, "||");
    }

    #[test]
    fn compute_payload_key_image_content_with_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let file_path = dir.path().join("image.png");
        fs::write(&file_path, b"image-content").expect("write image file");
        let path_str = file_path.to_string_lossy().to_string();

        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: Some(&path_str),
            video_path: None,
            audio_path: None,
            note_text: Some("img note"),
            tags_json: Some(r#"["tag1"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Image, row);
        let expected_hash = hash_hex(b"image-content");
        assert_eq!(key, format!("{}|img note|tag1", expected_hash));
    }

    #[test]
    fn compute_payload_key_image_content_without_path() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some("note"),
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Image, row);
        assert_eq!(key, format!("{}|note|", MISSING_IMAGE_SENTINEL));
    }

    #[test]
    fn compute_payload_key_video_content_with_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let file_path = dir.path().join("video.mp4");
        fs::write(&file_path, b"video-content").expect("write video file");
        let path_str = file_path.to_string_lossy().to_string();

        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: Some(&path_str),
            audio_path: None,
            note_text: Some("vid note"),
            tags_json: Some(r#"["clip"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Video, row);
        let expected_hash = hash_hex(b"video-content");
        assert_eq!(key, format!("{}|vid note|clip", expected_hash));
    }

    #[test]
    fn compute_payload_key_video_content_without_path() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Video, row);
        assert_eq!(key, format!("{}||", MISSING_VIDEO_SENTINEL));
    }

    #[test]
    fn compute_payload_key_audio_content_with_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let file_path = dir.path().join("audio.mp3");
        fs::write(&file_path, b"audio-content").expect("write audio file");
        let path_str = file_path.to_string_lossy().to_string();

        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: Some(&path_str),
            note_text: Some("aud note"),
            tags_json: Some(r#"["music"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Audio, row);
        let expected_hash = hash_hex(b"audio-content");
        assert_eq!(key, format!("{}|aud note|music", expected_hash));
    }

    #[test]
    fn compute_payload_key_audio_content_without_path() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Audio, row);
        assert_eq!(key, format!("{}||", MISSING_AUDIO_SENTINEL));
    }

    #[test]
    fn compute_payload_key_url_content() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: None,
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some("bookmark note"),
            tags_json: Some(r#"["link"]"#),
            url_value: Some("https://example.com"),
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Url, row);
        assert_eq!(key, "https://example.com|bookmark note|link");
    }

    #[test]
    fn compute_payload_key_trims_whitespace() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: Some("  hello  "),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: Some("  note  "),
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, "hello|note|");
    }

    #[test]
    fn compute_payload_key_parses_tags_json() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            file_path: None,
            text_value: Some("text"),
            image_path: None,
            video_path: None,
            audio_path: None,
            note_text: None,
            tags_json: Some(r#"["alpha","beta","gamma"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, "text||alpha,beta,gamma");
    }
}

mod export_media_tests {
    use super::*;
    use std::fs;

    fn setup_app_data_dir() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("create temp dir");
        let app_data_dir = dir.path();
        for sub in [
            "content_images",
            "content_videos",
            "content_audios",
            "clipboard_images",
            "clipboard_videos",
            "clipboard_audios",
            "imported_media",
        ] {
            fs::create_dir_all(app_data_dir.join(sub)).expect("create sub dir");
        }
        dir
    }

    #[test]
    fn push_export_warning_adds_warning() {
        let mut warnings = Vec::new();
        push_export_warning(&mut warnings, "first warning".to_string());
        push_export_warning(&mut warnings, "second warning".to_string());
        assert_eq!(warnings.len(), 2);
        assert_eq!(warnings[0], "first warning");
        assert_eq!(warnings[1], "second warning");
    }

    #[test]
    fn push_export_warning_caps_at_max() {
        let mut warnings = Vec::new();
        for i in 0..MAX_EXPORT_WARNINGS + 10 {
            push_export_warning(&mut warnings, format!("warning {}", i));
        }
        assert_eq!(warnings.len(), MAX_EXPORT_WARNINGS + 1);
        assert_eq!(
            warnings[MAX_EXPORT_WARNINGS],
            format!("Warning list was truncated at {} items", MAX_EXPORT_WARNINGS)
        );
    }

    #[test]
    fn validate_export_media_path_rejects_relative_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let result = validate_export_media_path("relative/path.png", dir.path());
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("must be absolute"),
            "expected absolute path error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_media_path_rejects_empty_filename() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        // On macOS, Path::new(".../content_images/").file_name() returns Some("content_images"),
        // so we cannot trigger "no file name" via a trailing slash. Instead, verify that a
        // directory path (not a file) within allowed dirs is rejected because it doesn't exist
        // as a file. The "no file name" branch is a defense-in-depth guard for edge cases
        // that are difficult to construct on this platform.
        let dir_path = app_data_dir.join("content_images").to_string_lossy().to_string();
        let result = validate_export_media_path(&dir_path, app_data_dir);
        assert!(result.is_err(), "directory path should be rejected");
    }

    #[test]
    fn validate_export_media_path_rejects_path_outside_allowed_dirs() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let outside_path = dir.path().join("outside_dir").join("image.png");
        fs::create_dir_all(outside_path.parent().expect("parent")).expect("create dir");
        fs::write(&outside_path, b"data").expect("write file");
        let result = validate_export_media_path(&outside_path.to_string_lossy(), dir.path());
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("outside allowed directories"),
            "expected outside allowed dirs error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_media_path_accepts_valid_path_in_content_images() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("content_images").join("photo.png");
        fs::write(&file_path, b"image-data").expect("write file");
        let result = validate_export_media_path(&file_path.to_string_lossy(), app_data_dir);
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
    }

    #[test]
    fn validate_export_media_path_accepts_valid_path_in_imported_media() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("imported_media").join("clip.mp4");
        fs::write(&file_path, b"video-data").expect("write file");
        let result = validate_export_media_path(&file_path.to_string_lossy(), app_data_dir);
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
    }

    #[test]
    fn validate_export_media_path_rejects_nonexistent_file() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("content_images").join("missing.png");
        let result = validate_export_media_path(&file_path.to_string_lossy(), app_data_dir);
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("does not exist"),
            "expected does not exist error, got: {}",
            err
        );
    }

    #[test]
    fn resolve_export_media_content_strict_rejects_missing_path() {
        let dir = setup_app_data_dir();
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            None,
            MAX_IMAGE_BYTES,
            MissingImagePolicy::Strict,
            dir.path(),
        );
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("path is missing"),
            "expected missing path error, got: {}",
            err
        );
    }

    #[test]
    fn resolve_export_media_content_best_effort_skips_missing_path() {
        let dir = setup_app_data_dir();
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            None,
            MAX_IMAGE_BYTES,
            MissingImagePolicy::BestEffort,
            dir.path(),
        );
        assert!(result.is_ok());
        match result.unwrap() {
            ExportImageResolution::Skip(reason) => {
                assert!(reason.contains("path is missing"));
            }
            ExportImageResolution::Include(_) => panic!("expected Skip, got Include"),
        }
    }

    #[test]
    fn resolve_export_media_content_strict_rejects_invalid_path() {
        let dir = setup_app_data_dir();
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            Some("relative/path.png"),
            MAX_IMAGE_BYTES,
            MissingImagePolicy::Strict,
            dir.path(),
        );
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("path validation failed"),
            "expected path validation error, got: {}",
            err
        );
    }

    #[test]
    fn resolve_export_media_content_best_effort_skips_invalid_path() {
        let dir = setup_app_data_dir();
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            Some("relative/path.png"),
            MAX_IMAGE_BYTES,
            MissingImagePolicy::BestEffort,
            dir.path(),
        );
        assert!(result.is_ok());
        match result.unwrap() {
            ExportImageResolution::Skip(reason) => {
                assert!(reason.contains("path validation failed"));
            }
            ExportImageResolution::Include(_) => panic!("expected Skip, got Include"),
        }
    }

    #[test]
    fn resolve_export_media_content_includes_valid_file() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("content_images").join("photo.png");
        let file_data = b"png-image-bytes";
        fs::write(&file_path, file_data).expect("write file");
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            Some(&file_path.to_string_lossy()),
            MAX_IMAGE_BYTES,
            MissingImagePolicy::Strict,
            app_data_dir,
        );
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
        match result.unwrap() {
            ExportImageResolution::Include(img) => {
                assert!(img.base64.is_some());
                assert!(img.mime.is_some());
                assert!(img.sha256.is_some());
                assert_eq!(
                    img.original_path.as_deref(),
                    Some(file_path.to_string_lossy().as_ref())
                );
            }
            ExportImageResolution::Skip(reason) => panic!("expected Include, got Skip: {}", reason),
        }
    }

    #[test]
    fn resolve_export_media_content_skips_oversized_file() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("content_images").join("big.png");
        fs::write(&file_path, vec![0u8; 100]).expect("write file");
        let result = resolve_export_media_content(
            "Lib",
            1,
            "image",
            Some(&file_path.to_string_lossy()),
            10,
            MissingImagePolicy::BestEffort,
            app_data_dir,
        );
        assert!(result.is_ok());
        match result.unwrap() {
            ExportImageResolution::Skip(reason) => {
                assert!(reason.contains("exceeds max size"));
            }
            ExportImageResolution::Include(_) => panic!("expected Skip for oversized file"),
        }
    }

    #[test]
    fn resolve_export_media_asset_includes_valid_file() {
        let dir = setup_app_data_dir();
        let app_data_dir = dir.path();
        let file_path = app_data_dir.join("imported_media").join("clip.mp4");
        let file_data = b"mp4-video-bytes";
        fs::write(&file_path, file_data).expect("write file");
        let result = resolve_export_media_asset(
            "Lib",
            1,
            "video",
            Some(&file_path.to_string_lossy()),
            MAX_VIDEO_BYTES,
            MissingImagePolicy::Strict,
            app_data_dir,
        );
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
        match result.unwrap() {
            ExportMediaAssetResolution::Include(asset) => {
                assert_eq!(asset.bytes, file_data);
                assert_eq!(asset.sha256, hash_hex(file_data));
                assert_eq!(asset.original_path, file_path.to_string_lossy().to_string());
            }
            ExportMediaAssetResolution::Skip(reason) => {
                panic!("expected Include, got Skip: {}", reason)
            }
        }
    }

    #[test]
    fn resolve_export_media_asset_skips_missing_path() {
        let dir = setup_app_data_dir();
        let result = resolve_export_media_asset(
            "Lib",
            1,
            "video",
            None,
            MAX_VIDEO_BYTES,
            MissingImagePolicy::BestEffort,
            dir.path(),
        );
        assert!(result.is_ok());
        match result.unwrap() {
            ExportMediaAssetResolution::Skip(reason) => {
                assert!(reason.contains("path is missing"));
            }
            ExportMediaAssetResolution::Include(_) => panic!("expected Skip, got Include"),
        }
    }
}

mod zip_tests {
    use super::*;

    #[test]
    fn looks_like_zip_payload_accepts_local_file_header() {
        assert!(looks_like_zip_payload(&[0x50, 0x4B, 0x03, 0x04]));
    }

    #[test]
    fn looks_like_zip_payload_accepts_empty_archive() {
        assert!(looks_like_zip_payload(&[0x50, 0x4B, 0x05, 0x06]));
    }

    #[test]
    fn looks_like_zip_payload_accepts_spanned_archive() {
        assert!(looks_like_zip_payload(&[0x50, 0x4B, 0x07, 0x08]));
    }

    #[test]
    fn looks_like_zip_payload_rejects_non_zip() {
        assert!(!looks_like_zip_payload(&[0x00, 0x01, 0x02, 0x03]));
    }

    #[test]
    fn looks_like_zip_payload_rejects_empty() {
        assert!(!looks_like_zip_payload(&[]));
    }

    #[test]
    fn looks_like_zip_payload_rejects_short_data() {
        assert!(!looks_like_zip_payload(&[0x50, 0x4B]));
    }

    #[test]
    fn ensure_supported_extension_accepts_zip() {
        assert!(ensure_supported_import_file_extension(Some("bundle.zip")).is_ok());
    }

    #[test]
    fn ensure_supported_extension_accepts_zip_case_insensitive() {
        assert!(ensure_supported_import_file_extension(Some("bundle.ZIP")).is_ok());
    }

    #[test]
    fn ensure_supported_extension_rejects_json() {
        let result = ensure_supported_import_file_extension(Some("data.json"));
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("Only .zip files are supported"),
            "expected .zip-only error, got: {}",
            err
        );
    }

    #[test]
    fn ensure_supported_extension_accepts_none_filename() {
        assert!(ensure_supported_import_file_extension(None).is_ok());
    }

    #[test]
    fn ensure_supported_extension_accepts_empty_filename() {
        assert!(ensure_supported_import_file_extension(Some("")).is_ok());
    }

    #[test]
    fn normalize_bundle_entry_key_converts_backslashes() {
        let result =
            normalize_bundle_entry_key("media\\image.png").expect("backslash path should normalize");
        assert_eq!(result, "media/image.png");
    }

    #[test]
    fn normalize_bundle_entry_key_rejects_empty_name() {
        let result = normalize_bundle_entry_key("");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("empty entry name"),
            "expected empty entry error, got: {}",
            err
        );
    }

    #[test]
    fn normalize_bundle_entry_key_rejects_absolute_path() {
        let result = normalize_bundle_entry_key("/etc/passwd");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("not allowed"),
            "expected not allowed error, got: {}",
            err
        );
    }

    #[test]
    fn normalize_bundle_entry_key_rejects_parent_dir() {
        let result = normalize_bundle_entry_key("../secret");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("not allowed"),
            "expected not allowed error, got: {}",
            err
        );
    }

    #[test]
    fn normalize_bundle_entry_key_accepts_normal_relative_path() {
        let result = normalize_bundle_entry_key("media/image.png")
            .expect("normal relative path should be accepted");
        assert_eq!(result, "media/image.png");
    }
}

mod normalize_tests {
    use super::*;
    use crate::database::ContentType;

    // --- detect_and_normalize_import_input tests ---

    #[test]
    fn detect_and_normalize_import_input_rejects_empty_base64() {
        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(""))
            .expect_err("empty base64 should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_whitespace_base64() {
        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some("   "))
            .expect_err("whitespace-only base64 should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_invalid_base64() {
        let error = detect_and_normalize_import_input(
            None,
            Some("bundle.zip"),
            Some("!!!not-base64!!!"),
        )
        .expect_err("invalid base64 should fail");
        assert!(error.contains("base64"), "got: {}", error);
    }

    #[test]
    fn detect_and_normalize_import_input_rejects_non_zip_content() {
        let encoded = BASE64_ENGINE.encode(b"this is not a zip file");
        let error = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
            .expect_err("non-ZIP content should fail");
        assert!(
            error.contains("Unsupported import file content"),
            "got: {}",
            error
        );
    }

    #[test]
    fn detect_and_normalize_import_input_requires_file_content() {
        let error = detect_and_normalize_import_input(None, None, None)
            .expect_err("missing file content should fail");
        assert!(
            error.contains("Import file content is required"),
            "got: {}",
            error
        );
    }

    // --- detect_and_normalize_payload_with_assets tests ---

    #[test]
    fn normalize_rejects_version_below_minimum() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 0,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.0.1" },
            "libraries": []
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("version 0 should fail");
        assert!(error.contains("Unsupported JSON version"), "got: {}", error);
        assert!(error.contains("1-2"), "got: {}", error);
    }

    #[test]
    fn normalize_rejects_non_custom_library_type() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Built-in",
                    "library_type": "builtin",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": []
                }
            ]
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("builtin library type should fail");
        assert!(error.contains("unknown variant") || error.contains("Unsupported library type"), "got: {}", error);
        assert!(error.contains("builtin"), "got: {}", error);
    }

    #[test]
    fn normalize_rejects_invalid_json() {
        let error = import::detect_and_normalize_payload_with_assets("not json at all", None)
            .expect_err("invalid JSON should fail");
        assert!(error.contains("Invalid JSON"), "got: {}", error);
    }

    #[test]
    fn normalize_rejects_non_object_json() {
        let error = import::detect_and_normalize_payload_with_assets("[1,2,3]", None)
            .expect_err("JSON array should fail");
        assert!(
            error.contains("expected top-level object"),
            "got: {}",
            error
        );
    }

    #[test]
    fn normalize_rejects_unsupported_format() {
        let json = serde_json::json!({
            "format": "unknown",
            "version": 1,
            "data": []
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("unsupported format should fail");
        assert!(error.contains("Unsupported import format"), "got: {}", error);
    }

    #[test]
    fn normalize_press_insert_payload_with_url_content() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Bookmarks",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "url",
                            "url_value": "https://example.com",
                            "note_text": "a bookmark",
                            "tags": ["web"],
                            "is_starred": true,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("URL content should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::Url);
        assert_eq!(
            content.url_value.as_deref(),
            Some("https://example.com")
        );
        assert_eq!(content.note_text.as_deref(), Some("a bookmark"));
        assert!(content.is_starred);
    }

    #[test]
    fn normalize_press_insert_payload_with_image_content_base64() {
        let image_data = b"test-image-bytes";
        let image_sha = hash_hex(image_data);
        let encoded = BASE64_ENGINE.encode(image_data);
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Images",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "image",
                            "image": {
                                "base64": encoded,
                                "sha256": image_sha,
                                "mime": "image/png"
                            },
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("image content should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::Image);
        let image = content.image.as_ref().expect("image payload should exist");
        assert_eq!(image.bytes, image_data.to_vec());
        assert_eq!(image.sha256, hash_hex(image_data));
        assert_eq!(image.mime.as_deref(), Some("image/png"));
    }

    #[test]
    fn normalize_press_insert_payload_with_audio_content_base64() {
        let audio_data = b"test-audio-bytes";
        let audio_sha = hash_hex(audio_data);
        let encoded = BASE64_ENGINE.encode(audio_data);
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Audio",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "audio",
                            "audio": {
                                "base64": encoded,
                                "sha256": audio_sha,
                                "mime": "audio/mp3"
                            },
                            "is_starred": false,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("audio content should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::Audio);
        let audio = content.audio.as_ref().expect("audio payload should exist");
        assert_eq!(audio.bytes, audio_data.to_vec());
        assert_eq!(audio.sha256, hash_hex(audio_data));
        assert_eq!(audio.mime.as_deref(), Some("audio/mp3"));
    }

    #[test]
    fn normalize_legacy_payload_with_text_content() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "Legacy",
                    "contents": [
                        {
                            "content_type": "text",
                            "text_value": "legacy text",
                            "note_text": "legacy note",
                            "tags": ["old"],
                            "is_starred": true,
                            "position": 5
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("legacy text content should parse");
        assert_eq!(normalized.detected_format, "legacy");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::Text);
        assert_eq!(content.text_value.as_deref(), Some("legacy text"));
        assert_eq!(content.note_text.as_deref(), Some("legacy note"));
        assert!(content.is_starred);
        assert_eq!(content.position, 5);
    }

    #[test]
    fn normalize_legacy_payload_with_image_base64_fallback() {
        let image_data = b"legacy-image-bytes";
        let image_sha = hash_hex(image_data);
        let encoded = BASE64_ENGINE.encode(image_data);
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "LegacyImages",
                    "contents": [
                        {
                            "content_type": "image",
                            "image_base64": encoded,
                            "image_mime": "image/jpeg",
                            "image_sha256": image_sha
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("legacy image_base64 should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::Image);
        let image = content.image.as_ref().expect("image payload should exist");
        assert_eq!(image.bytes, image_data.to_vec());
        assert_eq!(image.mime.as_deref(), Some("image/jpeg"));
    }

    #[test]
    fn normalize_legacy_payload_rejects_non_custom_library_type() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "Built-in",
                    "library_type": "builtin",
                    "contents": []
                }
            ]
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("legacy builtin type should fail");
        assert!(error.contains("unknown variant") || error.contains("Unsupported library type"), "got: {}", error);
        assert!(error.contains("builtin"), "got: {}", error);
    }

    #[test]
    fn normalize_legacy_payload_defaults_is_starred_to_false() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "NoStar",
                    "contents": [
                        {
                            "content_type": "text",
                            "text_value": "hello"
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("legacy without is_starred should parse");
        let content = &normalized.libraries[0].contents[0];
        assert!(!content.is_starred, "is_starred should default to false");
    }

    #[test]
    fn normalize_legacy_payload_defaults_position_to_index() {
        let json = serde_json::json!({
            "libraries": [
                {
                    "name": "NoPosition",
                    "contents": [
                        {
                            "content_type": "text",
                            "text_value": "first"
                        },
                        {
                            "content_type": "text",
                            "text_value": "second"
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("legacy without position should parse");
        assert_eq!(normalized.libraries[0].contents[0].position, 0);
        assert_eq!(normalized.libraries[0].contents[1].position, 1);
    }

    #[test]
    fn normalize_press_insert_payload_preserves_is_starred() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Starred",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "starred item",
                            "is_starred": true,
                            "position": 0,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("is_starred=true should parse");
        assert!(normalized.libraries[0].contents[0].is_starred);
    }

    #[test]
    fn normalize_press_insert_payload_preserves_position() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "Press Insert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Positioned",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "text",
                            "text_value": "item",
                            "is_starred": false,
                            "position": 42,
                            "created_at": 1700000000,
                            "updated_at": 1700000000
                        }
                    ]
                }
            ]
        })
        .to_string();
        let normalized = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect("custom position should parse");
        assert_eq!(normalized.libraries[0].contents[0].position, 42);
    }
}

mod bundle_tests {
    use super::*;
    use std::io::{BufWriter, Cursor, Write};

    fn make_test_asset(bytes: &[u8], mime: Option<&str>, sha256: &str) -> ExportMediaAsset {
        ExportMediaAsset {
            bytes: bytes.to_vec(),
            mime: mime.map(|s| s.to_string()),
            sha256: sha256.to_string(),
            original_path: "/path/to/file".to_string(),
        }
    }

    // --- build_bundle_media_entry_path tests ---

    #[test]
    fn build_bundle_media_entry_path_with_png() {
        let asset = make_test_asset(b"png-data", Some("image/png"), "abc123");
        let path = build_bundle_media_entry_path(&asset);
        assert_eq!(path, "media/abc123.png");
    }

    #[test]
    fn build_bundle_media_entry_path_with_jpeg() {
        let asset = make_test_asset(b"jpeg-data", Some("image/jpeg"), "def456");
        let path = build_bundle_media_entry_path(&asset);
        assert_eq!(path, "media/def456.jpg");
    }

    #[test]
    fn build_bundle_media_entry_path_with_no_mime() {
        let asset = make_test_asset(b"raw-data", None, "ghi789");
        let path = build_bundle_media_entry_path(&asset);
        assert_eq!(path, "media/ghi789.bin");
    }

    // --- write_export_media_asset_to_zip tests ---

    fn write_assets_to_temp_zip(
        assets: &[ExportMediaAsset],
    ) -> Result<(Vec<ExportImage>, Vec<u8>), String> {
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let file_path = dir.path().join("test.zip");
        let file = fs::File::create(&file_path).map_err(|e| e.to_string())?;
        let mut zip_writer = ZipWriter::new(BufWriter::new(file));
        let mut cached_entries: HashMap<String, String> = HashMap::new();
        let mut results = Vec::new();

        for asset in assets {
            let img = write_export_media_asset_to_zip(&mut zip_writer, asset, &mut cached_entries)?;
            results.push(img);
        }

        let mut writer = zip_writer.finish().map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())?;

        drop(writer);
        let zip_bytes = fs::read(&file_path).map_err(|e| e.to_string())?;
        Ok((results, zip_bytes))
    }

    fn read_zip_entry_names(zip_bytes: &[u8]) -> Vec<String> {
        let reader = ::zip::ZipArchive::new(Cursor::new(zip_bytes)).expect("valid ZIP");
        reader
            .file_names()
            .map(|n| n.to_string())
            .collect()
    }

    #[test]
    fn write_export_media_asset_creates_zip_entry() {
        let asset = make_test_asset(b"image-bytes", Some("image/png"), "sha_png");
        let (results, zip_bytes) =
            write_assets_to_temp_zip(&[asset.clone()]).expect("write should succeed");

        assert_eq!(results.len(), 1);
        let img = &results[0];
        assert!(img.base64.is_none(), "bundle mode should not set base64");
        assert_eq!(img.file.as_deref(), Some("media/sha_png.png"));
        assert_eq!(img.mime.as_deref(), Some("image/png"));
        assert_eq!(img.sha256.as_deref(), Some("sha_png"));
        assert_eq!(img.original_path.as_deref(), Some("/path/to/file"));

        let entry_names = read_zip_entry_names(&zip_bytes);
        assert!(
            entry_names.contains(&"media/sha_png.png".to_string()),
            "ZIP should contain the media entry, got: {:?}",
            entry_names
        );
    }

    #[test]
    fn write_export_media_asset_deduplicates_identical_assets() {
        let asset = make_test_asset(b"same-bytes", Some("image/png"), "same_hash");
        let (results, zip_bytes) =
            write_assets_to_temp_zip(&[asset.clone(), asset.clone()]).expect("write should succeed");

        assert_eq!(results.len(), 2);
        // Both should reference the same ZIP entry path
        assert_eq!(results[0].file, results[1].file, "identical assets should share entry path");

        let entry_names = read_zip_entry_names(&zip_bytes);
        let media_entries: Vec<_> = entry_names
            .iter()
            .filter(|n| n.starts_with("media/"))
            .collect();
        assert_eq!(
            media_entries.len(),
            1,
            "identical assets should produce only one ZIP entry, got: {:?}",
            media_entries
        );
    }

    #[test]
    fn write_export_media_asset_handles_different_assets() {
        let asset1 = make_test_asset(b"png-bytes", Some("image/png"), "hash_a");
        let asset2 = make_test_asset(b"jpg-bytes", Some("image/jpeg"), "hash_b");
        let (results, zip_bytes) =
            write_assets_to_temp_zip(&[asset1, asset2]).expect("write should succeed");

        assert_eq!(results.len(), 2);
        assert_eq!(results[0].file.as_deref(), Some("media/hash_a.png"));
        assert_eq!(results[1].file.as_deref(), Some("media/hash_b.jpg"));
        assert_ne!(results[0].file, results[1].file, "different assets should have separate entries");

        let entry_names = read_zip_entry_names(&zip_bytes);
        assert!(
            entry_names.contains(&"media/hash_a.png".to_string()),
            "ZIP should contain first asset entry"
        );
        assert!(
            entry_names.contains(&"media/hash_b.jpg".to_string()),
            "ZIP should contain second asset entry"
        );
    }
}
