use super::*;
use crate::database::ContentType;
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
                library_type: "custom".to_string(),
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
                library_type: "custom".to_string(),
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
                library_type: "custom".to_string(),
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
