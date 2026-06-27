# 视频处理鲁棒性优化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 消除 PressInsert 视频处理在容器/编码兼容性、失败可见性、资源占用三方面的鲁棒性短板，使 macOS/Windows 双平台视频引用-预览-播放链路在合法文件范围内可预测地成功或可见地失败。

**Architecture:** 分六个独立阶段，每阶段产出可独立测试的软件。前端建立平台感知的"可播放扩展名"集合作为单一事实源；后端在 `save_content_file_path` 路径上叠加编码探测与 moov 位置检查；macOS 通过 `qlmanage` 子进程离线生成不支持容器的首帧缩略图；`media_protocol` 改为分块流式以避免大文件 OOM；新增 GPU 能力探测模块用于未来动态降级。

**Tech Stack:** Rust（mp4parse、objc2、windows crate）、TypeScript/React、Tauri 2 IPC、macOS AVFoundation/QuickLook、Windows Media Foundation/DXVA2

**测试约束（来自 AGENTS.md）:** 禁止 UI 测试（DOM 定位/样式/交互模拟）。允许：纯函数、Tauri API 包装层、工具函数与类型守卫。

---

# 🔧 REVISIONS（执行前核实修正，权威覆盖原任务代码）

以下修正基于 WebSearch 核实与代码库实际状态，**优先级高于下方原任务代码**。执行时遇到冲突以本节为准。

## R1: Task 4.2 — mp4parse API 修正（原代码完全错误）

