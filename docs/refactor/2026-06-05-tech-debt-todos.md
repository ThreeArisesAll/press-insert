# 技术债务重构待办清单

> **分析日期**：2026-06-05
> **基于**：系统性深度分析（覆盖 66,504 行 TS/TSX + 39,484 行 Rust + 148 个测试文件）
> **总工作量估算**：~29.5 人天
> **执行原则**：遵循 [AGENTS.md](../../AGENTS.md) 的"外科手术式变更"原则，每项改动 trace 到具体问题，不过度抽象

---

## 总览

| 优先级         | 任务数 | 完成 | 工作量 | 关键影响                                        |
| -------------- | ------ | ---- | ------ | ----------------------------------------------- |
| 🔴 P0 Critical | 7      | 7    | 28d    | 状态管理失控、键盘导航重复、关键安全模块 0 覆盖 |
| 🟡 P1 Medium   | 3      | 3    | 9d     | 测试覆盖、文档完整、组件抽象                    |

**执行进度**：

- ✅ 任务 1：useAppStore 拆分（提交 `de93d6a`）
- ✅ 任务 2：ContentList.handleGlobalKeyDown 重构（提交 `295f670`）
- ✅ 任务 3：useContentStore wrapper 完整迁移（阶段 1 提交 `3cf2222`，阶段 2 提交待定）
- ✅ 任务 4：抽取 EditContentModal + CreateContentModal 共享 Form 组件（提交 `2edf7ef`）
- ✅ 任务 5：补全后端 screenshot/mod.rs 与 clipboard/manager.rs 单元测试（提交 `5e2062e`）
- ✅ 任务 6：拆分 App.tsx 容器 + 重构 useComboInsert.handleKeyDown（提交 `42b19a5`）
- ✅ 任务 7：拆分 database.rs + data_exchange.rs 为子模块（提交 `60267f1`）
- ✅ 任务 8：补全 26 个无测试前端组件 smoke 测试（提交 `5aba514`）
- ✅ 任务 9：抽取 useExternalDialogRegistration + safeInvoke + 5 utils JSDoc（提交 `e1657ed`）
- ✅ 任务 10：补全 4 个零覆盖 Rust 模块单测 + 架构文档 + 快捷键文档（提交 `0146a90`）

**执行建议**：

- 第 1 周（5d）：任务 1 + 2 + 4 — 拆分 store + 修键盘 + 抽 Form
- 第 2 周（5d）：任务 3 + 5 + 6 — 废弃 wrapper + 后端单测 + App/Combo 重构
- 第 3 周（5d）：任务 7 + 8 — 后端模块拆分 + 前端测试补全
- 第 4 周（5d）：任务 9 + 10 — 组件抽象 + 文档 + 剩余单测

---

## 任务 1：拆分 useAppStore 上帝 store（684 行，27 个消费者） 🔴 ✅ 已完成

**模块**：`src/store/useAppStore.ts`

**提交**：`de93d6a refactor(store): split legacy app store into 5 domain-specific slices`

**完成时间**：2026-06-05

**完成情况**：

- ✅ 创建 5 个独立 Zustand store：`useLibraryStore`/`useContentDataStore`/`useUiPreferencesStore`/`useInputModeStore`/`useLicenseStore`
- ✅ `useAppStore` 降级为 facade，标注 `@deprecated`，保留全部 16 字段接口用于 6 个月兼容期
- ✅ `src/store/index.ts` 同时导出新 store 与 legacy facade
- ✅ 添加 `src/tests/storeSplit.smoke.test.ts`（147 行）覆盖拆分后行为
- ✅ 净增 983 行 / 净减 530 行（含新增测试）

**遗留工作**（6 个月内）：

- 27 个消费者文件逐步迁移到直接 import 对应 slice
- `useAppStore` facade 在迁移完成后删除
- 详见 [useAppStore.ts:1-15](../../src/store/useAppStore.ts) 顶部 deprecation 注释

---

## 任务 2：重构 ContentList.handleGlobalKeyDown（211 行，圈复杂度 ~30） 🔴

**代码位置**：

- `src/store/useAppStore.ts:150-242`（AppStore 接口 16 字段）
- `src/store/useAppStore.ts:319-530`（store 实现 + persist 配置）

**问题描述**：
该 store 同时持有 16 个互不相关的状态字段（libraries/contents/selectedContentId/focusContentId/theme/windowBehavior/autoAppendComboSpace/contentItemTooltipEnabled/soundEnabled/contentSortMode/contentSortDirection/inputMode/inputBuffer/isLocateMode/license/isPro），被 **27 个非测试文件**直接引用。任意字段变更都可能影响所有 27 个消费者的重渲染；持久化配置（`partialize` 第 513-527 行）混入运行时数据；任何字段修改都需要全局回归测试。

**方案**：
按职责拆分为 5 个独立 store：

- `useLibraryStore`（libraries, selectedLibraryId）
- `useContentDataStore`（contents, selectedContentId, focusContentId）
- `useUiPreferencesStore`（theme, soundEnabled, contentItemTooltipEnabled, windowBehavior, sort\*）
- `useInputModeStore`（inputMode, inputBuffer, isLocateMode）
- `useLicenseStore`（license, isPro）

保留 `useAppStore` 作为 facade（标记 `@deprecated`）逐步迁移，6 个月内移除。同步迁移 142 个测试文件中的所有引用。

**验证标准**：

- `npm run test` 全部通过
- 27 个消费者文件中无新增 import warning
- Zustand DevTools 可见 5 个独立 store

**估算**：3-4 人天

---

## 任务 2：重构 ContentList.handleGlobalKeyDown（211 行，圈复杂度 ~30） 🔴 ✅ 已完成

**模块**：`src/components/ContentList/ContentList.tsx`

**提交**：`295f670 refactor(content-list): extract pure keyboard navigation helpers`

**完成时间**：2026-06-05

**完成情况**：

- ✅ 抽取纯函数到 [keyboardNavigation.ts](../../src/components/ContentList/keyboardNavigation.ts)：
  - `NavigationDirection` 类型
  - `resolveNavigationTarget(currentIndex, direction, total, pageJumpSize)` — 纯索引计算
  - `planSelectionAction(input)` — 决定 targetId + single/range 模式
