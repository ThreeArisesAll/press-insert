# 代码质量重构待办清单

> 基于 2026-06-06 系统性深度分析生成，覆盖耦合度、复杂度、重复率、技术债务、文档、测试六个维度。
> 优先级：P0 = 立即着手 | P1 = 短期改进 | P2 = 中期优化

---

## P0 — 立即着手

### [x] 任务 1：提取 Content 行映射辅助函数 `row_to_content()`

- **模块：** `src-tauri/src/database/`
- **代码位置：** `src-tauri/src/database/content_repository.rs`，以下 7 处函数中存在完全相同的 16 字段手动 `row.get(N)?` + `parse_tags_json` + `is_starred` 转换逻辑：
  - `get_contents`（约 L169-191）
  - `get_contents_bulk`（约 L537-559）
  - `get_contents_by_rapid_ids`（约 L578-600）
  - `find_url_content`（约 L616-636）
  - `get_content`（约 L642-669）
  - `get_contents_by_library`（约 L919-941）
  - `move_content_to_library` 内联查询（约 L1490-1516）
- **问题描述：** Content 结构体的行映射代码（约 20 行）被复制粘贴 7 次，总计约 140 行完全相同的代码。每次新增字段或修改映射逻辑时需同步修改 7 处，极易遗漏导致数据不一致。
- **方案：** 提取 `fn row_to_content(row: &rusqlite::Row) -> rusqlite::Result<Content>` 辅助函数，将 7 处内联映射替换为该函数调用。需注意 `move_content_to_library` 中的内联查询额外包含 `library_id` 字段，可通过额外参数或二次查询兼容。

### [x] 任务 2：提取 `useContentListActions` hook，消除 ContentList/SearchResultsList 重复

- **模块：** `src/components/ContentList/` + `src/components/`
- **代码位置：**
  - `src/components/ContentList/ContentList.tsx`（1398 行）
  - `src/components/SearchResultsList.tsx`（864 行）
- **问题描述：** 以下逻辑在两个文件中近乎逐行复制，总计约 385 行重复代码：
  - Star 切换处理（乐观更新 + 位置重算 + 持久化失败回滚）~120 行
  - Swap 激活/执行逻辑（单条交换 + 多条分组移动）~100 行
  - 键盘导航（Arrow/Home/End/Page/Delete）~80 行
  - Swap 状态同步 useEffect ~40 行
  - handleListBackgroundMouseDown ~15 行
  - handleMiddleClickInsert ~30 行
- **方案：** 提取 `useContentListActions` 自定义 hook，封装 star toggle、swap、keyboard navigation、middle click 等共享逻辑。hook 接收内容列表数据和回调作为参数，返回处理函数和 swap 状态。两个组件分别调用该 hook，仅保留各自独有的渲染和布局逻辑。

### [x] 任务 3：修复生产代码中的 `unwrap()` 调用

- **模块：** `src-tauri/src/clipboard/` + `src-tauri/src/`
- **代码位置：**
  - `src-tauri/src/clipboard/manager.rs` L194 — `let text = text_candidate.unwrap();`
  - `src-tauri/src/license.rs` L809 — `db.record_license_validation_failure(state.last_failure_at.unwrap())`
- **问题描述：** 两处 `unwrap()` 在生产代码中可能导致 panic。`clipboard/manager.rs:194` 在剪贴板文本候选为 None 时会崩溃；`license.rs:809` 在 `last_failure_at` 为 None 时会崩溃。这两个场景在异常状态下均可触发。
- **方案：**
  - `clipboard/manager.rs:194`：替换为 `if let Some(text) = text_candidate { ... } else { continue }` 或 `ok_or("no text candidate")?`
  - `license.rs:809`：替换为 `if let Some(failure_at) = state.last_failure_at { db.record_license_validation_failure(failure_at) }` 或使用 `ok_or` 转为错误传播

---

## P1 — 短期改进

### [x] 任务 4：提取 `useContentForm` hook，消除 Create/Edit Modal 表单重复

- **模块：** `src/components/modals/`
- **代码位置：**
  - `src/components/modals/CreateContentModal.tsx`（754 行）
  - `src/components/modals/EditContentModal.tsx`（984 行）