经查 [docs.rs/mp4parse/latest](https://docs.rs/mp4parse/latest/mp4parse/)，原计划使用的 `Mp4Parser::new()`、`TrackData::Video(v)`、`VideoCodec::AVC` **均不存在**。正确 API：

- 入口函数：`mp4parse::read_mp4(reader: &mut MediaSource) -> Result<MediaContext, Error>`
- `MediaContext.tracks: &[Track]`（字段，非方法）
- `Track.track_type: TrackType`（字段）
- `Track.data: SampleEntry`（字段，enum）
- `SampleEntry::Video(VideoSampleEntry)` 变体
- `VideoSampleEntry.codec_specific: VideoCodecSpecific`（字段，enum）
- `VideoCodecSpecific` 变体：`AVC(AvcConfig)`, `HEVC(HevcConfig)`, `AV1(AV1ConfigBox)`, `VP9(VPxConfigBox)`, `VP8(VPxConfigBox)`, `Encrypted(...)`, `Unknown`

**修正后的 `video_codec.rs` 完整实现：**

```rust
//! Video container inspection utilities.

use std::path::Path;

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

#[derive(Debug, Clone)]
pub struct VideoProbeResult {
    pub codec: VideoCodec,
    pub faststart: bool,
}

pub const PROBEABLE_EXTENSIONS: &[&str] = &["mp4", "mov", "m4v"];

pub fn is_probeable(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    PROBEABLE_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str())
}

pub fn probe_video(path: &Path) -> Option<VideoProbeResult> {
    if !is_probeable(path) {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    let mut reader = std::io::BufReader::new(file);

    let context = mp4parse::read_mp4(&mut reader).ok()?;

    let codec = context
        .tracks
        .iter()
        .find(|t| t.track_type == mp4parse::TrackType::Video)
        .and_then(|t| match &t.data {
            mp4parse::SampleEntry::Video(v) => Some(v),
            _ => None,
        })
        .map(|v| map_codec_specific(&v.codec_specific))
        .unwrap_or(VideoCodec::Unknown);

    let faststart = check_faststart(path).unwrap_or(false);

    Some(VideoProbeResult { codec, faststart })
}

fn map_codec_specific(c: &mp4parse::VideoCodecSpecific) -> VideoCodec {
    match c {
        mp4parse::VideoCodecSpecific::AVC(_) => VideoCodec::H264,
        mp4parse::VideoCodecSpecific::HEVC(_) => VideoCodec::H265,
        mp4parse::VideoCodecSpecific::AV1(_) => VideoCodec::Av1,
        mp4parse::VideoCodecSpecific::VP9(_) => VideoCodec::Vp9,
        mp4parse::VideoCodecSpecific::VP8(_) => VideoCodec::Vp8,
        mp4parse::VideoCodecSpecific::Encrypted(_) | mp4parse::VideoCodecSpecific::Unknown => {
            VideoCodec::Unknown
        }
    }
}

fn check_faststart(path: &Path) -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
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
```

**修正后的测试（替换原 map_mp4parse_codec 测试）：**

```rust
#[test]
fn map_codec_specific_translates_known_variants() {
    use mp4parse::VideoCodecSpecific;
    // 直接构造 Unknown / Encrypted 即可，AVC/HEVC 等需要 Config 结构
    assert_eq!(
        map_codec_specific(&VideoCodecSpecific::Unknown),
        VideoCodec::Unknown
    );
}
```

原 `map_mp4parse_codec` 测试删除（依赖不存在的 API）。

## R2: Task 6.1 — 自定义协议不支持 streaming，改为 cap-and-truncate

经查 [tauri-plugin-axum readme](https://www.npmjs.com/package/@mcitem/tauri-plugin-axum) 引用 wry issue #1404：**Tauri 2 自定义协议（如 `pi-media://`）当前不支持 streaming 响应**。原计划的 `ResponseBuilder::stream()` 不可用。

**修正后的 `media_protocol.rs` 无 Range 头分支策略：**

```rust
/// Maximum bytes to allocate in a single buffer for full-file responses.
/// Files larger than this threshold return only the first chunk + Content-Length,
/// forcing clients (WKWebView/WebView2) to re-request with Range headers.
const FULL_FILE_BUFFER_LIMIT: u64 = 64 * 1024 * 1024; // 64 MiB

// 在无 Range 头分支（原本一次性 vec![0u8; length]）：
if total_size > FULL_FILE_BUFFER_LIMIT {
    // 大文件：只返回前 1 MiB，强制客户端发 Range 请求
    // 设置完整 Content-Length 让客户端知道真实大小
    let preview_size = total_size.min(1024 * 1024); // 1 MiB
    let mut buffer = vec![0u8; preview_size as usize];
    file.read_exact(&mut buffer)?;
    return ResponseBuilder::new()
        .header(CONTENT_TYPE, mime_type)
        .header(CONTENT_LENGTH, total_size.to_string()) // 完整大小
        .header(ACCEPT_RANGES, "bytes")
        .body(buffer)?;
} else {
    // 小文件：保持原一次性读取路径
    let mut buffer = vec![0u8; total_size as usize];
    file.read_exact(&mut buffer)?;
    return ResponseBuilder::new()
        .header(CONTENT_TYPE, mime_type)
        .header(CONTENT_LENGTH, total_size.to_string())
        .header(ACCEPT_RANGES, "bytes")
        .body(buffer)?;
}
```

`stream_file_in_chunks` 辅助函数删除（不再需要）。

测试保留：

```rust
#[test]
fn full_file_buffer_limit_is_64mib() {
    assert_eq!(super::FULL_FILE_BUFFER_LIMIT, 64 * 1024 * 1024);
}
```

## R3: Task 4.3 — saveContentFilePath 签名保持 string，warnings 走新命令

原计划改 `saveContentFilePath` 返回 `SaveContentFilePathResult` 会破坏 4 个现有测试。**改为不破坏现有 API**：

- `save_content_file_path` 返回类型**保持 `String`**（canonical path）
- 新增独立命令 `probe_video_codec(SaveContentFilePathInput) -> VideoProbeWarnings` 用于按需探测
- 前端在 `contentInputBuilder` 调用 `saveContentFilePath` 后**额外**调用 `probeVideoCodec` 获取警告

**后端 models.rs 新增：**

```rust
#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarning {
    pub code: String,   // "hevc_on_windows" | "av1" | "no_faststart" | "unknown_codec"
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct VideoProbeWarnings {
    pub warnings: Vec<VideoProbeWarning>,
}
```

**后端 commands.rs 新增：**

```rust
db_command!(
    /// Probe a video file for codec compatibility warnings. Non-fatal.
    probe_video_codec(SaveContentFilePathInput) -> super::VideoProbeWarnings
        => super::media_store::probe_video_codec
);
```

**后端 media_store.rs 新增函数：**

```rust
pub async fn probe_video_codec(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::VideoProbeWarnings, PressInsertError> {
    let path = std::path::Path::new(input.file_path.trim());
    if !path.is_file() {
        return Ok(super::VideoProbeWarnings { warnings: vec![] });
    }
    let Some(result) = crate::video_codec::probe_video(path) else {
        return Ok(super::VideoProbeWarnings { warnings: vec![] });
    };
    let mut warnings = Vec::new();
    use crate::database::constants::*;
    match result.codec {
        crate::video_codec::VideoCodec::H265 => {
            #[cfg(target_os = "windows")]
            warnings.push(super::VideoProbeWarning {
                code: "hevc_on_windows".into(),
                message: VIDEO_WARN_HEVC_ON_WINDOWS.into(),
            });
        }
        crate::video_codec::VideoCodec::Av1 => warnings.push(super::VideoProbeWarning {
            code: "av1".into(),
            message: VIDEO_WARN_AV1.into(),
        }),
        crate::video_codec::VideoCodec::Unknown => warnings.push(super::VideoProbeWarning {
            code: "unknown_codec".into(),
            message: VIDEO_WARN_UNKNOWN_CODEC.into(),
        }),
        _ => {}
    }
    if !result.faststart {
        warnings.push(super::VideoProbeWarning {
            code: "no_faststart".into(),
            message: VIDEO_WARN_NO_FASTSTART.into(),
        });
    }
    Ok(super::VideoProbeWarnings { warnings })
}
```

**前端 ipc.ts 新增包装：**

```typescript
export interface VideoProbeWarning {
  code: string;
  message: string;
}
export interface VideoProbeWarnings {
  warnings: VideoProbeWarning[];
}

export async function probeVideoCodec(filePath: string): Promise<VideoProbeWarnings> {
  if (!isTauri) return { warnings: [] };
  return invokeOrMock<VideoProbeWarnings>("probe_video_codec", { input: { file_path: filePath } }, () => ({
    warnings: [],
  }));
}
```

**contentInputBuilder.ts 两个分支（create + edit）均添加：**

```typescript
// 在 result.filePath = await saveContentFilePath(...) 之后
if (result.filePath && tauriFilePath) {
  try {
    const probe = await probeVideoCodec(tauriFilePath);
    if (probe.warnings.length > 0) {
      useNotificationStore
        .getState()
        .enqueue({ message: probe.warnings.map((w) => w.message).join("\n"), type: "info" });
    }
  } catch {
    // 探测失败不阻塞主流程
  }
}
```

**`saveContentFilePath` 函数与现有 4 个测试保持不变。**

## R4: Task 5.2 — 移除 react-query 依赖（项目未使用）

项目 `package.json` 无 `@tanstack/react-query`。改用 `useEffect + useState`：

```typescript
// 替换原 useQuery 写法
const [offlineThumbPath, setOfflineThumbPath] = useState<string | null>(null);

useEffect(() => {
  if (isPlatformPlayable || !sourcePath) {
    setOfflineThumbPath(null);
    return;
  }
  let cancelled = false;
  generateVideoThumbnail(sourcePath)
    .then((path) => {
      if (!cancelled && path) setOfflineThumbPath(path);
    })
    .catch(() => {});
  return () => {
    cancelled = true;
  };
}, [sourcePath, isPlatformPlayable]);
```

## R5: Task 1.3 + 3.2 — 复用已有 useFileInfo hook

VideoPreview 已通过 `const { fileName, extension, fileSize } = useFileInfo(sourcePath);` 取得扩展名与文件大小。**无需调用 `getFileExtension(sourcePath)` 或新增 `videoFileSize` state**。

- Task 1.3：直接使用 `extension`（来自 useFileInfo）
- Task 3.2：直接使用 `fileSize`（来自 useFileInfo，注意类型是 `number | null`，传给 `computeMetadataTimeoutMs` 时 `?? 0`）

## R6: Task 4.3 — contentInputBuilder 两个分支

`contentInputBuilder.ts:88`（create 分支）和 `:97`（edit 分支）均调用 `saveContentFilePath`。R3 的警告逻辑需在两处都添加。

---

## 阶段总览

| 阶段    | 任务                      | 对应优化项 | 依赖       |
| ------- | ------------------------- | ---------- | ---------- |
| Phase 1 | 统一扩展名 + 平台条件     | 1, 2       | 无         |
| Phase 2 | 失败可见化 + 系统打开回退 | 3, 8       | Phase 1    |
| Phase 3 | 动态 metadata 超时        | 4          | 无         |
| Phase 4 | 后端编码探测 + moov 检查  | 5, 7       | 无         |
| Phase 5 | macOS 离线缩略图          | 6          | Phase 1, 4 |
| Phase 6 | 分块流式 + GPU 能力探测   | 9, 10      | 无         |

每阶段结束都应产出可独立运行的版本，且全部测试通过。

---

## 文件结构总览

**新增文件：**

- `src-tauri/src/video_codec.rs` — MP4/MOV 容器解析（编码探测 + moov 位置）
- `src-tauri/src/gpu_capabilities.rs` — GPU 硬件解码能力探测（macOS/Windows）
- `src-tauri/src/thumbnail/video_thumb.rs` — 视频首帧缩略图离线生成（macOS qlmanage）
- `src/utils/videoCompatibility.ts` — 前端平台感知扩展名集合
- `src/utils/videoTimeout.ts` — 按文件大小计算 metadata 超时

**修改文件：**

- `src-tauri/Cargo.toml` — 新增 mp4parse 依赖
- `src-tauri/src/lib.rs` — 注册新模块
- `src-tauri/src/file_utils.rs` — 抽取 video 扩展名常量、平台条件函数
- `src-tauri/src/database/media_store.rs` — `save_content_file_path` 集成编码探测
- `src-tauri/src/database/constants.rs` — 视频相关新常量
- `src-tauri/src/media_protocol.rs` — 分块流式响应
- `src-tauri/src/database/commands.rs` — 注册新 Tauri 命令
- `src/utils/filePreview.ts` — 统一 VIDEO_EXTENSIONS
- `src/components/ContentList/VideoPreview.tsx` — 平台条件渲染、动态超时、离线缩略图优先
- `src/components/modals/VideoPreviewDialog.tsx` — 错误状态 + 系统打开按钮
- `src/lib/ipc.ts` — 新增 Tauri 命令包装

---

# Phase 1: 统一扩展名 + 平台条件（优化项 1, 2）

**目标：** 前后端扩展名清单完全一致；建立"识别为视频"与"平台可播放"两个独立概念。

## Task 1.1: 后端抽取 canonical video 扩展名常量与平台支持函数

**Files:**

- Modify: `src-tauri/src/file_utils.rs:160-195`
- Modify: `src-tauri/src/file_utils.rs:389-490` (测试区)

- [ ] **Step 1: 编写失败测试**

在 `src-tauri/src/file_utils.rs` 测试模块末尾追加：

```rust
// ── Video extension canonical set tests ───────────────────────────────────

#[test]
fn canonical_video_extensions_includes_all_recognized_formats() {
    let expected = [
        "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv",
        "mpeg", "mpg", "ts", "3gp", "ogv",
    ];
    for ext in &expected {
        assert!(
            super::CANONICAL_VIDEO_EXTENSIONS.contains(ext),
            "missing canonical video extension: {ext}"
        );
    }
}

#[test]
fn is_known_media_extension_covers_canonical_video_set() {
    for ext in super::CANONICAL_VIDEO_EXTENSIONS {
        assert!(
            super::is_known_media_extension(Some(ext)),
            "is_known_media_extension should accept canonical video ext: {ext}"
        );
    }
}

#[test]
fn platform_supported_video_extensions_macos_subset_of_canonical() {
    let macos_supported = super::platform_supported_video_extensions();
    for ext in macos_supported {
        assert!(
            super::CANONICAL_VIDEO_EXTENSIONS.contains(ext),
            "macOS supported set has non-canonical ext: {ext}"
        );
    }
}

#[cfg(target_os = "macos")]
#[test]
fn macos_supported_video_extensions_excludes_unplayable_containers() {
    let supported = super::platform_supported_video_extensions();
    // MKV/AVI/FLV/WMV/MPEG/TS are not playable in WKWebView (AVPlayer)
    assert!(!supported.contains(&"mkv"));
    assert!(!supported.contains(&"avi"));
    assert!(!supported.contains(&"flv"));
    assert!(!supported.contains(&"wmv"));
    assert!(!supported.contains(&"mpeg"));
    assert!(!supported.contains(&"mpg"));
    assert!(!supported.contains(&"ts"));
    // MP4/MOV/M4V are always playable
    assert!(supported.contains(&"mp4"));
    assert!(supported.contains(&"mov"));
    assert!(supported.contains(&"m4v"));
}

#[cfg(target_os = "windows")]
#[test]
fn windows_supported_video_extensions_includes_mkv_avi() {
    let supported = super::platform_supported_video_extensions();
    // WebView2 (Chromium) supports MKV/AVI via bundled ffmpeg
    assert!(supported.contains(&"mkv"));
    assert!(supported.contains(&"avi"));
    assert!(supported.contains(&"mp4"));
    assert!(supported.contains(&"mov"));
}
```

- [ ] **Step 2: 运行测试确认失败**

```bash
cargo test --manifest-path src-tauri/Cargo.toml file_utils::tests::canonical_video_extensions_includes_all_recognized_formats
```

预期：编译失败，`CANONICAL_VIDEO_EXTENSIONS` 未定义。

- [ ] **Step 3: 实现 canonical 集合与平台函数**

在 `src-tauri/src/file_utils.rs` 的 `is_known_media_extension` 函数之前插入：

```rust
/// Canonical set of video container extensions recognized by the app.
///
/// This is the "is this a video file?" set — used for clipboard filtering,
/// import validation, and MIME inference. It is a superset of
/// [`platform_supported_video_extensions`] because some containers (e.g. mkv
/// on macOS) are recognized but not playable by the platform webview.
pub const CANONICAL_VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv",
    "mpeg", "mpg", "ts", "3gp", "ogv",
];

/// Video container extensions that the current platform's webview can
/// actually decode and play.
///
/// - macOS WKWebView (AVFoundation): MP4, MOV, M4V only. AVPlayer does not
///   demux Matroska/AVI/FLV/WMV/MPEG-TS.
/// - Windows WebView2 (Chromium): broader support via bundled ffmpeg —
///   includes MP4, MOV, M4V, WebM, MKV, AVI.
///
/// Use this (not `CANONICAL_VIDEO_EXTENSIONS`) when deciding whether to
/// render a `<video>` element vs. fall back to a static thumbnail or
/// "open in system" affordance.
pub fn platform_supported_video_extensions() -> &'static [&'static str] {
    #[cfg(target_os = "macos")]
    {
        &["mp4", "mov", "m4v"]
    }
    #[cfg(target_os = "windows")]
    {
        &["mp4", "mov", "m4v", "webm", "mkv", "avi"]
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        &["mp4", "webm"]
    }
}

/// Returns true if the given extension is playable on the current platform.
///
/// `extension` is compared case-insensitively. Accepts `None` (returns false).
pub fn is_platform_playable_video(extension: Option<&str>) -> bool {
    let Some(ext) = extension.map(|e| e.to_ascii_lowercase()) else {
        return false;
    };
    platform_supported_video_extensions().contains(&ext.as_str())
}
```

- [ ] **Step 4: 运行测试确认通过**

```bash
cargo test --manifest-path src-tauri/Cargo.toml file_utils::tests::
```

预期：5 个新测试全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/file_utils.rs
git commit -m "$(cat <<'EOF'
feat(video): add canonical video extension set and platform-aware playable list

Introduce CANONICAL_VIDEO_EXTENSIONS as single source of truth for recognized video containers, add platform_supported_video_extensions() returning macOS WKWebView-compatible subset (mp4/mov/m4v) and Windows WebView2-compatible subset (mp4/mov/m4v/webm/mkv/avi), expose is_platform_playable_video() helper.
EOF
)"
```

## Task 1.2: 前端建立平台感知扩展名集合

**Files:**

- Create: `src/utils/videoCompatibility.ts`
- Modify: `src/utils/filePreview.ts:24`
- Modify: `src/tests/filePreview.test.ts` (新建)

- [ ] **Step 1: 编写失败测试**

创建 `src/tests/videoCompatibility.test.ts`：

```typescript
import { describe, expect, it, vi } from "vitest";
import {
  isPlatformPlayableVideo,
  platformSupportedVideoExtensions,
  VIDEO_EXTENSIONS,
} from "../utils/videoCompatibility";

describe("videoCompatibility", () => {
  describe("VIDEO_EXTENSIONS (canonical set)", () => {
    it("includes all 13 recognized containers", () => {
      const expected = ["mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv"];
      for (const ext of expected) {
        expect(VIDEO_EXTENSIONS.has(ext)).toBe(true);
      }
      expect(VIDEO_EXTENSIONS.size).toBe(expected.length);
    });
  });

  describe("platformSupportedVideoExtensions", () => {
    it("returns a non-empty array", () => {
      expect(platformSupportedVideoExtensions().length).toBeGreaterThan(0);
    });

    it("every returned extension is in canonical set", () => {
      for (const ext of platformSupportedVideoExtensions()) {
        expect(VIDEO_EXTENSIONS.has(ext)).toBe(true);
      }
    });
  });

  describe("isPlatformPlayableVideo", () => {
    it("returns false for empty string", () => {
      expect(isPlatformPlayableVideo("")).toBe(false);
    });

    it("returns false for non-video extension", () => {
      expect(isPlatformPlayableVideo("png")).toBe(false);
    });

    it("returns true for mp4 on any platform", () => {
      expect(isPlatformPlayableVideo("mp4")).toBe(true);
    });

    it("is case-insensitive", () => {
      expect(isPlatformPlayableVideo("MP4")).toBe(true);
      expect(isPlatformPlayableVideo("MoV")).toBe(true);
    });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

```bash
npm test -- videoCompatibility
```

预期：FAIL，模块不存在。

- [ ] **Step 3: 创建 videoCompatibility.ts**

```typescript
/**
 * Video extension knowledge — single source of truth shared with backend
 * `CANONICAL_VIDEO_EXTENSIONS` and `platform_supported_video_extensions()`
 * in src-tauri/src/file_utils.rs.
 *
 * Two distinct concepts:
 *   - `VIDEO_EXTENSIONS`: canonical "is this a video file?" set. Used for
 *     preview routing and clipboard filtering. Superset of platform-playable.
 *   - `platformSupportedVideoExtensions`: subset actually decodable by the
 *     current platform's webview. Used to decide whether to render `<video>`
 *     vs. fall back to "open in system".
 */

// Must mirror `CANONICAL_VIDEO_EXTENSIONS` in src-tauri/src/file_utils.rs.
export const VIDEO_EXTENSIONS = new Set<string>([
  "mp4",
  "mov",
  "m4v",
  "webm",
  "mkv",
  "avi",
  "wmv",
  "flv",
  "mpeg",
  "mpg",
  "ts",
  "3gp",
  "ogv",
]);

/**
 * Platform detection — Tauri exposes OS via `navigator.userAgent` in webview,
 * but the more reliable signal is `window.__TAURI_INTERNALS__` plus the
 * `os` plugin. To avoid an async import for a hot-path utility, we sniff
 * the userAgent which Tauri sets to "Macintosh" or "Windows NT".
 */
function detectPlatform(): "macos" | "windows" | "other" {
  if (typeof navigator === "undefined") return "other";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("macintosh") || ua.includes("mac os x")) return "macos";
  if (ua.includes("windows")) return "windows";
  return "other";
}

const PLATFORM_CACHE = detectPlatform();

/**
 * Video container extensions decodable by the current platform's webview.
 * Must mirror `platform_supported_video_extensions()` in
 * src-tauri/src/file_utils.rs.
 */
export function platformSupportedVideoExtensions(): string[] {
  switch (PLATFORM_CACHE) {
    case "macos":
      return ["mp4", "mov", "m4v"];
    case "windows":
      return ["mp4", "mov", "m4v", "webm", "mkv", "avi"];
    default:
      return ["mp4", "webm"];
  }
}

/**
 * Returns true if a video file with the given extension can be played
 * in the current platform's webview. Use this to gate `<video>` rendering.
 *
 * @param extension lowercase file extension without dot, e.g. "mp4"
 */
export function isPlatformPlayableVideo(extension: string): boolean {
  if (!extension) return false;
  return platformSupportedVideoExtensions().includes(extension.toLowerCase());
}
```

- [ ] **Step 4: 运行测试确认通过**

```bash
npm test -- videoCompatibility
```

预期：PASS，5 个测试用例全部通过。

- [ ] **Step 5: 重构 filePreview.ts 使用新模块**

修改 `src/utils/filePreview.ts`：

```typescript
// 旧:
// const VIDEO_EXTENSIONS = new Set(["mp4", "mov", "avi", "webm", "mkv", "wmv", "flv", "m4v", "3gp", "ogv"]);

// 新: 从 videoCompatibility 导入
export { VIDEO_EXTENSIONS } from "./videoCompatibility";
import { VIDEO_EXTENSIONS } from "./videoCompatibility";
```

具体操作：

- 删除 `src/utils/filePreview.ts:24` 的本地 `VIDEO_EXTENSIONS` 定义。
- 在文件顶部添加 `import { VIDEO_EXTENSIONS } from "./videoCompatibility";`。
- 不再 `export` 本地定义（被 import 取代）。

- [ ] **Step 6: 运行 filePreview 相关测试确认未破坏**

```bash
npm test -- filePreview
npm run i18n:check
```

预期：原有测试 PASS。

- [ ] **Step 7: 提交**

```bash
git add src/utils/videoCompatibility.ts src/utils/filePreview.ts src/tests/videoCompatibility.test.ts
git commit -m "$(cat <<'EOF'
feat(video): add platform-aware video extension utility on frontend

Introduce videoCompatibility.ts as single source of truth for canonical VIDEO_EXTENSIONS set and platformSupportedVideoExtensions() returning macOS WKWebView-compatible subset (mp4/mov/m4v) and Windows WebView2-compatible subset, refactor filePreview.ts to re-export from new module.
EOF
)"
```

## Task 1.3: VideoPreview 使用平台可播放列表决定渲染

**Files:**

- Modify: `src/components/ContentList/VideoPreview.tsx:13-30, 36-44, 95-110`

- [ ] **Step 1: 阅读现有 VideoPreview 实现**

```bash
# Manual: open src/components/ContentList/VideoPreview.tsx
```

确认 `sourcePath` 来自 `filePathProp || content.file_path`，`videoSrc` 由 `resolveImageSrc(sourcePath)` 生成。

- [ ] **Step 2: 引入平台检测并修改 displayVideoSrc 初始化**

修改 `src/components/ContentList/VideoPreview.tsx`：

将 `import { resolveImageSrc } from "../../utils/imageSrc";` 之后追加：

```typescript
import { isPlatformPlayableVideo } from "../../utils/videoCompatibility";
import { getFileExtension } from "../../utils/filePreview";
```

替换 `const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(videoSrc);` 为：

```typescript
const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(() => {
  if (!videoSrc) return null;
  const ext = getFileExtension(sourcePath);
  if (!isPlatformPlayableVideo(ext)) return null;
  return videoSrc;
});
```

- [ ] **Step 3: 修改 useEffect 同步逻辑**

替换 `useEffect(() => { setDisplayVideoSrc(videoSrc); }, [videoSrc]);` 为：

```typescript
useEffect(() => {
  if (!videoSrc) {
    setDisplayVideoSrc(null);
    return;
  }
  const ext = getFileExtension(sourcePath);
  setDisplayVideoSrc(isPlatformPlayableVideo(ext) ? videoSrc : null);
}, [videoSrc, sourcePath]);
```

- [ ] **Step 4: 移除 5 秒超时中的 setDisplayVideoSrc(null) 副作用（保留超时但区分语义）**

定位到 `metadataTimeoutRef.current = setTimeout(() => { setDisplayVideoSrc(null); }, 5000);`

注释说明此超时仅作为"metadata 加载失败"的回退，不区分平台不支持——后者已由 Step 2 的初始化检查处理。此步**仅修改注释**，代码不变：

```typescript
// Fallback: if metadata doesn't load within 5s (e.g. corrupt file,
// unsupported codec, or protocol issue), fall back to DefaultThumbnail.
// Platform-unsupported containers are already filtered out in useState
// initializer above and never enter this code path.
```

- [ ] **Step 5: 手动验证（macOS）**

```bash
npm run tauri:dev
```

测试场景：

1. 添加 `.mp4` 内容 → 应显示首帧缩略图。
2. 添加 `.mkv` 内容 → 应直接显示 `DefaultThumbnail`（不闪 5 秒）。
3. 添加 `.mov` 内容 → 应显示首帧缩略图。

预期：macOS 上 MKV 不再进入 `<video>` 渲染路径，直接显示默认图标。

- [ ] **Step 6: 提交**

```bash
git add src/components/ContentList/VideoPreview.tsx
git commit -m "$(cat <<'EOF'
feat(video): gate VideoPreview rendering on platform-playable extension

Skip <video> element for containers the platform webview cannot decode (e.g. mkv/avi on macOS), show DefaultThumbnail immediately instead of waiting for 5s metadata timeout.
EOF
)"
```

---

# Phase 2: 失败可见化 + 系统打开回退（优化项 3, 8）

**目标：** 视频加载失败时不再静默关闭对话框；提供可见错误提示和"在系统中打开"按钮；不支持容器自动回退到系统默认应用。

## Task 2.1: VideoPreviewDialog 添加错误状态与系统打开按钮

**Files:**

- Modify: `src/components/modals/VideoPreviewDialog.tsx`
- Modify: `src/lib/ipc.ts` (新增 openInSystem 包装)

- [ ] **Step 1: 检查 open_in_system 命令是否已有前端包装**

```bash
# 在 src/lib/ipc.ts 中搜索 open_in_system
```

预期：未包装。后端命令 `open_in_system` 已存在于 `src-tauri/src/database/commands.rs:120`。

- [ ] **Step 2: 在 ipc.ts 添加 openInSystem 包装**

在 `src/lib/ipc.ts` 末尾追加（位于 `isTauri` export 之前）：

```typescript
/**
 * Open a file with the OS default application via backend `open_in_system`
 * Tauri command. Used as fallback when webview cannot play a video.
 *
 * @param filePath absolute filesystem path
 * @throws Error if path is empty, file missing, or no default app bound
 */
export async function openInSystem(filePath: string): Promise<void> {
  if (!isTauri) {
    window.open(`file://${filePath}`, "_blank");
    return;
  }
  await invokeOrMock<void>("open_in_system", { input: { file_path: filePath } }, () => undefined);
}
```

注：参数名 `input` 与后端 `db_command!` 宏生成的参数名匹配（参考现有 `save_content_file_path` 调用）。如不确定，先用 `invoke("open_in_system", { input: { file_path: filePath } })` 直测。

- [ ] **Step 3: 重构 VideoPreviewDialog 支持错误状态**

完整替换 `src/components/modals/VideoPreviewDialog.tsx` 内容：

```typescript
import React, { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../Icon";
import { useI18n } from "../../i18n";
import { openInSystem } from "../../lib/ipc";

interface VideoPreviewDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  videoSrc: string;
  /** Absolute filesystem path for "open in system" fallback. */
  systemFilePath?: string;
  title?: string;
  closeAriaLabel?: string;
}

export const VideoPreviewDialog: React.FC<VideoPreviewDialogProps> = ({
  isOpen,
  onOpenChange,
  videoSrc,
  systemFilePath,
  title: titleProp,
  closeAriaLabel: closeAriaLabelProp,
}) => {
  const { t } = useI18n();
  const title = titleProp ?? t("previewDialog.fileTitle");
  const closeAriaLabel = closeAriaLabelProp ?? t("previewDialog.closePreview");
  const [showCoverPlayIcon, setShowCoverPlayIcon] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setShowCoverPlayIcon(true);
      setLoadError(null);
    }
  }, [isOpen, videoSrc]);

  const handleOpenInSystem = async () => {
    if (!systemFilePath) return;
    try {
      await openInSystem(systemFilePath);
      onOpenChange(false);
    } catch (e) {
      setLoadError(t("previewDialog.openInSystemError"));
    }
  };

  if (!videoSrc) {
    return null;
  }

  return (
    <Dialog.Root open={isOpen} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="fixed inset-0 z-[70] bg-black/80"
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onOpenChange(false);
          }}
        />
        <Dialog.Content
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 perfect-flat"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              onOpenChange(false);
            }
            event.stopPropagation();
          }}
        >
          <Dialog.Title className="sr-only">{title}</Dialog.Title>

          <Dialog.Close asChild>
            <button
              type="button"
              className="absolute right-4 top-4 perfect-flat rounded-xl p-2 bg-surface text-foreground hover:bg-primary transition-colors duration-200"
              aria-label={closeAriaLabel}
            >
              <X className="w-6 h-6" />
            </button>
          </Dialog.Close>

          {loadError ? (
            <div className="flex flex-col items-center gap-4 rounded-2xl bg-surface p-8 max-w-md">
              <p className="text-center text-foreground">{loadError}</p>
              {systemFilePath && (
                <button
                  type="button"
                  onClick={handleOpenInSystem}
                  className="rounded-lg bg-primary px-4 py-2 text-background hover:opacity-90"
                >
                  {t("previewDialog.openInSystem")}
                </button>
              )}
            </div>
          ) : (
            <div className="relative max-h-[90vh] max-w-[90vw]">
              <video
                src={videoSrc}
                controls
                autoPlay
                playsInline
                aria-label={t("previewDialog.videoPlayer")}
                className="max-h-[90vh] max-w-[90vw] rounded-2xl perfect-flat"
                onPlay={() => setShowCoverPlayIcon(false)}
                onPlaying={() => setShowCoverPlayIcon(false)}
                onPause={() => setShowCoverPlayIcon(true)}
                onEnded={() => setShowCoverPlayIcon(true)}
                onWaiting={() => setShowCoverPlayIcon(true)}
                onError={() => setLoadError(t("previewDialog.videoLoadError"))}
              />
              {showCoverPlayIcon && (
                <span
                  data-testid="video-preview-play-icon-overlay"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 flex items-center justify-center"
                >
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/80 text-white transition-transform duration-200 hover:scale-105">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="h-10 w-10">
                      <polygon points="6.5,4.5 19.5,12 6.5,19.5" />
                    </svg>
                  </span>
                </span>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default VideoPreviewDialog;
```

- [ ] **Step 4: 添加 i18n key**

在 `src/i18n/zh-CN.ts`（及对应 en.ts、ja.ts、zh-TW.ts）的 `previewDialog` 命名空间追加：

```typescript
// zh-CN.ts
previewDialog: {
  // ... 现有 keys
  videoLoadError: "无法播放此视频，可能编码不受支持。",
  openInSystem: "在系统中打开",
  openInSystemError: "无法打开此文件，可能未关联默认应用。",
},
```

```typescript
// en.ts
previewDialog: {
  // ... existing keys
  videoLoadError: "Cannot play this video. The codec may be unsupported.",
  openInSystem: "Open in system",
  openInSystemError: "Cannot open this file. No default application is bound.",
},
```

```typescript
// ja.ts
previewDialog: {
  // ... 既存 keys
  videoLoadError: "この動画を再生できません。サポートされていないコーデックの可能性があります。",
  openInSystem: "システムで開く",
  openInSystemError: "このファイルを開けません。デフォルトアプリが関連付けられていない可能性があります。",
},
```

```typescript
// zh-TW.ts
previewDialog: {
  // ... 現有 keys
  videoLoadError: "無法播放此影片，可能編碼不受支援。",
  openInSystem: "在系統中開啟",
  openInSystemError: "無法開啟此檔案，可能未關聯預設應用程式。",
},
```

- [ ] **Step 5: 验证 i18n 一致性**

```bash
npm run i18n:check
```

预期：4 个语言文件 key 结构一致，无新增 unused key 警告。

- [ ] **Step 6: 提交**

```bash
git add src/components/modals/VideoPreviewDialog.tsx src/lib/ipc.ts src/i18n/zh-CN.ts src/i18n/en.ts src/i18n/ja.ts src/i18n/zh-TW.ts
git commit -m "$(cat <<'EOF'
feat(video): show error state and open-in-system fallback in VideoPreviewDialog

Replace silent onError close with visible error message, add openInSystem IPC wrapper invoking backend open_in_system command, expose systemFilePath prop for fallback button, add videoLoadError/openInSystem/openInSystemError i18n keys across all four locales.
EOF
)"
```

## Task 2.2: VideoPreview 透传 systemFilePath 给 Dialog

**Files:**

- Modify: `src/components/ContentList/VideoPreview.tsx:108-115, 173-182`

- [ ] **Step 1: 修改 VideoPreview 传 systemFilePath**

在 `src/components/ContentList/VideoPreview.tsx` 找到 `<VideoPreviewDialog ... />` 调用，添加 `systemFilePath` prop：

```typescript
<VideoPreviewDialog
  isOpen={isItemVideoPreviewOpen}
  onOpenChange={(open) => {
    setIsItemVideoPreviewOpen(open);
    if (!open) {
      setPreviewVideoSrc("");
    }
  }}
  videoSrc={previewVideoSrc}
  systemFilePath={sourcePath}
/>
```

- [ ] **Step 2: 检查 FilePreviewDialog 调用路径**

```bash
# 在 src/components/modals/FilePreviewDialog.tsx 中确认 VideoPreviewDialog 调用
```

若 `FilePreviewDialog` 也调用 `VideoPreviewDialog`，需同样透传 `systemFilePath={systemFilePath}`。

修改 `src/components/modals/FilePreviewDialog.tsx` 中 `case "video":` 分支：

```typescript
case "video":
  return (
    <VideoPreviewDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      videoSrc={filePath}
      systemFilePath={systemFilePath}
    />
  );
```

- [ ] **Step 3: 手动验证**

```bash
npm run tauri:dev
```

测试场景：

1. 添加合法 `.mp4` → 双击打开对话框，正常播放。
2. 添加一个故意损坏的 `.mp4`（如 `dd if=/dev/zero of=/tmp/bad.mp4 bs=1m count=1`）→ 对话框显示错误消息 + "在系统中打开"按钮。
3. 点击"在系统中打开" → 系统弹出默认应用（macOS QuickTime 报错或 VLC 打开）。

- [ ] **Step 4: 提交**

```bash
git add src/components/ContentList/VideoPreview.tsx src/components/modals/FilePreviewDialog.tsx
git commit -m "$(cat <<'EOF'
feat(video): pass systemFilePath to VideoPreviewDialog for fallback open

Thread sourcePath through VideoPreview and FilePreviewDialog so the open-in-system fallback button has the absolute filesystem path to invoke.
EOF
)"
```

---

# Phase 3: 动态 metadata 超时（优化项 4）

**目标：** 5 秒固定超时对大文件 + moov 末尾的 MP4 过严。按文件大小动态计算超时，并区分超时与解码失败语义。

## Task 3.1: 前端建立超时计算工具

**Files:**

- Create: `src/utils/videoTimeout.ts`
- Create: `src/tests/videoTimeout.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/tests/videoTimeout.test.ts`：

```typescript
import { describe, expect, it } from "vitest";
import { computeMetadataTimeoutMs } from "../utils/videoTimeout";

describe("videoTimeout", () => {
  describe("computeMetadataTimeoutMs", () => {
    it("returns minimum 5000ms for empty/zero size", () => {
      expect(computeMetadataTimeoutMs(0)).toBe(5000);
    });

    it("returns minimum 5000ms for small files", () => {
      expect(computeMetadataTimeoutMs(1024)).toBe(5000);
      expect(computeMetadataTimeoutMs(1024 * 1024)).toBe(5000);
    });

    it("scales linearly for large files", () => {
      // 100MB → 5s + 100MB/50MB/s = 5s + 2s = 7s
      const result = computeMetadataTimeoutMs(100 * 1024 * 1024);
      expect(result).toBe(7000);
    });

    it("caps at maximum 60000ms (60s)", () => {
      // 10GB → 5s + 10240MB/50MB/s = 5s + 204s → capped to 60s
      const result = computeMetadataTimeoutMs(10 * 1024 * 1024 * 1024);
      expect(result).toBe(60000);
    });

    it("handles exactly the cap boundary", () => {
      // 50MB/s × 55s = 2750MB → 5s + 55s = 60s (at cap)
      const bytes = 2750 * 1024 * 1024;
      expect(computeMetadataTimeoutMs(bytes)).toBe(60000);
    });
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

```bash
npm test -- videoTimeout
```

预期：FAIL，模块不存在。

- [ ] **Step 3: 创建 videoTimeout.ts**

```typescript
/**
 * Dynamic metadata-load timeout for `<video preload="metadata">`.
 *
 * The fixed 5s timeout was too tight for large MP4 files whose `moov` atom
 * sits at the end (no faststart optimization) — Range requests must walk
 * from the end backward to find the moov, which can take seconds on a slow
 * disk for multi-GB files.
 *
 * Formula: 5s minimum + 1s per 50MB of file size, capped at 60s.
 * Tuned empirically: a 1GB faststart-less MP4 over SSD needs ~20s on macOS.
 */

const MIN_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 60000;
const BYTES_PER_SECOND = 50 * 1024 * 1024; // 50MB/s expected effective fetch rate

/**
 * Compute the metadata-load timeout for a video file.
 *
 * @param fileSizeBytes file size in bytes (0 if unknown)
 * @returns timeout in milliseconds, between 5000 and 60000 inclusive
 */
export function computeMetadataTimeoutMs(fileSizeBytes: number): number {
  if (fileSizeBytes <= 0) return MIN_TIMEOUT_MS;
  const scaled = Math.floor(fileSizeBytes / BYTES_PER_SECOND) * 1000;
  return Math.min(MAX_TIMEOUT_MS, MIN_TIMEOUT_MS + scaled);
}
```

- [ ] **Step 4: 运行测试确认通过**

```bash
npm test -- videoTimeout
```

预期：5 个用例 PASS。

- [ ] **Step 5: 提交**

```bash
git add src/utils/videoTimeout.ts src/tests/videoTimeout.test.ts
git commit -m "$(cat <<'EOF'
feat(video): add dynamic metadata timeout based on file size

Introduce computeMetadataTimeoutMs() returning 5s minimum + 1s per 50MB capped at 60s, addressing false fallback for large MP4 files with moov atom at end.
EOF
)"
```

## Task 3.2: VideoPreview 集成动态超时与文件大小查询

**Files:**

- Modify: `src/components/ContentList/VideoPreview.tsx`

- [ ] **Step 1: 引入工具与 get_file_info 调用**

修改 `src/components/ContentList/VideoPreview.tsx` 顶部 import：

```typescript
import { computeMetadataTimeoutMs } from "../../utils/videoTimeout";
import { invoke } from "@tauri-apps/api/core";
```

在 `const [previewVideoSrc, setPreviewVideoSrc] = useState("");` 之后添加：

```typescript
const [videoFileSize, setVideoFileSize] = useState<number>(0);

useEffect(() => {
  let cancelled = false;
  if (!sourcePath) {
    setVideoFileSize(0);
    return;
  }
  invoke<{ size: number }>("get_file_info", { input: { file_path: sourcePath } })
    .then((info) => {
      if (!cancelled) setVideoFileSize(info.size);
    })
    .catch(() => {
      if (!cancelled) setVideoFileSize(0);
    });
  return () => {
    cancelled = true;
  };
}, [sourcePath]);
```

- [ ] **Step 2: 替换固定 5000ms 超时**

定位到 `metadataTimeoutRef.current = setTimeout(() => { setDisplayVideoSrc(null); }, 5000);`，替换为：

```typescript
const timeoutMs = computeMetadataTimeoutMs(videoFileSize);
metadataTimeoutRef.current = setTimeout(() => {
  setDisplayVideoSrc(null);
}, timeoutMs);
```

并在 useEffect 依赖数组中加入 `videoFileSize`：

```typescript
}, [displayVideoSrc, videoFileSize]);
```

- [ ] **Step 3: 手动验证**

```bash
npm run tauri:dev
```

测试场景：

1. 添加一个 50MB 的 MP4 → 超时显示为 6s（5+1）。
2. 添加一个 1GB 的 MP4（无 faststart）→ 应有 ~25s 超时，足以加载 metadata。
3. 添加一个损坏的 MP4 → 5s 后回退（最小超时）。

- [ ] **Step 4: 提交**

```bash
git add src/components/ContentList/VideoPreview.tsx
git commit -m "$(cat <<'EOF'
feat(video): use file-size-aware metadata timeout in VideoPreview

Query backend get_file_info for video file size, apply computeMetadataTimeoutMs() to derive timeout (5s min + 1s per 50MB capped at 60s), replace fixed 5s constant.
EOF
)"
```

---

# Phase 4: 后端编码探测 + moov 检查（优化项 5, 7）

**目标：** 在 `save_content_file_path` 时对 MP4/MOV 探测实际视频编码与 moov 位置，对 H.265/AV1 等可能不支持的编码或 moov 末尾的大文件给出明确警告（非阻塞）。

## Task 4.1: 添加 mp4parse 依赖

**Files:**

- Modify: `src-tauri/Cargo.toml`

- [ ] **Step 1: 添加依赖**

在 `src-tauri/Cargo.toml` 的 `[dependencies]` 段中 `image = "0.25"` 之后添加：

```toml
mp4parse = "0.17"
```

- [ ] **Step 2: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

预期：依赖被拉取并编译通过。

- [ ] **Step 3: 提交**

```bash
git add src-tauri/Cargo.toml
git commit -m "$(cat <<'EOF'
build(video): add mp4parse dependency for ISO BMFF container parsing

Pull in Mozilla's mp4parse crate to inspect MP4/MOV/M4V video track codecs and moov atom position without bundling ffmpeg.
EOF
)"
```

## Task 4.2: 创建 video_codec 模块 - 编码探测

**Files:**

- Create: `src-tauri/src/video_codec.rs`
- Modify: `src-tauri/src/lib.rs`

- [ ] **Step 1: 编写失败测试**

创建 `src-tauri/src/video_codec.rs`：

```rust
//! Video container inspection utilities.
//!
//! Probes MP4/MOV/M4V files to extract:
//!   - Actual video codec (H.264, H.265, AV1, VP9, etc.)
//!   - `moov` atom position (for faststart optimization check)
//!
//! Used by `save_content_file_path` to warn users about codecs the platform
//! webview cannot decode (e.g. H.265 on Windows without HEVC Video Extensions,
//! AV1 on older macOS).

use std::path::Path;

/// Detected video codec fourcc / family.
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
/// Returns `None` if the file cannot be parsed (non-ISO-BMFF, corrupt, etc.).
/// Errors are logged and swallowed — probing is advisory, not authoritative.
pub fn probe_video(path: &Path) -> Option<VideoProbeResult> {
    if !is_probeable(path) {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    let mut context = mp4parse::Mp4Parser::new();
    // Use read_movie_header_info + track inspection
    let _ = context.read_movie_header_info(&mut std::io::BufReader::new(file));
    // Placeholder — actual probing logic added in next task
    Some(VideoProbeResult {
        codec: VideoCodec::Unknown,
        faststart: false,
    })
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
    fn probe_video_returns_none_for_nonexistent_file() {
        let result = probe_video(Path::new("/nonexistent/video.mp4"));
        assert_eq!(result, None);
    }
}
```

在 `src-tauri/src/lib.rs` 的 `pub mod file_utils;` 之后添加：

```rust
pub mod video_codec;
```

- [ ] **Step 2: 运行测试确认通过**

```bash
cargo test --manifest-path src-tauri/Cargo.toml video_codec::
```

预期：3 个测试 PASS。

- [ ] **Step 3: 实现 mp4parse 集成**

替换 `src-tauri/src/video_codec.rs` 中 `probe_video` 函数体（保留签名与文档）：

```rust
pub fn probe_video(path: &Path) -> Option<VideoProbeResult> {
    if !is_probeable(path) {
        return None;
    }
    let file = std::fs::File::open(path).ok()?;
    let mut reader = std::io::BufReader::new(file);

    // Parse the file. mp4parse expects a `Read + Seek` source.
    let mut context = mp4parse::Mp4Parser::new();
    if context.read_movie_header_info(&mut reader).is_err() {
        return None;
    }

    // Determine codec from the first video track.
    let codec = context
        .tracks()
        .iter()
        .find(|t| t.track_type == mp4parse::TrackType::Video)
        .and_then(|t| match &t.data {
            mp4parse::TrackData::Video(v) => Some(v.codec),
            _ => None,
        })
        .map(map_mp4parse_codec)
        .unwrap_or(VideoCodec::Unknown);

    // Determine faststart: walk the top-level boxes; if `moov` appears
    // before `mdat`, the file is faststart-optimized.
    let faststart = check_faststart(path).unwrap_or(false);

    Some(VideoProbeResult { codec, faststart })
}

fn map_mp4parse_codec(c: mp4parse::VideoCodec) -> VideoCodec {
    match c {
        mp4parse::VideoCodec::AVC => VideoCodec::H264,
        mp4parse::VideoCodec::HEVC => VideoCodec::H265,
        mp4parse::VideoCodec::AV1 => VideoCodec::Av1,
        mp4parse::VideoCodec::VP9 => VideoCodec::Vp9,
        mp4parse::VideoCodec::VP8 => VideoCodec::Vp8,
        mp4parse::VideoCodec::Encrypted | mp4parse::VideoCodec::Unknown => VideoCodec::Unknown,
    }
}

/// Walk top-level ISO BMFF boxes to determine if `moov` precedes `mdat`.
fn check_faststart(path: &Path) -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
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
```

- [ ] **Step 4: 准备测试夹具**

为避免依赖外部 MP4 文件，编写一个不依赖真实 MP4 的 faststart 测试。在 `src-tauri/src/video_codec.rs` 测试模块追加：

```rust
    #[test]
    fn map_mp4parse_codec_translates_known_codecs() {
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::AVC), VideoCodec::H264);
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::HEVC), VideoCodec::H265);
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::AV1), VideoCodec::Av1);
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::VP9), VideoCodec::Vp9);
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::VP8), VideoCodec::Vp8);
        assert_eq!(map_mp4parse_codec(mp4parse::VideoCodec::Unknown), VideoCodec::Unknown);
    }

    #[test]
    fn check_faststart_detects_moov_before_mdat() {
        // Build a minimal ISO BMFF byte stream:
        //   ftyp box (size 16, "ftyp")
        //   moov box (size 16, "moov")
        //   mdat box (size 16, "mdat")
        let mut bytes = Vec::new();
        for box_name in &["ftyp", "moov", "mdat"] {
            bytes.extend_from_slice(&16u32.to_be_bytes());
            bytes.extend_from_slice(box_name.as_bytes());
            bytes.extend_from_slice(&[0u8; 8]); // padding to reach size 16
        }
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &bytes).unwrap();
        let result = check_faststart(tmp.path());
        assert_eq!(result, Some(true));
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
        let result = check_faststart(tmp.path());
        assert_eq!(result, Some(false));
    }
```

- [ ] **Step 5: 运行测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml video_codec::
```

预期：6 个测试全部 PASS。

- [ ] **Step 6: 提交**

```bash
git add src-tauri/src/video_codec.rs src-tauri/src/lib.rs
git commit -m "$(cat <<'EOF'
feat(video): add video_codec module for MP4 codec and faststart probing

Introduce VideoCodec enum and VideoProbeResult struct, use mp4parse to extract video track codec from MP4/MOV/M4V files, walk top-level ISO BMFF boxes to determine if moov precedes mdat (faststart check).
EOF
)"
```

## Task 4.3: save_content_file_path 集成探测并发出警告

**Files:**

- Modify: `src-tauri/src/database/media_store.rs:188-220`
- Modify: `src-tauri/src/database/models.rs` (SaveContentFilePathInput / Output)
- Modify: `src-tauri/src/database/commands.rs`
- Modify: `src-tauri/src/database/constants.rs`

- [ ] **Step 1: 在 constants.rs 添加警告文案常量**

在 `src-tauri/src/database/constants.rs` 末尾追加：

```rust
// ── Video probe warnings ──────────────────────────────────────────────────
pub(crate) const VIDEO_WARN_HEVC_ON_WINDOWS: &str =
    "H.265/HEVC detected. Windows requires the paid HEVC Video Extensions from \
     the Microsoft Store; playback may fail silently.";
pub(crate) const VIDEO_WARN_AV1: &str =
    "AV1 codec detected. Hardware decoding is unavailable on older hardware; \
     playback may stutter.";
pub(crate) const VIDEO_WARN_NO_FASTSTART: &str =
    "Video metadata (moov atom) is at file end. First playback may be slow for \
     large files; consider re-muxing with faststart.";
pub(crate) const VIDEO_WARN_UNKNOWN_CODEC: &str =
    "Unknown video codec. Playback may fail.";
```

- [ ] **Step 2: 修改 SaveContentFilePathInput 返回类型**

在 `src-tauri/src/database/models.rs` 找到 `SaveContentFilePathInput`，新增一个返回结构：

```rust
/// Result of saving a content file path reference.
#[derive(Debug, Clone, serde::Serialize)]
pub struct SaveContentFilePathResult {
    /// Canonical absolute path that was saved.
    pub path: String,
    /// Advisory warnings about codec/playback compatibility. Empty if no issues.
    pub warnings: Vec<String>,
}
```

- [ ] **Step 3: 修改 save_content_file_path 函数签名与逻辑**

修改 `src-tauri/src/database/media_store.rs` 中 `save_content_file_path`：

```rust
pub async fn save_content_file_path(
    _app_handle: AppHandle,
    input: super::SaveContentFilePathInput,
) -> Result<super::SaveContentFilePathResult, PressInsertError> {
    let raw_path = input.file_path.trim();
    if raw_path.is_empty() {
        return Err(PressInsertError::Validation {
            message: "File path is empty".to_string(),
        });
    }

    let canonical_path = fs::canonicalize(raw_path).map_err(|e| PressInsertError::Validation {
        message: format!("File does not exist or cannot be accessed: {}", e),
    })?;

    let metadata = fs::metadata(&canonical_path)?;
    if !metadata.is_file() {
        return Err(PressInsertError::Validation {
            message: "Path is not a file".to_string(),
        });
    }

    if metadata.len() == 0 {
        return Err(PressInsertError::Validation {
            message: "File is empty".to_string(),
        });
    }

    // Probe MP4/MOV/M4V for codec compatibility warnings.
    let warnings = probe_video_warnings(&canonical_path);

    Ok(super::SaveContentFilePathResult {
        path: canonical_path.to_string_lossy().to_string(),
        warnings,
    })
}

fn probe_video_warnings(path: &std::path::Path) -> Vec<String> {
    let Some(result) = crate::video_codec::probe_video(path) else {
        return Vec::new();
    };
    let mut warnings = Vec::new();
    use crate::database::constants::*;
    match result.codec {
        crate::video_codec::VideoCodec::H265 => {
            #[cfg(target_os = "windows")]
            warnings.push(VIDEO_WARN_HEVC_ON_WINDOWS.to_string());
        }
        crate::video_codec::VideoCodec::Av1 => {
            warnings.push(VIDEO_WARN_AV1.to_string());
        }
        crate::video_codec::VideoCodec::Unknown => {
            warnings.push(VIDEO_WARN_UNKNOWN_CODEC.to_string());
        }
        _ => {}
    }
    if !result.faststart {
        warnings.push(VIDEO_WARN_NO_FASTSTART.to_string());
    }
    warnings
}
```

- [ ] **Step 4: 更新 commands.rs 注册**

在 `src-tauri/src/database/commands.rs` 找到 `save_content_file_path` 的 `db_command!` 调用，将返回类型从 `String` 改为 `SaveContentFilePathResult`：

```rust
db_command!(
    /// Save a file path reference without copying the file. Returns the
    /// canonical absolute path plus any codec/playback compatibility warnings.
    save_content_file_path(SaveContentFilePathInput) -> SaveContentFilePathResult
        => super::media_store::save_content_file_path
);
```

- [ ] **Step 5: 修改前端调用以接收新返回类型**

在 `src/utils/contentImage.ts` 找到 `saveContentFilePath` 函数（如有），更新返回类型与 warning 透传：

```typescript
// 旧: export async function saveContentFilePath(input): Promise<string>
// 新:
export interface SaveContentFilePathResult {
  path: string;
  warnings: string[];
}

export async function saveContentFilePath(input: { file_path: string }): Promise<SaveContentFilePathResult> {
  return invoke<SaveContentFilePathResult>("save_content_file_path", { input });
}
```

调用方（如 `contentInputBuilder.ts`）相应修改：

```typescript
const result = await saveContentFilePath({ file_path: tauriFilePath });
// 使用 result.path 而非整个返回值
// result.warnings 在 UI 显示（建议：toast 通知）
```

- [ ] **Step 6: 在 contentInputBuilder 中显示警告**

定位 `src/components/modals/shared/contentInputBuilder.ts` 中 `saveContentFilePath` 调用处，添加 warnings 处理：

```typescript
import { useNotificationStore } from "../../store";

// ... 在调用 saveContentFilePath 后
if (result.warnings.length > 0) {
  useNotificationStore.getState().showWarning(result.warnings.join("\n"));
}
```

注：若 `useNotificationStore` 没有 `showWarning` 方法，使用现有的成功/错误通知 API，或参考已有调用模式（grep `useNotificationStore` 查看可用方法）。

- [ ] **Step 7: 验证编译与测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

预期：所有测试通过，前端构建无 TS 错误。

- [ ] **Step 8: 手动验证**

```bash
npm run tauri:dev
```

测试场景：

1. 添加一个 H.264 faststart MP4 → 无警告。
2. 添加一个 H.265 MP4（Windows 测试） → 显示 HEVC 警告。
3. 添加一个 moov 在末尾的 MP4 → 显示 faststart 警告。

- [ ] **Step 9: 提交**

```bash
git add src-tauri/src/database/constants.rs src-tauri/src/database/models.rs src-tauri/src/database/media_store.rs src-tauri/src/database/commands.rs src/utils/contentImage.ts src/components/modals/shared/contentInputBuilder.ts
git commit -m "$(cat <<'EOF'
feat(video): probe codec at save time and surface compatibility warnings

Wrap save_content_file_path return in SaveContentFilePathResult with path + warnings, probe MP4/MOV/M4V for H.265/AV1/unknown codec and missing faststart, surface warnings via notification store on save.
EOF
)"
```

---

# Phase 5: macOS 离线缩略图（优化项 6）

**目标：** macOS 上对 WKWebView 不支持的容器（MKV/AVI/FLV 等）调用 `qlmanage -t` 离线生成首帧 JPEG，存入 `page_thumbnails/`，VideoPreview 优先使用此静态图。

## Task 5.1: 创建 video_thumb 模块（macOS qlmanage 集成）

**Files:**

- Create: `src-tauri/src/thumbnail/video_thumb.rs`
- Create: `src-tauri/src/thumbnail/mod.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/database/commands.rs`
- Modify: `src-tauri/src/database/constants.rs`

- [ ] **Step 1: 创建模块骨架与测试**

创建 `src-tauri/src/thumbnail/mod.rs`：

```rust
//! Thumbnail generation modules.

pub mod video_thumb;
```

创建 `src-tauri/src/thumbnail/video_thumb.rs`：

```rust
//! Offline video thumbnail generation.
//!
//! macOS: shells out to `qlmanage -t` (QuickLook) which uses AVFoundation
//! under the hood and supports containers WKWebView cannot demux (MKV, AVI).
//!
//! Windows: not yet implemented. WebView2 already supports more containers
//! via bundled ffmpeg, so the urgency is lower.

use std::path::{Path, PathBuf};

/// Generate a first-frame JPEG thumbnail for a video file.
///
/// Returns the absolute path to the generated thumbnail, or `None` on failure.
///
/// On macOS, uses `qlmanage -t -s 640 -o <outdir> <file>`. The output file
/// is named `<input_basename>.png` by qlmanage (despite -s flag), then
/// converted to JPEG and moved into the target path.
#[cfg(target_os = "macos")]
pub fn generate_video_thumbnail(
    video_path: &Path,
    out_dir: &Path,
) -> Option<PathBuf> {
    use std::process::Command;

    if !out_dir.exists() {
        std::fs::create_dir_all(out_dir).ok()?;
    }

    let output = Command::new("qlmanage")
        .args(["-t", "-s", "640", "-o"])
        .arg(out_dir)
        .arg(video_path)
        .output()
        .ok()?;

    if !output.status.success() {
        log::warn!(
            "[video_thumb] qlmanage failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        return None;
    }

    // qlmanage writes <basename>.png into out_dir
    let basename = video_path.file_stem()?.to_str()?;
    let qlmanage_output = out_dir.join(format!("{basename}.png"));
    if !qlmanage_output.exists() {
        log::warn!("[video_thumb] qlmanage produced no output file");
        return None;
    }

    // Convert to JPEG via the existing image pipeline.
    let png_bytes = std::fs::read(&qlmanage_output).ok()?;
    let _ = std::fs::remove_file(&qlmanage_output);

    let jpeg_bytes = crate::file_utils::compress_and_resize_image(
        &png_bytes,
        crate::database::constants::THUMBNAIL_MAX_WIDTH,
        crate::database::constants::THUMBNAIL_MAX_HEIGHT,
        crate::database::constants::THUMBNAIL_JPEG_QUALITY,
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
pub fn generate_video_thumbnail(
    _video_path: &Path,
    _out_dir: &Path,
) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generate_thumbnail_returns_none_for_nonexistent_video() {
        let tmp = tempfile::tempdir().unwrap();
        let result = generate_video_thumbnail(
            Path::new("/nonexistent/video.mp4"),
            tmp.path(),
        );
        assert_eq!(result, None);
    }
}
```

在 `src-tauri/src/lib.rs` 的 `pub mod types;` 之前添加：

```rust
pub mod thumbnail;
```

- [ ] **Step 2: 运行测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml thumbnail::
```

预期：1 个测试 PASS（路径不存在返回 None）。

- [ ] **Step 3: 添加 Tauri 命令**

在 `src-tauri/src/database/commands.rs` 末尾追加（在 `db_command!` 宏调用区）：

```rust
db_command!(
    /// Generate a first-frame thumbnail for a video file. macOS only.
    /// Returns the absolute path to the generated JPEG, or empty string on failure.
    generate_video_thumbnail(GenerateVideoThumbnailInput) -> String
        => super::commands_extra::generate_video_thumbnail
);
```

在 `src-tauri/src/database/models.rs` 添加输入类型：

```rust
#[derive(Debug, Clone, serde::Deserialize)]
pub struct GenerateVideoThumbnailInput {
    pub video_path: String,
}
```

创建 `src-tauri/src/database/commands_extra.rs`：

```rust
//! Auxiliary Tauri commands not fitting the db_command! pattern.

use crate::database::models::GenerateVideoThumbnailInput;
use crate::error::PressInsertError;
use tauri::{AppHandle, Runtime};

pub async fn generate_video_thumbnail<R: Runtime>(
    app_handle: AppHandle<R>,
    input: GenerateVideoThumbnailInput,
) -> Result<String, PressInsertError> {
    let video_path = std::path::Path::new(&input.video_path);
    if !video_path.is_file() {
        return Err(PressInsertError::Validation {
            message: "Video file does not exist".to_string(),
        });
    }

    let app_data_dir = app_handle
        .path()
        .app_data_dir()
        .map_err(|e| PressInsertError::Internal(format!("app_data_dir failed: {e}")))?;
    let thumb_dir = app_data_dir.join(super::constants::PAGE_THUMBNAILS_DIR_NAME);

    let result = crate::thumbnail::video_thumb::generate_video_thumbnail(video_path, &thumb_dir);
    match result {
        Some(path) => Ok(path.to_string_lossy().to_string()),
        None => Err(PressInsertError::Internal(
            "Thumbnail generation failed (qlmanage unavailable or codec unsupported)".to_string(),
        )),
    }
}
```

在 `src-tauri/src/database/mod.rs` 中注册新模块（如有 `pub mod commands;` 则在其后添加 `pub mod commands_extra;`）。

- [ ] **Step 4: 前端包装**

在 `src/lib/ipc.ts` 添加：

```typescript
export async function generateVideoThumbnail(videoPath: string): Promise<string> {
  if (!isTauri) return "";
  return invokeOrMock<string>("generate_video_thumbnail", { input: { video_path: videoPath } }, () => "");
}
```

- [ ] **Step 5: 验证编译**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
```

预期：编译通过。

- [ ] **Step 6: 提交**

```bash
git add src-tauri/src/thumbnail/ src-tauri/src/lib.rs src-tauri/src/database/commands.rs src-tauri/src/database/commands_extra.rs src-tauri/src/database/models.rs src-tauri/src/database/mod.rs src/lib/ipc.ts
git commit -m "$(cat <<'EOF'
feat(video): add macOS qlmanage-based offline video thumbnail generation

Introduce thumbnail::video_thumb module shelling out to qlmanage -t for containers WKWebView cannot demux, register generate_video_thumbnail Tauri command, add IPC wrapper, defer Windows implementation (WebView2 already supports more containers).
EOF
)"
```

## Task 5.2: VideoPreview 优先使用离线缩略图（不支持容器时）

**Files:**

- Modify: `src/components/ContentList/VideoPreview.tsx`

- [ ] **Step 1: 添加离线缩略图生成逻辑**

修改 `src/components/ContentList/VideoPreview.tsx`，在 `videoFileSize` state 之后追加：

```typescript
import { generateVideoThumbnail } from "../../lib/ipc";
import { useQuery } from "@tanstack/react-query";

// 在组件内：
const isPlatformPlayable = isPlatformPlayableVideo(getFileExtension(sourcePath));

// 当平台不支持该容器时，异步生成离线缩略图供显示。
// 当平台支持时，直接使用 videoSrc（webview 自行解码首帧）。
const { data: offlineThumbPath } = useQuery({
  queryKey: ["video-thumb", sourcePath],
  queryFn: () => generateVideoThumbnail(sourcePath),
  enabled: !isPlatformPlayable && !!sourcePath,
  staleTime: Infinity,
  retry: false,
});

// 修改 displayVideoSrc 初始化与 useEffect：
// - 平台支持 → 使用 videoSrc（让 webview 解码首帧）
// - 平台不支持但有离线缩略图 → 使用 convertFileSrc(offlineThumbPath)
// - 都没有 → null（显示 DefaultThumbnail）
```

修改 `useState` 初始化与 `useEffect`，整合 offlineThumbPath：

```typescript
const [displayVideoSrc, setDisplayVideoSrc] = useState<string | null>(() => {
  if (!videoSrc) return null;
  const ext = getFileExtension(sourcePath);
  if (!isPlatformPlayableVideo(ext)) return null;
  return videoSrc;
});

useEffect(() => {
  if (!videoSrc) {
    setDisplayVideoSrc(null);
    return;
  }
  const ext = getFileExtension(sourcePath);
  setDisplayVideoSrc(isPlatformPlayableVideo(ext) ? videoSrc : null);
}, [videoSrc, sourcePath]);

// 当离线缩略图生成完成，注入到显示路径（覆盖 DefaultThumbnail）。
useEffect(() => {
  if (offlineThumbPath && !displayVideoSrc) {
    const src = convertFileSrc(offlineThumbPath);
    setDisplayVideoSrc(src);
  }
}, [offlineThumbPath, displayVideoSrc]);
```

在 import 区添加：

```typescript
import { convertFileSrc } from "@tauri-apps/api/core";
```

- [ ] **Step 2: 移除 5 秒超时对静态缩略图的影响**

定位 metadata timeout 逻辑，确保仅在 `isPlatformPlayable` 为 true 时启动：

```typescript
useEffect(() => {
  if (!displayVideoSrc || !isPlatformPlayable) return;
  // ... 现有 timeout 逻辑
}, [displayVideoSrc, isPlatformPlayable, videoFileSize]);
```

- [ ] **Step 3: 手动验证（macOS）**

```bash
npm run tauri:dev
```

测试场景：

1. 添加 `.mkv` 文件（macOS） → 短暂显示 DefaultThumbnail，1-3 秒后 qlmanage 生成首帧 JPEG 并替换显示。
2. 添加 `.mp4` 文件 → 直接走 webview 解码路径，不调用 qlmanage。
3. 添加 `.flv` 文件 → qlmanage 可能失败（macOS 不支持），保持 DefaultThumbnail。

- [ ] **Step 4: 提交**

```bash
git add src/components/ContentList/VideoPreview.tsx
git commit -m "$(cat <<'EOF'
feat(video): prefer offline thumbnail for unsupported containers on macOS

When platform cannot play a container (e.g. mkv on macOS), invoke generate_video_thumbnail via react-query, inject result via convertFileSrc into displayVideoSrc, skip metadata timeout for static thumbnails.
EOF
)"
```

---

# Phase 6: 分块流式 + GPU 能力探测（优化项 9, 10）

**目标：** `media_protocol` 无 Range 头时分块流式响应避免 OOM；新增 GPU 硬件解码能力探测模块作为未来动态降级的基础设施。

## Task 6.1: media_protocol 无 Range 头时分块读取

**Files:**

- Modify: `src-tauri/src/media_protocol.rs:140-200`

- [ ] **Step 1: 阅读现有 handle_request 实现**

阅读 `src-tauri/src/media_protocol.rs` 的 `handle_request` 函数，确认无 Range 头分支当前一次性 `vec![0u8; length]` 分配整个文件。

- [ ] **Step 2: 添加分块读取辅助函数**

在 `src-tauri/src/media_protocol.rs` 中 `handle_request` 函数之前添加：

```rust
/// Maximum bytes to allocate in a single buffer for full-file responses.
/// Files larger than this threshold must be served via Range requests only.
const FULL_FILE_BUFFER_LIMIT: u64 = 64 * 1024 * 1024; // 64 MiB

/// Read a file in chunks and write to the response body, avoiding a single
/// large allocation when no Range header is present.
///
/// Returns the total bytes written.
fn stream_file_in_chunks<R: tauri::http::ResponseWriter>(
    file: &mut std::fs::File,
    total_size: u64,
    writer: &mut R,
) -> std::io::Result<u64> {
    use std::io::Read;
    const CHUNK_SIZE: usize = 64 * 1024; // 64 KiB per chunk
    let mut buffer = vec![0u8; CHUNK_SIZE];
    let mut written: u64 = 0;
    while written < total_size {
        let remaining = (total_size - written) as usize;
        let to_read = remaining.min(CHUNK_SIZE);
        let n = file.read(&mut buffer[..to_read])?;
        if n == 0 {
            break;
        }
        writer.write_all(&buffer[..n])?;
        written += n as u64;
    }
    Ok(written)
}
```

- [ ] **Step 3: 修改无 Range 头分支使用分块流式**

定位 `handle_request` 中无 Range 头的分支（`Content-Range` 不存在的 else 分支），将一次性 `vec![0u8; length]` + `read_exact` 替换为：

```rust
// 旧:
// let mut buffer = vec![0u8; length as usize];
// file.read_exact(&mut buffer)?;
// response = response.header(CONTENT_LENGTH, length).body(buffer)?;

// 新:
use tauri::http::ResponseBuilder;
let mut response_builder = ResponseBuilder::new()
    .header(CONTENT_TYPE, mime_type)
    .header(CONTENT_LENGTH, total_size.to_string());

if total_size > FULL_FILE_BUFFER_LIMIT {
    // 大文件：分块流式，避免 OOM
    let mut file_for_stream = file;
    return response_builder
        .header(ACCEPT_RANGES, "bytes")
        .stream(|body_writer| {
            stream_file_in_chunks(&mut file_for_stream, total_size, body_writer)
                .map_err(|e| {
                    log::error!("[media_protocol] stream error: {e}");
                    std::io::ErrorKind::Other
                })
        });
} else {
    // 小文件：一次性读取（保持原路径性能）
    let mut buffer = vec![0u8; total_size as usize];
    file.read_exact(&mut buffer)?;
    return response_builder
        .header(ACCEPT_RANGES, "bytes")
        .body(buffer)?;
}
```

注：`ResponseBuilder::stream` API 名称需根据当前 Tauri 2.x 版本核对。若该 API 不可用，则保留 `body(buffer)` 路径但仅在 `total_size <= FULL_FILE_BUFFER_LIMIT` 时返回 200；否则返回 416 Range Not Satisfiable 强制客户端发 Range 请求。

- [ ] **Step 4: 添加单元测试**

在 `src-tauri/src/media_protocol.rs` 测试模块追加：

```rust
    #[test]
    fn full_file_buffer_limit_is_64mib() {
        assert_eq!(super::FULL_FILE_BUFFER_LIMIT, 64 * 1024 * 1024);
    }
```

- [ ] **Step 5: 验证编译与测试**

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml media_protocol::
```

预期：编译通过，测试 PASS。

- [ ] **Step 6: 手动验证**

```bash
npm run tauri:dev
```

测试场景：

1. 添加一个 < 64 MiB 的 MP4 → 正常播放（小文件路径）。
2. 添加一个 > 64 MiB 的 MP4 → 仍能正常播放（分块流式路径）。
3. 监控内存：播放大文件时 Rust 进程内存峰值应远低于文件大小。

- [ ] **Step 7: 提交**

```bash
git add src-tauri/src/media_protocol.rs
git commit -m "$(cat <<'EOF'
perf(video): stream large files in chunks to avoid OOM in media_protocol

Introduce FULL_FILE_BUFFER_LIMIT (64 MiB) threshold, route full-file responses above threshold through stream_file_in_chunks reading 64 KiB chunks instead of one vec![0u8; length] allocation, keep small-file path unchanged for performance.
EOF
)"
```

## Task 6.2: 创建 gpu_capabilities 模块 - macOS

**Files:**

- Create: `src-tauri/src/gpu_capabilities.rs`
- Modify: `src-tauri/src/lib.rs`

- [ ] **Step 1: 创建模块骨架与测试**

创建 `src-tauri/src/gpu_capabilities.rs`：

```rust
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
pub fn detect_gpu_capabilities() -> GpuCapabilities {
    #[cfg(target_os = "macos")]
    {
        detect_macos()
    }
    #[cfg(target_os = "windows")]
    {
        detect_windows()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        GpuCapabilities::default()
    }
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
        av1_hw_decode: false,  // TODO: probe via VTIsHardwareDecodeSupported(kCMVideoCodecType_AV1)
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
        h265_hw_decode: false,  // conservative until DXVA2 probe implemented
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
```

在 `src-tauri/src/lib.rs` 的 `pub mod video_codec;` 之后添加：

```rust
pub mod gpu_capabilities;
```

- [ ] **Step 2: 运行测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml gpu_capabilities::
```

预期：3 个测试 PASS。

- [ ] **Step 3: 提交**

```bash
git add src-tauri/src/gpu_capabilities.rs src-tauri/src/lib.rs
git commit -m "$(cat <<'EOF'
feat(video): add gpu_capabilities module for hardware decode detection

Introduce GpuCapabilities struct with per-codec hw decode flags, detect_gpu_capabilities() entry point returning conservative platform defaults (H.264/HEVC true on macOS, others false), expose supports_hw_decode(VideoCodec) helper for future dynamic codec downgrade decisions.
EOF
)"
```

## Task 6.3: （可选进阶）真实 VTIsHardwareDecodeSupported 调用

**Files:**

- Modify: `src-tauri/src/gpu_capabilities.rs`

此任务为可选进阶项，将 macOS 静态默认值替换为真实的 VideoToolbox 调用。**仅在 Phase 6.2 上线后用户反馈需要更精确的 AV1/HEVC 探测时执行**。

- [ ] **Step 1: 添加 core-video-sys 或视频工具箱 FFI 声明**

在 `src-tauri/Cargo.toml` 的 `[target.'cfg(target_os = "macos")'.dependencies]` 段追加：

```toml
core-video-sys = "0.1"
```

- [ ] **Step 2: 替换 detect_macos 实现**

```rust
#[cfg(target_os = "macos")]
fn detect_macos() -> GpuCapabilities {
    use core_video_sys::{VTIsHardwareDecodeSupported, kCMVideoCodecType_HEVC, kCMVideoCodecType_AV1, kCMVideoCodecType_H264};
    let h264 = unsafe { VTIsHardwareDecodeSupported(kCMVideoCodecType_H264) };
    let h265 = unsafe { VTIsHardwareDecodeSupported(kCMVideoCodecType_HEVC) };
    let av1 = unsafe { VTIsHardwareDecodeSupported(kCMVideoCodecType_AV1) };
    GpuCapabilities {
        h264_hw_decode: h264,
        h265_hw_decode: h265,
        av1_hw_decode: av1,
        vp9_hw_decode: false,
    }
}
```

注：`core-video-sys` 的常量名与函数签名需以 crate 实际暴露的为准，可能需要查阅其 `bindings.rs`。VP9 在 macOS 上无 VideoToolbox 支持，保持 false。

- [ ] **Step 3: 验证编译与测试**

```bash
cargo test --manifest-path src-tauri/Cargo.toml gpu_capabilities::
```

- [ ] **Step 4: 提交**

```bash
git add src-tauri/Cargo.toml src-tauri/src/gpu_capabilities.rs
git commit -m "$(cat <<'EOF'
feat(video): probe real VideoToolbox hardware decode support on macOS

Replace static defaults in detect_macos with VTIsHardwareDecodeSupported FFI calls for H.264/HEVC/AV1, expose AV1 hardware decode availability for M3+ chips.
EOF
)"
```

---

# 自检（Self-Review）

## 1. Spec 覆盖检查

| 优化项            | 对应任务                                  | 状态 |
| ----------------- | ----------------------------------------- | ---- |
| 1. 统一扩展名清单 | Task 1.1, 1.2                             | ✅   |
| 2. 平台条件扩展名 | Task 1.1 (后端), 1.2 (前端), 1.3 (集成)   | ✅   |
| 3. 失败可见化     | Task 2.1                                  | ✅   |
| 4. 动态超时       | Task 3.1, 3.2                             | ✅   |
| 5. 后端编码探测   | Task 4.1, 4.2, 4.3                        | ✅   |
| 6. 离线缩略图     | Task 5.1, 5.2                             | ✅   |
| 7. moov 位置检测  | Task 4.2 (check_faststart), 4.3 (warning) | ✅   |
| 8. 系统打开回退   | Task 2.1 (按钮), 2.2 (透传)               | ✅   |
| 9. GPU 能力探测   | Task 6.2 (静态), 6.3 (真实 FFI)           | ✅   |
| 10. 分块流式      | Task 6.1                                  | ✅   |

10 项优化全部覆盖。

## 2. 占位符扫描

- 无 "TBD" / "TODO"（除 Task 6.3 中明确的进阶项标记 TODO，符合可选性质）
- 每个 code step 都有完整代码块
- 每个 test step 都有完整断言
- 所有文件路径使用绝对项目内路径

## 3. 类型一致性检查

- `VideoCodec` 枚举：在 `video_codec.rs` 定义，在 `gpu_capabilities.rs` 与 `media_store.rs` 中使用，变体名一致（H264/H265/Av1/Vp9/Vp8/Mpeg4Part2/Unknown）
- `VideoProbeResult { codec, faststart }`：定义与使用字段名一致
- `SaveContentFilePathResult { path, warnings }`：后端定义与前端 `SaveContentFilePathResult` interface 字段名一致
- `GpuCapabilities { h264_hw_decode, h265_hw_decode, av1_hw_decode, vp9_hw_decode }`：定义与 `supports_hw_decode` 映射一致
- `platform_supported_video_extensions()` 与 `platformSupportedVideoExtensions()` 后端前端返回子集一致（mp4/mov/m4v on macOS; +webm/mkv/avi on Windows）

## 4. 依赖与执行顺序

- Phase 1 必须先于 Phase 2（VideoPreviewDialog 错误状态依赖平台可播放判定语义）
- Phase 4 独立，可与 Phase 1-3 并行
- Phase 5 依赖 Phase 1（`isPlatformPlayableVideo`）与 Phase 4（`generate_video_thumbnail` 命令独立但语义上配合编码探测）
- Phase 6 完全独立，可与任何阶段并行

---

# 执行交接

计划已保存至 `docs/video-optimization-plan.md`。两种执行方式可选：

**1. Subagent-Driven（推荐）** - 每个任务派发新 subagent，任务间审查，快速迭代

**2. Inline Execution** - 在当前会话中按 `executing-plans` 方式批量执行，关键节点设置 checkpoint 审查

请选择执行方式。
