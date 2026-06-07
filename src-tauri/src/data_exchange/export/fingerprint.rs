use crate::database::ContentType;

use super::super::{
    hash_hex, parse_db_tags, DbContentRowRefs, FileHashCache, MISSING_AUDIO_SENTINEL,
    MISSING_IMAGE_SENTINEL, MISSING_VIDEO_SENTINEL,
};

pub(in crate::data_exchange) fn build_content_fingerprint(
    content_type: ContentType,
    payload_key: &str,
) -> String {
    let seed = format!("{}|{}", content_type.as_str(), payload_key);
    hash_hex(seed.as_bytes())
}

/// Compute payload key from database row data for fingerprint generation.
///
/// This function reads files from disk to compute hashes for media files,
/// which is used during incremental import to build content fingerprints.
///
/// The `hash_cache` parameter allows reusing previously computed file hashes
/// across multiple calls, significantly improving performance when the same
/// files are referenced multiple times.
pub(in crate::data_exchange) fn compute_payload_key_from_db_row(
    hash_cache: &mut FileHashCache,
    content_type: ContentType,
    row: DbContentRowRefs<'_>,
) -> String {
    let tags_part = parse_db_tags(row.tags_json).join(",");
    match content_type {
        ContentType::Text => {
            let text_part = row.text_value.unwrap_or_default().trim().to_string();
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", text_part, note_text_part, tags_part)
        }
        ContentType::Image => {
            let image_part = match row.image_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_IMAGE_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", image_part, note_text_part, tags_part)
        }
        ContentType::Video => {
            let video_part = match row.video_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_VIDEO_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", video_part, note_text_part, tags_part)
        }
        ContentType::Audio => {
            let audio_part = match row.audio_path {
                Some(path) => hash_cache
                    .get_or_compute(path)
                    .unwrap_or_else(|| hash_hex(path.as_bytes())),
                None => MISSING_AUDIO_SENTINEL.to_string(),
            };
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", audio_part, note_text_part, tags_part)
        }
        ContentType::Url => {
            let url_part = row.url_value.unwrap_or_default().trim().to_string();
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", url_part, note_text_part, tags_part)
        }
        ContentType::Pdf => {
            let file_part = row.file_path.unwrap_or_default().trim().to_string();
            let note_text_part = row.note_text.unwrap_or_default().trim().to_string();
            format!("{}|{}|{}", file_part, note_text_part, tags_part)
        }
    }
}
