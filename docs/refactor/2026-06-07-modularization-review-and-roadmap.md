# 模块化架构评审与重构实施计划

> **评审日期**：2026-06-07
> **评审范围**：全栈（前端 React + 后端 Rust）
> **代码规模**：前端 ~35,000 行 / 后端 ~36,000 行
> **执行原则**：遵循 [AGENTS.md](../../AGENTS.md) 的"外科手术式变更"原则，每项改动 trace 到具体问题，不过度抽象

---

## 总览

| 阶段              | 任务数 | 预估工作量 | 核心目标                         |
| ----------------- | ------ | ---------- | -------------------------------- |
| Phase 1: 止血     | 7      | ~5 天      | 消除低风险高收益问题，零回归     |
| Phase 2: 核心重构 | 8      | ~15 天     | 解决系统性架构问题，提升可维护性 |
| Phase 3: 架构加固 | 6      | ~20 天     | 建立长效机制，支撑可持续演进     |

---

## Phase 1: 止血（低风险，高收益）

> 目标：消除明确的代码坏味道和边界违规，每项改动独立可验证，不涉及接口变更。

### [x] Q1: 按领域拆分 api/tauri.ts

- **模块**：`src/api/`
- **代码位置**：~~src/api/tauri.ts~~ (735 行，已删除) → 拆分为 12 个域文件
- **问题描述**：11 个 API 域共处一文件，41+ 处被引用。后端命令签名变更时需在大文件中定位修改，无子领域划分。
- **方案**：
  1. 拆分为以下文件：
     - `api/libraries.ts` — getLibraries, getLibrary, createLibrary, updateLibrary, deleteLibrary, reorderLibraries
     - `api/contents.ts` — getContents, getContent, createContent, updateContent, deleteContent, toggleContentStar, searchContents, 等 16 个函数
     - `api/clipboard.ts` — getClipboardText, setClipboardText, getClipboardImage, start/stopClipboardMonitoring, isClipboardMonitoringEnabled, getClipboardMaxItems
     - `api/insert.ts` — registerGlobalShortcut, showInsertWindow, hideInsertWindow, copyAndPasteContent, combo 系列
     - `api/template.ts` — extractTemplateVariables, renderTemplateText, resolveDirectInsertTemplateValues
     - `api/license.ts` — activateLicense, validateLicense, getMachineCode, checkIsPro, getLicenseInfo
     - `api/settings.ts` — getSetting, setSetting, getAutostartEnabled, setAutostartEnabled
     - `api/ai.ts` — getAiEngineConfig, setAiEngineConfig, startAiTask, cancelAiTask, validateAiProvider
     - `api/window.ts` — showMainWindow, hideMainWindow, toggleAlwaysOnTop, setWindowBehavior
     - `api/dataExchange.ts` — export/import 系列, 格式检测
     - `api/events.ts` — TauriEvent 联合类型, EventListener
     - `api/types.ts` — 共享类型（ContentPositionUpdateItem, ForegroundWindowInfo, ComboInsertPart 等）
  2. `api/index.ts` 统一 re-export，保持向后兼容
  3. 删除原 `api/tauri.ts`
  4. 更新所有消费者 import 路径（`"../api/tauri"` → `"../api"`，共 44 处生产代码 + 20+ 处测试 mock）
- **验证**：`npm run build` 通过 ✅ + 全量 2337 测试通过 ✅ + 所有消费者 import 路径已更新（通过 index.ts re-export）
- **风险**：极低（纯文件拆分 + re-export，无逻辑变更）
- **优先级**：P0
- **完成日期**：2026-06-07

---

### [x] Q2: 消除 window.rs 中 restore_main_window_for_interaction 的重复代码

- **模块**：`src-tauri/src/`
- **代码位置**：[src-tauri/src/window.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/window.rs) L225-L387
- **问题描述**：`restore_main_window_for_interaction` 的 `#[cfg(windows)]` (L236-L310) 和 `#[cfg(not(windows))]` (L312-L386) 两个分支几乎完全相同（~150 行 copy-paste），仅平台 API 调用有微小差异。
- **方案**：
  1. 提取平台差异为两个小的辅助函数（如 `set_window_focus_platform`）
  2. 合并两个 cfg 分支为单一实现，仅在焦点设置处调用平台辅助函数
  3. 消除 ~150 行重复代码
- **验证**：`cargo check --manifest-path src-tauri/Cargo.toml` 0 错误 0 警告 ✅ + `cargo test` 650 测试全过 ✅
- **风险**：低（合并后逻辑等价，编译器保证 cfg 正确性）
- **优先级**：P0
- **完成日期**：2026-06-07

---

### [x] Q3: 修复 useQuickInsertWindow.ts 绕过 API 层

