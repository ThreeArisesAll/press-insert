use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use crate::database::ContentType;

use super::{
    hash_hex, NormalizedContent, NormalizedImage, NormalizedLibrary, NormalizedPayload,
    COPYQ_FILE_PREFIX, COPYQ_FORMAT, COPYQ_ITEM_VERSION_V2, COPYQ_MIME_NOTES, COPYQ_V4_HEADER,
    COPYQ_VARIANT_BYTE_ARRAY, COPYQ_VARIANT_MAP, COPYQ_VARIANT_STRING, COPYQ_VARIANT_STRING_LIST,
    MAX_IMPORT_SIZE,
};

#[allow(dead_code)]
#[derive(Debug, Clone)]
enum CopyQVariant {
    String(String),
    StringList(Vec<String>),
    ByteArray(Vec<u8>),
    Map(HashMap<String, CopyQVariant>),
}

struct CopyQReader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> CopyQReader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, offset: 0 }
    }

    fn remaining(&self) -> usize {
        self.bytes.len().saturating_sub(self.offset)
    }

    fn read_u8(&mut self) -> Result<u8, String> {
        let value = *self
            .bytes
            .get(self.offset)
            .ok_or_else(|| "CopyQ payload ended unexpectedly".to_string())?;
        self.offset += 1;
        Ok(value)
    }

    fn read_u32(&mut self) -> Result<u32, String> {
        let end = self.offset + 4;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading u32".to_string())?;
        self.offset = end;
        Ok(u32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn read_i32(&mut self) -> Result<i32, String> {
        let end = self.offset + 4;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading i32".to_string())?;
        self.offset = end;
        Ok(i32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]]))
    }

    fn read_bytes(&mut self, len: usize) -> Result<Vec<u8>, String> {
        let end = self.offset + len;
        let slice = self
            .bytes
            .get(self.offset..end)
            .ok_or_else(|| "CopyQ payload ended unexpectedly while reading bytes".to_string())?;
        self.offset = end;
        Ok(slice.to_vec())
    }

    fn read_qbyte_array(&mut self) -> Result<Vec<u8>, String> {
        let len = self.read_u32()? as usize;
        self.read_bytes(len)
    }

    fn read_qstring(&mut self) -> Result<String, String> {
        let len = self.read_u32()? as usize;
        if len % 2 != 0 {
            return Err("CopyQ QString length is invalid".to_string());
        }

        let bytes = self.read_bytes(len)?;
        let mut units = Vec::with_capacity(bytes.len() / 2);
        for chunk in bytes.chunks_exact(2) {
            units.push(u16::from_be_bytes([chunk[0], chunk[1]]));
        }

        String::from_utf16(&units).map_err(|e| format!("CopyQ string decoding failed: {}", e))
    }

    fn read_qvariant(&mut self) -> Result<CopyQVariant, String> {
        let variant_type = self.read_u32()?;
        let is_null = self.read_u8()? != 0;
        if is_null {
            return Err("CopyQ import does not support null variant values".to_string());
        }

        match variant_type {
            COPYQ_VARIANT_STRING => Ok(CopyQVariant::String(self.read_qstring()?)),
            COPYQ_VARIANT_STRING_LIST => {
                let count = self.read_u32()? as usize;
                let mut values = Vec::with_capacity(count);
                for _ in 0..count {
                    values.push(self.read_qstring()?);
                }
                Ok(CopyQVariant::StringList(values))
            }
            COPYQ_VARIANT_BYTE_ARRAY => Ok(CopyQVariant::ByteArray(self.read_qbyte_array()?)),
            COPYQ_VARIANT_MAP => Ok(CopyQVariant::Map(self.read_qvariant_map()?)),
            other => Err(format!("Unsupported CopyQ QVariant type {}", other)),
        }
    }

    fn read_qvariant_map(&mut self) -> Result<HashMap<String, CopyQVariant>, String> {
        let count = self.read_u32()? as usize;
        let mut map = HashMap::with_capacity(count);
        for _ in 0..count {
            let key = self.read_qstring()?;
            let value = self.read_qvariant()?;
            map.insert(key, value);
        }
        Ok(map)
    }
}

