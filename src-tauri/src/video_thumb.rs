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

/// Windows: uses `IShellItemImageFactory` (Vista+) — the Shell-native
/// thumbnail extractor, symmetric to macOS `qlmanage`. Covers all containers
/// Shell knows about (mp4/mkv/avi/wmv/flv/mpeg/ts/etc.) without bundling
/// ffmpeg or implementing per-codec decoders. Relies on installed codec
/// packs (e.g. HEVC Video Extensions); missing codecs surface as `None`
/// which the frontend renders as a "thumbnail failed" overlay.
#[cfg(target_os = "windows")]
pub fn generate_video_thumbnail(video_path: &Path, out_dir: &Path) -> Option<PathBuf> {
    use windows::core::{Interface, PCWSTR};
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        DeleteDC, DeleteObject, GetDIBits, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        IShellItem, IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
    };

    if !out_dir.exists() {
        std::fs::create_dir_all(out_dir).ok()?;
    }

    // COM must be initialized on the calling thread. spawn_blocking threads
    // are reused, so we init+uninit per call to be safe. S_FALSE / changed-mode
    // are non-fatal — the apartment is already there.
    let _ = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };

    // Scope all COM work so Drop runs before CoUninitializeEx.
    let result = (|| -> Option<PathBuf> {
        // Wide path for the Shell API.
        let wide: Vec<u16> = video_path
            .to_string_lossy()
            .encode_utf16()
            .chain(std::iter::once(0u16))
            .collect();
        let shell_item: IShellItem =
            unsafe { SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None) }.ok()?;
        let factory: IShellItemImageFactory = shell_item.cast().ok()?;

        // Request a thumbnail up to 640×400 — matches THUMBNAIL_MAX_WIDTH/HEIGHT
        // so the downstream image pipeline doesn't upscale.
        let hbmp =
            unsafe { factory.GetImage(SIZE { cx: 640, cy: 400 }, SIIGBF_BIGGERSIZEOK) }.ok()?;

        // Convert HBITMAP → BGRA pixels via GetDIBits on a compatible DC.
        let png_bytes = hbitmap_to_png(&hbmp)?;
        unsafe {
            let _ = DeleteObject(hbmp);
        }

        // Reuse the shared JPEG pipeline for consistent size/quality.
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
                .as_nanos(),
        );
        let target_path = out_dir.join(target_name);
        std::fs::write(&target_path, &jpeg_bytes).ok()?;
        Some(target_path)
    })();

    // CoUninitialize must be called once for each successful CoInitializeEx.
    unsafe {
        CoUninitialize();
    }
    result
}

/// Copy an HBITMAP into a PNG byte vector. Returns `None` on any GDI failure
/// or when the pixel format is not 32-bpp BGRA.
#[cfg(target_os = "windows")]
fn hbitmap_to_png(hbmp: &windows::Win32::Graphics::Gdi::HBITMAP) -> Option<Vec<u8>> {
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, GetDIBits, GetObjectW, SelectObject, BITMAP, DIB_RGB_COLORS,
    };

    // Probe dimensions first via GetObjectW.
    let mut bmp = BITMAP::default();
    let bytes_copied = unsafe {
        GetObjectW(
            *hbmp,
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut _ as _),
        )
    };
    if bytes_copied == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
        return None;
    }
    let width = bmp.bmWidth as u32;
    let height = bmp.bmHeight as u32;

    // Prepare a BITMAPINFO requesting 32-bpp BGRA (top-down via negative height).
    let mut bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width as i32,
            biHeight: -(height as i32), // top-down
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: width * height * 4,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        },
        bmiColors: [Default::default()],
    };

    let dc = unsafe { CreateCompatibleDC(None) }.ok()?;
    let old_sel = unsafe { SelectObject(dc, *hbmp) };

    let mut pixels = vec![0u8; (width * height * 4) as usize];
    let scanlines = unsafe {
        GetDIBits(
            dc,
            *hbmp,
            0,
            height,
            Some(pixels.as_mut_ptr() as _),
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };
    unsafe {
        let _ = SelectObject(dc, old_sel);
    }
    unsafe {
        let _ = DeleteDC(dc);
    }

    if scanlines == 0 {
        return None;
    }

    // BGRA → RGBA for the `image` crate.
    for chunk in pixels.chunks_exact_mut(4) {
        chunk.swap(0, 2); // B ↔ R
    }

    let img = image::RgbaImage::from_raw(width, height, pixels)?;
    let mut out = std::io::Cursor::new(Vec::with_capacity((width * height * 4) as usize / 2));
    image::DynamicImage::ImageRgba(img)
        .write_to(&mut out, image::ImageFormat::Png)
        .ok()?;
    Some(out.into_inner())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn generate_video_thumbnail(_video_path: &Path, _out_dir: &Path) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    // On non-macOS/non-Windows the implementation is a stub that always
    // returns None. The macOS `qlmanage` and Windows `IShellItemImageFactory`
    // codepaths are integration concerns (they shell out / call native APIs)
    // and are exercised manually rather than in unit tests.
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    #[test]
    fn generate_thumbnail_returns_none_on_unsupported_platform() {
        use super::*;
        let tmp = tempfile::tempdir().unwrap();
        let result = generate_video_thumbnail(Path::new("/nonexistent/video.mp4"), tmp.path());
        assert!(result.is_none());
    }
}