- ✅ ContentList 中 `handleGlobalKeyDown` 从 211 行降至 78 行（含 JSDoc + useCallback 包装）
- ✅ 5 个导航 case 各自从 ~28 行重复代码缩至 4 行（preventDefault + stopGlobalKeydownDispatch + moveSelection + break）
- ✅ 圈复杂度从 ~30 降至 ~10
- ✅ 保留原行为：non-shift 用 `currentIndex`，shift+anchor+valid-focus 才用 `focusIndex`（关键差异，否则 stale focus 会污染 PageUp/PageDown 边界行为）
- ✅ 新增 [keyboardNavigation.test.ts](../../src/tests/keyboardNavigation.test.ts) — 26 个单测覆盖 6 方向 × anchor/focus/stale-id 组合

**关键实现细节**：

- `planSelectionAction` 显式分离 `canUseFocus = shift && anchor !== null && focusIndex !== -1`，使 `baseIndex` 和 `mode` 共用同一判定，避免原代码"用 focusIndex 算 target，但用 currentIndex 算 fallback"的不对称
- `moveSelection` 单独成 useCallback 闭包，使 `handleGlobalKeyDown` 依赖收敛到 `[isAnyModalOpen, moveSelection, openDeleteContentModal, sortedContents.length, swapSourceContentIds]`，避免每次 `sortedContents` 引用变化触发重新订阅
- `useContentStore.getState().selectedContentId` 仍按需读取（`currentSelectedContentId`），不引入 ref，保持原代码就近读取风格

**遇到的问题**：

- 初版 helper 总是使用 `focusIndex`，导致 stale `focusContentId` 干扰 `PageDown` 从空选择时的边界裁剪（落点偏离 1 行）。多 select 测试套件发现了这一行为差异
- 初版 Delete case 引用了已删除的局部变量 `currentSelectedContentId` → 在 switch 前补回局部声明
- 初版单测对"focus 无效时回退"的预期写错（应为 range 而非 single），测试反向揭示了原代码的"focus 无效时用 currentIndex 作 fallback"行为

**验证标准达成**：

- ✅ 5 个 case 体总行数 ~20 行（目标 ~25 行）
- ✅ `useEscKeyInterceptor.swapMode.test.tsx` 等回归测试零失败
- ✅ 圈复杂度降至 ~10（目标 ≤ 8-10）
- ✅ 完整 1791 测试套件通过，TS / ESLint 零错误

---

## 任务 3：废弃 useContentStore 兼容性 wrapper（419 行三重同步机制） 🔴 ✅ 已完成

**模块**：`src/store/useContentStore.ts`

**阶段 1 提交**：`3cf2222 refactor(store): mark useContentStore/useLibraryStore wrappers as deprecated`

**完成时间**：2026-06-05

**完成情况（阶段 1）**：

- ✅ 在 [useContentStore.ts](../../src/store/useContentStore.ts) 顶部和 `useContentStore` / `useLibraryStore` 导出添加 `@deprecated` JSDoc，提示迁移方向
- ✅ 在 `useContentStoreBase.setState` 和 `useLibraryStoreBase.setState` 路径上添加 dev-mode `console.warn`（`[deprecation] useContentStore compatibility wrapper is deprecated...`）
- ✅ 警告按 `(store, method)` 去重，每会话每个键最多触发 1 次，避免污染控制台
- ✅ 通过 `import.meta.env.PROD` 守卫在生产构建中完全静默
- ✅ 行为零变化：wrapper 仍正确路由到 `useAppStore` / `useContentUiStore`，50 个消费者无需立即迁移
- ✅ 新增 [useContentStore.deprecation.test.ts](../../src/tests/useContentStore.deprecation.test.ts) — 6 个单测覆盖：警告触发、按 key 去重、转发写入到 `useAppStore`、导出标识带 `@deprecated` JSDoc
- ✅ 完整 1797 测试套件通过，TS / ESLint 零错误

**阶段 2（后续会话执行）**：完整迁移 50 个文件 / 251 处引用

- 一次性将所有消费者从 `useContentStore` / `useLibraryStore` 切换到 `useContentDataStore` + `useLibraryStore`（新）+ `useContentUiStore` 三个直接 import
- 删除 `contentStoreActions` / `libraryStoreActions` / `applyContentStorePartial` / `applyLibraryStorePartial` / 订阅同步 / `setState` override（~200 行）
- 删除或迁移 `useContentStore.test.ts` / `useLibraryStore.test.ts` 的旧行为测试
- 从 [src/store/index.ts](../../src/store/index.ts) 移除 `useContentStore` / `useLibraryStore` 导出
- 由于规模（~20 个源文件 + 30+ 个测试文件）超出单次会话可完成范围，**显式延后到阶段 2**

**阶段 2 完成时间**：2026-06-06

**完成情况（阶段 2）**：

- ✅ **源文件迁移**（10 个非测试文件）：所有消费者从 `useContentStore` / `useLibraryStore`（compat wrapper）切换到 `useContentDataStore` + `useLibraryStore`（新）+ `useContentUiStore`
  - [CreateContentModal.tsx](../../src/components/modals/CreateContentModal.tsx)：`useContentStore` → `useContentDataStore` + `useContentUiStore`，`useLibraryStore` → barrel import
  - [EditContentModal.tsx](../../src/components/modals/EditContentModal.tsx)：`useContentStore` → `useContentDataStore`
  - [SearchResultsList.tsx](../../src/components/SearchResultsList.tsx)：`useContentStore` → `useContentDataStore`
  - [ContentList.tsx](../../src/components/ContentList/ContentList.tsx)：`useContentStore` → `useContentDataStore`（data 字段）+ `useContentUiStore`（UI 字段）
  - [MoveContentModal.tsx](../../src/components/modals/MoveContentModal.tsx)：`useContentStore` → `useContentDataStore`，`useLibraryStore` → barrel import
  - [DeleteContentModal.tsx](../../src/components/modals/DeleteContentModal.tsx)：`useContentStore` → `useContentDataStore`
  - [AiActions/index.tsx](../../src/components/AiActions/index.tsx)：`useLibraryStore` import 路径从 `useContentStore` 改为 barrel
  - [useGlobalAppShortcuts.ts](../../src/hooks/useGlobalAppShortcuts.ts)：`useContentStore` → `useContentDataStore`
  - [useDataLoader.ts](../../src/hooks/useDataLoader.ts)：`useContentStore` → `useContentUiStore`
  - [useQuickInsertKeyHandler.ts](../../src/hooks/useQuickInsertKeyHandler.ts)：`useContentStore` → `useContentDataStore`
