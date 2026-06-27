//! Video container inspection utilities.
//!
//! Probes MP4/MOV/M4V files to extract:
//!   - Actual video codec (H.264, H.265, AV1, VP9, etc.)
//!   - `moov` atom position (for faststart optimization check)
//!
//! Used by `probe_video_codec` to warn users about codecs the platform
//! webview cannot decode (e.g. H.265 on Windows without HEVC Video
//! Extensions, AV1 on older macOS).
//!
//! Codec detection uses two complementary paths:
//!   1. mp4parse (`CodecType`) — robust full parse for H.264/AV1/VP9/VP8/MP4V.
//!   2. Manual `stsd` fourcc sniff — fills the HEVC gap (mp4parse has no
//!      HEVC variant in any version) and acts as a fallback when mp4parse
//!      returns `Unknown`.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

/// Detected video codec family.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VideoCodec {
    H264,
    H265,
    Av1,
    Vp9,
    Vp8,
    Mpeg4Part2,
    Unknown,
}

/// Result of probing a video container.
#[derive(Debug, Clone)]
pub struct VideoProbeResult {
    pub codec: VideoCodec,
    /// True if `moov` atom appears before `mdat` (faststart-optimized).
    /// False means metadata is at file end — webview must issue Range
    /// requests to walk backward, slow for large files.
    pub faststart: bool,
}

/// File extensions that this module can probe.
pub const PROBEABLE_EXTENSIONS: &[&str] = &["mp4", "mov", "m4v"];

