//! Bounded file responses using Tauri's asset scope. Tauri's built-in asset
//! handler buffers an entire no-Range file, so the bounded responder stays here.
use percent_encoding::percent_decode_str;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};
use tauri::{
    http::{Method, Request, Response},
    Manager, Runtime, UriSchemeContext,
};

pub const SCHEME: &str = "pi-media";
const MAX_FULL_RESPONSE: u64 = 64 * 1024 * 1024;
const MAX_RANGE_RESPONSE: u64 = 1024 * 1024;

fn extract_file_path(uri: &str) -> Option<PathBuf> {
    let parsed = url::Url::parse(uri).ok()?;
    if !matches!(
        (parsed.scheme(), parsed.host_str()),
        ("pi-media", Some("localhost")) | ("http", Some("pi-media.localhost"))
    ) {
        return None;
    }
    let encoded = parsed.path().strip_prefix('/')?;
    let decoded = percent_decode_str(encoded).decode_utf8().ok()?;
    if decoded.is_empty() {
        return None;
    }
    Some(PathBuf::from(decoded.as_ref()))
}

fn parse_range_header(value: &str, total: u64) -> Option<(u64, u64)> {
    if total == 0 {
        return None;
    }
    let (start, end) = value.strip_prefix("bytes=")?.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((total.saturating_sub(suffix), total - 1));
    }
    let start: u64 = start.parse().ok()?;
    let end = if end.is_empty() {
        total - 1
    } else {
        end.parse::<u64>().ok()?.min(total - 1)
    };
    if start >= total || start > end {
        return None;
    }
    Some((start, end))
}

fn empty_response(status: u16) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Length", "0")
        .body(Vec::new())
        .expect("static response")
}

pub(crate) fn authorized_media_path<R: Runtime>(
    app: &tauri::AppHandle<R>,
    raw: &Path,
) -> Result<PathBuf, crate::error::PressInsertError> {
    if !app.asset_protocol_scope().is_allowed(raw) {
        return Err(crate::error::PressInsertError::PermissionDenied(
            "File is not authorized for media access".into(),
        ));
    }
    let path = std::fs::canonicalize(raw)?;
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err(crate::error::PressInsertError::PermissionDenied(
            "File is not authorized for media access".into(),
        ));
    }
    Ok(path)
}

pub(crate) fn validate_media_grants<R: Runtime>(
    app: &tauri::AppHandle<R>,
    file: &Option<String>,
    thumbnail: &Option<String>,
) -> Result<(), crate::error::PressInsertError> {
    for raw in [file, thumbnail]
        .into_iter()
        .flatten()
        .filter(|p| !p.trim().is_empty())
    {
        authorized_media_path(app, Path::new(raw.trim()))?;
    }
    Ok(())
}

