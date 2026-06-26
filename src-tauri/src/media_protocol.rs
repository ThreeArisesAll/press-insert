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
use tauri::http::{Request, Response};
use tauri::{Runtime, UriSchemeContext};

pub const SCHEME: &str = "pi-media";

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

/// Handler for the `pi-media://` URI scheme protocol.
///
/// Returns the file's bytes with a `Content-Type` derived from its extension.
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

    match std::fs::read(&file_path) {
        Ok(bytes) => {
            let mime = crate::file_utils::infer_mime(&file_path)
                .unwrap_or_else(|| "application/octet-stream".to_string());
            Response::builder()
                .status(200)
                .header("Content-Type", &mime)
                .body(bytes)
                .unwrap_or_else(|_| empty_response(500))
        }
        Err(e) => {
            log::warn!("[pi-media] failed to read {}: {}", file_path, e);
            empty_response(404)
        }
    }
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