fn copyq_variant_string(value: Option<&CopyQVariant>, key: &str) -> Result<String, String> {
    match value {
        Some(CopyQVariant::String(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_variant_string_list(
    value: Option<&CopyQVariant>,
    key: &str,
) -> Result<Vec<String>, String> {
    match value {
        Some(CopyQVariant::StringList(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_variant_bytes(value: Option<&CopyQVariant>, key: &str) -> Result<Vec<u8>, String> {
    match value {
        Some(CopyQVariant::ByteArray(value)) => Ok(value.clone()),
        Some(_) => Err(format!("CopyQ field '{}' has unexpected type", key)),
        None => Err(format!("CopyQ field '{}' is missing", key)),
    }
}

fn copyq_mime_prefix(id: u32) -> Option<&'static str> {
    match id {
        1 => Some("application/x-copyq-item-window-title"),
        2 => Some(COPYQ_MIME_NOTES),
        3 => Some("application/x-copyq-"),
        4 => Some("text/plain"),
        5 => Some("text/html"),
        6 => Some("text/uri-list"),
        7 => Some("image/"),
        8 => Some("text/"),
        9 => Some("application/"),
        10 => Some("audio/"),
        11 => Some("video/"),
        _ => None,
    }
}

fn copyq_decompress_mime(value: &str) -> Result<String, String> {
    let mut chars = value.chars();
    let prefix = chars
        .next()
        .ok_or_else(|| "CopyQ MIME entry is empty".to_string())?;
    let prefix_id = prefix
        .to_digit(16)
        .ok_or_else(|| format!("CopyQ MIME entry '{}' has invalid prefix", value))?;

    if prefix_id == 0 {
        return Ok(chars.collect());
    }

    let base = copyq_mime_prefix(prefix_id)
        .ok_or_else(|| format!("CopyQ MIME prefix '{}' is not supported", prefix))?;
    Ok(format!("{}{}", base, chars.collect::<String>()))
}

fn decode_copyq_text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_string()
}

fn resolve_copyq_mime_payload(mime: &str, bytes: &[u8]) -> Result<(String, Vec<u8>), String> {
    if !mime.starts_with(COPYQ_FILE_PREFIX) {
        return Ok((mime.to_string(), bytes.to_vec()));
    }

    let normalized_mime = mime.trim_start_matches(COPYQ_FILE_PREFIX).to_string();
    let path = String::from_utf8(bytes.to_vec()).map_err(|e| {
        format!(
            "CopyQ file-backed payload for '{}' has invalid UTF-8 path: {}",
            normalized_mime, e
        )
    })?;
    let resolved_path = PathBuf::from(path.trim());
    let file_bytes = fs::read(&resolved_path).map_err(|e| {
        format!(
            "Failed to read CopyQ file-backed payload '{}': {}",
            resolved_path.display(),
            e
        )
    })?;

    Ok((normalized_mime, file_bytes))
}

fn decode_copyq_text_field(item: &HashMap<String, Vec<u8>>) -> Option<String> {
    let preferred_mimes = [
        "text/plain",
        "text/plain;charset=utf-8",
        "text/plain;charset=UTF-8",
    ];

    for mime in preferred_mimes {
        if let Some(bytes) = item.get(mime) {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("text/plain;") {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("text/") && mime != "text/html" && mime != "text/uri-list" {
            let text = decode_copyq_text(bytes);
            if !text.is_empty() {
                return Some(text);
            }
        }
    }

    item.get("text/html").and_then(|bytes| {
        let html = decode_copyq_text(bytes);
        if html.is_empty() {
            None
        } else {
            Some(html)
        }
    })
}

fn decode_copyq_note_text(item: &HashMap<String, Vec<u8>>) -> Option<String> {
    item.get(COPYQ_MIME_NOTES).and_then(|bytes| {
        let text = decode_copyq_text(bytes);
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    })
}

fn build_copyq_image(bytes: Vec<u8>, mime: &str) -> NormalizedImage {
    NormalizedImage {
        sha256: hash_hex(&bytes),
        bytes,
        mime: Some(mime.to_string()),
        restore_path: None,
    }
}

fn build_copyq_content(
    item: &HashMap<String, Vec<u8>>,
    position: usize,
) -> Result<Option<NormalizedContent>, String> {
    let note_text = decode_copyq_note_text(item);

    for (mime, bytes) in item {
        if mime.starts_with("image/") {
            let image = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Image,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: Some(image),
                video: None,
                audio: None,
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("video/") {
            let video = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Video,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: None,
                video: Some(video),
                audio: None,
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    for (mime, bytes) in item {
        if mime.starts_with("audio/") {
            let audio = build_copyq_image(bytes.clone(), mime);
            return Ok(Some(NormalizedContent {
                content_type: ContentType::Audio,
                text_value: None,
                note_text,
                tags: Vec::new(),
                image: None,
                video: None,
                audio: Some(audio),
                is_starred: false,
                position: position as i64,
                created_at: None,
                updated_at: None,
            }));
        }
    }

    let text_value = decode_copyq_text_field(item);
    if text_value.is_none() {
        return Ok(None);
    }

    Ok(Some(NormalizedContent {
        content_type: ContentType::Text,
        text_value,
        note_text: None,
        tags: Vec::new(),
        image: None,
        video: None,
        audio: None,
        is_starred: false,
        position: position as i64,
        created_at: None,
        updated_at: None,
    }))
}

fn parse_copyq_tab_model(bytes: &[u8]) -> Result<Vec<NormalizedContent>, String> {
    let mut reader = CopyQReader::new(bytes);
    let item_count = reader.read_i32()?;
    if item_count < 0 {
        return Err("CopyQ tab item count is invalid".to_string());
    }

    let mut contents = Vec::with_capacity(item_count as usize);
    for position in 0..item_count as usize {
        let version = reader.read_i32()?;
        if version != COPYQ_ITEM_VERSION_V2 {
            return Err(format!(
                "Unsupported CopyQ item payload version {}",
                version
            ));
        }

        let mime_count = reader.read_i32()?;
        if mime_count < 0 {
            return Err("CopyQ item MIME count is invalid".to_string());
        }

        let mut item = HashMap::with_capacity(mime_count as usize);
        for _ in 0..mime_count as usize {
            let compressed_mime = reader.read_qstring()?;
            let mime = copyq_decompress_mime(&compressed_mime)?;
            let compressed = reader.read_u8()? != 0;
            if compressed {
                return Err(format!(
                    "Compressed CopyQ MIME entry '{}' is not supported",
                    mime
                ));
            }
            let raw_bytes = reader.read_qbyte_array()?;
            let (resolved_mime, resolved_bytes) = resolve_copyq_mime_payload(&mime, &raw_bytes)?;
            item.insert(resolved_mime, resolved_bytes);
        }

        if let Some(content) = build_copyq_content(&item, position)? {
            contents.push(content);
        }
    }

    if reader.remaining() != 0 {
        return Err("CopyQ tab payload contains unexpected trailing bytes".to_string());
    }

    Ok(contents)
}

pub(super) fn detect_and_normalize_copyq_payload(
    bytes: &[u8],
) -> Result<NormalizedPayload, String> {
    if bytes.len() > MAX_IMPORT_SIZE {
        return Err(format!(
            "Import file is too large. Maximum supported size is {} MB",
            MAX_IMPORT_SIZE / (1024 * 1024)
        ));
    }

    let mut reader = CopyQReader::new(bytes);
    let header = reader.read_qbyte_array()?;
    if header.as_slice() != COPYQ_V4_HEADER {
        return Err(
            "Unsupported CopyQ export version. Only CopyQ v4 exports are supported.".to_string(),
        );
    }

    let metadata = reader.read_qvariant_map()?;
    let tab_names = copyq_variant_string_list(metadata.get("tabs"), "tabs")?;
    let mut libraries = Vec::with_capacity(tab_names.len());

    for (position, expected_tab_name) in tab_names.iter().enumerate() {
        let tab_map = reader.read_qvariant_map()?;
        let tab_name = copyq_variant_string(tab_map.get("name"), "name")?;
        if &tab_name != expected_tab_name {
            return Err(format!(
                "CopyQ export is inconsistent: expected tab '{}' but found '{}'",
                expected_tab_name, tab_name
            ));
        }

        let contents = parse_copyq_tab_model(&copyq_variant_bytes(tab_map.get("data"), "data")?)?;
        libraries.push(NormalizedLibrary {
            name: tab_name,
            position: position as i64,
            created_at: None,
            updated_at: None,
            contents,
        });
    }

    if reader.remaining() != 0 {
        return Err("CopyQ export contains unexpected trailing data".to_string());
    }

    Ok(NormalizedPayload {
        detected_format: COPYQ_FORMAT.to_string(),
        version: Some(4),
        libraries,
    })
}

pub(super) fn detect_copyq_header(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut reader = CopyQReader::new(bytes);
    reader.read_qbyte_array().ok()
}
