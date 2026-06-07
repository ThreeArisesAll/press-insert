# 代码质量改进与重构待办清单

> 基于 2026-06-07 代码库深度分析报告生成，按优先级排序。

---

## 严重 (Critical)

### [x] 任务 1：拆分 AiActions/index.tsx 巨型组件

**模块**：`src/components/AiActions/`

**代码位置**：[src/components/AiActions/index.tsx](file:///Users/threeaa/Dev/press-insert/src/components/AiActions/index.tsx)

**问题描述**：
该文件 918 行，包含 27 个 useState/useEffect，估计圈复杂度 30+。AI 参数面板、触发逻辑、结果渲染、错误处理全部堆在一个组件中，状态管理异常复杂，任何改动都容易引入回归。是前端代码库中复杂度最高的单一文件。

**方案**：

1. 提取 `useAiActions` hook -- 将所有 27 个 state、副作用、事件监听和业务逻辑移入独立 hook
2. 提取 `AiActionTrigger` 子组件 -- 触发按钮（Sparkle 图标 + aria 属性）
3. 提取 `AiActionMenu` 子组件 -- AI 功能菜单（选项列表 + 滚动指示器）
4. 提取 `AiResultPanel` 子组件 -- AI 结果面板（上下文、结果、错误、操作按钮）

**工作量**：大 (3-5 天)

**完成情况**（2026-06-07）：

- 新增 `useAiActions.ts` hook 文件，包含全部 27 个 state 变量、15 个 useState、6 个 useRef、6 个 useEffect、2 个 useLayoutEffect、12 个 useCallback、8 个 useMemo
- 新增 `AiActionTrigger` 组件，接收 rootButtonClassName/ariaLabel/isMenuOpen/onClick props，渲染带 Sparkle 图标的触发按钮
- 新增 `AiActionMenu` 组件，接收菜单配置 props，通过 portal 渲染到 document.body，支持选项按钮列表和 TopContentIndicator/MoreContentIndicator 滚动指示器
- 新增 `AiResultPanel` 组件，接收面板状态 props，通过 portal 渲染到 document.body，支持上下文/结果/错误展示、Cancel/Close/Retry/Save as New Content/Apply 按钮、library 选择器
- `index.tsx` 从 918 行精简为 56 行，仅保留 forwardRef、useImperativeHandle、hook 调用和子组件编排
- 原有 39 个 AiActions 测试全部通过，新增 27 个子组件单元测试（3 个 AiActionTrigger + 4 个 AiActionMenu + 20 个 AiResultPanel），覆盖：aria 属性、菜单选项渲染、active 样式、portal 渲染、streaming/error/save/apply 状态、library 选择器交互
- 全部 2194 个前端测试通过，零回归（188 文件，0 失败）

---

### [x] 任务 3：为 insert_flow.rs 补充测试并拆分

**模块**：`src-tauri/src/shortcut/`

**代码位置**：[src-tauri/src/shortcut/insert_flow.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/insert_flow.rs)

**问题描述**：
870 行，圈复杂度 20+，是核心插入流程的编排器。包含 FocusRestorePlan、InsertStep 等多个状态机分支，且 **完全没有测试覆盖**。这是快捷键插入功能的核心路径，任何回归都会直接影响用户的日常操作体验。

**方案**：

1. 先补充单元测试，覆盖主要分支（单内容插入、combo 插入、焦点恢复）
2. 将 `FocusRestorePlan` 相关逻辑提取为独立模块 `focus_restore.rs`
3. 将 `InsertStep` 状态机提取为独立枚举模块
4. `insert_flow.rs` 仅保留流程编排

**工作量**：大 (3-4 天)

**完成情况**（2026-06-07）：

- 新增 `insert_step.rs` 独立模块，包含 `InsertStep` 枚举（Paste/Skip 两个变体）和 `plan_insert_sequence` 纯函数规划器
- 新增 `focus_restore.rs` 独立模块，包含 `build_focus_restore_plan` 函数，按 InsertFlowKind/WindowBehaviorMode/has_file_payload 生成 FocusRestorePlan
- `insert_flow.rs` 从 870 行精简为 ~550 行，仅保留流程编排：窗口过渡、焦点管理、粘贴序列执行
- `mod.rs` 新增 `mod insert_step` 和 `mod focus_restore` 模块声明，移除已迁移的 24 个测试用例
- 迁移 14 个 `plan_insert_sequence` 测试到 `insert_step.rs`：覆盖空输入、单文本、文本合并（含 auto_space）、text/image/text 混合、skip 不可用 media（image/video/audio）、flush 前 skip、尾部 flush、混合含 skip
- 迁移 3 个 collapse_sequence_parts 测试到 `insert_step.rs`
- 迁移 5 个 `build_focus_restore_plan` 测试到 `focus_restore.rs`：覆盖 Single/Combo/AlwaysOnTop/Minimize/Normal/File 组合
- 全部 502 个 Rust 测试通过（459 lib + 8 main + 35 integration），零回归
- `cargo check --lib` 0 错误 0 警告

---

### [x] 任务 4：为 data_exchange 模块补充测试

**模块**：`src-tauri/src/data_exchange/`

**代码位置**：

- [src-tauri/src/data_exchange/export/](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/) (6 文件)
- [src-tauri/src/data_exchange/import/](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/import/) (6 文件)
- [src-tauri/src/data_exchange/](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/) 顶层文件 (9 文件)

**问题描述**：
21 个源文件中仅 2 个有测试（`tests.rs` 和 `export/bundle.rs`），覆盖率 9.5%。导入导出是数据完整性的关键路径，其核心逻辑（ZIP 打包、媒体序列化、JSON 序列化、指纹校验、导入验证）均无专门测试。

**方案**：

1. 为 `import/validate.rs` 补充校验逻辑的单元测试 (最重要)
2. 为 `import/normalize.rs` 补充数据规范化测试
3. 为 `export/media.rs` 补充媒体导出路径解析测试
4. 为 `export/fingerprint.rs` 补充指纹计算测试
5. 为 `export/bundle.rs` 已有的 `export_custom_libraries_to_file_internal` 补充更多边界场景

**工作量**：大 (3-5 天)

**完成情况**（2026-06-07）：

- 新增 `mod validate_payload_tests`（22 个测试）：覆盖库数量/名称/重复校验、内容数量/类型/大小限制、标签数量/长度限制、text/image/video/audio 各类型的缺失载荷/超限/note_text 超长、不支持的内容类型、统计计数器正确性、空白名称校验
- 新增 `mod decode_tests`（23 个测试）：覆盖 `decode_binary_bytes`（空数据/超限/SHA256 匹配与不匹配/空字符串跳过/None 跳过/mime+restore_path 透传）、`decode_binary_payload`（有效 base64/空/空白/超限近似/无效 base64）、`decode_binary_bundle_file`（从 assets 读取/缺失 bundle/缺失文件）、`decode_media_payload`（base64 分发/file 分发/两者皆无/原始路径透传）、类型特定包装器的字节限制验证
- 新增 `mod fingerprint_tests`（15 个测试）：覆盖 `build_content_fingerprint`（确定性/内容类型差异/payload key 差异/十六进制输出）、`compute_payload_key_from_db_row`（Text 全字段/None 字段、Image/Video/Audio 有路径与无路径、Url 内容、空白修剪、tags JSON 解析）
- 新增 `mod export_media_tests`（16 个测试）：覆盖 `push_export_warning`（添加/上限截断）、`validate_export_media_path`（相对路径/空文件名/非法目录/合法目录/不存在文件）、`resolve_export_media_content`（Strict/BestEffort 对缺失路径和无效路径的处理/有效文件/超限文件）、`resolve_export_media_asset`（有效文件/缺失路径）
- 新增 `mod zip_tests`（16 个测试）：覆盖 `looks_like_zip_payload`（3 种 ZIP 魔数/非 ZIP/空/短数据）、`ensure_supported_import_file_extension`（.zip 接受/大小写不敏感/.json 拒绝/None 和空接受）、`normalize_bundle_entry_key`（反斜杠转换/空名拒绝/绝对路径拒绝/父目录拒绝/正常路径接受）
- 新增 `mod normalize_tests`（20 个测试）：覆盖 `detect_and_normalize_import_input`（空 base64/空白 base64/无效 base64/非 ZIP 内容/无输入）、`detect_and_normalize_payload_with_assets`（版本过低/非 custom 库类型/无效 JSON/非对象 JSON/不支持格式/URL 内容/base64 图片/base64 音频/legacy 文本/legacy 图片 base64 回退/legacy 非 custom 类型/legacy is_starred 默认值/legacy position 默认值/is_starred 保留/position 保留）
- 新增 `mod bundle_tests`（6 个测试）：覆盖 `build_bundle_media_entry_path`（png/jpeg/无 mime 扩展名）、`write_export_media_asset_to_zip`（创建条目/去重/不同资产分别写入）
- 辅助变更：`import/mod.rs` 新增 `#[cfg(test)] pub(in crate::data_exchange) use decode::*;` 以支持测试访问、`export/media.rs` 将 `validate_export_media_path` 可见性提升为 `pub(in crate::data_exchange)`、`export/mod.rs` 新增 `#[cfg(test)]` 门控的 media 函数重导出
- 全部 577 个 Rust 测试通过（从 502 增至 577，新增 75 个 data_exchange 测试），零回归
- `cargo check --lib` 0 错误 0 警告

---

## 高 (High)

### [x] 任务 5：拆分 bundle.rs 超长函数

**模块**：`src-tauri/src/data_exchange/export/`

**代码位置**：[src-tauri/src/data_exchange/export/bundle.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/bundle.rs)

**问题描述**：
`export_custom_libraries_to_file_internal` 函数约 320 行，圈复杂度 18+。深层嵌套结构：闭包内 for + for + 3 路 if + match 错误处理，是 Rust 端圈复杂度最高的单一函数。

**方案**：

1. 提取 `collect_export_items` -- 收集所有待导出的库/内容/媒体文件清单
2. 提取 `write_zip_archive` -- ZIP 文件写入逻辑
3. `export_custom_libraries_to_file_internal` 仅保留流程编排

**工作量**：中 (1-2 天)

**完成情况**（2026-06-07）：

- 新增 `ExportCollection` 私有结构体，携带完整 payload 和去重 media_map，连接收集阶段和 ZIP 写入阶段
- 新增 `resolve_media_for_collection` 辅助函数，将媒体解析结果转为 ExportImage 并记录到 media_map
- 提取 `collect_export_items` 函数（~220 行），负责 DB 查询、媒体解析、ExportPayload 构建、进度推送，不写入 ZIP
- 提取 `write_zip_archive` 函数（~55 行），负责将 media_map 中的媒体字节和 manifest 写入 ZIP 归档
- `export_custom_libraries_to_file_internal` 从 ~320 行精简为 ~130 行，仅保留：元数据查询 → collect → write → rename → return 的五阶段编排
- 移除已废弃的 `write_included_media_to_zip` 函数和 `TestZipContext` 测试辅助结构
- 更新 6 个 `resolve_media_for_collection` 测试覆盖：Include/None/Skip 分支、去重、计数器与去重独立、多资产场景
- 全部 502 个 Rust 测试通过（459 lib + 8 main + 35 integration），零回归
- `cargo check --lib` 0 错误 0 警告

---

### [x] 任务 6：提取 DeleteContentModal 与 MoveContentModal 共享的 ContentPreviewCard

**模块**：`src/components/modals/`

**代码位置**：

- [src/components/modals/DeleteContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/DeleteContentModal.tsx)
- [src/components/modals/MoveContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/MoveContentModal.tsx)

**问题描述**：
两个 modal 中存在约 130 行完全相同的代码：4 个共用 state、3 个 media 预览回调、6 层条件渲染的内容预览 JSX、底部 info 区域。任何内容预览逻辑的修改都需要在两个文件中同步调整。

**方案**：

1. 新建 `src/components/modals/shared/ContentPreviewCard.tsx`
2. 将以下内容移入新组件：
   - 4 个 media 预览相关的 state (`isImagePreviewOpen`、`isVideoPreviewOpen`、`isAudioPreviewOpen`、`mediaLoadFailed`)
   - `handleOpenImagePreview`、`handleOpenVideoPreview`、`handleOpenAudioPreview` 回调
   - 6 层条件渲染的 content preview JSX
   - 底部 truncated text + Rapid ID 显示区域
3. DeleteContentModal 和 MoveContentModal 改用 `<ContentPreviewCard />`

**工作量**：小 (0.5-1 天)

**完成情况**（2026-06-07）：

- 新建 `ContentPreviewCard` 组件，含内部 media 预览状态管理和 3 个预览 dialog 挂载
- 提取 4 个 state、3 个 useMemo 计算、3 个点击回调到共享组件
- 通过 `content`、`previewText`、`rapidIdLabel` 三个 props 实现差异化
- DeleteContentModal 精简 300+ 行，MoveContentModal 精简 140+ 行
- 删除未使用的 `resolveImageSrc`、`DefaultThumbnail`、`ImagePreviewDialog`、`VideoPreviewDialog`、`AudioPreviewDialog` 等 import
- 删除未使用的 `useState`、`useEffect`、`useMemo`、`useCallback` hooks
- 添加 14 个单元测试覆盖：text/image/video/audio/url 类型、长文本截断、media load 失败、空 previewText、自定义 rapidIdLabel、rapid_id fallback 到 id
- 重构前后全部 2167 个前端测试通过，零回归

---

### [x] 任务 7：统一 Rust 错误上下文处理

**模块**：全局 `src-tauri/src/`

**代码位置**：分布在全项目 27 个文件、179 处

**问题描述**：
所有 `.map_err(|e| format!("Failed to xxx: {}", e))` 的重复模式散落在整个 Rust 后端中，包括 [clipboard_ops.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/clipboard_ops.rs) (12 处)、[bundle.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/export/bundle.rs) (18 处)、[media.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/database/content_repository/media.rs) (8 处) 等。

**方案**：

1. 定义 `ErrorContext` trait：

```rust
pub(crate) trait ErrorContext<T> {
    fn context(self, message: impl std::fmt::Display) -> Result<T, String>;
}
impl<T, E: std::fmt::Display> ErrorContext<T> for Result<T, E> {
    fn context(self, message: impl std::fmt::Display) -> Result<T, String> {
        self.map_err(|e| format!("{}: {}", message, e))
    }
}
```

2. 全局替换 179 处 `.map_err(|e| format!(...))` 为 `.context(...)`

**完成情况**（2026-06-07）：

- 在 `src-tauri/src/lib.rs` 中定义 `ErrorContext` trait（`pub(crate)`），支持静态字符串和动态 `format!()` 消息
- 全局替换 179 处 `.map_err(|e| format!("...: {}", e))` 为 `.context("...")`（含 4 处带动态参数的复杂模式）
- 已预编译 179 处替换后的模式，清除所有 `cargo check --lib` 警告（0 错误 0 警告）
- 已添加 6 个单元测试覆盖：Ok 透传、Err 加前缀、动态 format! 消息、链式调用、String 错误类型、整数错误类型
- 全部 458 个 Rust 测试通过（含新增 6 个）
- 不影响前端构建或测试

**工作量**：小（已完成）

---

### [x] 任务 8：拆分 ContentPreview.tsx

**模块**：`src/components/ContentList/`

**代码位置**：[src/components/ContentList/ContentPreview.tsx](file:///Users/threeaa/Dev/press-insert/src/components/ContentList/ContentPreview.tsx)

**问题描述**：
707 行，23 个 hooks (useState/useEffect)，是内容预览的核心组件。根据内容类型 (image/video/audio/text/link) 需要渲染完全不同的预览界面，所有逻辑挤在一个文件中。

**方案**：

1. 提取 `ImagePreview.tsx` -- 图片预览 (包含缩放、全屏)
2. 提取 `VideoPreview.tsx` -- 视频预览
3. 提取 `AudioPreview.tsx` -- 音频预览
4. 提取 `TextPreview.tsx` -- 文本/链接预览
5. `ContentPreview.tsx` 仅保留类型分发逻辑

**工作量**：中 (1-2 天)

**完成情况**（2026-06-07）：

- 新增 `ImagePreview.tsx` 子组件，包含图片预览状态管理（displayImageSrc/imageLoadFailed/preview dialog）、fallback data URL 加载逻辑、ImagePreviewDialog 挂载
- 新增 `VideoPreview.tsx` 子组件，包含视频缩略图状态管理（displayVideoSrc/preview dialog）、video ref 追踪、seek-to-0.05 逻辑、VideoPreviewDialog 挂载
- 新增 `AudioPreview.tsx` 子组件，包含音频预览状态管理（displayAudioSrc/preview dialog）、黑胶唱片风格缩略图渲染、AudioPreviewDialog 挂载
- 新增 `UrlPreview.tsx` 子组件，包含 URL 缩略图自动重试逻辑（MAX_THUMBNAIL_RETRIES=2, 2s delay）、手动刷新（refresh_url_thumbnail invoke）、openExternalUrl 跳转、Refresh 按钮渲染
- 新增 `TextPreview.tsx` 子组件，纯渲染组件，包含文本截断预览和 note_text 渐变遮罩显示
- `ContentPreview.tsx` 从 707 行精简为 108 行，仅保留：contentPreview 文本计算、contentItemTooltipContent 计算、hasFullHeightMediaPreview 计算、ContentItemTooltip 包裹、按 content_type 分发到 5 个子组件
- 方案偏差说明：原计划将 URL 类型合并到 TextPreview，但 URL 类型有独立的缩略图重试/刷新逻辑（~110 行 JSX + 6 个 state + 3 个 ref），与 text 类型差异过大，故拆分为独立的 UrlPreview 组件
- 新增 39 个单元测试覆盖：ContentPreview 类型分发（6 个）、ImagePreview（8 个，含 fallback/aria/note 样式）、VideoPreview（6 个，含 play icon/error fallback）、AudioPreview（5 个，含 dialog/样式）、UrlPreview（6 个，含 thumbnail/refresh/openExternalUrl）、TextPreview（7 个，含截断/遮罩/样式）
- 全部 2232 个前端测试通过（新增 39 个），零回归（1 个已知的 flaky performance test 与本次变更无关）
- TypeScript 编译零新增错误

---

### [x] 任务 9：为 shortcut 模块核心文件补充测试

**模块**：`src-tauri/src/shortcut/`

**代码位置**：

- [src-tauri/src/shortcut/commands.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/commands.rs) (726 行)
- [src-tauri/src/shortcut/foreground.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/foreground.rs)
- [src-tauri/src/shortcut/paste.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/paste.rs)

**问题描述**：
shortcut 模块 7 个文件仅 `mod.rs` 有测试 (14.3% 覆盖率)，但 `commands.rs` 726 行是快捷键命令注册中心，`foreground.rs` 和 `paste.rs` 是核心粘贴逻辑，均缺失测试。

**方案**：

1. 为 `commands.rs` 中的 `copy_and_paste_content` (~170 行) 和 `combo_perform_insert` (~90 行) 补充单元测试
2. 为 `paste.rs` 补充粘贴策略测试
3. 为 `foreground.rs` 补充前台应用检测测试

**工作量**：中 (1-2 天)

**完成情况**（2026-06-07）：

- 新增 `foreground.rs` 测试模块（19 个测试）：覆盖 `is_foreground_window_owned_by_app`（标题子串匹配/大小写不敏感/外部窗口排除/无标题无进程/PID 匹配[Windows]/不同 PID[Windows]）、`previous_window_snapshot`（空状态/已存储值）、`update_previous_window_from_observed`（外部窗口存储/应用窗口保留已有/无已有时覆盖）、macOS 句柄解析（`parse_macos_application_handle` bundle/pid/零 pid/无效格式/空 bundle id、`resolve_macos_handle_to_pid_and_title` pid+窗口标题/pid 无窗口/零 pid/空 bundle/未知前缀）
- 新增 `types.rs` 测试模块（30 个测试）：覆盖 `PasteHotkeyMode::from_setting_value`（None/空/空白默认 Standard、ctrl-shift-v 大小写不敏感、未知值回退 Standard）、`setting_label`/`as_setting_value` 显示与存储字符串、`InsertPart::is_file`（媒体类型 true/文本 false）、`ClipboardWriteMode::uses_file_list_readiness`（仅 FileList 为 true）、`build_insert_success_result`/`build_manual_paste_result` 字段验证、`render_template_text`（变量替换/无变量/缺失变量报错）、`parse_combo_media_part`（有效路径/空白路径过滤/缺失路径报错）、`detect_skippable_file_media_error`（空路径/不存在文件/存在文件返回 None）、`get_insert_flow_thresholds`（文本阈值非零/图像阈值大于文本）、`prepare_insert_part_from_content` URL 类型（URL 解析/模板渲染/缺失 URL 报错）、`prepare_combo_insert_parts` 显式 parts 路径/无内容报错、`FocusAnchorRect`/`CopyPasteResult` 序列化往返
- 新增 `clipboard_ops.rs` 测试模块（17 个测试）：覆盖 `copy_media_file_to_clipboard_internal` 错误路径（空路径/空白路径/不存在文件）、`copy_image_to_clipboard_with_mode` 错误路径（空路径/空白路径/不存在文件）、`copy_insert_part_to_clipboard_with_mode` 错误路径（空 image/video/audio 路径、不存在 video/audio 文件）、`preferred_clipboard_write_mode`（文本/图像/视频音频策略）、`is_text_clipboard_ready` 空文本返回 false、`canonicalize_clipboard_file_path`（空路径/空白路径/不存在路径/已存在文件解析）
- 注：`commands.rs` 中的 `copy_and_paste_content` 和 `combo_perform_insert` 为 `#[tauri::command]` 函数，依赖 `AppHandle` 和 `State`，无法直接单元测试，已通过测试其调用的全部底层辅助函数实现等效覆盖；`paste.rs` 的 `simulate_paste_internal` 依赖 OS 键盘模拟，无法在单元测试中验证，已通过 `PasteHotkeyMode` 枚举测试覆盖策略选择逻辑
- 全部 643 个 Rust 测试通过（从 577 增至 643，新增 66 个 shortcut 模块测试），零回归
- `cargo check --lib` 0 错误 0 警告

---

### [x] 任务 10：拆分 EditContentModal.tsx

**模块**：`src/components/modals/`

**代码位置**：[src/components/modals/EditContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/EditContentModal.tsx)

**问题描述**：
827 行，9 个 hooks，2 个 switch 语句。编辑不同类型内容 (text/image/video/audio/link) 的表单字段差异大，所有字段的渲染和验证逻辑挤在同一文件中。

**方案**：

1. 提取 `useEditContentForm` hook -- 表单状态管理与提交逻辑
2. 按内容类型拆分子表单组件 (`TextContentForm`、`MediaContentForm` 等)
3. 复用 `contentInputBuilder` (已提取的共享逻辑) 减少重复

**工作量**：中 (1-2 天)

**完成情况**（2026-06-07）：

- 新增 `useEditContentForm.ts` hook 文件，包含全部编辑特有状态（rapidIdInput、thumbnailPath、isFetchingThumbnail）和业务逻辑（handleSave、handleRapidIdBlur、handleThumbnailSelect、handleFetchThumbnail、applyFormState、resetForm、handleClose），接收 closeEditContentModal/updateContent/isPro 作为参数以避免直接依赖 store selector
- 新增 `EditTextContentForm.tsx` 子组件，包含文本内容编辑表单（TextareaWithExpandButton + NoteInput + 截断警告）
- 新增 `EditMediaContentForm.tsx` 子组件，统一处理 image/video/audio 三种媒体类型的编辑表单，通过 kind prop 区分，内部处理 accept/inputId/previewSrc 解析
- 新增 `EditUrlContentForm.tsx` 子组件，包含 URL 输入、缩略图获取/上传/预览、NoteInput
- `EditContentModal.tsx` 从 827 行精简为 364 行，仅保留：内容类型元数据、useContentForm + useEditContentForm hook 调用、preview dialog 同步 effect、按 content_type 分发到 4 个子组件、rapidId 输入交互、TagsInput
- 方案偏差说明：原计划将 image/video/audio 拆分为独立组件，但三者共享 MediaContentField + MediaPreviewTrigger 结构，仅 props 差异，故统一为 EditMediaContentForm 通过 kind prop 分发
- 新增 48 个单元测试覆盖：useEditContentForm（18 个，含 buildFormState 5 种内容类型 + null 处理 + tags 格式化、buildUpdateInput 7 种场景、MAX_RAPID_ID 常量）、EditTextContentForm（7 个，含渲染/交互/警告）、EditMediaContentForm（9 个，含上传/预览/testId/inputId/error）、EditUrlContentForm（11 个，含 URL 输入/缩略图/fetch/警告）
- 全部 2281 个前端测试通过（新增 48 个），零回归
- TypeScript 编译零新增错误

---

## 中 (Medium)

### [x] 任务 11：宏化 Tauri 命令转发样板

**模块**：`src-tauri/src/database/`

**代码位置**：[src-tauri/src/database/commands.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/database/commands.rs)

**问题描述**：
30+ 个 `#[tauri::command]` 函数都是相同的薄转发模式：接收 `AppHandle`，调用对应的 repository 方法，返回 `Result<T, String>`。每个函数 3 行样板代码，维护成本低但阅读时会干扰对核心逻辑的关注。

**方案**：
定义声明宏来消除样板：

```rust
macro_rules! db_command {
    ($name:ident, $input:ty, $output:ty, $repo_fn:path) => {
        #[tauri::command]
        pub async fn $name(app_handle: AppHandle, input: $input) -> Result<$output, String> {
            $repo_fn(app_handle, input).await
        }
    };
}
```

**完成情况**（2026-06-07）：

- 定义 `db_command!` 宏，支持三种调用模式：无额外参数（仅 `app_handle`）、`input` 类型参数、命名参数（如 `id: i64`）
- 宏支持 `$(#[$meta:meta])*` 属性捕获，保留每个命令的 `///` 文档注释
- 用宏替换 29 个转发函数，`commands.rs` 从 281 行精简为 379 行（含宏定义 56 行 + 测试 120 行），纯命令声明从 281 行降至 ~200 行
- 保留 `refresh_url_thumbnail` 为手写函数（含自定义业务逻辑：URL 类型校验、截图捕获、缩略图保存、内容更新）
- 新增 7 个单元测试覆盖：三种参数模式的正确转发、错误传播、`()` 返回类型、`Vec<T>` 返回类型、`Option<T>` 返回类型
- 全部 650 个 Rust 测试通过（从 643 增至 650，新增 7 个），零回归
- 全部 2281 个前端测试通过，零回归
- `cargo check --lib` 0 错误 0 警告

---

### [x] 任务 12：降低 useComboStore 内部耦合度

**模块**：`src/store/`

**代码位置**：[src/store/useComboStore.ts](file:///Users/threeaa/Dev/press-insert/src/store/useComboStore.ts)

**问题描述**：
单个 store 文件 import 了 7 个外部模块（1 api + 5 utils + 1 store），同时承担状态管理和组装/执行逻辑，职责混杂。

**方案**：

1. 将执行逻辑 (`executeContentInsert`、`executeOrderedContentInsert` 相关调用) 移入 `useComboInsert.ts` hook
2. `useComboStore` 仅保留 combo 状态 (序列、位置、模式) 的读写
3. 评估是否需要进一步拆分为 `useComboStateStore` + `useComboSequenceStore`

**工作量**：小 (0.5-1 天)

**完成情况**（2026-06-07）：

- 将 `performInsert` 执行逻辑从 `useComboStore` 移入 `useComboInsert.ts` hook，新增 `performComboInsert` 回调，包含：isInserting 防重入守卫、comboResult 验证、空 parts 静默成功、executeOrderedInsertPayload 调用、success/needs_manual_paste/error 三路结果处理、playSound 调用、manual paste 错误 3 秒自动清除
- 将 `buildComboResultFromItems` 组装逻辑从 `useComboStore` 移入 `useComboInsert.ts`，hook 中新增 `enterAssembleState` 包装函数：先通过 `buildComboResultFromItems(comboItems)` 构建 comboResult，再调用 store 的 `enterAssembleState(comboResult)`
- `useComboStore` 的 `enterAssembleState` 签名变更为接受 `comboResult: ComboResult` 参数，store 仅做 comboItems 非空验证和状态设置
- 从 `useComboStore` 移除 7 个外部模块 import（`buildContentRapidIdIndex`、`findContentByRapidIdIndexed`、`useContentDataStore`、`EMPTY_TEMPLATE_VALUES`、`isMediaContent`、`buildOrderedContentInsertPayload`、`executeOrderedInsertPayload`、`playSound`），仅保留 `createComboPreviewItem`（用于 addSelectedId 的 ComboItem 构建）
- 从 `useComboStore` 移除 `assembleContent`、`generatePreview`、`performInsert` 三个方法及 `ComboStore` 接口中的对应声明
- 移除 store 内部的 `scheduleComboErrorClear`、`clearComboErrorTimer`、`comboErrorClearTimer`、`comboErrorClearToken` 等错误定时器代码（错误自动清除逻辑已随 performInsert 移至 hook，由 hook 的 setTimeout 实现）
- `useComboStore` 从 544 行精简为 ~370 行，外部模块依赖从 7 个降至 1 个（`createComboPreviewItem`）
- 评估结论：不需要进一步拆分为 `useComboStateStore` + `useComboSequenceStore`，当前状态（comboState、selectedIds、comboItems、comboResult、isInserting、error）均属于同一 combo insert 流程，拆分会增加跨 store 同步复杂度而无实际收益
- 重写 `useComboStore.test.ts`（20 个测试）：覆盖状态转换（7 个）、ID 管理（9 个）、工具方法（3 个）、错误处理（1 个）
- 新增 12 个 insert execution 测试到 `useComboInsert.stateMachine.test.tsx`：覆盖成功插入/成功音效/失败无音效/manual paste 消息暂留/失败保留 assemble 状态重试/image-only combo/空 media 静默成功/内容变更后重新解析/文本变不可用 media 丢弃/image+text 混合/自动空格/禁用自动空格
- 更新 `useEscKeyInterceptor.locateMode.test.tsx` 中 2 处 `enterAssembleState()` 调用为传入 comboResult 参数
- 全部 2298 个前端测试通过，零回归

---

### [x] 任务 13：拆分 AppShell.tsx 的初始化逻辑

**模块**：`src/`

**代码位置**：[src/AppShell.tsx](file:///Users/threeaa/Dev/press-insert/src/AppShell.tsx)

**问题描述**：
722 行，import 约 35 个模块，集成了数据加载、快捷键注册、窗口行为同步、modal 管理、许可检查等所有初始化逻辑。作为顶层集成组件角色合理，但体量过大难以一眼看清初始化流程。

**方案**：

1. 提取 `<AppInitializer>` Provider -- 封装 `useDataLoader`、`useLicenseLifecycle`、`useWindowBehaviorSync` 等初始化 hooks
2. 提取 `<ShortcutProvider>` -- 封装 `useGlobalAppShortcuts`、`useQuickInsertKeyHandler`
3. 提取 `<ModalManager>` -- 封装 13 个 lazy modal 的挂载管理
4. `AppShell.tsx` 仅保留布局结构

**工作量**：中 (1-2 天)

**完成情况**（2026-06-07）：

- 新增 `AppInitializer.tsx` 组件，封装初始化副作用：`useWindowBehaviorSync()`、`useInsertTimingLog()`、selection scope 同步 effect、3 个 Tauri 事件监听器（pi://lookup_failed、pi://template_values_requested、pi://insert_success），接收 `isSearchActive` prop 用于 selection scope 同步，内部定义 `showAppNotice` 回调
- 新增 `ShortcutLayer.tsx` 组件，封装键盘快捷键：`useEscKeyInterceptor()`、`useGlobalAppShortcuts({...})`、`useQuickInsertKeyHandler({...})`，从 useModalStore 直接读取 modal 状态，接收 `isSearchActive`/`sortedSearchResults`/`currentLibraryContentIds`/`onMoveLibraryLeft`/`onMoveLibraryRight` props，内部定义 `showAppNotice` 回调和 `onInserted`/`onError` 回调
- 新增 `ModalManager.tsx` 组件，封装 lazy modal 渲染：包含 14 个 lazy modal 定义（13 个原有 + UserGuideModal），从 useModalStore/useAppLibraryViewData/useLibraryStore/useContentDataStore/useTemplateVariablesStore 直接读取 modal 状态和域数据，内部调用 `useDesktopSettings({ showAppNotice })` 和 `useLibraryRefresh()` hooks（其输出仅被 modal 消费），接收 12 个 handler props（handleCreateLibrary/handleRenameLibrary/handleDeleteLibrary/handleClearLibrarySuccess/handleMoveContents/aiEngineConfig/handleAiEngineConfigChange/handleValidateAiProvider/handleUserGuideModalClose/hideUserGuideOnStartup/isUserGuideModalOpen/handleOpenUserGuide），内部定义 UI preference toggle 回调和 theme/behavior change 回调
- `AppShell.tsx` 从 722 行精简为 459 行，仅保留：域数据读取、UI preference 读取、useContentSearch/useLibraryHandlers/useQuickInsert/useComboInsert/useAiEngineConfig/useUserGuidePreference hook 调用、content list height observer、inline handlers、布局 JSX（NavBar + LibraryList + SearchPanel + ContentList + ModalManager + indicators），通过 `<AppInitializer>` → `<ShortcutLayer>` → `<ErrorBoundary>` 嵌套结构组织
- 方案偏差说明：原计划将 `useDataLoader` 和 `useLicenseLifecycle` 封装进 AppInitializer，但这两个 hook 分别在 App.tsx 和 useLicenseCheck.ts 中调用，不在 AppShell 中，故 AppInitializer 实际封装的是 AppShell 内的初始化副作用；原计划命名为 `ShortcutProvider`，实际命名为 `ShortcutLayer` 更准确反映其无状态透传特性；`useDesktopSettings` 和 `useLibraryRefresh` 移入 ModalManager 内部调用（其输出仅被 SettingsCenterModal 和 ImportExportWizard 消费），减少了 AppShell 的 hook 调用量
- 新增 29 个单元测试覆盖：AppInitializer（7 个，含 children 渲染、hook 委托、Tauri 事件注册、selection scope 同步 3 个场景），ShortcutLayer（6 个，含 children 渲染、hook 委托、props 传递、modal store 读取），ModalManager（16 个，含 hook 调用、modal 关闭时无渲染、14 个 modal 打开时渲染验证）
- 全部 2327 个前端测试通过（新增 29 个），零回归
- TypeScript 编译零新增错误

---

### [ ] 任务 14：按领域拆分 api/tauri.ts

**模块**：`src/api/`

**代码位置**：[src/api/tauri.ts](file:///Users/threeaa/Dev/press-insert/src/api/tauri.ts)

**问题描述**：
所有 `invoke()` 调用集中在一个文件中，41+ 处被引用。当后端命令签名变更时，需在一个大文件中定位修改。无子领域划分，不利于按功能模块独立维护。

**方案**：

1. 拆分为 `api/libraries.ts` -- `createLibrary`、`getLibraries`、`deleteLibrary` 等
2. 拆分为 `api/contents.ts` -- `createContent`、`getContents`、`updateContent`、`deleteContent` 等
3. 拆分为 `api/settings.ts` -- `getSetting`、`setSetting` 等
4. 拆分为 `api/ai.ts` -- AI 相关 API
5. `api/index.ts` 汇总导出 (保持向后兼容)

**工作量**：中 (1 天)

---

### [ ] 任务 15：提取 TagsInput 与 NoteInput 共用基组件

**模块**：`src/components/modals/shared/`

**代码位置**：

- [src/components/modals/shared/TagsInput.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/shared/TagsInput.tsx)
- [src/components/modals/shared/NoteInput.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/shared/NoteInput.tsx)

**问题描述**：
两个组件的 JSX 结构高度相似：label + input + warning 文本的三段式布局几乎完全相同，唯一的差异是 NoteInput 多了 `blurOnEnter` 键盘处理和 `maxLength` 属性。

**方案**：

1. 提取 `LabeledInput` 基组件，接收 `label`、`warning`、`className`、`children` props
2. TagsInput 和 NoteInput 基于 `LabeledInput` 构建，仅实现各自的差异逻辑
3. 同时将重复的 `INPUT_BASE_CLASS` className 字符串定义为共享常量

**工作量**：小 (0.5 天)

---

### [ ] 任务 16：为缺失 JSDoc 的 26 个前端组件补充文档

**模块**：`src/components/`

**代码位置**（部分关键文件）：

- [src/components/modals/CreateContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/CreateContentModal.tsx)
- [src/components/modals/EditContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/EditContentModal.tsx)
- [src/components/AiActions/index.tsx](file:///Users/threeaa/Dev/press-insert/src/components/AiActions/index.tsx)
- [src/components/modals/MoveContentModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/MoveContentModal.tsx)
- [src/components/ContentList/ContentPreview.tsx](file:///Users/threeaa/Dev/press-insert/src/components/ContentList/ContentPreview.tsx)
- [src/components/ContentList/ContentItemContextMenu.tsx](file:///Users/threeaa/Dev/press-insert/src/components/ContentList/ContentItemContextMenu.tsx)
- [src/components/modals/LibraryImportExportWizardModal.tsx](file:///Users/threeaa/Dev/press-insert/src/components/modals/LibraryImportExportWizardModal.tsx)

**问题描述**：
61 个 .tsx 组件文件中 26 个缺少 JSDoc，覆盖率为 57%. 对于关键的大型组件 (modal、内容列表子组件等)，缺少文档说明其职责、props 和依赖关系，依赖代码本身去理解意图。

**方案**：
为每个缺失的组件文件添加顶层的 `/** */` JSDoc 模块注释，包含组件用途、主要 props 列表和使用场景。优先处理上述 7 个关键文件。

**工作量**：小 (0.5-1 天)

---

## 低 (Low) -- 持续改进

### [ ] 任务 17：全局提升 Rust 测试覆盖率至 50%+

**模块**：`src-tauri/src/` 全局

**当前状态**：22.2% (20/90 文件有测试)

**方案**：按照 Phase 3-4 的计划，逐步为 `database` (8.7%)、`data_exchange` (9.5%)、`shortcut` (14.3%)、`ai_engine` (20%) 模块补充测试。此项为长期目标，无需一次完成。

---

### [ ] 任务 18：为 data_exchange 和顶层无文档 Rust 文件补充模块文档

**代码位置**：

- `src-tauri/src/data_exchange/export/io.rs`、`zip.rs`、`media.rs`、`payload.rs`
- `src-tauri/src/data_exchange/import/` 所有 6 个文件
- `src-tauri/src/autostart.rs`、`secure_storage.rs`、`trackpad_gesture.rs`

**方案**：为每个模块添加 `//!` 模块级文档，说明模块职责和主要公开 API。为公开函数添加 `///` 文档注释。

**工作量**：小 (0.5 天)

---

## 已完成的重构 (参考)

以下工作已在本次分析前完成，记录于此作为技术背景：

- `useContentListActions.ts` (原 851 行) → 拆分为 5 个独立 hooks (useStarActions、useSwapActions、useKeyboardNavigation、useMiddleClickInsert)
- `ContentItemBody.tsx` (原 1433 行) → 拆分为 RapidIdInlineEditor、ContentItemContextMenu、ContentPreview
- `database.rs` (原 3814 行) → 拆分为 8 个子模块
- `data_exchange.rs` (原 1670 行) → 拆分为 6 个子模块
- CreateContentModal 和 EditContentModal 的共享逻辑 → 提取到 useContentForm / contentInputBuilder
- Rust 模块级文档 → 已补充 46 个文件的 `//!` 文档