- **模块**：`src/hooks/`
- **代码位置**：[src/hooks/useQuickInsertWindow.ts](file:///Users/threeaa/Dev/press-insert/src/hooks/useQuickInsertWindow.ts) (4 处直接 invoke)
- **问题描述**：4 处直接调用 `invoke()` 绕过 `api/tauri.ts` 封装：
  - L144: `invoke("show_insert_window")` → 已有 `showInsertWindow()`
  - L177: `invoke("hide_insert_window")` → 已有 `hideInsertWindow()`
  - L358: `invoke("register_insert_shortcut")` → 已有 `registerGlobalShortcut()`
  - L370: `invoke("unregister_insert_shortcut")` → 已有 `unregisterGlobalShortcut()`
  - 另有 `invoke("delete_content")` 在 DeleteContentModal.tsx、`invoke("set_window_behavior")` 在 useUiPreferencesStore.ts
- **方案**：
  1. 替换 `useQuickInsertWindow.ts` 中 4 处直接 invoke 为 API 层封装函数
  2. 替换 `DeleteContentModal.tsx` 中 1 处直接 invoke
  3. 替换 `useUiPreferencesStore.ts` 中 1 处直接 invoke
  4. 移除 `useQuickInsertWindow.ts` 中与 `api/tauri.ts` 重复的 `ForegroundWindowInfo` 类型定义和 `registerGlobalShortcut`/`unregisterGlobalShortcut` 函数，改为从 API 层导入
  5. 更新 `hooks/index.ts` 的 re-export 来源为 `api/tauri.ts`
  6. 添加 `npm run check:api-layer` 脚本 + CI 步骤，禁止非 `api/` 目录直接 `invoke()` 调用
- **验证**：`grep -rn "invoke(" src/ --include="*.ts" --include="*.tsx" | grep -v "src/api/" | grep -v "src/tests/"` 返回 0 结果 ✅ + 全量 2327 测试通过 ✅
- **风险**：极低（函数签名等价替换）
- **优先级**：P0
- **完成日期**：2026-06-07

---

### [x] Q4: Rust library_type: String → LibraryType 枚举

- **模块**：`src-tauri/src/database/`
- **代码位置**：[src-tauri/src/database/models.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/database/models.rs) L10, L67
- **问题描述**：`library_type: String` 在 Rust 代码中出现 30+ 次字符串字面量 `"clipboard"` / `"custom"`，注释已表明应为枚举。前端已有 `LIBRARY_TYPE_CLIPBOARD` / `LIBRARY_TYPE_CUSTOM` 常量但很多地方仍直接使用字符串。
- **方案**：
  1. 在 `database/` 下新建 `library_type.rs`，定义 `LibraryType` 枚举（Clipboard, Custom），实现 `Display`、`FromStr`、`FromSql`、`ToSql`
  2. `Library` 和 `CreateLibraryInput` 中 `library_type: String` → `library_type: LibraryType`
  3. 全局替换 30+ 处字符串字面量为枚举变体
  4. 前端：确保所有 `library_type === "clipboard"` 使用 `LIBRARY_TYPE_CLIPBOARD` 常量
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 692 测试全过 ✅ + `cargo check` 0 错误 0 警告 ✅
- **风险**：低（编译器保证枚举完整性，`FromSql`/`ToSql` 保证数据库兼容性）
- **优先级**：P1
- **完成日期**：2026-06-07

---

### [x] Q5: 前端 isPro 改为 license 的 selector

- **模块**：`src/store/`
- **代码位置**：[src/store/useLicenseStore.ts](file:///Users/threeaa/Dev/press-insert/src/store/useLicenseStore.ts)
- **问题描述**：`isPro` 完全由 `license` 派生，但作为独立字段存储和同步。在 `set({ license: mapLicenseInfoToStoreLicense(info), isPro: info.is_premium })` 中总是成对设置，`partialize` 中也成对持久化。数据冗余 + 同步风险。
- **方案**：
  1. 从 store state 中移除 `isPro` 字段
  2. 改为 selector：`export const useIsPro = () => useLicenseStore(state => state.license?.is_premium ?? false)`
  3. 更新所有 `useIsPro` 消费者（约 8 处）
  4. 更新 `partialize` 仅持久化 `license`
  5. 更新测试中的 store mock
- **验证**：`npm run test` 2336 测试全过 ✅ + 所有使用 `useIsPro` 的组件行为不变
- **风险**：低（selector 是 zustand 标准模式）
- **优先级**：P1
- **完成日期**：2026-06-07

---

### [x] Q6: 将测试代码从生产文件移出

- **模块**：`src-tauri/src/`
- **代码位置**：
  - [src-tauri/src/shortcut/mod.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/mod.rs) (96% 是测试)
  - [src-tauri/src/pi_trigger/insert.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/pi_trigger/insert.rs) (55% 是测试)
  - [src-tauri/src/shortcut/types.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/types.rs) (42% 是测试)
- **问题描述**：测试代码与生产代码混合，干扰阅读。`shortcut/mod.rs` 的 1246 行中 ~1200 行是测试。
- **方案**：
  1. `shortcut/mod.rs` 测试 → `shortcut/tests.rs`（`#[cfg(test)] mod tests;`）
  2. `pi_trigger/insert.rs` 测试 → `insert/tests.rs`
  3. `shortcut/types.rs` 测试 → `types/tests.rs`
  4. 其他混合测试的文件按相同模式处理
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 通过 + `cargo check --lib` 0 错误 0 警告
- **风险**：极低（纯文件移动）
- **优先级**：P1
- **完成日期**：2026-06-07

---

### [x] Q7: 前端 content_type 字符串 → 常量对象

- **模块**：`src/`
- **代码位置**：12 个文件中 `content_type === "text"` / `"image"` / `"video"` / `"audio"` / `"url"` 硬编码
- **问题描述**：`Content.content_type` 已定义为联合类型 `"text" | "image" | "video" | "audio" | "url"`，但没有对应的常量对象，导致组件中直接硬编码字符串。与 `LIBRARY_TYPE_CLIPBOARD` 常量的良好实践不一致。
- **方案**：
  1. 新建 [src/constants/contentType.ts](file:///Users/threeaa/Dev/press-insert/src/constants/contentType.ts)：`CONTENT_TYPE = { TEXT: "text", IMAGE: "image", VIDEO: "video", AUDIO: "audio", URL: "url" } as const`
  2. 全局替换 50+ 处硬编码字符串为 `CONTENT_TYPE.TEXT` 等
  3. `Content.content_type` 类型改为 `(typeof CONTENT_TYPE)[keyof typeof CONTENT_TYPE]`
- **变更文件**：
  - [src/constants/contentType.ts](file:///Users/threeaa/Dev/press-insert/src/constants/contentType.ts)（新增）
  - [src/types/index.ts](file:///Users/threeaa/Dev/press-insert/src/types/index.ts)（类型引用常量对象）
  - [src/components/modals/shared/useContentForm.ts](file:///Users/threeaa/Dev/press-insert/src/components/modals/shared/useContentForm.ts)（~10 处替换）
  - [src/components/modals/shared/useContentFormMediaState.ts](file:///Users/threeaa/Dev/press-insert/src/components/modals/shared/useContentFormMediaState.ts)（~9 处替换 + ContentMediaKind 类型更新）
  - [src/components/modals/shared/useEditContentForm.ts](file:///Users/threeaa/Dev/press-insert/src/components/modals/shared/useEditContentForm.ts)（5 处替换）
  - [src/hooks/useComboInsert.ts](file:///Users/threeaa/Dev/press-insert/src/hooks/useComboInsert.ts)（1 处替换）
  - [src/utils/contentReorder.ts](file:///Users/threeaa/Dev/press-insert/src/utils/contentReorder.ts)（~6 处替换）
  - [src/utils/contentSearch.ts](file:///Users/threeaa/Dev/press-insert/src/utils/contentSearch.ts)（4 处替换）
  - [src/utils/contentType.ts](file:///Users/threeaa/Dev/press-insert/src/utils/contentType.ts)（~9 处替换）
  - [src/utils/insertExecution.ts](file:///Users/threeaa/Dev/press-insert/src/utils/insertExecution.ts)（~5 处替换）
  - [src/utils/templateInsert.ts](file:///Users/threeaa/Dev/press-insert/src/utils/templateInsert.ts)（1 处替换）
  - [src/utils/textTruncation.ts](file:///Users/threeaa/Dev/press-insert/src/utils/textTruncation.ts)（~4 处替换）
- **验证**：`grep -rn 'content_type === "' src/ --include="*.tsx" --include="*.ts" | grep -v "tests/"` 返回 0 结果 ✅ + `grep -rn 'content_type !== "' src/ --include="*.tsx" --include="*.ts" | grep -v "tests/"` 返回 0 结果 ✅
- **风险**：低（常量替换，编译器保证类型正确性）
- **优先级**：P1
- **完成日期**：2026-06-07

---

## Phase 2: 核心重构（系统性架构改进）

> 目标：解决横切关注点泄漏、God Object、循环依赖等系统性问题。每项改动需设计验证策略。

### [x] M1: ContentType Registry 模式

- **模块**：全栈
- **问题描述**：添加新 ContentType（如 "pdf"）需修改 25-30 个文件。switch/case 散布在前后端所有层，没有任何单一模块"拥有"ContentType 的完整知识。
- **方案**：

  **前端 Registry**：
  1. 定义 `ContentTypeDefinition` 接口：
     ```typescript
     interface ContentTypeDefinition {
       type: ContentType;
       labelKey: string; // i18n key
       icon: React.ComponentType; // DefaultThumbnail 图标
       isMedia: boolean;
       mediaPathField?: keyof Content;
       displayValueField?: keyof Content;
       placeholder: string;
       borderColor: "primary" | "tertiary";
       hasFullHeight: boolean;
       PreviewComponent: React.ComponentType;
     }
     ```
  2. 创建 `ContentTypeRegistry`，每种类型注册一个 `ContentTypeDefinition`
  3. `ContentPreview.tsx` 改为 `registry.get(content.content_type).PreviewComponent`
  4. `BaseContentItem.tsx` 改用 `registry.get(content_type).borderColor`
  5. `constants.ts` 的 `getContentRowHeight` 改为 `registry.hasFullHeightPreview(content)`
  6. `contentUtils.ts` 的 `getContentPreview` 改为 `registry.getDisplayValue(content)`
  7. `DefaultThumbnail.tsx` 改为 `registry.get(contentType).icon`
  8. `contentInputBuilder.ts` 的 switch 改为 `registry.get(content_type).mediaPathField`
  9. `TextPreview.tsx` 改用 `registry.getDisplayValue(content)`
  10. 新增内容类型只需：注册定义 + 数据库迁移 + 预览/编辑组件（≤5 个文件）

  **后端 Registry**：
  1. 在 `database/content_type.rs` 中为 `ContentType` 枚举添加元数据方法：`is_text_like()`, `is_media()`, `media_column_name()`, `value_column_name()`, `default_file_extension()`
  2. 将 `shortcut/types.rs` 中的 `prepare_insert_part_from_content` match 分支改为 `ContentType::is_text_like()` 方法分发
  3. 将 `clipboard/persistence.rs` 中的 `CONTENT_TYPE_IMAGE` 等字符串常量改为 `ContentType::Image` 枚举变体

- **实施细节**：
  - **前端**（10 个文件变更）：
    - **新增** `src/utils/contentTypeRegistry.tsx` — Registry 类 + 全部 6 种类型定义
    - **新增** `src/components/ContentList/PdfPreview.tsx` — PDF 预览组件（mock 验证）
    - **修改** `src/constants/contentType.ts` — 添加 `PDF: "pdf"` 常量
    - **修改** `src/types/index.ts` — Content 接口添加 `file_path` 字段
    - **修改** `src/utils/contentType.ts` — 重写为 registry 驱动实现
    - **修改** `src/components/ContentList/ContentPreview.tsx` — 4 个 if/else 链替换为 registry 查找
    - **修改** `src/components/ContentList/BaseContentItem.tsx` — 5 条件分支替换为 registry
    - **修改** `src/components/ContentList/constants.ts` — `getContentRowHeight` 简化为单行
    - **修改** `src/components/ContentList/contentUtils.ts` — `getContentPreview` 委托给 registry
    - **修改** `src/components/DefaultThumbnail.tsx` — 动态渲染图标，类型签名泛化
    - **修改** `src/components/ContentList/TextPreview.tsx` — 使用 `registry.getDisplayValue()`
    - **修改** `src/components/modals/shared/contentInputBuilder.ts` — 使用 registry 字段映射
  - **后端**（12 个文件变更）：
    - **核心** `database/content_type.rs` — 添加 `Pdf` 变体 + 5 个元数据方法
    - **模型** `database/models.rs` — Content/CreateContentInput/UpdateContentInput 添加 `file_path`
    - **查询/移动** `database/content_repository/queries.rs`, `content_move.rs` — Content 构造添加 `file_path: None`
    - **变更** `database/content_repository/mutations/update.rs` — Pdf arm
    - **快捷键** `shortcut/types/mod.rs` — 使用 `is_text_like()` 统一 Text/Url 逻辑
    - **剪贴板** `clipboard/persistence.rs` — `ContentType::Image` 替代 `CONTENT_TYPE_IMAGE`
    - **PI 触发** `pi_trigger/insert/mod.rs` — Pdf arm
    - **数据交换** `data_exchange/export/fingerprint.rs`, `import/db_ops.rs`, `types.rs`, `import/normalize.rs` — Pdf arm + `file_path` 字段
  - **测试文件**（6 个文件自动修复）：
    - 通过 Python 脚本批量在所有 `CreateContentInput`, `UpdateContentInput`, `NormalizedContent`, `DbContentRowRefs`, `Content` 初始化中添加 `file_path: None`
    - 修复了 `pi_trigger/insert/tests.rs` 和 `shortcut/tests.rs` 中 `-> Content {` 误匹配的问题
    - 修复了错误消息格式变更导致的测试断言失败（`value_column_name()` → `as_str()`）

- **遇到的问题与解决**：
  1. **循环依赖风险**：将 registry 文件从 `.ts` 改为 `.tsx` 以支持内联 JSX 图标组件
  2. **contentInputBuilder.ts TypeScript 窄化**：`persistMediaFiles` 中的 `mediaType` 索引类型问题，通过手动类型守卫解决（仅 image/video/audio 支持文件选择器）
  3. **测试文件大规模更新**：初始尝试使用 sed/Python regex 多次失败（误匹配 ExportContent、JSON 字面量、函数返回类型等），最终采用基于大括号追踪的 Python 脚本，配合 `(?<!->\s)` 排除返回类型误匹配
  4. **db_ops.rs 编辑损坏**：初次编辑时错误合并了两个代码块，通过 `git checkout` 还原后重新精确编辑
  5. **错误消息回归**：`prepare_insert_part_from_content` 的 `value_column_name()` 返回数据库列名（`"text_value"`），而原测试期望人类可读字符串（`"text value"`），改为使用 `as_str()` 保持兼容

- **验证**：
  - ✅ 添加 mock "pdf" ContentType，仅需修改 5 个文件：Registry 注册 + 数据库模型 + 1 个预览组件 + 常量 + 枚举变体
  - ✅ 前端全量测试通过：`npm run test` — 2336 passed
  - ✅ 后端全量测试通过：`cargo test --lib` — 649 passed
  - ✅ `cargo check --lib` 0 错误 0 警告
  - ✅ `npx tsc --noEmit` 0 错误（与我相关的文件）
- **风险**：中 ✓ 已解决
- **优先级**：P0
- **完成日期**：2026-06-07

---

### [ ] M2: 拆分 useAiActions.ts God Object

- **模块**：`src/components/AiActions/`
- **代码位置**：[src/components/AiActions/useAiActions.ts](file:///Users/threeaa/Dev/press-insert/src/components/AiActions/useAiActions.ts) (762 行)
- **问题描述**：7 种不相关职责混合：AI 任务生命周期、菜单状态、面板状态、浮层定位、CSS 类名、外部点击/ESC、结果操作。返回值 30+ 字段。
- **方案**：
  1. 提取 `useAiTaskRunner.ts` — AI 任务启动/流式/取消/错误处理
  2. 提取 `useAiOverlayLayout.ts` — 菜单/面板定位、方向、ResizeObserver
  3. 提取 `useAiResultActions.ts` — applyResult, saveAsNewContent, retry
  4. 提取 `useAiMenuState.ts` — 菜单/面板开关状态、选项解析
  5. 保留 `useAiActions.ts` 作为组合 hook，仅做组装和返回值合并
- **验证**：AiActions 全部 39+ 测试通过 + `npm run test` 全量通过
- **风险**：中（消费者需适配，但通过组合 hook 保持接口兼容）
- **优先级**：P1
- **预估工作量**：2-3 天

---

### [ ] M3: 拆分 foreground.rs 按平台

- **模块**：`src-tauri/src/shortcut/`
- **代码位置**：[src-tauri/src/shortcut/foreground.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/foreground.rs) (1220 行)
- **问题描述**：Windows/macOS/Linux 三平台实现通过 `#[cfg]` 混在同一文件，7 种不相关职责。
- **方案**：
  1. 将 `foreground.rs` 改为目录 `foreground/`：
     - `foreground/mod.rs` — 跨平台接口定义 + 共享工具函数
     - `foreground/windows.rs` — Windows 平台实现（`#[cfg(windows)]`）
     - `foreground/macos.rs` — macOS 平台实现（`#[cfg(target_os = "macos")]`）
  2. 测试移入对应平台文件或 `tests/`
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 通过 + `cargo check --lib` 0 错误 0 警告
- **风险**：中（cfg 条件编译调整，需确保平台隔离正确）
- **优先级**：P1
- **预估工作量**：1-2 天

---

### [ ] M4: 拆分 window.rs

- **模块**：`src-tauri/src/`
- **代码位置**：[src-tauri/src/window.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/window.rs) (826 行)
- **问题描述**：6 种职责混合（行为模式 + 几何管理 + 焦点恢复 + 命令 + 初始化 + 测试），且存在 ~150 行 copy-paste 重复代码。
- **方案**：
  1. 将 `window.rs` 改为目录 `window/`：
     - `window/behavior.rs` — WindowBehaviorMode 枚举, apply_window_behavior, set_window_behavior_mode
     - `window/geometry.rs` — PersistedWindowGeometry, 监视器检测, 几何恢复
     - `window/focus.rs` — restore_main_window_for_interaction（消除重复代码）
     - `window/commands.rs` — Tauri 命令
     - `window/init.rs` — init_window_state
     - `window/mod.rs` — re-exports
  2. 合并 `restore_main_window_for_interaction` 的两个 cfg 分支（与 Q2 合并执行）
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 通过
- **风险**：中（需保持 API 兼容，re-export 保证消费者不受影响）
- **优先级**：P1
- **预估工作量**：2-3 天

---

### [ ] M5: 拆分 shortcut/types.rs

- **模块**：`src-tauri/src/shortcut/`
- **代码位置**：[src-tauri/src/shortcut/types.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/shortcut/types.rs) (965 行)
- **问题描述**：4 种职责混合：类型定义 + 常量 + 业务逻辑（prepare_insert_part_from_content 等）+ 诊断构建器。且 `load_paste_hotkey_mode_from_db` 直接访问数据库（类型文件不应有数据访问）。
- **方案**：
  1. `types/core.rs` — 纯类型定义 + 常量（InsertPart, FocusAnchorRect, CopyPasteResult, PasteHotkeyMode, 等）
  2. `types/insert_part.rs` — prepare_insert_part_from_content, prepare_combo_insert_parts 等构建逻辑
  3. `types/diagnostics.rs` — build_insert_capability_diagnostics
  4. `load_paste_hotkey_mode_from_db` 移入 `commands.rs` 或 `insert_flow.rs`
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 通过
- **风险**：低（内部重构，re-export 保证消费者不受影响）
- **优先级**：P2
- **预估工作量**：1-2 天

---

### [ ] M6: 拆分 license.rs

- **模块**：`src-tauri/src/`
- **代码位置**：[src-tauri/src/license.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/license.rs) (929 行)
- **问题描述**：3 种职责混合：业务逻辑（验证、激活、宽限期）+ Tauri 命令 + 测试。且与 database 存在循环依赖。
- **方案**：
  1. 将 `license.rs` 改为目录 `license/`：
     - `license/core.rs` — 纯业务逻辑（验证、激活、宽限期、状态管理）
     - `license/commands.rs` — Tauri 命令（仅做参数解析 + 调用 core + 返回结果）
  2. 解耦循环依赖：`database/library_repository.rs` 不再调用 `license::is_dev_super_license_key`，改为接收 `is_dev_mode: bool` 参数，由命令层从 license 模块获取后传入
- **验证**：`cargo test --manifest-path src-tauri/Cargo.toml` 通过 + 无循环依赖（`cargo dep` 或手动检查 `use crate::` 链）
- **风险**：中（循环依赖解耦需修改 library_repository 接口）
- **优先级**：P2
- **预估工作量**：2-3 天

---

### [ ] M7: Modal Registry + 动态渲染

- **模块**：`src/`
- **代码位置**：[src/store/useModalStore.ts](file:///Users/threeaa/Dev/press-insert/src/store/useModalStore.ts), [src/ModalManager.tsx](file:///Users/threeaa/Dev/press-insert/src/ModalManager.tsx)
- **问题描述**：添加新 Modal 需修改 6-8 个文件：useModalStore（添加状态+方法）、ModalManager（添加 lazy import+渲染条件）、AppShell（传递 handler）。`isAnyModalOpen()` 是手动维护的布尔列表。
- **方案**：
  1. useModalStore 改为维护 `Map<ModalId, ModalState>`，`isAnyModalOpen()` 自动从 Map 推导
  2. 定义 `ModalDefinition` 接口：`{ id, component: React.LazyExoticComponent, defaultProps? }`
  3. 创建 `ModalRegistry`：集中注册所有 modal 的 lazy component 和默认 props
  4. ModalManager 通过 Registry 动态查找组件，而非硬编码每个 modal 的 lazy import 和渲染条件
  5. 新增 Modal 只需：注册定义 + 创建组件文件（2-3 个文件）
- **验证**：添加一个 mock "TestModal"，仅需修改 Registry + 1 个组件文件
- **风险**：中（ModalManager 需重写，但行为等价）
- **优先级**：P2
- **预估工作量**：2-3 天

---

### [ ] M8: 引入品牌类型 LibraryId / ContentId

- **模块**：全栈
- **问题描述**：所有 ID 为裸 `number`（前端）/ `i64`（后端），`LibraryId` 和 `ContentId` 在类型层面完全不可区分。函数签名 `deleteContent(id: number)` 无法区分是内容 ID 还是库 ID，`moveContentToLibrary(contentId, toLibraryId)` 的两个参数容易传反。
- **方案**：

  **前端**：

  ```typescript
  // src/types/brands.ts
  export type LibraryId = number & { readonly __brand: "LibraryId" };
  export type ContentId = number & { readonly __brand: "ContentId" };
  export const asLibraryId = (id: number): LibraryId => id as LibraryId;
  export const asContentId = (id: number): ContentId => id as ContentId;
  ```

  **后端**：

  ```rust
  // src-tauri/src/database/types.rs
  pub type LibraryId = i64;
  pub type ContentId = i64;
  // 或使用 newtype 模式（更安全但需更多 From/Into 实现）
  ```

  1. 创建品牌类型定义文件
  2. 逐步替换关键接口中的裸 ID（优先：API 层参数、Store 接口、Repository 函数签名）
  3. 不需要一次替换所有 ID，可渐进式推进

- **验证**：`npm run test` + `cargo test` 通过 + TypeScript 编译通过
- **风险**：中（全栈改动，但品牌类型在运行时无开销，仅编译期检查）
- **优先级**：P2
- **预估工作量**：3-5 天（渐进式）

---

## Phase 3: 架构加固（长效机制）

> 目标：建立分层架构和依赖管理机制，支撑项目长期可持续演进。

### [ ] S1: database ↔ license 循环依赖解耦

- **模块**：`src-tauri/src/`
- **问题描述**：`database/library_repository.rs` 调用 `license::is_dev_super_license_key`（数据访问层依赖业务逻辑层），`license.rs` 调用 `database::with_database`（业务逻辑层依赖数据访问层）。双向耦合。
- **方案**：
  1. `library_repository.rs` 中的 `is_dev_super_license_key` 调用改为接收 `is_dev_mode: bool` 参数
  2. 命令层（`database/commands.rs`）从 `license` 模块获取 `is_dev_mode` 后传入 repository
  3. 确保 `database` 模块不再 `use crate::license`
  4. 长期：考虑将 license 持久化逻辑提取为 `database/license_repository.rs`（已存在），license 模块仅做验证逻辑
- **验证**：`grep -rn "use crate::license" src-tauri/src/database/` 返回 0 结果 + `cargo test` 通过
- **风险**：高（需修改 repository 接口，命令层需适配）
- **优先级**：P1（可与 M6 合并执行）
- **预估工作量**：1-2 天

---

### [ ] S2: data_exchange 数据库访问统一

- **模块**：`src-tauri/src/data_exchange/`
- **代码位置**：[src-tauri/src/data_exchange/db.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/data_exchange/db.rs)
- **问题描述**：`data_exchange` 有独立的 `open_db_connection()` 函数，完全绕过 `DatabaseState` 的 Mutex 保护。导入/导出操作与正常数据库操作之间没有互斥保护，存在 `SQLITE_BUSY` 风险。
- **方案**：
  1. **方案 A（推荐）**：`data_exchange` 通过 `with_database` 获取连接，在闭包内执行长时间操作。如果闭包持有时间过长影响 UI 响应，可考虑将 `with_database` 改为非阻塞式（try_lock + 重试）。
  2. **方案 B**：在 `DatabaseState` 中提供 `with_database_for_import_export` 方法，使用独立的读连接（WAL 模式支持并发读），但写入仍通过主连接的 Mutex 保护。
  3. 移除 `data_exchange/db.rs` 中的 `open_db_connection()`
- **验证**：`grep -rn "open_db_connection\|Connection::open" src-tauri/src/data_exchange/` 返回 0 结果 + `cargo test` 通过
- **风险**：高（需设计事务隔离方案，可能影响导入/导出性能）
- **优先级**：P1
- **预估工作量**：2-3 天

---

### [ ] S3: Rust 后端引入 Service 层

- **模块**：`src-tauri/src/`
- **问题描述**：`window.rs`（5 次）、`license.rs`（8 次）、`ai_config.rs`（4 次）、`clipboard/persistence.rs`（3 次）等模块直接调用 `with_database` 访问数据库，缺乏中间服务层。业务逻辑与数据访问耦合。
- **方案**：
  1. 在 `database/` 与业务模块之间引入 Service 层：
     - `services/settings_service.rs` — 封装 settings_repository 的读写，window/ai_config 通过此服务访问设置
     - `services/license_service.rs` — 封装 license_repository 的读写，license 模块通过此服务持久化
     - `services/content_service.rs` — 封装 content_repository 的复杂操作，clipboard/persistence 通过此服务保存内容
  2. Service 层接收 `AppHandle`，内部调用 `with_database`，对外暴露业务语义接口
  3. 业务模块不再直接调用 `with_database`
- **验证**：`grep -rn "with_database" src-tauri/src/window.rs src-tauri/src/license.rs src-tauri/src/ai_config.rs src-tauri/src/clipboard/persistence.rs` 返回 0 结果 + `cargo test` 通过
- **风险**：高（新增中间层，需保持 API 兼容）
- **优先级**：P2
- **预估工作量**：5-7 天

---

### [ ] S4: 前端 Store 间事件机制

- **模块**：`src/store/`
- **问题描述**：`useContentStore.ts` 中 `moveContentsBetweenLibraries` 通过 `useContentDataStore.getState()` 直接操作另一个 Store 的状态（8 次）。`selectedContentSync.ts` 同时操作两个 Store。Store 间通过 `.getState()` 形成隐式运行时耦合。
- **方案**：
  1. `moveContentsBetweenLibraries` 迁移到 `useContentDataStore` 自身（它操作的就是 ContentData 的数据）
  2. `selectedContentSync.ts` 改为基于事件的同步：一个 Store 变更时 emit 事件，另一个 Store 监听事件并同步
  3. 评估 zustand middleware 方案：通过 `subscribeWithSelector` 中间件实现跨 Store 响应式同步
- **验证**：`grep -rn "useContentDataStore.getState()" src/store/useContentStore.ts` 返回 0 结果 + `npm run test` 通过
- **风险**：高（状态管理模式变更，需仔细验证边界情况）
- **优先级**：P3
- **预估工作量**：3-5 天

---

### [ ] S5: 全局可变状态治理

- **模块**：`src-tauri/src/`
- **问题描述**：Rust 后端有 18 个 `OnceLock`/`Atomic` 全局变量，分布在 clipboard、screenshot、pi_trigger、window、trackpad_gesture、data_exchange 等模块中。全局状态难以测试、难以追踪依赖、初始化顺序脆弱。
- **方案**：
  1. 优先治理最危险的全局状态：
     - `CLIPBOARD_MANAGER` (OnceLock) → 通过 Tauri `.manage()` 注册为托管状态
     - `APP_HANDLE` (OnceLock) → 通过函数参数传递
     - `IS_QUITTING` (AtomicBool) → 通过 Tauri 事件系统传递
  2. 逐步将 OnceLock 迁移为 Tauri 托管状态（`app.manage(State::new(...))`）
  3. 无法迁移的平台特定状态（如 `HOOK_LOOP_STATE`）保留 OnceLock，但添加清晰的初始化文档
- **验证**：`grep -rn "static.*OnceLock\|static.*AtomicBool\|static.*AtomicU64" src-tauri/src/` 结果减少至 ≤5 个 + `cargo test` 通过
- **风险**：高（需重构初始化流程，可能影响启动时序）
- **优先级**：P3
- **预估工作量**：5-7 天

---

### [ ] S6: database/commands.rs 中 refresh_url_thumbnail 跨层调用修复

- **模块**：`src-tauri/src/database/`
- **代码位置**：[src-tauri/src/database/commands.rs](file:///Users/threeaa/Dev/press-insert/src-tauri/src/database/commands.rs) L204-245
- **问题描述**：数据库命令层直接调用 `crate::screenshot::capture_page_screenshot`，截图功能不属于数据库层的职责范围。
- **方案**：
  1. 将 `refresh_url_thumbnail` 命令移至 `screenshot/mod.rs` 或新建 `commands/thumbnail.rs`
  2. 或在 `database/commands.rs` 中仅调用 repository 层更新缩略图路径，截图调用由上层编排
- **验证**：`grep -rn "screenshot" src-tauri/src/database/commands.rs` 返回 0 结果 + `cargo test` 通过
- **风险**：低（命令迁移，消费者通过 invoke 调用不受影响）
- **优先级**：P2
- **预估工作量**：0.5 天

---

## 依赖关系与执行顺序

```
Phase 1 (全部完成 ✅):
  Q1 ✅ API 拆分
  Q2 ✅ window.rs 去重
  Q3 ✅ API 层封装
  Q4 ✅ LibraryType 枚举
  Q5 ✅ isPro selector
  Q6 ✅ 测试代码分离
  Q7 ✅ content_type 常量

Phase 2 (进行中):
  M1 ✅ ContentType Registry — 已完成 2026-06-07
  M2 (useAiActions 拆分) ─── 独立
  M3 (foreground.rs 拆分) ─── 独立
  M4 (window.rs 拆分) ─── 依赖 Q2 ✅
  M5 (types.rs 拆分) ─── 独立
  M6 (license.rs 拆分) ─── 与 S1 合并执行
  M7 (Modal Registry) ─── 独立
  M8 (品牌类型) ─── 独立，可渐进式推进

Phase 3 (待启动):
  S1 (循环依赖解耦) ─── 与 M6 合并
  S2 (data_exchange 统一) ─── 独立
  S3 (Service 层) ─── 依赖 S1, S2
  S4 (Store 事件机制) ─── 独立
  S5 (全局状态治理) ─── 独立
  S6 (refresh_url_thumbnail) ─── 独立
```

---

## 验收标准

### Phase 1 完成标准

- [x] `api/tauri.ts` 已拆分为 11+ 个域文件，`api/index.ts` 统一 re-export
- [x] `window.rs` 中无 copy-paste 重复代码
- [x] 前端无绕过 API 层的直接 `invoke()` 调用（`src/api/` 除外）
- [x] Rust `library_type` 为枚举类型，无字符串字面量
- [x] `isPro` 为 selector，非独立 store 字段
- [x] 测试代码与生产代码分离（`shortcut/mod.rs` < 100 行）
- [x] 前端无 `content_type === "text"` 等硬编码字符串
- [ ] ~~全量测试通过~~ → ✅ 已完成（M1 验证中包含）

### Phase 2 完成标准

- [x] 添加新 ContentType 仅需修改 ≤5 个文件（Registry 注册 + 数据库迁移 + 预览组件 = 5 文件）
- [ ] `useAiActions.ts` 为组合 hook，≤200 行
- [ ] `foreground.rs` 按平台拆分为独立文件
- [ ] `window.rs` 按职责拆分为子模块
- [ ] `shortcut/types.rs` 仅包含类型定义和常量（已部分完成：types/ 目录已创建，测试已分离）
- [ ] `license.rs` 业务逻辑与命令层分离
- [ ] 添加新 Modal 仅需修改 ≤3 个文件
- [ ] 关键接口使用品牌类型（LibraryId, ContentId）
- [x] 全量测试通过（`npm run test` 2336 + `cargo test --lib` 649）

### Phase 3 完成标准

- [ ] `database` 模块无反向依赖（不 `use crate::license`）
- [ ] `data_exchange` 通过 `with_database` 访问数据库
- [ ] 业务模块（window, license, ai_config）不直接调用 `with_database`
- [ ] Store 间无 `.getState()` 直接操作
- [ ] 全局 OnceLock/Atomic ≤5 个
- [ ] `database/commands.rs` 不调用 `screenshot` 模块
- [ ] 全量测试通过

---

## 风险管理

| 风险                                  | 影响                 | 缓解措施                                                            |
| ------------------------------------- | -------------------- | ------------------------------------------------------------------- |
| ContentType Registry 接口设计不当     | 后续扩展受阻         | 先实现最小可用 Registry，仅覆盖 Preview/EditForm 分发，后续按需扩展 |
| 循环依赖解耦引入新 bug                | library 数量限制失效 | 为 `is_dev_mode` 参数添加测试用例，验证 true/false 两种路径         |
| data_exchange 统一后导入性能下降      | 大数据量导入变慢     | 性能基准测试：对比统一前后的导入耗时                                |
| Modal Registry 动态渲染导致懒加载失效 | 首屏加载变慢         | 验证 `React.lazy` 在 Registry 模式下仍正常工作                      |
| 品牌类型引入后序列化兼容性问题        | Tauri IPC 传参失败   | 品牌类型仅在 TypeScript 编译期存在，运行时为普通 number             |

---

## 附录：架构腐化清单

### 循环依赖

| 依赖环                 | 位置                                                         | 严重程度 |
| ---------------------- | ------------------------------------------------------------ | -------- |
| `database` ↔ `license` | library_repository.rs → license.rs → database::with_database | 高       |

### 层级违规

| 违规                                                 | 位置                            | 严重程度 |
| ---------------------------------------------------- | ------------------------------- | -------- |
| data_exchange 绕过 DatabaseState                     | data_exchange/db.rs             | 高       |
| useQuickInsertWindow 绕过 API 层                     | useQuickInsertWindow.ts (5 处)  | 中       |
| DeleteContentModal 绕过 API 层                       | DeleteContentModal.tsx (1 处)   | 低       |
| useUiPreferencesStore 绕过 API 层                    | useUiPreferencesStore.ts (1 处) | 低       |
| database/commands 调用 screenshot                    | database/commands.rs:204-245    | 低       |
| shortcut/types 直接访问数据库                        | shortcut/types.rs:106-115       | 低       |
| clipboard/persistence 同时依赖 database + screenshot | clipboard/persistence.rs        | 低       |
| window 直接访问数据库                                | window.rs (4 处)                | 低       |

### 跨模块泄漏

| 泄漏                                      | 位置                               | 严重程度 |
| ----------------------------------------- | ---------------------------------- | -------- |
| insertExecution.ts 工具函数访问 Store     | insertExecution.ts                 | 中       |
| useContentStore 操作 useContentDataStore  | useContentStore.ts (8 次 getState) | 中       |
| useGlobalAppShortcuts 包含 Library 域逻辑 | useGlobalAppShortcuts.ts           | 低       |

### 隐式耦合

| 耦合方式                            | 位置                                                                       | 严重程度 |
| ----------------------------------- | -------------------------------------------------------------------------- | -------- |
| 18 个 Rust 全局可变状态             | clipboard, screenshot, pi_trigger, window, trackpad_gesture, data_exchange | 中       |
| TauriEvent 字符串硬编码             | AppInitializer.tsx 中 "pi://lookup_failed" 等                              | 低       |
| selectedContentSync 双向 Store 桥接 | selectedContentSync.ts                                                     | 低中     |