- **问题描述：** 两个 Modal 约 60% 的代码重复，包括：
  - 状态声明：`textContent`, `noteText`, `tagsInput`, `showTagTruncationWarning`, `showTextTruncationWarning`, `showNoteTruncationWarning`, `urlValue` — 各自独立声明完全相同的 state ~14 行
  - 文件引用：`fileInputRef`, `videoInputRef`, `audioInputRef` ~6 行
  - `handleFileSelect` 回调逻辑完全相同 ~12 行
  - 三个预览同步 useEffect ~18 行
  - 表单重置/关闭逻辑 ~10 行
  - 验证逻辑（MAX_TEXT_LENGTH / MAX_TAGS_PER_CONTENT / parseTagsInput）~20 行
  - 媒体持久化（isDesktopApp 分支处理）~40 行
  - 提交禁用判断 switch 逻辑 ~20 行
  - MediaContentField 渲染（video/audio 播放按钮 SVG 完全相同）~120 行
  - `buildCreateInput` / `buildUpdateInput` switch 结构 ~60 行
  - 预览对话框渲染 ~15 行
- **方案：** 提取 `useContentForm` 自定义 hook，封装共享的 state、验证逻辑、媒体处理和提交逻辑。将 `buildCreateInput` / `buildUpdateInput` 合并为一个参数化的工厂函数。两个 Modal 仅保留各自独有的提交 API 调用和初始化逻辑。已有的 `useContentFormMediaState` hook 可作为子 hook 集成。

### [x] 任务 5：拆分 ContentItemBody.tsx

- **模块：** `src/components/ContentList/`
- **代码位置：** `src/components/ContentList/ContentItemBody.tsx`（原 1433 行，拆分后 261 行）
- **问题描述：** React.memo 包裹的巨型组件，复杂度来源：
  - 5 种 content_type × 2（有源/无源）= 10 路条件渲染
  - 右键菜单系统占 4 个 useState + 3 个 useEffect
  - 媒体加载错误处理含重试机制
  - Rapid ID 内联编辑含验证逻辑
  - 自定义 memo 比较函数约 30 行
  - 导入 21 个模块，远超 15 个的合理阈值
- **方案：**
  1. 拆分右键菜单为独立 `ContentItemContextMenu` 组件（含 4 个 useState + 3 个 useEffect）
  2. 拆分媒体渲染为 `ContentPreview` 子组件（含 5 种类型的条件渲染和错误重试）
  3. 拆分 Rapid ID 编辑为 `RapidIdInlineEditor` 组件
  4. ContentItemBody 保留为轻量协调层，仅负责 memo 判断和子组件组合
- **完成情况：** 已完成。提取为 3 个独立子组件：
  - `RapidIdInlineEditor.tsx`（115 行）：封装 Rapid ID 内联编辑逻辑（点击编辑、输入验证、提交/回滚）
  - `ContentItemContextMenu.tsx`（289 行）：封装右键菜单状态管理、事件监听、portal 渲染
  - `ContentPreview.tsx`（530 行）：封装内容预览渲染（10 路条件）、媒体同步、错误重试、预览对话框
  - `ContentItemBody.tsx` 从 1433 行缩减至 261 行，仅保留操作按钮渲染、子组件组合和 memo 比较函数
  - 全量 2007 测试通过，无回归

### [x] 任务 6：拆分 ContentList.tsx

- **模块：** `src/components/ContentList/`
- **代码位置：** `src/components/ContentList/ContentList.tsx`（原 1398 行，拆分后减少 ~200 行内联滚动逻辑和 ~20 行 ref 同步）
- **问题描述：** 前端最复杂的组件，同时承担选区管理、键盘导航、滚动协调、Star 切换、Swap 位置、AI 结果应用、内容 CRUD 等职责。导入 24 个模块。主要复杂度来源：
  - 滚动/选区可见性协调涉及多层 requestAnimationFrame 重试
  - Star 切换含乐观更新 + 位置重算 + 持久化失败回滚（~120 行）
  - 交换位置系统含单条交换和多条分组移动两种路径
  - 键盘导航 switch-case 7 个分支
  - 5 个 ref 同步 useEffect