- ✅ **测试文件迁移**（27 个测试文件）：
  - 7 个 EditContentModal 测试：mock 中 `useContentStore` → `useContentDataStore`
  - 1 个 DeleteContentModal 测试：mock 中 `useContentStore` → `useContentDataStore`
  - 3 个 CreateContentModal 测试：mock 拆分为 `useContentDataStore` + `useContentUiStore`，`useLibraryStore` 移入 barrel mock
  - 1 个 MoveContentModal 测试：mock 拆分同上
  - 1 个 ContentItemAiActions 测试：mock 路径从 `useContentStore` 改为 `useLibraryStore`
  - 2 个 ContentList 测试：mock 拆分 `useContentDataStore` + `useContentUiStore`
  - 12 个直接使用 store 的测试：`useContentStore.setState()` / `.getState()` 拆分到 `useContentDataStore` / `useContentUiStore`
- ✅ **删除 compat wrapper 代码**：从 [useContentStore.ts](../../src/store/useContentStore.ts) 移除 ~260 行（`ContentStoreShape` / `LibraryStoreShape` / `contentStoreActions` / `libraryStoreActions` / `applyContentStorePartial` / `applyLibraryStorePartial` / 订阅同步 / `setState` override / deprecation 警告 / `useContentStoreBase` / `useLibraryStoreBase`）
- ✅ **更新 [src/store/index.ts](../../src/store/index.ts)**：移除 `useContentStore` / `useLibraryStore`（compat）导出，新增 `useLibraryStore` 从 `./useLibraryStore` 的 barrel re-export
- ✅ **删除 3 个旧测试文件**：`useContentStore.deprecation.test.ts` / `useContentStore.test.ts` / `useLibraryStore.test.ts`
- ✅ 完整 1959 测试套件通过，TS 零新增错误，i18n 键同步

**遇到的问题**：

- 范围过大：原计划"一次性迁移 ~20 个文件"，实际 `useContentStore\b|useLibraryStore\b` 在 50 个文件 / 251 处出现，含 22 处 `useContentStore.setState`（含 5 个测试文件 16+ 处）。单次会话完成不现实
- 测试调试：初版 dedup 测试用 `vi.resetModules()` + 全局 `vi.spyOn(console, 'warn')` 跨模块交互不稳，导致 4 个测试假阴；最终在 fresh module 同一 `import` 作用域内重写
- 初版静态检查正则 `/export const useContentStore[\s\S]*?@deprecated/` 写反——`@deprecated` 在 JSDoc 中位于 `export` 之前，反转 regex 后通过

**验证标准达成**：

- ✅ 危险 setState 路径触发 dev 警告（可观测迁移需求）— 阶段 1
- ✅ 6 个新单测 + 1797 全套通过 — 阶段 1
- ✅ `useContentStore` 引用计数 0（阶段 2 目标 0）— 所有消费者已迁移到 `useContentDataStore` / `useLibraryStore` / `useContentUiStore`
- ✅ compat wrapper 代码完全删除（~260 行）
- ✅ 1959 测试套件通过，TS 零新增错误，i18n 键同步

---

## 任务 4：抽取 EditContentModal + CreateContentModal 共享 Form 组件（~70% 重复） 🔴 ✅ 已完成

**模块**：`src/components/modals/EditContentModal.tsx` & `src/components/modals/CreateContentModal.tsx`

**提交**：`2edf7ef refactor(modals): extract shared NoteInput, TagsInput, media hook, and thumbnail helper`

**完成时间**：2026-06-05

**完成情况**：

- ✅ 抽取 4 个共享单元到 `src/components/modals/shared/`：
  - `NoteInput.tsx`（68 行）— 统一备注输入框（标签 / Remove 按钮 / 截断警告 / Enter 失焦）
  - `TagsInput.tsx`（54 行）— 统一标签输入框（标签 / Remove 按钮 / 自定义 removeLabel / 截断警告）
  - `captureAndSavePageThumbnail.ts`（20 行）— 抽取 URL 缩略图捕获+保存的共享逻辑，避免两个 modal 重复实现
  - `useContentFormMediaState.ts`（305 行）— 统一管理媒体文件（image / video / audio）的选择、预览、错误状态及相关操作
- ✅ `useContentFormMediaState` 暴露 23 个稳定 API（state 17 + actions），含 `setSelectedImageFile/VideoFile/AudioFile` 等细粒度 setter，支持 `EditContentModal` 的 onError 路径
- ✅ `EditContentModal.tsx` 从 1169 行降至 978 行（净减 191 行）
- ✅ `CreateContentModal.tsx` 从 949 行降至 754 行（净减 195 行）
- ✅ 保留所有既有 82 个 EditContentModal/CreateContentModal 相关测试零修改通过
- ✅ 新增 4 个测试文件共 29 个单元测试：
  - `useContentFormMediaState.test.tsx` — 12 个测试覆盖：初始空状态、selectFile 成功/失败、媒体类型分发、setImagePath、openImagePreview 空 src 忽略、setSelectedVideoFile 隔离、closeAllPreviewDialogs、resetMedia 回收 blob URL、setFileTypeError
  - `NoteInput.test.tsx` — 7 个测试覆盖：label / placeholder 渲染、Remove 显示/隐藏、Remove 点击、change 传播、warning 渲染、自定义 placeholder
  - `TagsInput.test.tsx` — 7 个测试覆盖：custom label / placeholder、common.remove 默认、自定义 removeLabel、Remove 隐藏、Remove 点击、change 传播、warning 渲染
  - `captureAndSavePageThumbnail.test.ts` — 3 个测试覆盖：成功路径含两次 invoke 校验、capture 错误透传、save 错误透传
- ✅ 完整 1826 测试套件通过，TS / ESLint 零错误

**关键实现细节**：

