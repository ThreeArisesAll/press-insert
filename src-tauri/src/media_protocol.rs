//! Custom `pi-media://` URI scheme protocol.
//!
//! Streams file bytes from arbitrary filesystem paths into the webview.
//! Replaces `convertFileSrc` + `asset://` for reference-strategy content,
//! which the asset protocol scope (limited to `$APPDATA/**`) would otherwise
//! reject for files picked from anywhere outside the app data directory
//! (e.g. `~/Pictures/rosie.jpg`).
//!
//! URL format produced by the frontend
//! (`@tauri-apps/api/core`'s `convertFileSrc(path, "pi-media")`):
//!   - macOS / Linux: `pi-media://localhost/<percent-encoded-path>`
//!   - Windows:       `http://pi-media.localhost/<percent-encoded-path>`

use percent_encoding::percent_decode_str;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use tauri::http::{Request, Response};
use tauri::{Runtime, UriSchemeContext};

pub const SCHEME: &str = "pi-media";

/// Maximum file size served as a single buffered response when no Range
/// header is present. Files larger than this return only the first
/// `PREVIEW_SIZE` bytes (with the full Content-Length) to avoid OOM;
/// clients (WKWebView/WebView2) follow up with Range requests for the rest.
const FULL_FILE_BUFFER_LIMIT: u64 = 64 * 1024 * 1024; // 64 MiB

/// Bytes returned in the truncated preview for oversized no-Range requests.
/// Enough for a video moov atom or an image header in most cases.
const PREVIEW_SIZE: u64 = 1024 * 1024; // 1 MiB

/// Decode the file path from a `pi-media://` (or `http://pi-media.localhost/`) URL.
///
/// Both forms reduce to `<percent-encoded-path>` after stripping the
/// `scheme://host/` prefix; the remainder is percent-decoded back to a
/// filesystem path.
fn extract_file_path(uri: &str) -> Option<String> {
    let after_authority = uri.split("//").nth(1)?;
    let encoded = after_authority
        .split_once('/')
        .map(|(_, rest)| rest)
        .unwrap_or("");
    if encoded.is_empty() {
        return None;
    }
    let decoded = percent_decode_str(encoded).decode_utf8_lossy().to_string();
    if decoded.is_empty() {
        return None;
    }
    Some(decoded)
}

/// Parse a `Range: bytes=start-end` header value into `(start, end_inclusive)`.
///
/// Supported forms (per RFC 7233):
///   - `bytes=0-99`       → bytes 0 through 99
///   - `bytes=100-`       → bytes 100 to end of file
///   - `bytes=-500`       → last 500 bytes
///
/// `end` is clamped to `total - 1`. Returns `None` if the header is missing,
/// unparseable, or the range is unsatisfiable (start >= total).
fn parse_range_header(header_value: &str, total: u64) -> Option<(u64, u64)> {
    let value = header_value.strip_prefix("bytes=")?;
    let mut parts = value.splitn(2, '-');
    let start_str = parts.next()?.trim();
    let end_str = parts.next().unwrap_or("").trim();

    if start_str.is_empty() {
        // Suffix range: bytes=-N means last N bytes.
        let suffix: u64 = end_str.parse().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }

    let start: u64 = start_str.parse().ok()?;
    if total == 0 || start >= total {
        return None;
    }
    let end = if end_str.is_empty() {
        total - 1
    } else {
        end_str.parse::<u64>().ok()?.min(total - 1)
    };

    if start > end {
        return None;
    }
    Some((start, end))
}

fn empty_response(status: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .body(Vec::new())
        .unwrap_or_else(|_| {
            Response::builder()
                .status(500)
                .body(Vec::new())
                .expect("static response builder always succeeds")
        })
}