- **方案：**
  1. 提取滚动协调系统为 `useSelectionScrollSync` hook（含 requestAnimationFrame 重试逻辑）
  2. Star 切换逻辑随任务 2 的 `useContentListActions` 一起提取
  3. Swap 位置逻辑随任务 2 的 `useContentListActions` 一起提取
  4. ref 同步 useEffect 提取为 `useContentListRefs` hook
  5. ContentList 保留为布局和渲染协调层
- **完成情况：** 已完成。提取为 2 个自定义 hook：
  - `useSelectionScrollSync.ts`（~270 行）：封装滚动同步逻辑（listRef、scrollContainer 解析、requestAnimationFrame 重试、选区可见性校正、lastAddedContent 滚动定位）
  - `useContentListRefs.ts`（~75 行）：封装 latest-value ref 同步模式（8 个 ref：4 个稳定函数 ref + inputMode ref + 3 个数据 ref）
  - `ContentList.tsx` 移除内联滚动逻辑和 ref 同步，改用两个 hook 调用，移除未使用的 listContainerRef 和 scrollContainerRef
  - 修复 `useContentListRefs.ts` 中 InputMode 类型导入（从 `../../store` 改为 `../../types`）
  - 全量 2007 测试通过，无回归

### [x] 任务 7：消除 useContentStore/useComboStore 对遗留 facade 的依赖

- **模块：** `src/store/`
- **代码位置：**
  - `src/store/useContentStore.ts` L21 — 导入 `useAppStore`
  - `src/store/useComboStore.ts` L17 — 导入 `useAppStore`
  - `src/store/selectedContentSync.ts` — 同时操作 `useAppStore` 和 `useSelectionStore`
- **问题描述：** `useAppStore` 已标记为 `@deprecated` 的遗留 facade，内部组合了 5 个领域 store。`useContentStore` 通过 `useAppStore.getState()` 读取 `contents` 和 `selectedContentId`，`useComboStore` 同样通过 facade 间接依赖所有领域 store，违反了拆分后的设计意图。
- **方案：**
  1. `useContentStore` 中将 `useAppStore.getState()` 替换为直接使用 `useContentDataStore.getState()`
  2. `useComboStore` 同理，改为直接导入所需的领域 store
  3. `selectedContentSync.ts` 改为直接操作 `useContentDataStore` 和 `useSelectionStore`
  4. 修改后运行全量测试验证无回归
- **完成情况：** 已完成。三个文件均已替换：
  - `useContentStore.ts`：将 `useAppStore` 导入替换为 `useContentDataStore`，所有 `useAppStore.getState()` 调用替换为 `useContentDataStore.getState()`
  - `useComboStore.ts`：将 `useAppStore` 导入替换为 `useContentDataStore`，`buildComboResultFromItems` 中 `useAppStore.getState().contents` 替换为 `useContentDataStore.getState().contents`
  - `selectedContentSync.ts`：将 `useAppStore` 导入替换为 `useContentDataStore`，所有 `useAppStore.getState()` 调用替换为 `useContentDataStore.getState()`
  - 全量 2007 测试通过，无回归

### [x] 任务 8：为 insert_flow.rs 补充测试和文档

- **模块：** `src-tauri/src/shortcut/`
- **代码位置：** `src-tauri/src/shortcut/insert_flow.rs`（754 行）
- **问题描述：** 这是核心插入执行流程，涉及键盘事件解析、模板变量替换、剪贴板操作、窗口焦点管理，但零测试零文档。作为应用最关键的业务逻辑之一，任何回归都可能导致插入功能完全失效。且该模块与 `pi_trigger/insert.rs`（817 行）紧耦合，两者共同构成插入流程的完整链路。
- **方案：**
  1. 补充 rustdoc 注释，解释插入流程的状态机和各阶段职责
  2. 为关键函数编写 `#[cfg(test)]` 单元测试，覆盖：正常插入路径、模板变量替换、剪贴板操作失败恢复、窗口焦点异常处理
  3. 与 `pi_trigger/insert.rs` 的交互边界需通过集成测试验证