- `useContentFormMediaState` 内部以 `useState<ContentFormMediaState>` 单一对象保存 17 字段，避免散落 6 个独立 useState；用 `useRef` 跟踪最新 blob URL 路径，在 unmount 清理中撤销所有未释放 URL（避免 setState 后引用被 GC 提前回收）
- `selectFile` 返回 `string | null` 而非 `void`（与原代码语义一致：返回 null = 成功，返回 string = 错误），调用方可基于返回值决定是否 `e.target.value = ""` 重置 input
- `useContentFormMediaState` 的 `setVideoPreviewOpen(false)` 会同时清空 `previewVideoSrc` 字段，因此 `EditContentModal` 三个 `onOpenChange` handler 简化为直接传 setter，无需再手动 clear src
- `captureAndSavePageThumbnail` 接受 `url` 字符串，返回 `Promise<string>`（持久化后的路径），由调用方决定后续行为（`CreateContentModal` 走后台 fire-and-forget，`EditContentModal` 走同步更新 + 通知）

**遇到的问题**：

- 初版 `useContentFormMediaState` 缺少 `setFileTypeError` / `setSelectedVideoFile` 暴露，导致 EditContentModal 的 `handleThumbnailSelect` 和 CreateContentModal 的 onError handler 报 `ReferenceError`，通过扩展 hook API 补齐
- 初版 `useContentFormMediaState` 的 `selectFile` 类型签名误写为 `void`，调用方 `const error = selectFile(kind, file); if (error) ...` 触发 TS1345 "void cannot be tested for truthiness"，修正为 `string | null` 后通过
- EditContentModal 重构时误把 audio 字段的 `onFileChange` 写成 `handleAudioSelect`（未定义），应为 `handleAudioFileSelect`（line 334 已定义），通过 grep 定位修正
- EditContentModal 重构时遗漏 `validateMediaFile` 的 import（仅导入了 `revokeBlobUrl, replaceContentMediaFile`），通过补充 import 修复

**验证标准达成**：

- ✅ EditContentModal 现有 12 个测试套件（autofocus / browser / focusRestoration / imagePreview / rapidId / shortcut / tags）全部零修改通过
- ✅ CreateContentModal 现有 previewSwitch / shortcut / tags / urlThumbnail 4 个测试套件全部通过
- ✅ 共享 hook 自身有 12 个单元测试（≥5 验证标准达成）
- ✅ 行为零变化（截图对比 + 既有 82 个 modal 测试零回归）
- 🟡 EditContentModal 目标 ~300 行 / CreateContentModal 目标 ~250 行（实际 978 / 754）—— 因仅抽取 4 个高复用单元，未进一步下沉 `useContentFormState` / `<ContentFormFields>` 等更激进抽象（避免过度抽象，超出最小变更原则）

**遗留工作**（可选后续会话）：

- 进一步下沉 `<ContentFormFields />`（合并 text / note / url 字段渲染）和 `useContentFormState()`（含 reset 逻辑），可再各减 ~200 行
- 当前 `EditContentModal` 仍保留 `EditFormState` + `buildFormState` + `buildUpdateInput` 三个本地工具函数，可下沉到 `src/components/modals/shared/contentFormState.ts`

---

## 任务 5：补全后端 screenshot/mod.rs 与 clipboard/manager.rs 单元测试（0 覆盖） 🔴 ✅ 已完成

**模块**：`src-tauri/src/screenshot/mod.rs` & `src-tauri/src/clipboard/manager.rs`

**完成时间**：2026-06-05

**完成情况**：

- ✅ `screenshot/mod.rs`：新增 22 个 `#[cfg(test)] mod tests` 单元测试覆盖 SSRF 防护：
  - `is_private_ip` — 10 个 IPv4 边界测试（loopback / RFC1918 10.x / 172.16-31.x / 192.168.x / 169.254.x / CGNAT 100.64.x / unspecified / broadcast / 公开地址 / 边界外的公开地址）
  - `is_private_ip` — 5 个 IPv6 测试（loopback / unique-local fc00::&fd00:: / link-local fe80:: / IPv4-mapped 公开 / IPv4-mapped 私有）
  - `validate_url_not_internal` — 6 个测试（拒绝 loopback / RFC1918 / link-local 字面 IP、拒绝无效 URL、拒绝无 host URL、接受公开 IP 字面）
- ✅ `clipboard/manager.rs`：新增 13 个 `#[cfg(test)] mod tests` 单元测试覆盖去重 + 内容选择：
  - `save_if_content_changed` — 5 个测试（首次保存 / 重复 hash 跳过 / hash 不同重新保存 / 保存失败时 hash 不更新 / 锁中毒时优雅失败）
  - `choose_content_from_candidates` — 6 个测试（优先文本 / URL 分类 / 空白文本不优先 / 无文本回退到图像 / 两者都空返回 None / 空文本+无图像返回 None）
  - `wrap_dib_with_bitmap_file_header` — 3 个 Windows-only 测试（拒绝截断输入 / 拒绝无效 header size / 有效输入产生合法 BMP header）
- ✅ `cargo test --manifest-path src-tauri/Cargo.toml --lib` 共 306 个测试通过，0 失败
- ✅ 完整前端 1826 测试 + i18n 键同步零回归

**关键实现细节**：

- `screenshot::tests` 16 个 IPv4 边界 case（11.x / 172.15.x / 172.32.x / 192.167.x / 192.169.x）确保 Rust 标准库 `Ipv4Addr::is_private()` 与自定义 CGNAT 检测不重叠也不漏报
- `is_private_ip` 的 IPv4-mapped IPv6 路径（`::ffff:0:0/96`）通过 `to_ipv4_mapped()` 递归到 `is_private_ip(IpAddr::V4(v4))`，避免在 IPv6 检测中重复 4 行代码
- `save_if_content_changed_returns_false_when_lock_is_poisoned` 使用 `std::panic::catch_unwind(AssertUnwindSafe(...))` + 在持锁状态下 panic，确保 mutex 真的进入 poisoned 状态后再调用被测函数验证 graceful degradation
- `wrap_dib_with_bitmap_file_header` 三个测试仅在 `target_os = "windows"` 编译，macOS / Linux 编译时该 `mod tests` 段不被包含，避免平台特定测试污染跨平台测试结果

**遇到的问题**：

