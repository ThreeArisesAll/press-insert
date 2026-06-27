//! Offline video thumbnail generation.
//!
//! macOS: shells out to `qlmanage -t` (QuickLook) which uses AVFoundation
//! under the hood and supports containers WKWebView cannot demux (MKV, AVI).
//! `qlmanage` can hang on some inputs, so a hard timeout kills the child
//! after `QLMANAGE_TIMEOUT` to avoid blocking the backend indefinitely.
//!
//! Windows: not yet implemented. WebView2 already supports more containers
//! via bundled ffmpeg, so the urgency is lower.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// Maximum wall-clock time to wait for `qlmanage` before killing it.
const QLMANAGE_TIMEOUT: Duration = Duration::from_secs(30);

/// Generate a first-frame JPEG thumbnail for a video file.
///
/// Returns the absolute path to the generated thumbnail, or `None` on
/// failure (subprocess error, timeout, image decode failure, or non-macOS).
///
/// On macOS, uses `qlmanage -t -s 640 -o <outdir> <file>`. qlmanage writes
/// a `<input_basename>.png` into `out_dir`, which is then converted to JPEG
/// via the shared image pipeline and renamed into a unique target path.
#[cfg(target_os = "macos")]
pub fn generate_video_thumbnail(video_path: &Path, out_dir: &Path) -> Option<PathBuf> {
    use std::process::Command;

    if !out_dir.exists() {
        std::fs::create_dir_all(out_dir).ok()?;
    }

    // Validate the basename BEFORE spawning qlmanage so a malformed path
    // fails fast instead of launching a subprocess that will be ignored.
    let basename = video_path.file_stem()?.to_str()?;

    let mut child = Command::new("qlmanage")
        .args(["-t", "-s", "640", "-o"])
        .arg(out_dir)
        .arg(video_path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .ok()?;

    let deadline = Instant::now() + QLMANAGE_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    log::warn!(
                        "[video_thumb] qlmanage timed out after {}s",
                        QLMANAGE_TIMEOUT.as_secs()
                    );
                    return None;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => return None,
        }
    };

    if !status.success() {
        log::warn!("[video_thumb] qlmanage exited non-zero: {status}");
        return None;
    }

    // qlmanage writes <basename>.png into out_dir.
    let qlmanage_output = out_dir.join(format!("{basename}.png"));
    if !qlmanage_output.exists() {
        log::warn!("[video_thumb] qlmanage produced no output file");
        return None;
    }

    let png_bytes = std::fs::read(&qlmanage_output).ok()?;
    let _ = std::fs::remove_file(&qlmanage_output);

    let jpeg_bytes = crate::file_utils::compress_and_resize_image(
        &png_bytes,
        crate::database::THUMBNAIL_MAX_WIDTH,
        crate::database::THUMBNAIL_MAX_HEIGHT,
        crate::database::THUMBNAIL_JPEG_QUALITY,
    )
    .ok()?;

    let target_name = format!(
        "video_thumb_{}.jpg",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let target_path = out_dir.join(target_name);
    std::fs::write(&target_path, &jpeg_bytes).ok()?;
    Some(target_path)
}

#[cfg(not(target_os = "macos"))]
pub fn generate_video_thumbnail(_video_path: &Path, _out_dir: &Path) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    // On non-macOS the implementation is a stub that always returns None;
    // this is the only deterministic path. The macOS `qlmanage` codepath is
    // an integration concern (it shells out and can hang) and is exercised
    // manually rather than in unit tests.
    #[cfg(not(target_os = "macos"))]
    #[test]
    fn generate_thumbnail_returns_none_on_non_macos() {
        use super::*;
        let tmp = tempfile::tempdir().unwrap();
        let result = generate_video_thumbnail(Path::new("/nonexistent/video.mp4"), tmp.path());
        assert!(result.is_none());
    }
}