/// Handler for the `pi-media://` URI scheme protocol.
///
/// Returns the file's bytes with a `Content-Type` derived from its extension.
/// Supports HTTP `Range` requests (RFC 7233) so that `<video preload="metadata">`
/// can load metadata and seek — required by WKWebView for video thumbnails.
///
/// On any read failure (missing file, permission denied, …) returns 404 with
/// an empty body so the webview's `<img onError>` / `<video onError>` hooks
/// can fall back gracefully.
pub fn handle_request<R: Runtime>(
    _ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let uri = request.uri().to_string();
    let Some(file_path) = extract_file_path(&uri) else {
        log::warn!("[pi-media] could not extract file path from uri: {uri}");
        return empty_response(400);
    };

    let metadata = match std::fs::metadata(&file_path) {
        Ok(m) => m,
        Err(e) => {
            log::warn!("[pi-media] failed to stat {}: {}", file_path, e);
            return empty_response(404);
        }
    };
    let total = metadata.len();
    let mime = crate::file_utils::infer_mime(&file_path)
        .unwrap_or_else(|| "application/octet-stream".to_string());

    // Empty files: return immediately to avoid total-1 underflow below.
    if total == 0 {
        return Response::builder()
            .status(200)
            .header("Content-Type", &mime)
            .header("Content-Length", "0")
            .header("Accept-Ranges", "bytes")
            .body(Vec::new())
            .unwrap_or_else(|_| empty_response(500));
    }

    // Parse optional Range header for video/audio seeking support.
    let range = request
        .headers()
        .get("range")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| parse_range_header(v, total));

    let (start, end, status) = match range {
        Some((s, e)) => (s, e, 206),
        None => (0, total - 1, 200),
    };
    let length = end - start + 1;

    // Efficiently read only the requested byte range.
    let mut file = match File::open(&file_path) {
        Ok(f) => f,
        Err(e) => {
            log::warn!("[pi-media] failed to open {}: {}", file_path, e);
            return empty_response(404);
        }
    };
    if start > 0 {
        if let Err(e) = file.seek(SeekFrom::Start(start)) {
            log::warn!("[pi-media] failed to seek {}: {}", file_path, e);
            return empty_response(500);
        }
    }

    // No-Range requests for oversized files: return only the first
    // PREVIEW_SIZE bytes to avoid a full-file allocation. Content-Length
    // is set to the FULL file size so clients know the real length and
    // follow up with Range requests for the remaining bytes.
    let (read_len, content_length) = if status == 200 && total > FULL_FILE_BUFFER_LIMIT {
        let preview = length.min(PREVIEW_SIZE);
        (preview, total)
    } else {
        (length, length)
    };

    let mut bytes = vec![0u8; read_len as usize];
    if let Err(e) = file.read_exact(&mut bytes) {
        log::warn!("[pi-media] failed to read {}: {}", file_path, e);
        return empty_response(500);
    }

    let mut builder = Response::builder()
        .status(status)
        .header("Content-Type", &mime)
        .header("Content-Length", content_length.to_string())
        .header("Accept-Ranges", "bytes");

    if status == 206 {
        builder = builder.header(
            "Content-Range",
            format!("bytes {}-{}/{}", start, end, total),
        );
    }

    builder.body(bytes).unwrap_or_else(|_| empty_response(500))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_file_buffer_limit_is_64mib() {
        assert_eq!(FULL_FILE_BUFFER_LIMIT, 64 * 1024 * 1024);
    }

    #[test]
    fn preview_size_is_1mib() {
        assert_eq!(PREVIEW_SIZE, 1024 * 1024);
    }

    #[test]
    fn extract_file_path_macos_format() {
        let uri = "pi-media://localhost/%2FUsers%2Fthreeaa%2FPictures%2Frosie.jpg";
        assert_eq!(
            extract_file_path(uri),
            Some("/Users/threeaa/Pictures/rosie.jpg".to_string())
        );
    }

    #[test]
    fn extract_file_path_windows_format() {
        let uri = "http://pi-media.localhost/C%3A%5CUsers%5CSteven%5Cimg.png";
        assert_eq!(
            extract_file_path(uri),
            Some("C:\\Users\\Steven\\img.png".to_string())
        );
    }

    #[test]
    fn extract_file_path_preserves_spaces() {
        let uri = "pi-media://localhost/%2FUsers%2Fthreeaa%2FMy%20Documents%2Ffile.txt";
        assert_eq!(
            extract_file_path(uri),
            Some("/Users/threeaa/My Documents/file.txt".to_string())
        );
    }

    #[test]
    fn extract_file_path_preserves_unicode() {
        let uri = "pi-media://localhost/%2FUsers%2Fthreeaa%2F%E6%A1%8C%E9%9D%A2%2Fimg.png";
        assert_eq!(
            extract_file_path(uri),
            Some("/Users/threeaa/桌面/img.png".to_string())
        );
    }

    #[test]
    fn extract_file_path_empty_returns_none() {
        assert_eq!(extract_file_path("pi-media://localhost/"), None);
    }

    #[test]
    fn extract_file_path_no_path_returns_none() {
        assert_eq!(extract_file_path("pi-media://localhost"), None);
    }

    #[test]
    fn extract_file_path_malformed_returns_none() {
        assert_eq!(extract_file_path("not-a-url"), None);
    }

    // ---- parse_range_header tests ----

    #[test]
    fn parse_range_start_end() {
        assert_eq!(parse_range_header("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range_header("bytes=500-999", 1000), Some((500, 999)));
    }

    #[test]
    fn parse_range_open_ended() {
        // bytes=100- means from byte 100 to end
        assert_eq!(parse_range_header("bytes=100-", 1000), Some((100, 999)));
        assert_eq!(parse_range_header("bytes=0-", 1000), Some((0, 999)));
    }

    #[test]
    fn parse_range_suffix() {
        // bytes=-500 means last 500 bytes
        assert_eq!(parse_range_header("bytes=-500", 1000), Some((500, 999)));
        assert_eq!(parse_range_header("bytes=-1", 1000), Some((999, 999)));
        // suffix larger than file → whole file
        assert_eq!(parse_range_header("bytes=-2000", 1000), Some((0, 999)));
    }

    #[test]
    fn parse_range_clamps_end_to_total() {
        // end beyond total is clamped
        assert_eq!(parse_range_header("bytes=0-9999", 1000), Some((0, 999)));
        assert_eq!(parse_range_header("bytes=900-9999", 1000), Some((900, 999)));
    }

    #[test]
    fn parse_range_unsatisfiable_returns_none() {
        // start >= total
        assert_eq!(parse_range_header("bytes=1000-", 1000), None);
        assert_eq!(parse_range_header("bytes=1000-2000", 1000), None);
        assert_eq!(parse_range_header("bytes=500-100", 1000), None);
    }

    #[test]
    fn parse_range_empty_file_returns_none() {
        assert_eq!(parse_range_header("bytes=0-", 0), None);
        assert_eq!(parse_range_header("bytes=-500", 0), None);
    }

    #[test]
    fn parse_range_suffix_zero_returns_none() {
        assert_eq!(parse_range_header("bytes=-0", 1000), None);
    }

    #[test]
    fn parse_range_malformed_returns_none() {
        assert_eq!(parse_range_header("bytes=abc", 1000), None);
        assert_eq!(parse_range_header("bytes=", 1000), None);
        assert_eq!(parse_range_header("items=0-99", 1000), None);
        assert_eq!(parse_range_header("", 1000), None);
    }
}