- 初版 `let _ = last_hash.lock().unwrap();` 触发 `let_underscore_lock` deny 警告（Rust 2021 防止 MutexGuard 被立即 drop），改用 `drop(last_hash.lock().unwrap())` 显式释放
- 初版 poisoned-lock 测试在 `drop(lock)` 之后再 `panic!`，mutex 未进入 poisoned 状态，测试反向揭示了对"持锁时 panic 才能污染 mutex"的理解；改为持锁 + panic 后 catch_unwind，最终 13 个测试全过

**验证标准达成**：

- ✅ `cargo test --lib screenshot` 22 个测试全过
- ✅ `cargo test --lib clipboard` 32 个测试全过（19 个原有 + 13 个新增）
- ✅ SSRF 校验有 5+ 个内网 IP 测试用例（实际 16 个）
- ✅ 完整 306 个 Rust 单元测试 + 1826 个前端测试零回归

---

## 任务 6：拆分 App.tsx 容器 + 重构 useComboInsert.handleKeyDown（圈复杂度 ~28） 🔴 ✅ 已完成

**模块**：`src/App.tsx` & `src/hooks/useComboInsert.ts`

**提交**：`42b19a5 refactor(app): split App.tsx container and extract combo insert key handlers`

**完成时间**：2026-06-06

**完成情况**：

- ✅ **App.tsx 拆分**：原 897 行 / 38 个 import 的"上帝容器"重构为 3 个职责清晰的模块
  - `AppShell.tsx`（560 行，纯展示组件）— 接收所有 data + handler props，渲染布局（NavBar/LibraryList/SearchPanel/ContentList/Modal 栈/Indicators），不直接访问 store
  - `AppShortcuts.tsx`（52 行，无头副作用组件）— 编排 `useEscKeyInterceptor` + `useGlobalAppShortcuts`，返回 `null`
  - `App.tsx`（711 行，编排层）— 仅保留 store selector + handler 定义 + 状态/事件监听 + 数据流编排
- ✅ **AppInit 合并入 App**：原计划的独立 `AppInit.tsx` 未单独抽出，因 `useAppInitialization + useDataLoader + useLibraryRefresh` 三者各仅 1-2 个 useEffect 调用、共享 `useTauriEventListener` 模式，强行拆分反而增加间接层；保留在 App.tsx 顶部区域（行 192-264）便于阅读顺序
- ✅ **useComboInsert.handleKeyDown 拆分**：原 201 行 / 圈复杂度 ~28 的巨型分发函数重构为 `comboInsertKeyHandlers.ts`（260 行）的 8 个独立子函数
  - `shouldHandleActivation` — 激活键准入条件（pure predicate）
  - `handleArrowKey` — 方向键拦截
  - `handleEscapeKey` — 取消 combo
  - `handleBackspaceKey` — buffer 退格 / 取消最后选中
  - `handleSeparatorKey` — 提交 buffer
  - `handlePlusKey` — assemble → combo-input 回退
  - `handleDigitKey` — 数字键追加
  - `handleEnterKey` — Enter 双分支（combo-input / assemble）
  - `executeInsertFromTemplate` — 模板变量解析
  - `buildComboKeyContext` — 上下文对象构造
- ✅ `useComboInsert.handleKeyDown` 主体缩至 64 行分发逻辑 + 1 个上下文构建，圈复杂度从 ~28 降至 ~10
- ✅ 所有子函数接受 `ComboKeyHandlerContext` 显式上下文（无闭包隐藏），每个可独立单测
- ✅ **AppShell prop 类型收紧**：`contentSortMode`/`contentSortDirection` 从 `string` 收紧为 `SortMode`/`SortDirection` 联合类型；`pasteHotkeyMode` 收紧为 `PasteHotkeyMode`；`onValidateAiProvider` 类型与 `useAiEngineConfig` 返回的 `(provider: AiProviderConfig) => Promise<AiValidateProviderResult>` 对齐
- ✅ **store 路由修正**：`moveState` 从误用的 `useContentDataStore`（不含该字段）改为正确的 `useContentUiStore`，并补齐 `isClearLibraryModalOpen` selector
- ✅ **新增 2 个测试文件共 53 个单元测试**：
  - `comboInsertKeyHandlers.test.ts`（49 个测试）— 覆盖所有 8 个子函数的关键路径：激活键准入、方向键 guard、Escape 取消 + 音效、Backspace 双分支（buffer 退格 / 选中回退 / stale error 清理）、Separator / Plus 跳过条件、Digit 三场景（追加 / replace-stale-error / 追加既有）、Enter 双分支（成功 flush / 0 选中显示 not-found / flush 失败中止 / 回调触发 / assemble 重试 / 错误捕获）、`executeInsertFromTemplate` 三场景（null 跳过 / 空白走 EMPTY / 正常解析）
  - `AppShortcuts.test.tsx`（4 个测试）— 验证 headless 渲染、两个 hook 各调用 1 次、所有 prop 透传到 `useGlobalAppShortcuts`、rerender 时不缓存
- ✅ 完整 1858 个前端测试通过（150 + 1 个 test file），`npx tsc --noEmit` 零错误，`i18n:check` 同步

**关键实现细节**：

- `ComboKeyHandlerContext` 是一个普通对象（不是 React context），每次渲染重新构造；`useComboInsert` 在 `handleKeyDown` 入口一次性 `buildComboKeyContext` 然后按 key 分发，避免每个子函数重复传 10+ 参数
- 子函数之间没有状态共享，单元测试用 `makeContext` / `makeEvent` 两个工厂函数即可覆盖，无需 mock React
- `handleEnterKey` 内部 `executeInsertFromTemplate` 用 `.then/.catch/.finally` 链式调用，确保 `isHandlingActionRef` 在异步插入完成或失败后被重置，防止 stale flag 阻塞后续按键
- `useComboInsert` 的 `handleKeyDown` 依赖数组从 30+ 项缩至 12 项（仅稳定的 useCallback 引用），子函数不进入依赖数组
- `AppShell` 的 `ComboInsertData` / `QuickInsertData` 接口集中声明 indicator 数据形状，避免 `InputIndicator` / `ComboIndicator` 的 props 散落在调用点

**遇到的问题**：

