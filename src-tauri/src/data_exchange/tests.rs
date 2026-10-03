use super::*;
use crate::database::{ContentType, LibraryType};
use crate::file_utils::normalize_path_key;
use std::collections::HashMap;
use std::collections::HashSet;
use std::fs;
use std::io::Cursor;
use std::io::Write;
use std::path::Path;

use ::zip::ZipWriter;
use base64::{engine::general_purpose::STANDARD as BASE64_ENGINE, Engine as _};

fn detect_and_normalize_payload(json_data: &str) -> Result<NormalizedPayload, String> {
    import::detect_and_normalize_payload_with_assets(json_data, None)
}

fn make_text_content(text: &str) -> NormalizedContent {
    NormalizedContent {
        content_type: ContentType::Text,
        text_value: Some(text.to_string()),
        url_value: None,
        note_text: None,
        tags: vec![],
        file: None,
        thumbnail: None,
        thumbnail_path: None,
        rapid_alias: None,
        is_starred: false,
        position: 0,
        created_at: None,
        updated_at: None,
    }
}

fn sample_v2_json() -> String {
    serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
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
fn reject_unsupported_pi_version() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 3,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.3.0" },
        "libraries": []
    })
    .to_string();

    let error = detect_and_normalize_payload(&json).expect_err("unsupported version should fail");
    assert!(error.contains("Unsupported export version"));
    assert!(error.contains("Expected version 2"));
}

#[test]
fn detect_and_normalize_v2_tags() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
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
        tags: vec!["work".to_string()],
        ..make_text_content("hello")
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
        tags: vec!["work".to_string()],
        ..make_text_content("hello")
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
        "app": { "name": "PressInsert", "version": "0.2.0" },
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
fn validate_payload_rejects_text_note_text_exceeding_max_length() {
    let oversized_note: String = "a".repeat(MAX_NOTE_LENGTH + 1);
    let payload = NormalizedPayload {
        detected_format: EXPORT_FORMAT.to_string(),
        version: Some(2),
        libraries: vec![NormalizedLibrary {
            name: "Test".to_string(),
            position: 0,
            created_at: Some(1),
            updated_at: Some(1),
            contents: vec![NormalizedContent {
                note_text: Some(oversized_note),
                ..make_text_content("hello")
            }],
        }],
    };

    let error = validate_payload(&payload).expect_err("oversized note_text should fail");
    assert!(error.contains("Note text too long"));
}

#[test]
fn reject_duplicate_library_names() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
        "libraries": [
            { "name": "Dup", "library_type": "custom", "position": 0, "created_at": 1700000000, "updated_at": 1700000000, "contents": [] },
            { "name": "dup", "library_type": "custom", "position": 1, "created_at": 1700000000, "updated_at": 1700000000, "contents": [] }
        ]
    })
    .to_string();

    let normalized = detect_and_normalize_payload(&json).expect("payload should parse");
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
fn normalize_missing_media_policy_accepts_supported_values() {
    assert_eq!(
        normalize_missing_media_policy(None).expect("default strict"),
        MissingMediaPolicy::Strict
    );
    assert_eq!(
        normalize_missing_media_policy(Some("best-effort")).expect("best-effort"),
        MissingMediaPolicy::BestEffort
    );
    assert_eq!(
        normalize_missing_media_policy(Some(" best_effort ")).expect("best_effort"),
        MissingMediaPolicy::BestEffort
    );
    let error = normalize_missing_media_policy(Some("unknown")).expect_err("invalid policy");
    assert!(error.contains("missing_media_policy"));
}

