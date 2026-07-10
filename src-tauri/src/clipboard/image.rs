//! Image encoding, decoding, and dimension validation for clipboard content.
//!
//! Provides helpers to convert raw RGBA pixel data and dynamic images into
//! PNG-encoded bytes, with safety limits on pixel count and raw memory size
//! to prevent resource exhaustion from large clipboard images.

use crate::clipboard::content::ClipboardContent;
use crate::ErrorContext;
/// Hard cap for decoded image pixels to avoid OOM on very large screenshots.
pub const MAX_CLIPBOARD_IMAGE_PIXELS: u64 = 32 * 1024 * 1024;

/// Hard cap for decoded RGBA bytes (width x height x 4).
pub const MAX_CLIPBOARD_IMAGE_RAW_BYTES: u64 = 64 * 1024 * 1024;

/// Validate image dimensions against pixel and memory limits.
///
/// Returns the estimated raw RGBA byte count on success, or an error string
/// describing why the image is too large.
pub fn validate_image_dimensions(width: u32, height: u32) -> Result<u64, String> {
    if width == 0 || height == 0 {
        return Err("Image dimensions are zero".to_string());
    }

    let pixel_count = (width as u64)
        .checked_mul(height as u64)
        .ok_or_else(|| "Image dimensions overflow".to_string())?;
    if pixel_count > MAX_CLIPBOARD_IMAGE_PIXELS {
        return Err(format!(
            "Image too large: {}x{} ({} pixels), limit is {} pixels",
            width, height, pixel_count, MAX_CLIPBOARD_IMAGE_PIXELS
        ));
    }

    let raw_bytes = pixel_count
        .checked_mul(4)
        .ok_or_else(|| "Image raw byte size overflow".to_string())?;
    if raw_bytes > MAX_CLIPBOARD_IMAGE_RAW_BYTES {
        return Err(format!(
            "Image raw size too large: {} bytes, limit is {} bytes",
            raw_bytes, MAX_CLIPBOARD_IMAGE_RAW_BYTES
        ));
    }

    Ok(raw_bytes)
}

/// Encode raw RGBA bytes as a PNG image in memory.
pub fn encode_rgba_as_png(rgba_bytes: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    use ::image::ImageEncoder;
    use std::io::Cursor;

    let mut png_bytes = Vec::new();
    {
        let mut cursor = Cursor::new(&mut png_bytes);
        let encoder = ::image::codecs::png::PngEncoder::new(&mut cursor);
        encoder
            .write_image(rgba_bytes, width, height, ::image::ExtendedColorType::Rgba8)
            .context("Failed to encode PNG")?;
    }
    Ok(png_bytes)
}

/// Convert a dynamic image to PNG bytes with dimension validation.
pub fn dynamic_image_to_png_bytes(image: &::image::DynamicImage) -> Result<Vec<u8>, String> {
    let width = image.width();
    let height = image.height();
    let _ = validate_image_dimensions(width, height)?;
    let rgba = image.to_rgba8();
    encode_rgba_as_png(rgba.as_raw(), width, height)
}

/// Decode raw image bytes (any format the `image` crate auto-detects) to a
/// PNG `ClipboardContent`. Returns `None` if decoding or PNG encoding fails.
pub fn decode_to_png_content(bytes: &[u8]) -> Option<ClipboardContent> {
    let image = ::image::load_from_memory(bytes).ok()?;
    let png_bytes = dynamic_image_to_png_bytes(&image).ok()?;
    Some(ClipboardContent::BinaryFile {
        data: png_bytes,
        extension: "png".to_string(),
    })
}

/// Convert arboard image data to PNG bytes with dimension and buffer-size checks.
pub fn image_to_png_bytes(image_data: &arboard::ImageData) -> Result<Vec<u8>, String> {
    let width = u32::try_from(image_data.width)
        .map_err(|_| format!("Invalid image width: {}", image_data.width))?;
    let height = u32::try_from(image_data.height)
        .map_err(|_| format!("Invalid image height: {}", image_data.height))?;
    let expected_raw_len = validate_image_dimensions(width, height)? as usize;
    if image_data.bytes.len() < expected_raw_len {
        return Err(format!(
            "Image byte buffer too short: expected at least {}, got {}",
            expected_raw_len,
            image_data.bytes.len()
        ));
    }
    let rgba_bytes = &image_data.bytes[..expected_raw_len];
    encode_rgba_as_png(rgba_bytes, width, height)
}