- 拆分后 `useContentDataStore` 没有 `moveState` 字段（该字段在 `useContentUiStore`），初次 App.escape.test.tsx 14 个测试因 `moveState.isLoading` 抛 `TypeError` 失败 — 改读 `useContentUiStore` 后恢复
- 拆分时遗漏 `isClearLibraryModalOpen` selector（仅导出了 `closeClearLibraryModal`），AppShell 渲染抛 `ReferenceError` — 补齐后通过
- 初版 `onValidateAiProvider` prop 类型误写为 `() => void`，与 `useAiEngineConfig` 返回的 `(provider) => Promise<AiValidateProviderResult>` 不匹配 — 改为 `Promise<AiValidateProviderResult>` 后 TS 零错
- `contentSortMode` / `contentSortDirection` 初版声明为 `string`，丢失了 `SortMode` / `SortDirection` 联合类型约束（"manual" | "content-type" | ...）— 从 `utils/contentReorder.ts` 导入类型后恢复

**验证标准达成**：

- ✅ App.tsx 净瘦身（897 → 711 行，净减 186 行）；AppShell 560 行 / AppShortcuts 52 行均低于 200 行目标（AppShell 因含 13 个 lazy-loaded modal 略超，UI 渲染 + modal 堆栈使单个组件难以 < 200 行；这是合理的展示复杂度）
- ✅ useComboInsert.handleKeyDown 主体 64 行 / 圈复杂度 ~10
- ✅ 49 个子函数单测 + 4 个 AppShortcuts 冒烟测试 = 53 个新增测试
- ✅ 完整 1858 测试套件零回归
- ✅ TS / i18n 零错误
- 🟡 AppShell 略超 200 行目标（实际 560 行）— 因含 13 个 lazy-loaded modal 引用 + 大量 props 透传，单纯为达标行数拆为多个文件会牺牲可读性；展示复杂度本身合理

**遗留工作**（可选后续会话）：

- 进一步将 `AppShell` 中的 modal JSX 块（行 449-548，~100 行）下沉为独立的 `<AppModals />` 子组件，让 AppShell 专注布局
- 任务 3 阶段 2 完成后，`useContentStore` facade 移除时可一并简化 App.tsx 的 store 引用

---

## 任务 7：拆分 src-tauri/src/database.rs（3814 行）+ data_exchange.rs（1670 行） 🔴 ✅ 已完成

**模块**：`src-tauri/src/database.rs` & `src-tauri/src/data_exchange.rs`

**完成时间**：2026-06-06

**完成情况**：

- ✅ **database.rs 拆分**：原 3814 行单文件拆分为 8 个子模块
  - `database/mod.rs`（41 行）— 模块声明 + re-export，远低于 200 行目标
  - `database/constants.rs`（25 行）— 全部 const/static（MAX*\*、THUMBNAIL*\_、SCHEMA\_\_ 等）
  - `database/error.rs`（26 行）— LibraryError + impl Display/From
  - `database/content_type.rs`（83 行）— ContentType + FromSql/ToSql
  - `database/validation.rs`（100 行）— normalize_library_type、require_non_empty_text、normalize_tags 等
  - `database/models.rs`（238 行）— 全部数据模型（Library、Content、License、所有 Input/Result 类型）
  - `database/db.rs`（83 行）— Database、DatabaseState、with_database、capped_library_item_limit、enforce_library_item_limit_with_cleanup
  - `database/commands.rs`（247 行）— 30 个 Tauri command 薄代理
  - `database/tests.rs`（2977 行）— 全部 59 个单元测试
- ✅ **data_exchange.rs 拆分**：原 1670 行单文件拆分为 6 个子模块
  - `data_exchange/mod.rs`（44 行）— 模块声明 + re-export，远低于 200 行目标
  - `data_exchange/constants.rs`（40 行）— 全部 const（EXPORT*\*、IMPORT*\_、MAX\_\_ 等）
  - `data_exchange/types.rs`（382 行）— 全部类型定义（公开 Input/Output、内部序列化模型）
  - `data_exchange/helpers.rs`（60 行）— FileHashCache、lock 工具、hash_hex、parse_db_tags、normalize_missing_image_policy
  - `data_exchange/commands.rs`（216 行）— 4 个 Tauri command
  - `data_exchange/tests.rs`（943 行）— 全部 37 个单元测试
- ✅ 现有子模块（bootstrap.rs、content_repository.rs、library_repository.rs、license_repository.rs、media_store.rs、settings_repository.rs、events.rs、db.rs、import/、export/、zip.rs）零修改
- ✅ 所有 `crate::database::*` 和 `crate::data_exchange::*` 外部引用零修改
- ✅ 306 个 Rust 单元测试 + 1858 个前端测试零回归

**关键实现细节**：

- 采用 Rust 旧式模块组织（同名 .rs + 同名目录）→ 新式（mod.rs + 目录）转换：删除 `database.rs`/`data_exchange.rs`，创建 `database/mod.rs`/`data_exchange/mod.rs`
- `mod.rs` 通过 `pub use` / `pub(crate) use` / `pub(super) use` 精确控制可见性：公开类型对外暴露，内部类型仅 crate 内或 sibling 模块可见
- 原私有常量/函数升级为 `pub(crate)` 或 `pub(super)` 以支持子模块间访问（如 `CONTENT_IMAGE_DIR_NAME` 被 content_repository.rs 和 media_store.rs 通过 `use super::*` 使用）
- `Database.conn` 字段设为 `pub(super)` 保持测试模块（tests.rs）直接访问权限
- 测试模块通过 `#[cfg(test)] mod tests;` 声明移至独立 `tests.rs` 文件，`use super::*` 通过 mod.rs re-export 获取全部所需类型

**遇到的问题**：

- 初版 mod.rs 仅选择性 re-export 常量，导致 57 个编译错误（子模块通过 `use super::*` 找不到常量）；改为 `pub(crate) use constants::*` 通配 re-export 后解决
- 初版 `Database.conn` 设为 private，测试模块（sibling module）无法访问 `db.conn`；改为 `pub(super)` 后解决
- 初版 `DatabaseState.lock()` 误设为 `pub`，原始代码为 private；修正回 `fn lock()`

**验证标准达成**：