/// Existing native database references are also grants; no IPC grants arbitrary
/// paths. Native file dialogs add selected files to this same Tauri scope.
pub(crate) fn allow_content_media<R: Runtime>(
    app: &tauri::AppHandle<R>,
    content: &crate::database::Content,
) -> Result<(), crate::error::PressInsertError> {
    for raw in [&content.file_path, &content.thumbnail_path]
        .into_iter()
        .flatten()
    {
        match std::fs::canonicalize(raw) {
            Ok(path) => app
                .asset_protocol_scope()
                .allow_file(path)
                .map_err(|error| {
                    crate::error::PressInsertError::Internal(format!(
                        "Media authorization failed: {error}"
                    ))
                })?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                app.asset_protocol_scope()
                    .allow_file(raw)
                    .map_err(|error| {
                        crate::error::PressInsertError::Internal(format!(
                            "Media authorization failed: {error}"
                        ))
                    })?;
            }
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn respond(scope: &tauri::scope::fs::Scope, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    if request.method() != Method::GET && request.method() != Method::HEAD {
        return empty_response(405);
    }
    let Some(path) = extract_file_path(&request.uri().to_string()) else {
        return empty_response(400);
    };
    if !scope.is_allowed(&path) {
        return empty_response(403);
    }
    let Ok(path) = std::fs::canonicalize(path) else {
        return empty_response(404);
    };
    if !scope.is_allowed(&path) {
        return empty_response(403);
    }
    let Ok(mut file) = File::open(&path) else {
        return empty_response(404);
    };
    let Ok(metadata) = file.metadata() else {
        return empty_response(404);
    };
    if !metadata.is_file() {
        return empty_response(404);
    }
    let total = metadata.len();
    let mime = crate::file_utils::infer_mime(path.to_string_lossy().as_ref())
        .unwrap_or_else(|| "application/octet-stream".into());
    let mut builder = Response::builder()
        .header("Content-Type", mime)
        .header("Accept-Ranges", "bytes");
    if request.method() == Method::HEAD {
        return builder
            .status(200)
            .header("Content-Length", total)
            .body(vec![])
            .expect("HEAD response");
    }
    let range = request.headers().get("range");
    let (start, end, status) = if let Some(range) = range {
        let Some((start, end)) = range
            .to_str()
            .ok()
            .and_then(|r| parse_range_header(r, total))
        else {
            return Response::builder()
                .status(416)
                .header("Content-Range", format!("bytes */{total}"))
                .header("Content-Length", "0")
                .body(vec![])
                .expect("416 response");
        };
        (
            start,
            end.min(start.saturating_add(MAX_RANGE_RESPONSE - 1)),
            206,
        )
    } else {
        // Do not return a truncated 200 with a false Content-Length. Large
        // video/audio clients must request ranges; HEAD exposes the full size.
        if total > MAX_FULL_RESPONSE {
            return empty_response(413);
        }
        (0, total.saturating_sub(1), 200)
    };
    let length = if total == 0 { 0 } else { end - start + 1 };
    let mut bytes = vec![0; length as usize];
    if file
        .seek(SeekFrom::Start(start))
        .and_then(|_| file.read_exact(&mut bytes))
        .is_err()
    {
        return empty_response(500);
    }
    builder = builder.status(status).header("Content-Length", bytes.len());
    if status == 206 {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{total}"));
    }
    builder.body(bytes).expect("file response")
}

pub fn handle_request<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    respond(&ctx.app_handle().asset_protocol_scope(), request)
}

#[cfg(all(test, feature = "tauri-test"))]
mod tests {
    use super::*;
    fn request(path: &Path, range: Option<&str>) -> Request<Vec<u8>> {
        let encoded: String = percent_encoding::utf8_percent_encode(
            path.to_str().unwrap(),
            percent_encoding::NON_ALPHANUMERIC,
        )
        .to_string();
        let mut builder = Request::builder().uri(format!("pi-media://localhost/{encoded}"));
        if let Some(range) = range {
            builder = builder.header("Range", range);
        }
        builder.body(vec![]).unwrap()
    }

    #[test]
    fn authorization_ranges_and_body_lengths_are_enforced() {
        let app = tauri::test::mock_app();
        let scope = app.asset_protocol_scope();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("合法 + 空 格.mp4");
        std::fs::write(&path, (0..100).collect::<Vec<u8>>()).unwrap();
        assert_eq!(respond(&scope, request(&path, None)).status(), 403);
        scope.allow_file(&path).unwrap();
        let full = respond(&scope, request(&path, None));
        assert_eq!(full.status(), 200);
        assert_eq!(full.body().len(), 100);
        for (range, expected) in [
            ("bytes=5-9", vec![5, 6, 7, 8, 9]),
            ("bytes=98-", vec![98, 99]),
            ("bytes=-2", vec![98, 99]),
        ] {
            let partial = respond(&scope, request(&path, Some(range)));
            assert_eq!(partial.status(), 206);
            assert_eq!(partial.body(), &expected);
            assert_eq!(
                partial.headers()["Content-Length"]
                    .to_str()
                    .unwrap()
                    .parse::<usize>()
                    .unwrap(),
                partial.body().len()
            );
        }
        for range in [
            "bytes=100-",
            "bytes=9-5",
            "bytes=-0",
            "bytes=0-2,4-6",
            "bad",
        ] {
            let rejected = respond(&scope, request(&path, Some(range)));
            assert_eq!(rejected.status(), 416);
            assert!(rejected.body().is_empty());
        }
        let sibling = dir.path().join("secret.txt");
        std::fs::write(&sibling, b"secret").unwrap();
        assert_eq!(respond(&scope, request(&sibling, None)).status(), 403);
    }

    #[test]
    fn sparse_large_video_has_bounded_ranges_and_honest_no_range_response() {
        let app = tauri::test::mock_app();
        let scope = app.asset_protocol_scope();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.mp4");
        File::create(&path)
            .unwrap()
            .set_len(4 * 1024 * 1024 * 1024)
            .unwrap();
        scope.allow_file(&path).unwrap();
        let head_request = Request::builder()
            .method("HEAD")
            .uri(request(&path, None).uri().clone())
            .body(vec![])
            .unwrap();
        let head = respond(&scope, head_request);
        assert_eq!(head.status(), 200);
        assert_eq!(head.headers()["Content-Length"], "4294967296");
        assert!(head.body().is_empty());
        let post = Request::builder()
            .method("POST")
            .uri(request(&path, None).uri().clone())
            .body(vec![])
            .unwrap();
        assert_eq!(respond(&scope, post).status(), 405);
        let no_range = respond(&scope, request(&path, None));
        assert_eq!(no_range.status(), 413);
        assert!(no_range.body().is_empty());
        for range in ["bytes=0-", "bytes=-4000000000", "bytes=100-999999999"] {
            let response = respond(&scope, request(&path, Some(range)));
            assert_eq!(response.status(), 206);
            assert_eq!(response.body().len(), MAX_RANGE_RESPONSE as usize);
        }
    }

    #[cfg(unix)]
    #[test]
    fn retargeted_symlink_does_not_authorize_another_file() {
        let app = tauri::test::mock_app();
        let scope = app.asset_protocol_scope();
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first.png");
        let second = dir.path().join("secret.png");
        let link = dir.path().join("link.png");
        std::fs::write(&first, b"first").unwrap();
        std::fs::write(&second, b"secret").unwrap();
        std::os::unix::fs::symlink(&first, &link).unwrap();
        scope
            .allow_file(std::fs::canonicalize(&link).unwrap())
            .unwrap();
        std::fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(&second, &link).unwrap();
        assert_eq!(respond(&scope, request(&link, None)).status(), 403);
    }
}