- **完成情况：** 已完成。
  - 提取 `plan_insert_sequence` 纯函数：将 `execute_insert_sequence` 的文本批处理和媒体跳过逻辑提取为无副作用的纯函数，返回 `Vec<InsertStep>`（Paste 或 Skip），使核心序列编排逻辑可完全单元测试
  - 新增 `InsertStep` 枚举：`Paste { part, part_index }` 和 `Skip { part_index }`，描述插入序列的执行计划
  - 重构 `execute_insert_sequence`：改为基于 `plan_insert_sequence` 的结果执行，逻辑更清晰
  - 为所有 pub(crate) 函数添加 rustdoc 注释：`apply_pre_insert_window_transition`、`InsertWindowSession`、`PreparedMainWindowInsert`、`activate_main_window_input_flow`、`begin_main_window_insert_guard`、`prepare_main_window_insert`、`build_focus_restore_plan`、`log_stage_timing`、`execute_insert_sequence`
  - 新增 14 个单元测试覆盖：空输入、单文本、连续文本合并（有/无空格）、文本与图片分离、图片与文本分离、文本-图片-文本三步、不可用图片跳过、不可用视频跳过、不可用音频跳过、全部跳过、跳过前刷新文本、尾部文本刷新、混合文本-跳过-文本
  - 全量 Rust 测试和前端 2007 测试通过，无回归

### [x] 任务 9：合并 `create_text/url_content_replacing_duplicates` 去重创建函数

- **模块：** `src-tauri/src/database/`
- **代码位置：** `src-tauri/src/database/content_repository.rs`
  - `create_text_content_replacing_duplicates`（约 L223-369）
  - `create_url_content_replacing_duplicates`（约 L371-521）
- **问题描述：** 两个函数结构完全相同：输入验证 → BEGIN IMMEDIATE TRANSACTION → 查找重复项 → 收集待清理路径 → 删除重复项 → 计算插入位置 → 位置偏移 UPDATE → 获取 next_rapid_id → INSERT → COMMIT/ROLLBACK + cleanup。仅验证逻辑和 INSERT 的字段值不同，约 150 行代码被近乎逐字复制。
- **方案：** 提取参数化的去重创建函数 `create_content_replacing_duplicates(content_type, validate_fn, insert_fn)`，将差异部分作为闭包参数传入。两个原函数变为轻量包装器。
- **完成情况：** 已完成。提取 `create_content_replacing_duplicates` 私有函数，参数化 `content_type`、`value_field`、`url_value`、`cleanup_label`，两个原函数保留为轻量包装器（仅含类型特定验证），减少 ~145 行重复代码。全量 Rust 测试和前端 2007 测试通过，无回归。

---

## P2 — 中期优化

### [x] 任务 10：统一 API 层入口，消除 tauri.ts 与 library.ts/license.ts 的重复

- **模块：** `src/api/`
- **代码位置：**
  - `src/api/tauri.ts`（730 行）— 函数式封装
  - `src/api/library.ts`（64 行）— 对象风格封装
  - `src/api/license.ts`（32 行）— 对象风格封装
- **问题描述：** 9 个函数在两个文件中重复定义（getLibraries, getLibrary, createLibrary, updateLibrary, deleteLibrary, reorderLibraries, activateLicense, validateLicense, getMachineCode, checkIsPro）。`library.ts` / `license.ts` 是面向对象封装，`tauri.ts` 是函数式封装，两者调用相同的 Tauri 命令，参数格式一致。
- **方案：** 选择 `library.ts` / `license.ts` 的对象风格作为唯一入口，将 `tauri.ts` 中的重复函数标记为 `@deprecated` 并添加迁移注释指向新入口。逐步迁移调用方后删除 `tauri.ts` 中的重复函数。
- **完成情况：** 已完成。采用相反策略：以 `tauri.ts` 函数式封装为唯一入口，删除重复的对象风格模块。
  - 在 `tauri.ts` 中新增 `getLicenseInfo()` 函数和 `LicenseInfo` 类型导入
  - 迁移 `useLicenseStore.ts`：将 `licenseApi.validateLicense()` / `licenseApi.getLicenseInfo()` / `licenseApi.activateLicense()` 替换为 `../api/tauri` 的直接函数调用
  - 迁移 `useLicenseLifecycle.ts`：将 `licenseApi.validateLicense()` 替换为 `../api/tauri` 的直接函数调用
  - 迁移 4 个测试文件的 mock：从 `vi.mock("../api/license")` 改为 `vi.mock("../api/tauri", async (importOriginal) => ...)` 部分模拟模式
  - 合并 `license-lifecycle.test.tsx` 中两个 `vi.mock("../api/tauri")` 为单一 mock
  - 删除 `src/api/license.ts`（无消费者）
  - 删除 `src/api/library.ts`（仅测试文件使用，一并删除测试）
  - 删除 `src/tests/libraryApi.test.ts`（31 个测试，测试已删除的 library.ts）
  - 全量 1977 测试通过，无回归

