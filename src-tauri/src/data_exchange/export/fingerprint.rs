use crate::database::ContentType;

use super::super::{
    hash_hex, parse_db_tags, DbContentRowRefs, FileHashCache, MISSING_FILE_SENTINEL,
};

pub(in crate::data_exchange) fn build_content_fingerprint(
    content_type: ContentType,
    payload_key: &str,
) -> String {
    hash_hex(format!("{}|{}", content_type.as_str(), payload_key).as_bytes())
}

/// Build payload key from DB row refs for fingerprint generation (reads files from disk for File type).
pub(in crate::data_exchange) fn compute_payload_key_from_db_row(
    hash_cache: &mut FileHashCache,
    content_type: ContentType,
    row: DbContentRowRefs<'_>,
) -> String {
    let tags_part = parse_db_tags(row.tags_json).join(",");
    let note_text_part = row.note_text.unwrap_or_default().trim();
    let type_part = match content_type {
        ContentType::Text => row.text_value.unwrap_or_default().trim().to_string(),
        ContentType::File => match row.file_path {
            Some(path) => hash_cache
                .get_or_compute(path)
                .unwrap_or_else(|| hash_hex(path.as_bytes())),
            None => MISSING_FILE_SENTINEL.to_string(),
        },
        ContentType::Url => row.url_value.unwrap_or_default().trim().to_string(),
    };
    format!("{}|{}|{}", type_part, note_text_part, tags_part)
}
