# 修复：导出数据时媒体资源未被打包

## 问题摘要

系统在导出数据为 ZIP 包时，媒体资源（图片/视频/音频）未被正确打包到导出文件中。

## 根因分析

### 导出流程追踪

导出入口：`export_custom_libraries_to_file` → `export_custom_libraries_to_file_internal`（[bundle.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/bundle.rs)）

对每条内容，按 `content_type` 分支调用 `resolve_export_media_asset`（[media.rs:118](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/media.rs#L118)），该函数执行以下步骤：

1. 检查 `media_path` 是否为 `Some` 且非空 → 否则 Skip
2. **调用 `validate_export_media_path` 做路径白名单校验** → 失败则 Skip
3. `fs::read(path)` 读取文件字节 → 失败则 Skip
4. 校验文件大小 → 超限则 Skip
5. 返回 `ExportMediaAssetResolution::Include(asset)`

前端使用 `best-effort` 策略调用导出，所有 Skip 场景均为**静默跳过**（仅计入 `skipped_*_count` 和 `warnings`），不会报错中断。

### 根因：`validate_export_media_path` 的 canonicalization 不一致

[media.rs:23-47](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/media.rs#L23) 中的 `validate_export_media_path` 函数：

```rust
fn validate_export_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let canonical_path =
        fs::canonicalize(path).map_err(|e| format!("Failed to resolve media path: {}", e))?;
    let canonical_app_data =
        fs::canonicalize(app_data_dir).unwrap_or_else(|_| app_data_dir.to_path_buf());
    // ...
    if !allowed_dirs.iter().any(|dir| canonical_path.starts_with(dir)) {
        return Err("Media path is outside allowed directories".to_string());
    }
}
```

**问题**：`fs::canonicalize(app_data_dir)` 可能失败（`unwrap_or_else` 静默回退到非规范化路径），而 `fs::canonicalize(path)` 对媒体文件成功（文件存在）。当两条路径的规范化结果不一致时（如符号链接解析差异、macOS 路径大小写差异），`starts_with` 检查失败，媒体被错误地判定为"在允许目录之外"而跳过。

对比导入侧的路径校验（[media_fs.rs:53-84](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/import/media_fs.rs#L53)），使用了 `normalize_path_key` 做路径比较，更加健壮：

```rust
let parent_key = normalize_path_key(parent);
if allowed_dirs.iter().any(|allowed| normalize_path_key(allowed) == parent_key) {
    return Some(parent.join(file_name));
}
```

### 具体触发场景

1. **macOS 符号链接**：`/Users/xxx` 或 `/tmp` 等路径可能包含符号链接，`fs::canonicalize` 会解析为真实路径（如 `/private/var/folders/...`），若 `app_data_dir` 的 canonicalize 失败回退到原始路径，而媒体文件的 canonicalize 成功返回解析后路径，`starts_with` 不匹配
2. **路径尾部斜杠差异**：虽然 Rust `PathBuf` 通常不保留尾部斜杠，但 Tauri 返回的路径与 `canonicalize` 结果可能存在细微差异
3. **`app_data_dir` 不存在**：极端情况下 `app_data_dir` 路径无法 canonicalize（目录被移走、权限问题等），回退到非规范化路径后与规范化媒体路径不匹配

## 修复方案

### 修改文件

1. **[media.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/media.rs)**：重写 `validate_export_media_path`，使用与导入侧一致的 `normalize_path_key` 方式做路径校验

### 具体改动

将 `validate_export_media_path` 从 `fs::canonicalize` + `starts_with` 改为 `normalize_path_key` + 父目录精确匹配：

```rust
fn validate_export_media_path(path: &str, app_data_dir: &Path) -> Result<String, String> {
    let media_path = Path::new(path);
    if !media_path.is_absolute() {
        return Err("Media path must be absolute".to_string());
    }
    let parent = media_path.parent().ok_or_else(|| {
        format!("Media path '{}' has no parent directory", path)
    })?;
    let file_name = media_path.file_name().and_then(|n| n.to_str()).ok_or_else(|| {
        format!("Media path '{}' has no file name", path)
    })?;
    if file_name.trim().is_empty() {
        return Err(format!("Media path '{}' has an empty file name", path));
    }

    let allowed_dirs = [
        app_data_dir.join("content_images"),
        app_data_dir.join("content_videos"),
        app_data_dir.join("content_audios"),
        app_data_dir.join("clipboard_images"),
        app_data_dir.join("clipboard_videos"),
        app_data_dir.join("clipboard_audios"),
        app_data_dir.join("imported_media"),
    ];

    let parent_key = normalize_path_key(parent);
    if !allowed_dirs.iter().any(|allowed| normalize_path_key(allowed) == parent_key) {
        return Err("Media path is outside allowed directories".to_string());
    }

    // 验证文件确实存在且可读
    if !media_path.exists() {
        return Err(format!("Media file '{}' does not exist", path));
    }

    Ok(path.to_string())
}
```

关键改进：

- **使用 `normalize_path_key`**：与导入侧一致，内部已处理 `fs::canonicalize` 回退和 Windows 大小写问题
- **父目录精确匹配**：而非前缀匹配，更安全且一致
- **保留文件存在性检查**：在路径校验通过后确认文件可访问
- **不再依赖 `fs::canonicalize` 的成功与否**：避免规范化不一致问题

### 需要添加的 import

在 [media.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/media.rs) 顶部添加：

```rust
use crate::file_utils::normalize_path_key;
```

## 验证步骤

1. `cargo test --manifest-path src-tauri/Cargo.toml` — 确保现有测试通过
2. 手动测试：创建包含图片/视频/音频的自定义库 → 导出为 ZIP → 解压确认 `media/` 目录下包含媒体文件 → 重新导入确认媒体正确恢复
3. 验证导出结果中 `skipped_image_count` / `skipped_video_count` / `skipped_audio_count` 均为 0