### [x] 任务 11：为 Store 模块补充测试

- **模块：** `src/store/`
- **代码位置：** 以下 6 个 store 无测试：
  - `src/store/useContentStore.ts` — 内容状态管理（含 moveContentsBetweenLibraries 等复杂逻辑）
  - `src/store/useLicenseStore.ts` — 许可证状态
  - `src/store/useLibraryStore.ts` — 库状态
  - `src/store/useContentDataStore.ts` — 内容数据状态
  - `src/store/useUiPreferencesStore.ts` — UI 偏好
  - `src/store/useInputModeStore.ts` — 输入模式
- **问题描述：** Store 覆盖率仅 60%，是前端各模块中最低的。`useContentStore` 包含跨库移动等复杂业务逻辑，缺乏测试保护。
- **方案：** 优先为 `useContentStore`（最复杂）和 `useLicenseStore`（涉及付费功能）编写测试。参考 `useAppStore.core.test.ts` 的工厂函数模式。其余 4 个 store 逻辑较简单，可后续补充。
- **完成情况：** 已完成。新增 6 个测试文件共 92 个测试用例：
  - `useContentStore.move.test.ts`（21 测试）：覆盖 useContentUiStore 简单 setter、moveContentsBetweenLibraries 乐观更新/回滚/并发守卫/去重/反向执行/selectedContentId 重映射/inFlight 清理
  - `useLicenseStore.test.ts`（17 测试）：覆盖 refreshLicenseLifecycle（validateLicense 失败继续/getLicenseInfo 失败清空/normalizeError 非Error值/默认字段映射）、activateLicense（成功/失败/刷新失败）
  - `useLibraryStore.test.ts`（13 测试）：覆盖 setLibraries 自动重解析 selectedLibraryId（clipboard 回退/首项回退/空列表）、updateLibrary 自动时间戳、deleteLibrary 重解析、getSelectedLibrary
  - `useContentDataStore.test.ts`（14 测试）：覆盖 setContents 自动解析 selectedContentId、updateContent 自动时间戳、deleteContent 条件清空 selectedContentId、removeContentsByLibrary
  - `useUiPreferencesStore.test.ts`（22 测试）：覆盖 setWindowBehavior 乐观更新/回滚/序列守卫（旧请求不覆盖新值）、resolveEffectiveTheme、applyThemeToDocument、getPersistedTheme 多级回退链（per-slice → monolithic → standalone → default）
  - `useInputModeStore.test.ts`（9 测试）：覆盖 buffer 追加/退格/清空、resetInputState 故意不重置 isLocateMode
  - 全量 2068 测试通过（1 个预存 flaky 性能测试超时，非本次变更引起），无回归

### [x] 任务 12：补充 Tauri 公共命令文档

- **模块：** `src-tauri/src/`（跨多个 commands.rs）
- **代码位置：**
  - `src-tauri/src/database/commands.rs`
  - `src-tauri/src/data_exchange/commands.rs`
  - `src-tauri/src/shortcut/commands.rs`
  - 其他含 `#[tauri::command]` 的文件