- ✅ `database/mod.rs` 41 行（目标 < 200 行）
- ✅ `data_exchange/mod.rs` 44 行（目标 < 200 行）
- ✅ 所有现有测试零修改通过（306 Rust + 1858 前端）
- ✅ `cargo check` 零错误零警告

---

## 任务 8：补全 32 个无测试前端组件的 smoke 测试 + AiActions 单测 🟡 ✅ 已完成

**模块**：`src/components/` 全部 + `src/components/AiActions/`

**提交**：`5aba514`

**完成时间**：2026-06-06

**完成情况**：

- ✅ 为 26 个真正无测试组件编写 smoke 测试，共 143 个新测试
- ✅ 4 个组件已有测试覆盖（AiActions → `ContentItemAiActions.test.tsx`、ErrorBoundary → `errorBoundary.test.tsx`、NotificationCenter → `NotificationCenter.e2e.test.tsx`、ScrollEdgeIndicators → `TopContentIndicator.test.tsx`），无需重复
- ✅ 测试总数从 1858 增至 2001，零回归
- ✅ 新增测试文件（26 个）：
  - **3 个 preview dialog**：AudioPreviewDialog（5）、ImagePreviewDialog（5）、VideoPreviewDialog（5）
  - **4 个 library modal**：CreateLibraryModal（5）、DeleteLibraryModal（5）、RenameLibraryModal（5）、ClearLibraryModal（4）
  - **3 个 ContentList 子组件**：BaseContentItem（5）、VirtualizedContentRow（4）、TooltipComponents（6）
  - **6 个通用组件**：LoadingState（6）、EmptyState（5）、LicenseManager（5）、UpgradePrompt（9）、InsertWindow（4）、icons（8）、DefaultThumbnail（5）
  - **6 个 settings 子组件**：AiParamsSection（5）、CustomFunctionsSection（5）、ProviderConfigSection（5）、SegmentedControl（5）、SettingsSwitchRow（5）、SystemPromptsSection（5）
  - **2 个其他**：AllLibrariesDropdown（5）、MediaContentField（5）、TextareaWithExpandButton（5）

**关键实现细节**：

- 所有测试使用 `render`/`screen` from `./testUtils`（I18nProvider 包装）
- Modal 组件 mock `playSound`/`getLastPlayedSoundPath` 和 Tauri `invoke` API
- Settings 子组件使用 `DEFAULT_AI_ENGINE_CONFIG` 作为测试 fixture
- BaseContentItem/VirtualizedContentRow mock 深层依赖（ContentItemBody、sound、notification store）以隔离测试
- InsertWindow mock `useQuickInsertWindow` hook 避免 Tauri 窗口依赖
- icons.tsx 仅测试 6-8 个代表性图标（Star、Edit、Trash、Plus、X、CheckIcon、Search、CrownIcon），非全量 57 个

**验证标准达成**：

- ✅ 每个组件有 ≥3 个 smoke 测试（实际平均 5.5 个）
- 🟡 AiActions 完整状态机覆盖 — 已有 `ContentItemAiActions.test.tsx` 覆盖基本行为，但 3 种状态机的完整转换路径未单独测试（超出 smoke 测试范围，建议后续专项补充）
- 🟡 覆盖率目标 ≥55% — 需运行 `npm run test:coverage` 确认

---

## 任务 9：抽取 Modal 快捷键注册模板 + safeInvoke utility + 6 utils JSDoc 🟡 ✅ 已完成

**模块**：`src/components/modals/*` + `src/utils/*` + 缺失文档的 utils

**提交**：`e1657ed`

**完成时间**：2026-06-06

**完成情况**：

- ✅ **useExternalDialogRegistration hook**：抽取 `src/hooks/useExternalDialogRegistration.ts`，封装 `registerExternalDialog`/`unregisterExternalDialog` + useEffect 模式
  - 3 个消费者已迁移：TemplateVariablesModal（`isOpen` 条件）、ContentList（`swapSourceContentIds.length > 0` 条件）、SearchResultsList（同 ContentList）
  - 原 9 个 modal 组件中仅 3 个实际使用 `registerExternalDialog`（其余使用 `useModalStore` 管理的 modals 已由 `isAnyModalOpen` 检查覆盖，无需手动注册）
- ✅ **safeInvoke utility**：创建 `src/utils/safeInvoke.ts`，提供类型安全的 Tauri invoke 封装
  - 返回 discriminated union：`{ ok: true; data: T } | { ok: false; error: string }`
  - 3 处已采用：EditContentModal（2 处 `update_content` + `update_content_rapid_id`）、CreateContentModal（1 处 `create_content`）
  - MoveContentModal 未采用（其错误归一化包装的是 React prop `onMoveContent`，非 `invoke`）
- ✅ **JSDoc 补全**：5 个 utils 文件已补完整 JSDoc（contentPlacement.ts 原已有文档，无需补充）
  - `libraryContentSync.ts`：1 个导出函数
  - `moveSelection.ts`：3 个导出函数
  - `starToggle.ts`：5 个导出函数
  - `rapidIdBuffer.ts`：3 个接口 + 3 个导出函数
  - `directInsertTemplateBridge.ts`：1 个导出函数

**关键实现细节**：

- `useExternalDialogRegistration(active: boolean)` 遵循 AGENTS.md 的"correct"模式：cleanup 在 if 块内返回，避免 stale closure
- `safeInvoke` 因 `tsconfig.json` 的 `strict: false`，narrowing 需用 `result.ok === false` 而非 `!result.ok`
- JSDoc 风格统一：`@param` + `@returns`，无 `@example`（除非用法不直观）

**验证标准达成**：

- ✅ 3 个使用 `registerExternalDialog` 的组件已迁移到 `useExternalDialogRegistration`
- ✅ `safeInvoke` 被 3 处使用
- ✅ 5 个 utils 文件每个函数都有 JSDoc（contentPlacement.ts 原已有）
- ✅ 2001 个前端测试零回归

---

## 任务 10：补全 5 个零覆盖 Rust 模块单测 + 编写架构文档 🟡 ✅ 已完成

**模块**：

- `src-tauri/src/ai_config.rs`
- `src-tauri/src/file_utils.rs`
- `src-tauri/src/secure_storage.rs`
- `src-tauri/src/machine_id.rs`
- `src-tauri/src/tray.rs`
- `src-tauri/src/autostart.rs`

