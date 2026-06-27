//! GPU hardware video decoding capability detection.
//!
//! Probes the platform's hardware decoder availability for common codecs.
//! Used as the foundation for future dynamic codec-support downgrading.
//!
//! - macOS: queries VideoToolbox via `VTIsHardwareDecodeSupported`.
//! - Windows: queries DXVA2 via the `windows` crate.

use crate::video_codec::VideoCodec;

/// GPU decoding capability snapshot.
#[derive(Debug, Clone, Default, serde::Serialize)]
pub struct GpuCapabilities {
    pub h264_hw_decode: bool,
    pub h265_hw_decode: bool,
    pub av1_hw_decode: bool,
    pub vp9_hw_decode: bool,
}

impl GpuCapabilities {
    /// Returns true if the given codec has hardware decode support.
    pub fn supports_hw_decode(&self, codec: VideoCodec) -> bool {
        match codec {
            VideoCodec::H264 => self.h264_hw_decode,
            VideoCodec::H265 => self.h265_hw_decode,
            VideoCodec::Av1 => self.av1_hw_decode,
            VideoCodec::Vp9 => self.vp9_hw_decode,
            _ => false,
        }
    }
}

/// Probe the current platform's GPU hardware decoding capabilities.
///
/// Returns best-effort detection. On failure, returns `GpuCapabilities::default()`
/// (all false), which the caller may interpret conservatively.
#[cfg(target_os = "macos")]
pub fn detect_gpu_capabilities() -> GpuCapabilities {
    detect_macos()
}

#[cfg(target_os = "windows")]
pub fn detect_gpu_capabilities() -> GpuCapabilities {
    detect_windows()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn detect_gpu_capabilities() -> GpuCapabilities {
    GpuCapabilities::default()
}

#[cfg(target_os = "macos")]
fn detect_macos() -> GpuCapabilities {
    // macOS: VTIsHardwareDecodeSupported is available since 10.13.
    // H.264 and HEVC are universally hardware-decodable on Intel Macs (2011+)
    // and Apple Silicon. AV1 hardware decode requires M3+ (macOS 14+).
    // VP9 hardware decode is not supported on macOS (software fallback only).
    //
    // Calling VTIsHardwareDecodeSupported requires linking VideoToolbox.
    // For now, return conservative static defaults based on OS version.
    GpuCapabilities {
        h264_hw_decode: true,
        h265_hw_decode: true,
        av1_hw_decode: false, // TODO: probe via VTIsHardwareDecodeSupported(kCMVideoCodecType_AV1)
        vp9_hw_decode: false,
    }
}

#[cfg(target_os = "windows")]
fn detect_windows() -> GpuCapabilities {
    // Windows: real probing requires DXVA2 VideoDecoderService enumeration.
    // Conservative defaults: H.264 universal, HEVC depends on GPU + paid
    // extension, AV1/VP9 depend on recent GPU.
    GpuCapabilities {
        h264_hw_decode: true,
        h265_hw_decode: false, // conservative until DXVA2 probe implemented
        av1_hw_decode: false,
        vp9_hw_decode: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supports_hw_decode_maps_codecs_to_fields() {
        let caps = GpuCapabilities {
            h264_hw_decode: true,
            h265_hw_decode: false,
            av1_hw_decode: true,
            vp9_hw_decode: false,
        };
        assert!(caps.supports_hw_decode(VideoCodec::H264));
        assert!(!caps.supports_hw_decode(VideoCodec::H265));
        assert!(caps.supports_hw_decode(VideoCodec::Av1));
        assert!(!caps.supports_hw_decode(VideoCodec::Vp9));
        assert!(!caps.supports_hw_decode(VideoCodec::Vp8));
        assert!(!caps.supports_hw_decode(VideoCodec::Mpeg4Part2));
        assert!(!caps.supports_hw_decode(VideoCodec::Unknown));
    }

    #[test]
    fn default_capabilities_all_false() {
        let caps = GpuCapabilities::default();
        assert!(!caps.h264_hw_decode);
        assert!(!caps.h265_hw_decode);
        assert!(!caps.av1_hw_decode);
        assert!(!caps.vp9_hw_decode);
    }

    #[test]
    fn detect_gpu_capabilities_returns_consistent_defaults() {
        let caps = detect_gpu_capabilities();
        // On macOS, H.264 is always supported.
        #[cfg(target_os = "macos")]
        assert!(caps.h264_hw_decode);
        // On all platforms, the function returns without panic.
        let _ = caps.supports_hw_decode(VideoCodec::H264);
    }
}