- **问题描述：** 项目共有 74 个 `#[tauri::command]` 标注的公共命令，仅 8 个（约 11%）有 `///` 文档注释。前后端交互接口缺乏参数含义、返回值结构和错误条件的说明，增加协作成本。
- **方案：** 为每个命令添加一行 `///` 说明其用途，对参数复杂或返回值非平凡的命令补充 `# Arguments` 和 `# Returns` 段落。可分批进行，优先覆盖 `shortcut/commands.rs` 和 `database/commands.rs`。
- **完成情况：** 已完成。为 60 个缺少文档的命令添加 `///` 注释，修复 1 个位置错误的注释（data_exchange/commands.rs），文档覆盖率从 11% 提升至 100%：
  - `database/commands.rs`：29 个命令（CRUD、媒体存储、位置排序、标签、缩略图、设置）
  - `shortcut/commands.rs`：12 个命令（快捷键注册、窗口显隐、焦点锚点、单条/组合插入）
  - `clipboard/mod.rs`：7 个命令（监控启停、剪贴板读写）
  - `data_exchange/commands.rs`：4 个命令（导入/导出 JSON 和 ZIP）
  - `ai_config.rs`：2 个命令（AI 引擎配置读写）
  - `ai_engine/mod.rs`：3 个命令（AI 任务启动/取消/验证）
  - `template.rs`：2 个命令（模板变量提取/渲染）
  - `pi_trigger/mod.rs`：1 个命令（直接插入模板解析）
  - Cargo check 和 Rust 测试通过，无回归

### [x] 任务 13：App.tsx 瘦身

- **模块：** `src/`
- **代码位置：** `src/App.tsx`（711 行，29 个模块导入）
- **问题描述：** App.tsx 作为应用入口承担了过多的胶水代码职责，从 store 导入约 15 个 selector/action，从 hooks 导入 11 个 hook，从 api/utils 导入 5 个工具函数。大量状态和回调透传给 AppShell，形成"上帝组件"反模式。
- **方案：**
  1. 将 library 相关 handler 逻辑（createLibrary, deleteLibrary, reorderLibraries 等）提取为 `useLibraryHandlers` hook
  2. 将 license 相关 handler 逻辑提取为 `useLicenseHandlers` hook
  3. App.tsx 仅保留初始化编排和顶层组件组合
- **完成情况：** 已完成。提取 `useLibraryHandlers` hook，封装 12 个 library 相关 handler：
  - `handleCreateLibrary`、`handleRenameLibrary`、`handleDeleteLibrary`
  - `handleMoveLibraryLeft`、`handleMoveLibraryRight`
  - `handleClearLibrarySuccess`、`handleMoveContents`、`handleMoveToLibrary`
  - `handleRenameLibraryClick`、`handleDeleteLibraryClick`、`handleClearLibrary`
  - `handleCreateContent`
  - App.tsx 从 711 行缩减至 582 行，移除 4 个 API 直接导入和 `moveContentsBetweenLibraries` 导入
  - license handler 逻辑已在 App.tsx 中仅涉及 modal 开关（openLicenseManager/closeLicenseManager），无需单独提取
  - 全量 2069 测试通过，无回归

### [x] 任务 14：提取 `updateCollectionItemWithTimestamp` 到共享模块

- **模块：** `src/store/`
- **代码位置：**
  - `src/store/useContentDataStore.ts` L24-31
  - `src/store/useLibraryStore.ts` L15-22
- **问题描述：** `updateCollectionItemWithTimestamp` 函数在两个文件中被逐字复制，逻辑完全相同。未来如果修改该函数（如更改时间戳格式），需同步修改两处。
- **方案：** 提取到 `src/store/shared/updateCollectionItem.ts`，两个 store 文件改为从共享模块导入。
- **完成情况：** 已完成。提取到 `src/store/shared/updateCollectionItem.ts`，两个 store 改为从共享模块导入，测试通过无回归

### [x] 任务 15：用 serde_json 替换 export 中的手动 JSON 拼接

- **模块：** `src-tauri/src/data_exchange/export/`
- **代码位置：** `src-tauri/src/data_exchange/export/bundle.rs` — `export_custom_libraries_to_file_internal` 函数（460 行）
- **问题描述：** 该函数通过手动字符串拼接构建 JSON，导致函数长达 460 行，且无法利用 Rust 类型系统保证输出格式正确。任何 JSON 格式错误（如遗漏逗号、转义不当）只能在运行时发现。
- **方案：** 定义与导出格式对应的 Rust 结构体（可能已部分存在于 `data_exchange/types.rs`），使用 `serde_json::to_string_pretty` 或 `serde_json::to_writer` 序列化。预计可将函数长度从 460 行降至 100 行以内。
- **完成情况：** 已用 `ExportPayload`/`ExportLibrary`/`ExportContent` 结构体 + `serde_json::to_string` 替换所有手动 JSON 拼接。删除了 `io.rs` 中的 `write_json_field` 辅助函数。函数从 522 行降至 459 行（净减 63 行手动 JSON 构建代码）。新增 3 个 round-trip 测试验证序列化/反序列化兼容性。提交：`fdf6044`