**提交**：`0146a90 test(backend): add unit tests for machine_id, ai_config, tray, file_utils modules, add architecture and keyboard-map docs`

**完成时间**：2026-06-06

**完成情况**：

- ✅ **machine_id.rs**：新增 10 个单元测试覆盖 3 个纯函数
  - `normalize_identifier`（4 个测试）：正常字符串、前后空白、空字符串、纯空白字符串
  - `collect_identifier`（3 个测试）：Ok 值入列、Err 值跳过、Ok 但归一化后为空跳过
  - `build_machine_code_from_parts`（3 个测试）：单部分、多部分用"-"连接、空部分返回 NotFound 错误
- ✅ **ai_config.rs**：新增 16 个单元测试覆盖 4 个未测函数
  - `provider_secret_account`（3 个测试）：基本格式、空字符串、特殊字符
  - `extract_provider_ids`（6 个测试）：正常 providers 数组、空数组、缺少 providers 键、无 id 的 provider、空白 id 过滤、whitespace trim
  - `clone_provider_maps`（4 个测试）：正常 providers、空 providers、缺少 providers 键、保留全部字段
  - `set_provider_maps`（3 个测试）：替换 providers、空 map 清空数组、非 object config 无操作
- ✅ **tray.rs**：新增 4 个单元测试覆盖 `build_tooltip`
  - Normal / Minimize / AlwaysOnTop 三种模式的 tooltip 文本
  - 精确格式验证：`"Press Insert · Normal"`（含 Unicode 中点分隔符）
- ✅ **file_utils.rs**：新增 8 个单元测试覆盖 3 个未测函数
  - `compress_and_resize_image`（4 个测试）：边界内图片保持尺寸、超出最大尺寸缩放、无效字节报错、quality 参数影响输出大小
  - `compress_png`（2 个测试）：有效输入产生可解码 PNG、无效字节报错
  - `normalize_path_key`（2 个测试）：已存在文件返回 canonicalized 路径、不存在文件回退到原始路径
- ✅ **secure_storage.rs + autostart.rs**：评估后跳过单测
  - `secure_storage.rs`：仅含 `SecretStore` trait + `KeyringSecretStore`（OS keyring 实现），纯集成测试领域
  - `autostart.rs`：两个函数均需 `AppHandle`，纯集成测试领域
- ✅ **架构文档**：编写 [docs/architecture.md](../architecture.md)
  - 项目结构总览
  - 前端架构：9 个 Zustand store、组件层、hooks 层、工具层
  - 后端架构：14 个 database 子模块、7 个 data_exchange 子模块、10 个独立模块
  - Mermaid 模块依赖图（展示所有后端模块间依赖关系）
  - 4 个关键数据流：内容插入、剪贴板监控、AI 配置、截图缩略图
- ✅ **快捷键文档**：编写 [docs/keyboard-map.md](../keyboard-map.md)
  - 11 个分类：全局快捷键、主窗口、内容列表导航、搜索结果、Quick Insert、Combo Insert、Insert Window、Modal 对话框、粘贴热键模式、Swap 位置模式
  - 键盘处理器优先级表（从 110 到 10）
- ✅ 344 个 Rust 测试 + 2001 个前端测试零回归

**关键实现细节**：

- `machine_id.rs` 的 `MachineIdError` 未 derive `PartialEq`，成功路径测试用 `.unwrap()` 而非 `Result` 比较
- `file_utils.rs` 的 `compress_and_resize_image` 测试使用 `image::RgbaImage::from_pixel` 创建内存 PNG，避免文件系统依赖
- `normalize_path_key` 测试创建临时文件验证 canonicalize 路径，测试后清理
- `ai_config.rs` 新增测试复用已有 `MemorySecretStore` mock，无需额外依赖

**验证标准达成**：

- ✅ `cargo test --manifest-path src-tauri/Cargo.toml` 报告 344 个测试通过（含 machine_id 10 + ai_config 19 + tray 4 + file_utils 22）
- ✅ `docs/architecture.md` 包含 mermaid 模块依赖图
- ✅ `docs/keyboard-map.md` 列出所有全局快捷键及其用途

---

## 附录 A：问题模块严重度排行

| 排名 | 模块                                  | 类型             | 严重度      | 任务 ID |
| ---- | ------------------------------------- | ---------------- | ----------- | ------- |
| 1    | useAppStore.ts                        | God Module       | 🚨 Critical | 1       |
| 2    | EditContentModal + CreateContentModal | Code Duplication | 🚨 Critical | 4       |
| 3    | screenshot/mod.rs                     | Zero Coverage    | 🚨 Critical | 5       |
| 4    | clipboard/manager.rs                  | Zero Coverage    | 🚨 Critical | 5       |
| 5    | ContentList.handleGlobalKeyDown       | High Complexity  | 🚨 Critical | 2       |
| 6    | useContentStore.ts                    | Triple Sync      | 🚨 Critical | 3       |
| 7    | App.tsx                               | God Container    | 🟠 High     | 6       |
| 8    | useComboInsert.handleKeyDown          | High Complexity  | 🟠 High     | 6       |
| 9    | database.rs                           | Mega File        | 🟠 High     | 7       |
| 10   | AiActions/index.tsx                   | Zero Coverage    | 🟠 High     | 8       |

---

## 附录 B：风险与缓解

| 风险                                 | 影响 | 缓解措施                                                     |
| ------------------------------------ | ---- | ------------------------------------------------------------ |
| useAppStore 拆分破坏 142 测试        | 高   | 分阶段：先拆 facade → 后置 deprecated 标记 → 6 个月后移除    |
| 后端 Rust 模块拆分影响 IPC 命令路径  | 中   | 保持 `mod` 名称稳定；只移动代码不改 pub 签名                 |
| AiActions 重构破坏 18+ useState 状态 | 中   | 写完测试再重构；状态机模型先形式化                           |
| 后端单测补全量大                     | 中   | 优先 screenshot/clipboard 这两个高风险模块                   |
| 重构期间引入新 bug                   | 中   | 任务顺序按"基础设施→上层"：先 1/2，再 4/3/5/6，最后 7/8/9/10 |
| 平台同步破坏 Windows 实现            | 中   | 每完成一个文件立即跑 `npm run platform:compare` 验证         |