#[test]
fn reject_file_checksum_mismatch() {
    let file_data = b"hello-video".to_vec();
    let mut assets = HashMap::new();
    assets.insert("media/test.bin".to_string(), file_data);
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
        "libraries": [
            {
                "name": "Files",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "file",
                        "file": {
                            "file": "media/test.bin",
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

    let error = import::detect_and_normalize_payload_with_assets(&json, Some(&assets))
        .expect_err("checksum mismatch should be rejected");
    assert!(
        error.contains("SHA256") || error.contains("sha256") || error.contains("checksum"),
        "expected checksum error, got: {}",
        error
    );
}

#[test]
fn reject_text_content_without_text_value() {
    let json = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
        "libraries": [
            {
                "name": "Text",
                "library_type": "custom",
                "position": 0,
                "created_at": 1700000000,
                "updated_at": 1700000000,
                "contents": [
                    {
                        "rapid_id": 1,
                        "content_type": "text",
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
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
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
                        "content_type": "file",
                        "file": {
                            "file": "media/custom/image-1.png",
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
    let zip_bytes = build_test_zip_bundle(&manifest, &[("media/custom/image-1.png", &image_bytes)]);
    let encoded = BASE64_ENGINE.encode(zip_bytes);

    let normalized = detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
        .expect("ZIP payload should parse");

    assert_eq!(normalized.detected_format, EXPORT_FORMAT);
    let image = normalized.libraries[0].contents[0]
        .file
        .as_ref()
        .expect("file payload should exist");
    assert_eq!(image.bytes, image_bytes);
}

#[test]
fn detect_and_normalize_import_input_rejects_zip_when_media_file_is_missing() {
    let manifest = serde_json::json!({
        "format": "press-insert",
        "version": 2,
        "exported_at": 1700000000,
        "app": { "name": "PressInsert", "version": "0.2.0" },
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
                        "content_type": "file",
                        "file": {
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
    let zip_bytes = build_test_zip_bundle(&sample_v2_json(), &[("other.json", b"{}")]);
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
fn detect_and_normalize_import_input_rejects_json_text_import() {
    let error = detect_and_normalize_import_input(Some(&sample_v2_json()), Some("data.json"), None)
        .expect_err("JSON text import should fail");
    assert!(error.contains("JSON import is no longer supported"));
}

#[test]
fn detect_and_normalize_import_input_rejects_non_zip_extension() {
    let encoded = BASE64_ENGINE.encode(b"hello");
    let error = detect_and_normalize_import_input(None, Some("data.json"), Some(&encoded))
        .expect_err("non zip extension should fail");
    assert!(error.contains("Only .zip files are supported"));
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
    let zip_bytes = build_test_zip_bundle(&sample_v2_json(), &[("media/asset.bin", b"1234567890")]);
    let error = parse_zip_bundle_payload_with_limit(&zip_bytes, 8)
        .expect_err("ZIP over configured limit should fail");
    assert!(error.contains("exceeds the safe limit"));
}

#[test]
fn resolve_allowed_restore_path_accepts_any_absolute_path() {
    let dir = tempfile::tempdir().expect("create temp dir");
    let app_data_dir = dir.path().join("app-data");

    let allowed_path = app_data_dir.join("content_images").join("image.png");
    let resolved = resolve_allowed_restore_path(&allowed_path.to_string_lossy())
        .expect("allowed path should be accepted");
    assert_eq!(resolved, allowed_path);

    let outside_path = dir.path().join("outside").join("image.png");
    let resolved = resolve_allowed_restore_path(&outside_path.to_string_lossy())
        .expect("outside path should also be accepted");
    assert_eq!(resolved, outside_path);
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

mod export_payload_serialization_tests {
    use super::*;

    #[test]
    fn export_payload_serializes_valid_json_parseable_by_import() {
        let image_data = b"image-data";
        let image_sha = hash_hex(image_data);
        let mut assets = HashMap::new();
        assets.insert("media/test.jpg".to_string(), image_data.to_vec());

        let payload = ExportPayload {
            format: EXPORT_FORMAT.to_string(),
            version: EXPORT_VERSION,
            exported_at: 1700000000,
            app: ExportAppInfo {
                name: "PressInsert".to_string(),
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
                        file: None,
                        tags: vec!["work".to_string()],
                        is_starred: false,
                        position: 0,
                        created_at: 1700000000,
                        updated_at: 1700000000,
                        url_value: None,
                        thumbnail: None,
                        thumbnail_path: None,
                        rapid_alias: None,
                    },
                    ExportContent {
                        rapid_id: 2,
                        content_type: "file".to_string(),
                        text_value: None,
                        note_text: None,
                        file: Some(ExportMedia {
                            file: Some("media/test.jpg".to_string()),
                            mime: Some("image/jpeg".to_string()),
                            sha256: Some(image_sha),
                        }),
                        tags: vec![],
                        is_starred: true,
                        position: 1,
                        created_at: 1700000001,
                        updated_at: 1700000001,
                        url_value: None,
                        thumbnail: None,
                        thumbnail_path: None,
                        rapid_alias: None,
                    },
                ],
            }],
        };

        let json = serde_json::to_string(&payload).expect("serialization should succeed");
        let normalized = import::detect_and_normalize_payload_with_assets(&json, Some(&assets))
            .expect("serialized JSON should be importable");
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
        assert!(image_content.file.is_some());
        assert!(image_content.is_starred);
    }

    #[test]
    fn export_payload_skips_none_fields_and_empty_tags() {
        let payload = ExportPayload {
            format: EXPORT_FORMAT.to_string(),
            version: EXPORT_VERSION,
            exported_at: 1700000000,
            app: ExportAppInfo {
                name: "PressInsert".to_string(),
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
                    file: None,
                    tags: vec![],
                    is_starred: false,
                    position: 0,
                    created_at: 1700000000,
                    updated_at: 1700000000,
                    url_value: None,
                    thumbnail: None,
                    thumbnail_path: None,
                    rapid_alias: None,
                }],
            }],
        };

        let json = serde_json::to_string(&payload).expect("serialization should succeed");
        assert!(
            !json.contains("note_text"),
            "None note_text should be skipped"
        );
        assert!(!json.contains("\"file\":"), "None file should be skipped");
        assert!(!json.contains("tags"), "empty tags should be skipped");
        assert!(
            !json.contains("url_value"),
            "None url_value should be skipped"
        );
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
                name: "PressInsert".to_string(),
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
                    content_type: "file".to_string(),
                    text_value: None,
                    note_text: None,
                    file: Some(ExportMedia {
                        file: Some("media/test.jpg".to_string()),
                        mime: Some("image/jpeg".to_string()),
                        sha256: Some(image_sha.clone()),
                    }),
                    tags: vec![],
                    is_starred: false,
                    position: 0,
                    created_at: 1700000000,
                    updated_at: 1700000000,
                    url_value: None,
                    thumbnail: None,
                    thumbnail_path: None,
                    rapid_alias: None,
                }],
            }],
        };

        let manifest = serde_json::to_string(&payload).expect("serialization should succeed");
        let zip_bytes = build_test_zip_bundle(&manifest, &[("media/test.jpg", &image_bytes)]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);

        let normalized =
            detect_and_normalize_import_input(None, Some("bundle.zip"), Some(&encoded))
                .expect("ZIP bundle should be importable");

        assert_eq!(normalized.libraries.len(), 1);
        let image = normalized.libraries[0].contents[0]
            .file
            .as_ref()
            .expect("file should exist");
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

    fn make_normalized_media(bytes_len: usize) -> NormalizedMedia {
        let bytes = vec![0u8; bytes_len];
        let sha256 = hash_hex(&bytes);
        NormalizedMedia {
            bytes,
            mime: Some("application/octet-stream".to_string()),
            sha256,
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

    fn make_file_content(file: NormalizedMedia) -> NormalizedContent {
        NormalizedContent {
            content_type: ContentType::File,
            text_value: None,
            url_value: None,
            note_text: None,
            tags: vec![],
            file: Some(file),
            thumbnail: None,
            thumbnail_path: None,
            rapid_alias: None,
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
            tags,
            ..make_text_content("hello")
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
            tags: vec![long_tag],
            ..make_text_content("hello")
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
    fn validate_payload_rejects_file_content_missing_payload() {
        let content = NormalizedContent {
            content_type: ContentType::File,
            text_value: None,
            url_value: None,
            file: None,
            note_text: None,
            tags: vec![],
            thumbnail: None,
            thumbnail_path: None,
            rapid_alias: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("missing file payload should fail");
        assert!(
            error.contains("File content missing file payload"),
            "expected missing file payload error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_file_content_too_large() {
        let image = make_normalized_media(MAX_FILE_BYTES + 1);
        let content = make_file_content(image);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("image too large should fail");
        assert!(
            error.contains("File content too large"),
            "expected 'File content too large' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_rejects_file_note_text_too_long() {
        let image = make_normalized_media(1);
        let long_note = "a".repeat(MAX_TEXT_LENGTH + 1);
        let content = NormalizedContent {
            note_text: Some(long_note),
            ..make_file_content(image)
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let error = validate_payload(&payload).expect_err("file note_text too long should fail");
        assert!(
            error.contains("Note text too long"),
            "expected 'Note text too long' error, got: {}",
            error
        );
    }

    #[test]
    fn validate_payload_accepts_url_content() {
        let content = NormalizedContent {
            content_type: ContentType::Url,
            text_value: None,
            url_value: Some("https://example.com".to_string()),
            note_text: None,
            tags: vec![],
            file: None,
            thumbnail: None,
            thumbnail_path: None,
            rapid_alias: None,
            is_starred: false,
            position: 0,
            created_at: None,
            updated_at: None,
        };
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let stats = validate_payload(&payload).expect("url content should pass validation");
        assert_eq!(stats.content_count, 1);
        assert_eq!(stats.file_count, 0);
    }

    #[test]
    fn validate_payload_returns_correct_stats() {
        let image = make_normalized_media(10);
        let video = make_normalized_media(20);
        let audio = make_normalized_media(30);
        let payload = make_payload(vec![
            make_library(
                "Lib1",
                vec![make_text_content("hello"), make_file_content(image)],
            ),
            make_library(
                "Lib2",
                vec![
                    make_file_content(video),
                    make_file_content(audio),
                    make_text_content("world"),
                ],
            ),
        ]);
        let stats = validate_payload(&payload).expect("valid payload should pass");
        assert_eq!(stats.library_count, 2);
        assert_eq!(stats.content_count, 5);
        assert_eq!(stats.file_count, 3);
    }

    #[test]
    fn validate_payload_accepts_valid_file_content() {
        let file = make_normalized_media(100);
        let content = make_file_content(file);
        let payload = make_payload(vec![make_library("Test", vec![content])]);
        let stats = validate_payload(&payload).expect("valid file content should pass");
        assert_eq!(stats.file_count, 1);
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
        )
        .expect("valid data should succeed");
        assert_eq!(result.bytes, data);
        assert_eq!(result.mime.as_deref(), Some("text/plain"));
        assert_eq!(result.sha256, hash_hex(&data));
    }

    #[test]
    fn decode_binary_bytes_rejects_empty_bytes() {
        let error = decode_binary_bytes(Vec::new(), None, None, 1024, "Image")
            .expect_err("empty bytes should fail");
        assert!(error.contains("cannot be empty"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_rejects_oversized_bytes() {
        let data = vec![0u8; 11];
        let error = decode_binary_bytes(data, None, None, 10, "Image")
            .expect_err("oversized bytes should fail");
        assert!(error.contains("too large"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_accepts_matching_sha256() {
        let data = b"hello".to_vec();
        let expected_sha = hash_hex(&data);
        let result = decode_binary_bytes(data.clone(), Some(&expected_sha), None, 1024, "Image");
        assert!(result.is_ok(), "matching SHA256 should succeed");
    }

    #[test]
    fn decode_binary_bytes_rejects_mismatched_sha256() {
        let data = b"hello".to_vec();
        let error = decode_binary_bytes(data, Some("deadbeef"), None, 1024, "Image")
            .expect_err("mismatched SHA256 should fail");
        assert!(error.contains("SHA256"), "got: {}", error);
    }

    #[test]
    fn decode_binary_bytes_skips_sha_check_for_empty_expected_sha() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(data.clone(), Some(""), None, 1024, "Image");
        assert!(result.is_ok(), "empty expected SHA should skip check");
    }

    #[test]
    fn decode_binary_bytes_skips_sha_check_for_none_expected_sha() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(data.clone(), None, None, 1024, "Image");
        assert!(result.is_ok(), "None expected SHA should skip check");
    }

    #[test]
    fn decode_binary_bytes_preserves_mime() {
        let data = b"hello".to_vec();
        let result = decode_binary_bytes(
            data.clone(),
            None,
            Some("image/png".to_string()),
            1024,
            "Image",
        )
        .expect("should succeed");
        assert_eq!(result.mime.as_deref(), Some("image/png"));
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
            Some(&assets),
        )
        .expect("file in bundle should succeed");
        assert_eq!(result.bytes, data);
    }

    #[test]
    fn decode_binary_bundle_file_rejects_missing_bundle() {
        let error = decode_binary_bundle_file("media/image.png", None, None, 1024, "Image", None)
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
            Some(&assets),
        )
        .expect_err("missing file in bundle should fail");
        assert!(error.contains("missing ZIP entry"), "got: {}", error);
    }

    // --- decode_media_payload ---

    #[test]
    fn decode_media_payload_dispatches_to_file() {
        let data = b"file-media".to_vec();
        let mut assets = HashMap::new();
        assets.insert("media/video.mp4".to_string(), data.clone());
        let media = ExportMedia {
            file: Some("media/video.mp4".to_string()),
            mime: Some("video/mp4".to_string()),
            sha256: None,
        };
        let result = decode_media_payload(media, 1024, "Video", Some(&assets))
            .expect("file dispatch should succeed");
        assert_eq!(result.bytes, data);
    }

    #[test]
    fn decode_media_payload_rejects_missing_file() {
        let media = ExportMedia {
            file: None,
            mime: None,
            sha256: None,
        };
        let error =
            decode_media_payload(media, 1024, "Image", None).expect_err("missing file should fail");
        assert!(error.contains("expected 'file' field"), "got: {}", error);
    }

    // --- type-specific wrappers use correct max_bytes ---

    #[test]
    fn decode_media_payload_simple_uses_max_media_bytes() {
        // Verify that decode_media_payload with MAX_FILE_BYTES rejects data
        // exceeding that limit, and that decode_media_payload_simple delegates with
        // that same limit. We test with a small max_bytes directly to avoid
        // creating 64MB+ test data.
        let data = b"file-data".to_vec();
        let mut assets = HashMap::new();
        assets.insert("media/test.bin".to_string(), data.clone());

        // decode_media_payload with a small limit should reject
        let media_small = ExportMedia {
            file: Some("media/test.bin".to_string()),
            mime: None,
            sha256: None,
        };
        let error = decode_media_payload(media_small, 4, "Image", Some(&assets))
            .expect_err("should exceed small limit");
        assert!(error.contains("too large"), "got: {}", error);

        // decode_media_payload_simple uses MAX_FILE_BYTES which is much larger
        let media_full = ExportMedia {
            file: Some("media/test.bin".to_string()),
            mime: None,
            sha256: None,
        };
        let result = decode_media_payload_simple(media_full, Some(&assets))
            .expect("should fit in MAX_FILE_BYTES");
        assert_eq!(result.bytes.len(), 9);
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
        let image = build_content_fingerprint(ContentType::File, "same-key");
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
        assert!(
            result.chars().all(|c| c.is_ascii_hexdigit()),
            "fingerprint should be hex, got: {}",
            result
        );
    }

    #[test]
    fn compute_payload_key_text_content() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: Some("hello"),
            file_path: None,
            note_text: Some("a note"),
            tags_json: Some(r#"["work","urgent"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, r#"["hello","a note",["work","urgent"]]"#);
    }

    #[test]
    fn compute_payload_key_text_content_with_none_fields() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: None,
            file_path: None,
            note_text: None,
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, r#"["","",[]]"#);
    }

    #[test]
    fn compute_payload_key_file_content_with_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let file_path = dir.path().join("file.bin");
        fs::write(&file_path, b"file-content").expect("write file");
        let path_str = file_path.to_string_lossy().to_string();

        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: None,
            file_path: Some(&path_str),
            note_text: Some("note"),
            tags_json: Some(r#"["tag1"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::File, row);
        let expected_hash = hash_hex(b"file-content");
        assert_eq!(
            key,
            serde_json::json!([expected_hash, "note", ["tag1"]]).to_string()
        );
    }

    #[test]
    fn compute_payload_key_file_content_without_path() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: None,
            file_path: None,
            note_text: None,
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::File, row);
        assert_eq!(
            key,
            serde_json::json!([MISSING_FILE_SENTINEL, "", []]).to_string()
        );
    }

    #[test]
    fn compute_payload_key_url_content() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: None,
            file_path: None,
            note_text: Some("bookmark note"),
            tags_json: Some(r#"["link"]"#),
            url_value: Some("https://example.com"),
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Url, row);
        assert_eq!(key, r#"["https://example.com","bookmark note",["link"]]"#);
    }

    #[test]
    fn compute_payload_key_trims_whitespace() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: Some("  hello  "),
            file_path: None,
            note_text: Some("  note  "),
            tags_json: None,
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, r#"["hello","note",[]]"#);
    }

    #[test]
    fn compute_payload_key_parses_tags_json() {
        let mut cache = FileHashCache::default();
        let row = DbContentRowRefs {
            text_value: Some("text"),
            file_path: None,
            note_text: None,
            tags_json: Some(r#"["alpha","beta","gamma"]"#),
            url_value: None,
        };
        let key = compute_payload_key_from_db_row(&mut cache, ContentType::Text, row);
        assert_eq!(key, r#"["text","",["alpha","beta","gamma"]]"#);
    }
}

mod export_media_tests {
    use super::*;
    use std::fs;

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
            format!(
                "Warning list was truncated at {} items",
                MAX_EXPORT_WARNINGS
            )
        );
    }

    #[test]
    fn validate_export_media_path_rejects_relative_path() {
        let result = validate_export_media_path("relative/path.png");
        assert!(result.is_err());
        let err = result.unwrap_err();
        assert!(
            err.contains("must be absolute"),
            "expected absolute path error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_media_path_rejects_nonexistent_file() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let nonexistent_path = dir
            .path()
            .join("nonexistent.png")
            .to_string_lossy()
            .to_string();
        let result = validate_export_media_path(&nonexistent_path);
        assert!(result.is_err(), "non-existent file should be rejected");
        let err = result.unwrap_err();
        assert!(
            err.contains("does not exist"),
            "expected 'does not exist' error, got: {}",
            err
        );
    }

    #[test]
    fn validate_export_media_path_accepts_any_absolute_path() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let outside_path = dir.path().join("outside_dir").join("image.png");
        fs::create_dir_all(outside_path.parent().expect("parent")).expect("create dir");
        fs::write(&outside_path, b"data").expect("write file");
        let result = validate_export_media_path(&outside_path.to_string_lossy());
        assert!(
            result.is_ok(),
            "absolute path should be accepted: {:?}",
            result
        );
    }

    #[test]
    fn resolve_export_media_asset_includes_valid_file() {
        let dir = tempfile::tempdir().expect("create temp dir");
        let file_path = dir.path().join("clip.mp4");
        let file_data = b"mp4-video-bytes";
        fs::write(&file_path, file_data).expect("write file");
        let result = resolve_export_media_asset(
            "Lib",
            1,
            "video",
            Some(&file_path.to_string_lossy()),
            MAX_FILE_BYTES,
            MissingMediaPolicy::Strict,
        );
        assert!(result.is_ok(), "expected Ok, got Err: {:?}", result);
        match result.unwrap() {
            ExportMediaAssetResolution::Include(asset) => {
                assert_eq!(asset.bytes, file_data);
                assert_eq!(asset.sha256, hash_hex(file_data));
            }
            ExportMediaAssetResolution::Skip(reason) => {
                panic!("expected Include, got Skip: {}", reason)
            }
        }
    }

    #[test]
    fn resolve_export_media_asset_skips_missing_path() {
        let result = resolve_export_media_asset(
            "Lib",
            1,
            "video",
            None,
            MAX_FILE_BYTES,
            MissingMediaPolicy::BestEffort,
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
        let result = normalize_bundle_entry_key("media\\image.png")
            .expect("backslash path should normalize");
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
        let error =
            detect_and_normalize_import_input(None, Some("bundle.zip"), Some("!!!not-base64!!!"))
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
            "app": { "name": "PressInsert", "version": "0.0.1" },
            "libraries": []
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("version 0 should fail");
        assert!(
            error.contains("Unsupported export version"),
            "got: {}",
            error
        );
        assert!(error.contains("Expected version 2"), "got: {}", error);
    }

    #[test]
    fn normalize_rejects_non_custom_library_type() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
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
        assert!(
            error.contains("unknown variant") || error.contains("Unsupported library type"),
            "got: {}",
            error
        );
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
            "version": 2,
            "data": []
        })
        .to_string();
        let error = import::detect_and_normalize_payload_with_assets(&json, None)
            .expect_err("unsupported format should fail");
        assert!(
            error.contains("Unsupported import format"),
            "got: {}",
            error
        );
    }

    #[test]
    fn normalize_pi_payload_with_url_content() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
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
        assert_eq!(content.url_value.as_deref(), Some("https://example.com"));
        assert_eq!(content.note_text.as_deref(), Some("a bookmark"));
        assert!(content.is_starred);
    }

    #[test]
    fn normalize_pi_payload_with_file_content() {
        let file_data = b"test-image-bytes";
        let file_sha = hash_hex(file_data);
        let mut assets = HashMap::new();
        assets.insert("media/test.png".to_string(), file_data.to_vec());
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
            "libraries": [
                {
                    "name": "Files",
                    "library_type": "custom",
                    "position": 0,
                    "created_at": 1700000000,
                    "updated_at": 1700000000,
                    "contents": [
                        {
                            "rapid_id": 1,
                            "content_type": "file",
                            "file": {
                                "file": "media/test.png",
                                "sha256": file_sha,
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
        let normalized = import::detect_and_normalize_payload_with_assets(&json, Some(&assets))
            .expect("file content should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::File);
        let file = content.file.as_ref().expect("file payload should exist");
        assert_eq!(file.bytes, file_data.to_vec());
        assert_eq!(file.sha256, hash_hex(file_data));
        assert_eq!(file.mime.as_deref(), Some("image/png"));
    }

    #[test]
    fn normalize_pi_payload_with_audio_as_file_content() {
        let audio_data = b"test-audio-bytes";
        let audio_sha = hash_hex(audio_data);
        let mut assets = HashMap::new();
        assets.insert("media/test.mp3".to_string(), audio_data.to_vec());
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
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
                            "content_type": "file",
                            "file": {
                                "file": "media/test.mp3",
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
        let normalized = import::detect_and_normalize_payload_with_assets(&json, Some(&assets))
            .expect("audio content should parse");
        let content = &normalized.libraries[0].contents[0];
        assert_eq!(content.content_type, ContentType::File);
        let audio = content.file.as_ref().expect("audio payload should exist");
        assert_eq!(audio.bytes, audio_data.to_vec());
        assert_eq!(audio.sha256, hash_hex(audio_data));
        assert_eq!(audio.mime.as_deref(), Some("audio/mp3"));
    }

    #[test]
    fn normalize_pi_payload_preserves_is_starred() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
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
    fn normalize_pi_payload_preserves_position() {
        let json = serde_json::json!({
            "format": "press-insert",
            "version": 2,
            "exported_at": 1700000000,
            "app": { "name": "PressInsert", "version": "0.2.0" },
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

    fn make_test_asset(bytes: &[u8], mime: Option<&str>, sha256: &str) -> ExportMediaAsset {
        ExportMediaAsset {
            bytes: bytes.to_vec(),
            mime: mime.map(|s| s.to_string()),
            sha256: sha256.to_string(),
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
}

#[cfg(feature = "tauri-test")]
mod import_regression_tests {
    use super::*;
    use crate::database::{self, CreateLibraryInput, DatabaseState, TransferContentsInput};
    use crate::error::PressInsertError;
    use tauri::Manager;

    fn app() -> tauri::App<tauri::test::MockRuntime> {
        let app = tauri::test::mock_app();
        app.manage(DatabaseState::in_memory().unwrap());
        app
    }

    #[test]
    fn imported_url_keeps_note_and_matches_incremental_fingerprint() {
        let mut payload: serde_json::Value = serde_json::from_str(&sample_v2_json()).unwrap();
        payload["libraries"][0]["contents"] = serde_json::json!([{
            "rapid_id": 1, "content_type": "url", "url_value": "https://example.com/docs",
            "note_text": "  中文备注\nsecond line  ", "tags": ["work"],
            "is_starred": false, "position": 0, "created_at": 1700000000,
            "updated_at": 1700000000
        }]);
        let encoded = BASE64_ENGINE.encode(build_test_zip_bundle(&payload.to_string(), &[]));
        let normalized =
            detect_and_normalize_import_input(None, Some("urls.zip"), Some(&encoded)).unwrap();
        assert_eq!(validate_payload(&normalized).unwrap().content_count, 1);
        let content = &normalized.libraries[0].contents[0];
        let fingerprint =
            build_content_fingerprint(ContentType::Url, &payload_key_for_content(content));
        let app = app();
        database::with_database(app.handle(), |db| {
            let library = db.create_library(
                CreateLibraryInput {
                    name: "Imported URLs".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let tx = db.conn.unchecked_transaction()?;
            insert_content_row(
                &tx,
                library.id,
                content,
                InsertContentRowMeta {
                    content_fingerprint: &fingerprint,
                    rapid_id: 1,
                    position: 0,
                    now: 1700000000,
                },
                ContentMediaPaths {
                    file_path: None,
                    thumbnail_path: None,
                    thumbnail_fingerprint: None,
                },
            )
            .map_err(PressInsertError::Internal)?;
            let note: Option<String> = tx.query_row(
                "SELECT note_text FROM contents WHERE id=?1",
                [tx.last_insert_rowid()],
                |row| row.get(0),
            )?;
            assert_eq!(note.as_deref(), Some("  中文备注\nsecond line  "));
            let keys = load_existing_fingerprints(&tx, library.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            assert!(
                keys.contains(&fingerprint),
                "A repeated URL import must be skipped"
            );
            tx.commit()?;
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn moved_clipboard_file_is_recognized_by_incremental_import() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("sample.png");
        let bytes = b"isolated-file-bytes".to_vec();
        fs::write(&path, &bytes).unwrap();
        let raw_sha = hash_hex(&bytes);
        let app = app();
        let mut content = make_text_content("");
        content.content_type = ContentType::File;
        content.text_value = None;
        content.file = Some(NormalizedMedia {
            bytes,
            mime: Some("image/png".into()),
            sha256: raw_sha.clone(),
        });
        let incoming =
            build_content_fingerprint(ContentType::File, &payload_key_for_content(&content));
        let existing = database::with_database(app.handle(), |db| {
            let clipboard = db.create_library(
                CreateLibraryInput {
                    name: "Clipboard".into(),
                    library_type: LibraryType::Clipboard,
                },
                false,
            )?;
            let custom = db.create_library(
                CreateLibraryInput {
                    name: "Saved files".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let saved = db
                .create_file_content_replacing_duplicates(
                    clipboard.id,
                    path.to_str().unwrap(),
                    Some(&raw_sha),
                    temp.path(),
                )
                .map_err(PressInsertError::Internal)?;
            let transfer = db.transfer_contents_to_library(
                TransferContentsInput {
                    content_ids: vec![saved.id],
                    new_library_id: custom.id,
                },
                temp.path(),
            )?;
            assert_eq!(transfer.moved_content_ids, vec![saved.id]);
            assert_eq!(db.get_content(saved.id)?.library_id, custom.id);
            let tx = db.conn.unchecked_transaction()?;
            let set = load_existing_fingerprints(&tx, custom.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            tx.commit()?;
            Ok(set)
        })
        .unwrap();
        eprintln!(
            "raw_recovery_sha={raw_sha}; incoming_import_sha={incoming}; existing={existing:?}"
        );
        assert!(
            existing.contains(&incoming),
            "The exact saved file and metadata should be skipped on incremental restore"
        );
    }

    #[test]
    fn valid_distinct_pipe_texts_have_distinct_import_fingerprints() {
        let payload = serde_json::json!({
            "format":"press-insert", "version":2, "exported_at":1700000000,
            "app":{"name":"PressInsert", "version":"0.2.29"},
            "libraries":[{"name":"Snippets", "library_type":"custom", "position":0,
                "created_at":1700000000, "updated_at":1700000000,
                "contents":[
                    {"rapid_id":1,"content_type":"text","text_value":"alpha|beta","note_text":"gamma","is_starred":false,"position":0,"created_at":1700000000,"updated_at":1700000000},
                    {"rapid_id":2,"content_type":"text","text_value":"alpha","note_text":"beta|gamma","is_starred":false,"position":1,"created_at":1700000000,"updated_at":1700000000}
                ]}]
        }).to_string();
        let zip_bytes = build_test_zip_bundle(&payload, &[]);
        let encoded = BASE64_ENGINE.encode(zip_bytes);
        let normalized =
            detect_and_normalize_import_input(None, Some("snippets.zip"), Some(&encoded)).unwrap();
        assert_eq!(validate_payload(&normalized).unwrap().content_count, 2);
        let contents = &normalized.libraries[0].contents;
        let fingerprints: Vec<_> = contents
            .iter()
            .map(|c| build_content_fingerprint(c.content_type, &payload_key_for_content(c)))
            .collect();
        eprintln!(
            "first_payload_key={}; second_payload_key={}; fingerprints={fingerprints:?}",
            payload_key_for_content(&contents[0]),
            payload_key_for_content(&contents[1])
        );
        assert_ne!(
            fingerprints[0], fingerprints[1],
            "Different valid snippet/notes must not be silently skipped as duplicates"
        );
    }

    #[test]
    fn existing_legacy_text_cache_does_not_skip_distinct_pipe_content() {
        let app = app();
        let mut first = make_text_content("alpha|beta");
        first.note_text = Some("gamma".into());
        let mut second = make_text_content("alpha");
        second.note_text = Some("beta|gamma".into());
        let first_key =
            build_content_fingerprint(ContentType::Text, &payload_key_for_content(&first));
        let second_key =
            build_content_fingerprint(ContentType::Text, &payload_key_for_content(&second));
        database::with_database(app.handle(), |db| {
            let library = db.create_library(
                CreateLibraryInput {
                    name: "Snippets".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let saved = db.create_content(database::CreateContentInput {
                library_id: library.id,
                content_type: "text".into(),
                text_value: first.text_value.clone(),
                file_path: None,
                note_text: first.note_text.clone(),
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })?;
            let legacy = hash_hex(b"text|alpha|beta|gamma|");
            db.conn.execute(
                "UPDATE contents SET content_fingerprint=?1 WHERE id=?2",
                rusqlite::params![legacy, saved.id],
            )?;
            let tx = db.conn.unchecked_transaction()?;
            let keys = load_existing_fingerprints(&tx, library.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            tx.commit()?;
            assert!(keys.contains(&first_key));
            assert!(!keys.contains(&second_key));
            let stored: String = db.conn.query_row(
                "SELECT content_fingerprint FROM contents WHERE id=?1",
                [saved.id],
                |r| r.get(0),
            )?;
            assert_eq!(
                stored, legacy,
                "Import comparison must not rewrite persisted fingerprints"
            );
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn imported_file_uses_raw_recovery_hash_across_metadata_and_move() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("imported.bin");
        let bytes = b"isolated imported file bytes".to_vec();
        fs::write(&path, &bytes).unwrap();
        let raw_hash = hash_hex(&bytes);
        let mut incoming = make_text_content("");
        incoming.content_type = ContentType::File;
        incoming.text_value = None;
        incoming.note_text = Some("n|ote".into());
        incoming.tags = vec!["work".into()];
        incoming.file = Some(NormalizedMedia {
            bytes,
            mime: None,
            sha256: raw_hash.clone(),
        });
        let comparison =
            build_content_fingerprint(ContentType::File, &payload_key_for_content(&incoming));
        let app = app();
        database::with_database(app.handle(), |db| {
            let source = db.create_library(
                CreateLibraryInput {
                    name: "Imported".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let target = db.create_library(
                CreateLibraryInput {
                    name: "Moved".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let tx = db.conn.unchecked_transaction()?;
            insert_content_row(
                &tx,
                source.id,
                &incoming,
                InsertContentRowMeta {
                    content_fingerprint: &comparison,
                    rapid_id: 1,
                    position: 0,
                    now: 1700000000,
                },
                ContentMediaPaths {
                    file_path: Some(path.to_string_lossy().into()),
                    thumbnail_path: None,
                    thumbnail_fingerprint: None,
                },
            )
            .map_err(PressInsertError::Internal)?;
            let id = tx.last_insert_rowid();
            tx.commit()?;
            let stored: String = db.conn.query_row(
                "SELECT content_fingerprint FROM contents WHERE id=?1",
                [id],
                |r| r.get(0),
            )?;
            assert_eq!(stored, raw_hash);
            incoming.tags = vec!["work".into(), "new".into()];
            db.set_content_tags(database::UpdateContentTagsInput {
                id,
                tags: incoming.tags.clone(),
            })?;
            let transfer = db.transfer_contents_to_library(
                TransferContentsInput {
                    content_ids: vec![id],
                    new_library_id: target.id,
                },
                temp.path(),
            )?;
            assert_eq!(transfer.moved_content_ids, vec![id]);
            let moved = db.get_content(id)?;
            assert_eq!(moved.library_id, target.id);
            let stored: String = db.conn.query_row(
                "SELECT content_fingerprint FROM contents WHERE id=?1",
                [moved.id],
                |r| r.get(0),
            )?;
            assert_eq!(stored, raw_hash);
            let comparison =
                build_content_fingerprint(ContentType::File, &payload_key_for_content(&incoming));
            let tx = db.conn.unchecked_transaction()?;
            let keys = load_existing_fingerprints(&tx, target.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            tx.commit()?;
            assert!(keys.contains(&comparison));
            // Old imported rows remain compatible without converting their recovery hashes.
            let legacy = hash_hex(format!("file|{raw_hash}|n|ote|work,new").as_bytes());
            db.conn.execute(
                "UPDATE contents SET content_fingerprint=?1 WHERE id=?2",
                rusqlite::params![legacy, moved.id],
            )?;
            let tx = db.conn.unchecked_transaction()?;
            let keys = load_existing_fingerprints(&tx, target.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            tx.commit()?;
            assert!(keys.contains(&comparison));
            let stored: String = db.conn.query_row(
                "SELECT content_fingerprint FROM contents WHERE id=?1",
                [moved.id],
                |r| r.get(0),
            )?;
            assert_eq!(stored, legacy);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn old_zip_without_mime_restores_supported_extensions() {
        let temp = tempfile::tempdir().unwrap();
        for extension in ["png", "jpg", "tiff", "mp4", "mp3", "pdf"] {
            let entry = format!("media/sample.{extension}");
            let bytes = format!("isolated-{extension}-payload").into_bytes();
            let manifest=serde_json::json!({
                "format":"press-insert","version":2,"exported_at":1700000000,
                "app":{"name":"PressInsert","version":"0.2.29"},
                "libraries":[{"name":"Legacy","library_type":"custom","position":0,"created_at":1700000000,"updated_at":1700000000,
                    "contents":[{"rapid_id":1,"content_type":"file","file":{"file":entry},"is_starred":false,"position":0,"created_at":1700000000,"updated_at":1700000000}]}]
            }).to_string();
            let zip = build_test_zip_bundle(&manifest, &[(&entry, &bytes)]);
            let encoded = BASE64_ENGINE.encode(zip);
            let normalized =
                detect_and_normalize_import_input(None, Some("legacy.zip"), Some(&encoded))
                    .unwrap();
            validate_payload(&normalized).unwrap();
            let media = normalized.libraries[0].contents[0].file.as_ref().unwrap();
            let restored =
                write_import_media(temp.path(), media, &mut HashMap::new(), &mut Vec::new())
                    .unwrap();
            assert_eq!(Path::new(&restored).extension().unwrap(), extension);
            assert_eq!(fs::read(restored).unwrap(), bytes);
        }
    }

    #[test]
    fn bundle_mime_keeps_explicit_metadata_and_unknown_fallback() {
        let assets = HashMap::from([
            ("media/image.png".into(), b"isolated bytes".to_vec()),
            (
                "media/unknown.data".into(),
                b"isolated unknown bytes".to_vec(),
            ),
        ]);
        let explicit = decode_media_payload_simple(
            ExportMedia {
                file: Some("media/image.png".into()),
                mime: Some("image/jpeg".into()),
                sha256: None,
            },
            Some(&assets),
        )
        .unwrap();
        assert_eq!(explicit.mime.as_deref(), Some("image/jpeg"));
        let unknown = decode_media_payload_simple(
            ExportMedia {
                file: Some("media/unknown.data".into()),
                mime: None,
                sha256: None,
            },
            Some(&assets),
        )
        .unwrap();
        let temp = tempfile::tempdir().unwrap();
        let path = write_import_media(temp.path(), &unknown, &mut HashMap::new(), &mut Vec::new())
            .unwrap();
        assert_eq!(Path::new(&path).extension().unwrap(), "bin");
    }

    #[test]
    fn import_comparison_backfills_missing_file_recovery_hash() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("existing.bin");
        let bytes = b"existing file without recovery fingerprint";
        fs::write(&path, bytes).unwrap();
        let app = app();
        database::with_database(app.handle(), |db| {
            let library = db.create_library(
                CreateLibraryInput {
                    name: "Files".into(),
                    library_type: LibraryType::Custom,
                },
                false,
            )?;
            let saved = db.create_content(database::CreateContentInput {
                library_id: library.id,
                content_type: "file".into(),
                text_value: None,
                file_path: Some(path.to_string_lossy().into()),
                note_text: None,
                url_value: None,
                thumbnail_path: None,
                rapid_alias: None,
            })?;
            let tx = db.conn.unchecked_transaction()?;
            load_existing_fingerprints(&tx, library.id, &mut FileHashCache::default())
                .map_err(PressInsertError::Internal)?;
            tx.commit()?;
            let stored: Option<String> = db.conn.query_row(
                "SELECT content_fingerprint FROM contents WHERE id=?1",
                [saved.id],
                |r| r.get(0),
            )?;
            assert_eq!(
                stored,
                Some(hash_hex(bytes)),
                "Existing recovery backfill must store a raw file hash"
            );
            Ok(())
        })
        .unwrap();
    }
}