### [x] 任务 16：useWindowBehaviorSync 复用 useTauriEventListener

- **模块：** `src/hooks/`
- **代码位置：**
  - `src/hooks/useWindowBehaviorSync.ts`（103 行）
  - `src/hooks/useTauriEventListener.ts`（48 行）
- **问题描述：** `useWindowBehaviorSync` 手动重新实现了与 `useTauriEventListener` 相同的事件监听生命周期管理（disposed 标志位 → listen → then/catch → cleanup），未复用已有 hook。额外添加了 `isInitializedRef` 防重入和 `syncFromBackend` 初始同步。
- **方案：** `useWindowBehaviorSync` 改为基于 `useTauriEventListener` 构建，仅额外添加初始同步逻辑。减少约 20 行重复代码，且统一事件监听模式。
- **完成情况：** 已用 `useTauriEventListener` 替换手动事件监听生命周期，传入 `enabled: isTauriEnvironment()` 和 `onError` 回调。保留 `isInitializedRef` 防重入和 `syncFromBackend` 初始同步。新增 1 个事件处理器测试。提交：`d85977b`

### [x] 任务 17：为前端核心模块补充 JSDoc 文档

- **模块：** `src/hooks/` + `src/utils/`
- **代码位置：**
  - `src/hooks/useComboInsert.ts` — 状态机逻辑，零文档
  - `src/hooks/useQuickInsert.ts` — 键盘事件处理，零文档
  - `src/utils/insertExecution.ts` — 插入执行协调逻辑，零文档
  - `src/i18n/I18nProvider.tsx` L74 — 生产代码中唯一的 `any` 类型
- **问题描述：** 前端 JSDoc 覆盖率 <10%，核心模块（useComboInsert 状态机、insertExecution 执行流程）完全没有文档。这些模块逻辑复杂，缺乏文档显著增加理解成本。`I18nProvider.tsx` 中的 `any` 类型是唯一的生产代码 `any`，应添加类型约束。
- **方案：**
  1. 为 `useComboInsert` 的状态转换逻辑添加 JSDoc，说明 normal → combo-input → assemble → insert 各阶段
  2. 为 `insertExecution` 的执行步骤添加 JSDoc
  3. 为 `I18nProvider.tsx` 的 `any` 添加 `Record<string, unknown>` 类型约束
- **完成情况：** 已为 `useComboInsert` 添加状态机文档（normal → combo-input → assemble → insert），为 `useQuickInsert` 添加 locate 流程文档，为 `insertExecution` 的 `flushPendingTextParts` 和 `createComboPreviewItem` 添加 JSDoc，将 `I18nProvider.tsx` 中的 `any` 替换为 `Record<string, unknown> | string | undefined`，修复了 `api/index.ts` 中的过时 re-export。提交：`7af962f`

---

## 附录：分析数据摘要

| 维度                 | 关键指标                    |
| -------------------- | --------------------------- |
| 前端总文件数         | ~142 个源文件               |
| Rust 总文件数        | ~74 个源文件                |
| 前端测试覆盖率       | 81.7%（116/142 有测试）     |
| Store 测试覆盖率     | 60.0%（9/15 有测试）        |
| 超大文件（>500行）   | 前端 7 个 + 后端 11 个      |
| 代码重复总量         | 前端 ~735 行 + 后端 ~290 行 |
| 生产代码 unwrap()    | 2 处（可能 panic）          |
| 生产代码 any 类型    | 1 处                        |
| Tauri 命令文档覆盖率 | 11%（8/74）                 |
| TODO/FIXME 注释      | 0 处                        |
| 循环依赖             | 0 处                        |
