use std::collections::HashSet;

use super::super::{
    NormalizedPayload, PayloadStats, MAX_FILE_BYTES, MAX_LIBRARY_NAME,
    MAX_TEXT_LENGTH, MAX_TOTAL_CONTENTS, MAX_TOTAL_LIBRARIES,
};

pub(in crate::data_exchange) fn validate_payload(
    payload: &NormalizedPayload,
) -> Result<PayloadStats, String> {
    if payload.libraries.len() > MAX_TOTAL_LIBRARIES {
        return Err(format!(
            "Too many libraries in import file. Maximum is {}",
            MAX_TOTAL_LIBRARIES
        ));
    }

    let mut stats = PayloadStats::default();
    let mut unique_names = HashSet::new();

    for (lib_idx, library) in payload.libraries.iter().enumerate() {
        let name = library.name.trim();
        if name.is_empty() {
            return Err(format!("Library name cannot be empty at index {}", lib_idx));
        }
        if name.chars().count() > MAX_LIBRARY_NAME {
            return Err(format!(
                "Library name too long at index {}. Maximum length is {}",
                lib_idx, MAX_LIBRARY_NAME
            ));
        }
        if !unique_names.insert(name.to_lowercase()) {
            return Err(format!(
                "Duplicate library name found in import file: {}",
                name
            ));
        }

        stats.library_count += 1;

        for (content_idx, content) in library.contents.iter().enumerate() {
            stats.content_count += 1;
            if stats.content_count > MAX_TOTAL_CONTENTS {
                return Err(format!(
                    "Too many contents in import file. Maximum is {}",
                    MAX_TOTAL_CONTENTS
                ));
            }
            if content.tags.len() > crate::database::MAX_TAGS_PER_CONTENT {
                return Err(format!(
                    "Too many tags at library '{}', content {}. Maximum is {}",
                    name,
                    content_idx,
                    crate::database::MAX_TAGS_PER_CONTENT
                ));
            }
            for tag in &content.tags {
                if tag.chars().count() > crate::database::MAX_TAG_LENGTH {
                    return Err(format!(
                        "Tag too long at library '{}', content {}. Maximum length is {} characters",
                        name,
                        content_idx,
                        crate::database::MAX_TAG_LENGTH
                    ));
                }
            }

            match content.content_type.as_str() {
                "text" => {
                    let text = content.text_value.as_deref().ok_or_else(|| {
                        format!(
                            "Text content missing text_value at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if text.chars().count() > MAX_TEXT_LENGTH {
                        return Err(format!(
                            "Text content too long at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    if let Some(note_text) = content.note_text.as_deref() {
                        if note_text.chars().count() > MAX_TEXT_LENGTH {
                            return Err(format!(
                                "Text note text too long at library '{}', content {}",
                                name, content_idx
                            ));
                        }
                    }
                }
                "image" | "video" | "audio" | "file" => {
                    let file = content.file.as_ref().ok_or_else(|| {
                        format!(
                            "File content missing file payload at library '{}', content {}",
                            name, content_idx
                        )
                    })?;
                    if file.bytes.len() > MAX_FILE_BYTES {
                        return Err(format!(
                            "File content too large at library '{}', content {}",
                            name, content_idx
                        ));
                    }
                    if let Some(note_text) = content.note_text.as_deref() {
                        if note_text.chars().count() > MAX_TEXT_LENGTH {
                            return Err(format!(
                                "File note text too long at library '{}', content {}",
                                name, content_idx
                            ));
                        }
                    }
                    stats.file_count += 1;
                }
                other => {
                    return Err(format!(
                        "Unsupported content type '{}' at library '{}', content {}",
                        other, name, content_idx
                    ));
                }
            }
        }
    }

    Ok(stats)
}