/// Returns true if the path's extension is probeable.
pub fn is_probeable(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    PROBEABLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

/// Probe a video file's codec and moov position.
///
/// Returns `None` only for non-probeable extensions or unreadable files.
/// Errors from the underlying parsers are swallowed — probing is advisory,
/// not authoritative; a `VideoCodec::Unknown` result means "could not
/// determine", not "no video".
pub fn probe_video(path: &Path) -> Option<VideoProbeResult> {
    if !is_probeable(path) {
        return None;
    }

    // Path 1: mp4parse for well-known codecs.
    let parsed_codec = probe_with_mp4parse(path).unwrap_or(VideoCodec::Unknown);

    // Path 2: fourcc sniff fills HEVC gap + fallback for Unknown.
    let codec = if parsed_codec != VideoCodec::Unknown {
        parsed_codec
    } else {
        sniff_video_codec(path).unwrap_or(VideoCodec::Unknown)
    };

    let faststart = check_faststart(path).unwrap_or(false);

    Some(VideoProbeResult { codec, faststart })
}

fn probe_with_mp4parse(path: &Path) -> Option<VideoCodec> {
    let file = std::fs::File::open(path).ok()?;
    let mut reader = std::io::BufReader::new(file);
    let context = mp4parse::read_mp4(&mut reader).ok()?;
    let codec_type = context
        .tracks
        .iter()
        .find(|t| t.track_type == mp4parse::TrackType::Video)
        .and_then(|t| t.stsd.as_ref())?
        .descriptions
        .iter()
        .find_map(|e| match e {
            mp4parse::SampleEntry::Video(v) => Some(&v.codec_type),
            _ => None,
        })?;
    Some(map_codec_type(codec_type))
}

fn map_codec_type(c: &mp4parse::CodecType) -> VideoCodec {
    use mp4parse::CodecType;
    match c {
        CodecType::H264 => VideoCodec::H264,
        CodecType::AV1 => VideoCodec::Av1,
        CodecType::VP9 => VideoCodec::Vp9,
        CodecType::VP8 => VideoCodec::Vp8,
        CodecType::MP4V => VideoCodec::Mpeg4Part2,
        // H263, EncryptedVideo, Unknown and audio types are not actionable
        // for our platform-warning set; defer to the fourcc sniff fallback.
        _ => VideoCodec::Unknown,
    }
}

/// Walk top-level ISO BMFF boxes to find the first box with the given name.
/// Returns `(offset, size)` of the box header, or `None` if not found.
fn find_top_level_box(path: &Path, name: &str) -> Option<(u64, u64)> {
    let mut file = std::fs::File::open(path).ok()?;
    let file_size = file.metadata().ok()?.len();
    let mut offset: u64 = 0;
    while offset + 8 <= file_size {
        let mut header = [0u8; 8];
        file.seek(SeekFrom::Start(offset)).ok()?;
        if file.read_exact(&mut header).is_err() {
            return None;
        }
        let size = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as u64;
        let kind = std::str::from_utf8(&header[4..8]).unwrap_or("");
        if kind == name {
            return Some((offset, size));
        }
        if size < 8 {
            return None;
        }
        offset += size;
    }
    None
}

/// Recursively scan a box body slice for `stsd` boxes and collect the first
/// sample-entry fourcc from each. ISO BMFF container boxes are recursed;
/// `stsd` is parsed as a leaf (its body is version/flags + count + entries,
/// not nested boxes at this level).
fn scan_for_stsd_fourccs(data: &[u8], results: &mut Vec<[u8; 4]>) {
    let mut offset = 0usize;
    while offset + 8 <= data.len() {
        let size = u32::from_be_bytes([
            data[offset],
            data[offset + 1],
            data[offset + 2],
            data[offset + 3],
        ]) as usize;
        let kind = &data[offset + 4..offset + 8];
        let kind_str = std::str::from_utf8(kind).unwrap_or("");
        if size < 8 || offset + size > data.len() {
            break;
        }
        if kind_str == "stsd" {
            // stsd layout: [8 header][4 ver/flags][4 entry_count][entry...]
            // First entry: [4 size][4 fourcc]. Fourcc at offset +20.
            let fcc_start = offset + 20;
            if fcc_start + 4 <= data.len() {
                let mut fcc = [0u8; 4];
                fcc.copy_from_slice(&data[fcc_start..fcc_start + 4]);
                results.push(fcc);
            }
        } else if is_container_box(kind_str) {
            scan_for_stsd_fourccs(&data[offset + 8..offset + size], results);
        }
        offset += size;
    }
}

/// ISO BMFF structural container boxes whose body is a sequence of boxes.
fn is_container_box(name: &str) -> bool {
    matches!(
        name,
        "moov"
            | "trak"
            | "mdia"
            | "minf"
            | "stbl"
            | "edts"
            | "udta"
            | "dinf"
            | "mvex"
            | "moof"
            | "traf"
            | "mfra"
            | "tref"
            | "iprp"
            | "ipco"
            | "strk"
    )
}

fn map_fourcc(fcc: &[u8; 4]) -> VideoCodec {
    match fcc {
        b"avc1" | b"avc3" => VideoCodec::H264,
        b"hvc1" | b"hev1" => VideoCodec::H265,
        b"av01" => VideoCodec::Av1,
        b"vp08" => VideoCodec::Vp8,
        b"vp09" => VideoCodec::Vp9,
        b"mp4v" => VideoCodec::Mpeg4Part2,
        _ => VideoCodec::Unknown,
    }
}

/// Sniff the video codec by locating `moov` and scanning for `stsd` sample
/// entry fourccs. Reads at most 64 MiB of `moov` body to bound memory.
fn sniff_video_codec(path: &Path) -> Option<VideoCodec> {
    let (moov_offset, moov_size) = find_top_level_box(path, "moov")?;
    let body_start = moov_offset + 8;
    let body_len = (moov_size.saturating_sub(8)).min(64 * 1024 * 1024) as usize;

    let mut file = std::fs::File::open(path).ok()?;
    file.seek(SeekFrom::Start(body_start)).ok()?;
    let mut buf = vec![0u8; body_len];
    if file.read_exact(&mut buf).is_err() {
        // Truncated moov — scan what we managed to read.
        buf.truncate(buf.len().min(body_len));
    }

    let mut fourccs = Vec::new();
    scan_for_stsd_fourccs(&buf, &mut fourccs);
    fourccs
        .iter()
        .map(|fcc| map_fourcc(fcc))
        .find(|c| *c != VideoCodec::Unknown)
}

/// Walk top-level ISO BMFF boxes to determine if `moov` precedes `mdat`.
fn check_faststart(path: &Path) -> Option<bool> {
    let mut file = std::fs::File::open(path).ok()?;
    let file_size = file.metadata().ok()?.len();
    let mut offset: u64 = 0;
    let mut moov_seen = false;
    while offset + 8 <= file_size {
        let mut header = [0u8; 8];
        file.seek(SeekFrom::Start(offset)).ok()?;
        if file.read_exact(&mut header).is_err() {
            return None;
        }
        let size = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as u64;
        let kind = &header[4..8];
        let box_name = std::str::from_utf8(kind).unwrap_or("");
        match box_name {
            "moov" => moov_seen = true,
            "mdat" => return Some(moov_seen),
            _ => {}
        }
        if size < 8 {
            return None;
        }
        offset += size;
    }
    Some(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_probeable_accepts_mp4_mov_m4v() {
        assert!(is_probeable(Path::new("/tmp/a.mp4")));
        assert!(is_probeable(Path::new("/tmp/a.MOV")));
        assert!(is_probeable(Path::new("/tmp/a.m4v")));
    }

    #[test]
    fn is_probeable_rejects_other_formats() {
        assert!(!is_probeable(Path::new("/tmp/a.mkv")));
        assert!(!is_probeable(Path::new("/tmp/a.avi")));
        assert!(!is_probeable(Path::new("/tmp/a.png")));
        assert!(!is_probeable(Path::new("/tmp/noext")));
    }

    #[test]
    fn probe_video_returns_none_for_nonprobeable_extension() {
        // Non-probeable extension short-circuits to None before opening.
        assert!(probe_video(Path::new("/nonexistent/v.mkv")).is_none());
    }

    #[test]
    fn map_codec_type_translates_known_variants() {
        use mp4parse::CodecType;
        assert_eq!(map_codec_type(&CodecType::H264), VideoCodec::H264);
        assert_eq!(map_codec_type(&CodecType::AV1), VideoCodec::Av1);
        assert_eq!(map_codec_type(&CodecType::VP9), VideoCodec::Vp9);
        assert_eq!(map_codec_type(&CodecType::VP8), VideoCodec::Vp8);
        assert_eq!(map_codec_type(&CodecType::MP4V), VideoCodec::Mpeg4Part2);
        assert_eq!(map_codec_type(&CodecType::Unknown), VideoCodec::Unknown);
        assert_eq!(
            map_codec_type(&CodecType::EncryptedVideo),
            VideoCodec::Unknown
        );
        assert_eq!(map_codec_type(&CodecType::H263), VideoCodec::Unknown);
    }

    #[test]
    fn map_fourcc_translates_known_fourccs() {
        assert_eq!(map_fourcc(b"avc1"), VideoCodec::H264);
        assert_eq!(map_fourcc(b"avc3"), VideoCodec::H264);
        assert_eq!(map_fourcc(b"hvc1"), VideoCodec::H265);
        assert_eq!(map_fourcc(b"hev1"), VideoCodec::H265);
        assert_eq!(map_fourcc(b"av01"), VideoCodec::Av1);
        assert_eq!(map_fourcc(b"vp09"), VideoCodec::Vp9);
        assert_eq!(map_fourcc(b"vp08"), VideoCodec::Vp8);
        assert_eq!(map_fourcc(b"mp4v"), VideoCodec::Mpeg4Part2);
        assert_eq!(map_fourcc(b"XXXX"), VideoCodec::Unknown);
    }

    /// Build a nested ISO BMFF box: outer name wrapping inner bytes.
    fn wrap_box(outer: &str, inner: &[u8]) -> Vec<u8> {
        let size = 8 + inner.len() as u32;
        let mut out = Vec::with_capacity(8 + inner.len());
        out.extend_from_slice(&size.to_be_bytes());
        out.extend_from_slice(outer.as_bytes());
        out.extend_from_slice(inner);
        out
    }

    /// Build an `stsd` box with one sample entry carrying the given fourcc.
    fn make_stsd(fourcc: &[u8; 4]) -> Vec<u8> {
        // [8 header][4 ver/flags][4 entry_count=1][8 entry: size=8 + fourcc]
        let mut stsd = Vec::new();
        stsd.extend_from_slice(&24u32.to_be_bytes()); // size
        stsd.extend_from_slice(b"stsd");
        stsd.extend_from_slice(&[0u8; 4]); // version + flags
        stsd.extend_from_slice(&1u32.to_be_bytes()); // entry_count
        stsd.extend_from_slice(&8u32.to_be_bytes()); // entry size
        stsd.extend_from_slice(fourcc);
        stsd
    }

    #[test]
    fn sniff_video_codec_detects_hevc_via_hvc1() {
        let stsd = make_stsd(b"hvc1");
        let stbl = wrap_box("stbl", &stsd);
        let minf = wrap_box("minf", &stbl);
        let mdia = wrap_box("mdia", &minf);
        let trak = wrap_box("trak", &mdia);
        let moov = wrap_box("moov", &trak);

        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &moov).unwrap();

        assert_eq!(sniff_video_codec(tmp.path()), Some(VideoCodec::H265));
    }

    #[test]
    fn sniff_video_codec_detects_h264_via_avc1() {
        let stsd = make_stsd(b"avc1");
        let stbl = wrap_box("stbl", &stsd);
        let minf = wrap_box("minf", &stbl);
        let mdia = wrap_box("mdia", &minf);
        let trak = wrap_box("trak", &mdia);
        let moov = wrap_box("moov", &trak);

        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &moov).unwrap();

        assert_eq!(sniff_video_codec(tmp.path()), Some(VideoCodec::H264));
    }

    #[test]
    fn sniff_video_codec_returns_none_without_moov() {
        let mdat = wrap_box("mdat", &[0u8; 8]);
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &mdat).unwrap();
        assert_eq!(sniff_video_codec(tmp.path()), None);
    }

    #[test]
    fn check_faststart_detects_moov_before_mdat() {
        let mut bytes = Vec::new();
        for box_name in &["ftyp", "moov", "mdat"] {
            bytes.extend_from_slice(&16u32.to_be_bytes());
            bytes.extend_from_slice(box_name.as_bytes());
            bytes.extend_from_slice(&[0u8; 8]);
        }
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &bytes).unwrap();
        assert_eq!(check_faststart(tmp.path()), Some(true));
    }

    #[test]
    fn check_faststart_detects_mdat_before_moov() {
        let mut bytes = Vec::new();
        for box_name in &["ftyp", "mdat", "moov"] {
            bytes.extend_from_slice(&16u32.to_be_bytes());
            bytes.extend_from_slice(box_name.as_bytes());
            bytes.extend_from_slice(&[0u8; 8]);
        }
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &bytes).unwrap();
        assert_eq!(check_faststart(tmp.path()), Some(false));
    }
}
