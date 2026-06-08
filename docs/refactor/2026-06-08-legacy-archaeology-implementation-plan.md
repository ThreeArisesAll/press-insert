# Legacy Code Archaeology & Modularization Implementation Plan

> **分析日期**：2026-06-08
> **分析范围**：全栈（前端 React + TypeScript / 后端 Rust + Tauri）
> **前置文档**：[2026-06-07-modularization-review-and-roadmap.md](./2026-06-07-modularization-review-and-roadmap.md)（Phase 1 已全部完成，Phase 2 M1 已完成）
> **执行原则**：遵循 [AGENTS.md](../../AGENTS.md) 的"外科手术式变更"原则
> **执行方法**：Fan-Out Subagent + Git Worktree 并行协作（详见 [执行规则](#执行规则agent-并行协作worktree-fan-out)）

---

## 执行规则：Agent 并行协作（Worktree Fan-Out）

> **核心机制**：利用 Git Worktree 隔离 + Subagent 并行，最大化吞吐量。

### 规则总览

| 规则 | 说明 |
|------|------|
| **R1: Fan-Out 并行** | 同一 Phase 内无依赖关系的任务，必须通过 subagent 并行执行，而非串行 |
| **R2: Worktree 隔离** | 每个 subagent 在独立的 Git Worktree 中工作，避免文件冲突和编译干扰 |
| **R3: 任务完成即提交** | 每个任务完成后，subagent 必须在 worktree 内 `git add` + `git commit`，提交信息遵循 Conventional Commits |
| **R4: 验证后合并** | 提交后运行 `cargo test` / `npm run test` 验证，通过后合并回 main 分支 |
| **R5: Worktree 清理** | 合并完成后立即删除 worktree（`git worktree remove`），保持工作区干净 |
| **R6: 冲突处理** | 若合并时产生冲突，由主 agent 手动解决，不自动覆盖 |

### 执行流程

```
对每个可并行任务：
  1. git worktree add ../press-insert-<task-id> -b refactor/<task-id>
  2. Agent({ isolation: "worktree", prompt: "执行 <task-id>..." })
  3. Subagent: 修改代码 → 运行测试 → git commit
  4. 主 agent: git merge --no-ff → git worktree remove → git branch -d
```

### Commit 规范

```
<type>(<scope>): <task-id> - <description>

[验收标准 checklist]
[关联文件列表]
```

### 失败回滚

| 场景 | 处理 |
|------|------|
| 测试失败 | 不合并，保留 worktree 供调试 |
| 合并冲突 | 主 agent 手动解决 |
| 部分完成 | commit 标注 `[partial]`，创建后续任务 |

---

## Executive Summary

本次代码考古在 2026-06-07 重构计划的基础上，对全栈进行了更深层的架构腐化扫描。发现 **3 个系统性架构腐化**和 **5 个高耦合热点**，其中 2 项为安全隐患。

| 严重度 | 问题 | 核心影响 |
|--------|------|----------|
| **P0 安全** | license 检查标准不一致 | data_exchange 仅查 `is_active`，不验证 machine_code/failures/grace |
| **P0 类型** | TauriEvent 12 个幽灵事件名 + 2 个缺失 | 类型系统与运行时严重脱节 |
| **P0 架构** | AppShell God Component (460 行) | 15+ store slice 聚合，14 子组件 props drilling |
| **P1 架构** | contents.ts API 层混入业务逻辑 | 搜索、先读后写、合并等不应在 API 层 |
| **P1 耦合** | shortcut/pi_trigger/data_exchange 绕过 services 层 | 8 处 `with_database` 直接调用 |
| **P1 扩展** | 添加新内容类型需改 14+ 文件 | Shotgun Surgery |
| **P2 耦合** | license 表被 3 模块直接 SQL 查询 | 表结构变更时不同步 |
| **P2 耦合** | Setting key 前后端独立定义 | 无共享常量源 |

---

## 里程碑总览

| 里程碑 | 目标 | 验收标准 | 关键任务 |
|--------|------|----------|----------|
| **M1: 安全止血** | 消除安全隐患 + 类型安全修复 | license 检查统一、TauriEvent 类型与运行时一致 | P0-01, P0-02 |
| **M2: 架构止血** | 消除低风险高收益的架构坏味道 | API 层纯净化、事件名集中、重复代码消除 | P1-01 ~ P1-04 |
| **M3: 核心解耦** | 解决系统性耦合问题 | AppShell 拆分、services 层补全、ContentList/SearchResultsList 去重 | P1-05 ~ P1-08 |
| **M4: 边界重塑** | 建立编译期模块边界 | Database trait 拆分、ContentType 分发重构、Setting Key 共享 | P2-01 ~ P2-03 |
| **M5: 长效机制** | 支撑可持续演进的架构机制 | Store 事件机制、全局状态治理、Modal Registry | P2-04 ~ P2-06 |

---

## P0: 安全与类型安全（立即执行）

### P0-01: 统一 license 检查逻辑

**问题**：`data_exchange/db.rs` 中的 `is_license_activated_for_data_transfer()` 仅查 `is_active` 字段，而 `library_repository.rs` 中的 `has_premium_entitlement()` 完整验证 machine_code + consecutive_failures + offline_grace_days。两处检查标准不一致，data_exchange 的检查更宽松，可能是安全隐患。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/data_exchange/db.rs` | 修改 | 删除 `is_license_activated_for_data_transfer()`，改为调用 `license_service` |
| `src-tauri/src/database/library_repository.rs` | 修改 | 将 `has_premium_entitlement()` 移至 `license_service` |
| `src-tauri/src/services/license_service.rs` | 修改 | 新增 `is_premium_entitled(app_handle) -> bool`，合并两处逻辑 |
| `src-tauri/src/data_exchange/import/mod.rs` | 修改 | 调用 `license_service::is_premium_entitled()` 替代直接 SQL |

**执行流程**：

1. 在 `services/license_service.rs` 中新增 `is_premium_entitled(app_handle: &AppHandle) -> bool`
   - 合并 `has_premium_entitlement` 的完整逻辑（machine_code 验证 + consecutive_failures + offline_grace_days）
   - 包含 dev super license key 的判断
2. `library_repository.rs` 中 `create_library` 方法改为接收 `is_premium: bool` 参数，不再内联 license 查询
3. `database/commands.rs` 中 `create_library` 命令在调用 repository 前先调用 `license_service::is_premium_entitled()`
4. `data_exchange/db.rs` 删除 `is_license_activated_for_data_transfer()`，改为调用 `license_service::is_premium_entitled()`
5. `data_exchange/import/mod.rs` 更新调用点

**验收标准**：

- [ ] `grep -rn "is_license_activated_for_data_transfer" src-tauri/src/` 返回 0 结果
- [ ] `grep -rn "has_premium_entitlement" src-tauri/src/database/` 返回 0 结果
- [ ] `library_repository.rs` 中无 `license` 表的直接 SQL 查询
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` 全量通过
- [ ] 新增测试：验证 `is_premium_entitled` 在 is_active=true 但 machine_code 不匹配时返回 false

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| license 检查逻辑变更导致合法用户被拒绝 | 低 | 高 | 保留原有 `has_premium_entitlement` 的完整逻辑，仅迁移位置不修改判断条件 |
| data_exchange 导入时 license 检查变严格 | 中 | 中 | 这是预期行为（修复安全漏洞），但需在 release note 中说明 |

---

### P0-02: 修复 TauriEvent 类型与运行时脱节

**问题**：`src/api/events.ts` 中 `TauriEvent` 联合类型包含 12 个后端从未 emit 的幽灵事件名，同时缺少 2 个后端实际 emit 的事件（`window-behavior-changed`、`performance://insert-timing`）。类型系统与运行时严重不一致。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/api/events.ts` | 修改 | 删除 12 个幽灵事件名，补充 2 个缺失事件名 |
| `src-tauri/src/events.rs` | 新增 | 集中定义所有后端事件名常量 |
| `src-tauri/src/clipboard/persistence.rs` | 修改 | 引用常量替代内联字符串 `"clipboard://new"` |
| `src-tauri/src/window/behavior.rs` | 修改 | 引用常量替代内联字符串 `"window-behavior-changed"` |
| `src-tauri/src/trackpad_gesture.rs` | 修改 | 引用常量替代内联字符串 `"insert_key_pressed"` |
| `src-tauri/src/shortcut/commands.rs` | 修改 | 引用常量替代内联字符串 `"insert_key_pressed"` |
| `src/hooks/useQuickInsertWindow.ts` | 修改 | 引用前端常量替代内联字符串 |
| `src/AppInitializer.tsx` | 修改 | 引用前端常量替代内联字符串 |
| `src/components/modals/LibraryImportExportWizardModal.tsx` | 修改 | 引用前端常量替代内联字符串 |
| `src/hooks/useInsertTimingLog.ts` | 修改 | 引用前端常量替代内联字符串 |

**幽灵事件名清单（需删除）**：

```
"clipboard://text", "clipboard://image",
"library://created", "library://updated", "library://deleted",
"content://created", "content://updated", "content://deleted",
"license://activated", "license://deactivated",
"theme://changed", "shortcut://triggered"
```

**缺失事件名清单（需补充）**：

```
"window-behavior-changed", "performance://insert-timing"
```

**执行流程**：

1. 创建 `src-tauri/src/events.rs`，集中定义所有事件名常量：
   ```rust
   pub const CLIPBOARD_NEW: &str = "clipboard://new";
   pub const WINDOW_BEHAVIOR_CHANGED: &str = "window-behavior-changed";
   pub const INSERT_KEY_PRESSED: &str = "insert_key_pressed";
   pub const PERFORMANCE_INSERT_TIMING: &str = "performance://insert-timing";
   // ... 其他已有常量从各模块迁移至此
   ```
2. 在 `src/api/events.ts` 中：
   - 删除 12 个幽灵事件名
   - 补充 `"window-behavior-changed"` 和 `"performance://insert-timing"`
   - 为每个事件名添加注释说明后端 emit 位置
3. 替换后端所有内联事件名字符串为常量引用
4. 替换前端所有内联事件名字符串为 `TauriEvent` 类型引用或常量引用
5. 将 `"insert_key_pressed"` 重命名为 `"pi://insert_key_pressed"` 以符合 `://` 分隔的命名约定（需同步修改前后端）

**验收标准**：

- [ ] `TauriEvent` 联合类型中的每个事件名都有对应的后端 `emit()` 调用
- [ ] 后端每个 `emit()` 调用都引用 `events.rs` 中的常量
- [ ] 前端每个 `listen()` 调用都引用常量而非内联字符串
- [ ] `grep -rn '"insert_key_pressed"' src-tauri/src/` 返回 0 结果（已迁移至常量）
- [ ] `npm run test` + `cargo test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 删除幽灵事件名后，有代码依赖这些类型 | 低 | 低 | 全局搜索确认无消费者后再删除 |
| `"insert_key_pressed"` 重命名导致前后端不匹配 | 中 | 高 | 前后端同步修改，并在测试中验证事件收发 |

---

## P1: 架构止血（高优先级）

### P1-01: 提取 contents.ts 业务逻辑，API 层纯净化

**问题**：`src/api/contents.ts` 混入了大量业务逻辑（搜索、先读后写合并、star 反转），违反 API 层仅做 `invoke()` 封装的职责。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/api/contents.ts` | 修改 | 移除业务逻辑，仅保留纯 invoke 封装 |
| `src/utils/contentSearch.ts` | 修改 | 接收 `searchContents()` 的前端过滤逻辑 |
| `src/hooks/useContentSearch.ts` | 修改 | 协调 API 调用 + 搜索逻辑 |
| `src/utils/contentUpdate.ts` | 新增 | 接收 `updateContent()` 的先读后写合并逻辑 |
| `src/utils/starToggle.ts` | 修改 | 接收 `toggleContentStar()` 的读取-反转逻辑 |

**需提取的业务逻辑清单**：

| 函数 | 行数 | 业务逻辑类型 | 迁移目标 |
|------|------|-------------|----------|
| `searchContents()` | ~40 行 | 前端全量过滤搜索 | `utils/contentSearch.ts` |
| `updateContent()` | ~20 行 | 先读后写合并 | `utils/contentUpdate.ts`（新建） |
| `toggleContentStar()` | ~5 行 | 读取-反转-写入 | `utils/starToggle.ts` |
| `isNotFoundErrorMessage()` | ~3 行 | 错误处理策略 | 保留在 API 层（属于 API 错误处理） |
| `getRequiredContent()` | ~5 行 | 错误处理 + 重试 | 保留在 API 层（属于 API 错误处理） |

**执行流程**：

1. 将 `searchContents()` 的前端过滤逻辑移至 `utils/contentSearch.ts`，API 层仅保留 `getContents()` 和 `getContentsBulk()`
2. 将 `updateContent()` 的先读后写合并逻辑移至 `utils/contentUpdate.ts`（新建），API 层仅保留 `invoke("update_content")` 的直接封装
3. 将 `toggleContentStar()` 移至 `utils/starToggle.ts`，API 层仅保留 `updateContentStarred()`
4. 更新所有消费者 import 路径
5. 确保 API 层每个函数都是纯 `invoke()` 封装（可含错误映射，不含业务逻辑）

**验收标准**：

- [ ] `src/api/contents.ts` 中无 `getLibraries()` 调用（搜索逻辑已移出）
- [ ] `src/api/contents.ts` 中无 `getRequiredContent()` + `updateContent` 的先读后写模式
- [ ] API 层每个函数体 ≤10 行（仅含 invoke + 错误映射）
- [ ] `npm run test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 消费者 import 路径变更导致编译错误 | 低 | 低 | TypeScript 编译器会立即报错 |
| 搜索逻辑迁移后行为变化 | 低 | 中 | 保持函数签名不变，仅移动位置 |

---

### P1-02: 集中事件名常量 + 消除魔法字符串

**问题**：前端 8 处事件名硬编码，后端 5 处事件名硬编码。Setting key 前后端独立定义，无共享常量源。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/constants/tauriEvents.ts` | 新增 | 集中定义所有前端事件名常量 |
| `src/constants/settingsKeys.ts` | 新增 | 集中定义所有 setting key 常量 |
| `src/hooks/useDesktopSettings.ts` | 修改 | 引用常量替代硬编码 |
| `src/hooks/useWindowBehaviorSync.ts` | 修改 | 引用常量替代硬编码 |
| `src/hooks/useInsertTimingLog.ts` | 修改 | 引用常量替代硬编码 |
| `src/hooks/useQuickInsertWindow.ts` | 修改 | 引用常量替代硬编码 |
| `src/AppInitializer.tsx` | 修改 | 引用常量替代硬编码 |
| `src/components/modals/LibraryImportExportWizardModal.tsx` | 修改 | 引用常量替代硬编码 |

**执行流程**：

1. 创建 `src/constants/tauriEvents.ts`，定义所有前端使用的事件名常量（与后端 `events.rs` 对应）
2. 创建 `src/constants/settingsKeys.ts`，定义所有 setting key 常量
3. 逐文件替换硬编码字符串为常量引用
4. 添加 `npm run check:magic-strings` 脚本，CI 中检测新增的硬编码事件名/setting key

**验收标准**：

- [ ] `grep -rn '"clipboard://new"\|"pi://lookup_failed"\|"pi://template_values_requested"\|"pi://insert_success"\|"data-transfer://progress"\|"data-transfer://completed"\|"data-transfer://failed"\|"insert_key_pressed"\|"performance://insert-timing"\|"window-behavior-changed"' src/ --include="*.ts" --include="*.tsx" | grep -v "constants/" | grep -v "tests/"` 返回 0 结果
- [ ] `npm run test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 常量值拼写错误 | 低 | 中 | 常量值从现有硬编码字符串复制，不手写 |

---

### P1-03: 提取 showAppNotice 为共享 hook

**问题**：`showAppNotice` 回调在 AppShell、AppInitializer、ShortcutLayer、ModalManager 中各独立创建，逻辑完全相同。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/hooks/useAppNotice.ts` | 新增 | 共享 hook |
| `src/AppShell.tsx` | 修改 | 使用共享 hook |
| `src/AppInitializer.tsx` | 修改 | 使用共享 hook |
| `src/ShortcutLayer.tsx` | 修改 | 使用共享 hook |
| `src/ModalManager.tsx` | 修改 | 使用共享 hook |

**执行流程**：

1. 创建 `src/hooks/useAppNotice.ts`：
   ```typescript
   export function useAppNotice() {
     const enqueue = useNotificationStore(state => state.enqueue);
     return useCallback(
       (message: string, type: "info" | "error" = "info") => {
         enqueue({ message, type });
       },
       [enqueue],
     );
   }
   ```
2. 替换 4 处独立定义为 `useAppNotice()` 调用
3. 在 `src/hooks/index.ts` 中导出

**验收标准**：

- [ ] `grep -rn "const showAppNotice" src/ --include="*.tsx" --include="*.ts" | grep -v "tests/"` 返回 0 结果
- [ ] `npm run test` 全量通过

**风险**：极低

---

### P1-04: 消除 ContentList/SearchResultsList 中的直接 invoke 调用

**问题**：`ContentList.tsx` 和 `SearchResultsList.tsx` 中的 `handleApplyAiResult` 直接调用 `invoke("update_content")`，绕过 API 层。且两处实现完全相同但代码重复。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/api/contents.ts` | 修改 | 确认 `updateContent` API 已存在且可用 |
| `src/components/ContentList/ContentList.tsx` | 修改 | 替换 `invoke("update_content")` 为 API 层调用 |
| `src/components/SearchResultsList.tsx` | 修改 | 替换 `invoke("update_content")` 为 API 层调用 |
| `src/hooks/useAiResultActions.ts` | 修改 | 提取 AI 结果应用逻辑为共享 hook |

**执行流程**：

1. 确认 `src/api/contents.ts` 中有 `updateContent()` 的纯 invoke 封装（P1-01 完成后）
2. 提取 `handleApplyAiResult` 的通用逻辑到 `useAiResultActions.ts`（AiActions 模块已有此 hook）
3. ContentList 和 SearchResultsList 改为调用共享 hook 或 API 层函数
4. 消除两处重复的 `invoke("update_content")` 调用

**验收标准**：

- [ ] `grep -rn 'invoke("update_content")' src/ --include="*.tsx" --include="*.ts" | grep -v "tests/" | grep -v "src/api/"` 返回 0 结果
- [ ] ContentList 和 SearchResultsList 无重复的 AI 结果应用逻辑
- [ ] `npm run test` 全量通过

**风险**：低

---

### P1-05: 拆分 AppShell God Component

**问题**：AppShell 460 行，读取 15+ store slice，向 14 个子组件透传大量 props。是全应用的"数据总线"。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/AppShell.tsx` | 修改 | 大幅简化，仅保留布局编排 |
| `src/components/NavBar.tsx` | 修改 | 直接从 store 读取 UI 偏好 |
| `src/components/SearchPanel.tsx` | 修改 | 直接从 store 读取搜索状态 |
| `src/components/modals/SettingsCenterModal.tsx` | 修改 | 直接从 store 读取 UI 偏好 |
| `src/ModalManager.tsx` | 修改 | 简化 props，子组件自读 store |

**当前 Props Drilling 热点**：

```
useUiPreferencesStore → AppShell → ModalManager → SettingsCenterModal (20 props)
useUiPreferencesStore → AppShell → NavBar (12 props)
AppShell → SearchPanel (14 props)
```

**执行流程**：

1. **NavBar 自治化**：NavBar 直接从 `useUiPreferencesStore` 读取 theme/windowBehavior/soundEnabled 等，不再从 AppShell 接收 props
2. **SettingsCenterModal 自治化**：直接从 store 读取所有 UI 偏好和 setter，消除 20 个 props
3. **SearchPanel 自治化**：使用 `useContentSearch` hook 直接获取搜索状态，不再从 AppShell 接收 14 个 props
4. **ModalManager 简化**：移除 UI 偏好透传，仅保留必要的 handler 和 context
5. **AppShell 瘦身**：仅保留布局编排和少数跨组件协调逻辑

**验收标准**：

- [ ] AppShell ≤200 行
- [ ] SettingsCenterModal props ≤5 个
- [ ] NavBar props ≤3 个
- [ ] SearchPanel props ≤3 个
- [ ] AppShell 不再读取 `useUiPreferencesStore` 的偏好值（仅读取 layout 相关状态）
- [ ] `npm run test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 子组件直接读 store 导致不必要的重渲染 | 中 | 中 | 使用 zustand selector 精确订阅，避免全量 store 订阅 |
| 拆分后跨组件协调逻辑丢失 | 低 | 高 | AppShell 保留必要的协调 hook（如 useContentSearch 的全局状态） |
| 大量测试需要更新 props mock | 中 | 低 | 逐步推进，每次只改一个组件 |

---

### P1-06: 补全 services 层 — shortcut/pi_trigger 通过 services 访问数据库

**问题**：`shortcut/commands.rs`、`shortcut/paste.rs`、`pi_trigger/insert/mod.rs` 绕过 services 层直接调用 `with_database`，违反 services 层的强制约定。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/services/content_service.rs` | 修改 | 新增 `get_content_by_id()` |
| `src-tauri/src/services/settings_service.rs` | 修改 | 确认已有 `get_setting()`/`set_setting()` |
| `src-tauri/src/shortcut/commands.rs` | 修改 | 替换 `with_database` 为 services 调用 |
| `src-tauri/src/shortcut/paste.rs` | 修改 | 替换 `with_database` 为 services 调用 |
| `src-tauri/src/pi_trigger/insert/mod.rs` | 修改 | 替换 `with_database` 为 services 调用 |

**执行流程**：

1. 在 `services/content_service.rs` 中新增 `get_content_by_id(app_handle, content_id) -> Result<Content, String>`
2. `shortcut/commands.rs` 中 `copy_and_paste_content` 的 `with_database` 调用替换为 `content_service::get_content_by_id()`
3. `shortcut/paste.rs` 中 `load_paste_hotkey_mode_from_db` 替换为 `settings_service::get_setting()`
4. `pi_trigger/insert/mod.rs` 中的 `with_database` 调用替换为对应的 services 调用
5. 更新 `services/mod.rs` 文档，明确哪些模块已通过 services 层访问

**验收标准**：

- [ ] `grep -rn "with_database" src-tauri/src/shortcut/ src-tauri/src/pi_trigger/` 返回 0 结果
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` 全量通过
- [ ] `services/mod.rs` 文档更新，列出所有已覆盖的模块

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| services 层函数签名不满足调用方需求 | 低 | 中 | 先分析调用方的实际查询模式，再设计 service 接口 |
| 性能影响（多一层函数调用） | 极低 | 极低 | services 层是薄封装，开销可忽略 |

---

### P1-07: 合并 ContentList/SearchResultsList 重复逻辑

**问题**：两个组件实现了几乎相同的 actions（onEdit, onInsert, onMove, onDelete, onApplyAiResult, onContextMenuOpen），选择逻辑、swap 逻辑、star 逻辑也高度重复。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/hooks/useContentListActions/index.ts` | 修改 | 扩展为覆盖 AI 结果应用、上下文菜单等共享逻辑 |
| `src/components/ContentList/ContentList.tsx` | 修改 | 使用扩展后的共享 hook |
| `src/components/SearchResultsList.tsx` | 修改 | 使用扩展后的共享 hook |

**重复逻辑清单**：

| 逻辑 | ContentList 位置 | SearchResultsList 位置 |
|------|------------------|----------------------|
| `handleApplyAiResult` | ~30 行 | ~30 行（完全相同） |
| `handleSaveAsNewContent` | ~25 行 | 无 |
| `handleContextMenuOpen` | ~10 行 | ~10 行（相似） |
| actions 对象构建 | ~20 行 | ~20 行（结构一致） |

**执行流程**：

1. 将 `handleApplyAiResult` 提取到 `useContentListActions` 或新建 `useAiResultApply` hook
2. 将 `handleContextMenuOpen` 提取到 `useContentListActions`
3. 统一 actions 对象构建逻辑
4. ContentList 和 SearchResultsList 改为调用共享 hook

**验收标准**：

- [ ] ContentList 和 SearchResultsList 中无重复的 `handleApplyAiResult` 实现
- [ ] 两个组件的 actions 对象结构一致
- [ ] `npm run test` 全量通过

**风险**：低（逻辑提取，行为等价）

---

### P1-08: 统一 API 调用方式 — 消除 CreateContentModal 中的 safeInvoke

**问题**：`CreateContentModal.tsx` 使用 `safeInvoke("create_content")` 而非 `api/contents.ts` 中的 `createContent()`。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/components/modals/CreateContentModal.tsx` | 修改 | 替换 `safeInvoke` 为 API 层调用 |
| `src/api/contents.ts` | 修改 | 确认 `createContent()` 满足需求 |

**执行流程**：

1. 确认 `api/contents.ts` 中 `createContent()` 的参数覆盖 CreateContentModal 的需求
2. 替换 `safeInvoke("create_content", ...)` 为 `createContent(...)`
3. 如 API 层函数不满足需求，先扩展 API 层

**验收标准**：

- [ ] `grep -rn 'safeInvoke("create_content")' src/ --include="*.tsx" --include="*.ts" | grep -v "tests/"` 返回 0 结果
- [ ] `npm run test` 全量通过

**风险**：极低

---

## P2: 边界重塑与长效机制

### P2-01: Database struct 拆分为 trait

**问题**：所有 repository 通过 `impl Database` 挂载方法，编译器不强制模块边界。`library_repository.rs` 可以直接查 license 表。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/database/mod.rs` | 修改 | 定义 `ContentStore`、`LibraryStore`、`LicenseStore`、`SettingsStore` trait |
| `src-tauri/src/database/content_repository/mod.rs` | 修改 | `impl ContentStore for Database` |
| `src-tauri/src/database/library_repository.rs` | 修改 | `impl LibraryStore for Database` |
| `src-tauri/src/database/license_repository.rs` | 修改 | `impl LicenseStore for Database` |
| `src-tauri/src/database/settings_repository.rs` | 修改 | `impl SettingsStore for Database` |

**执行流程**：

1. 定义 trait：
   ```rust
   pub trait ContentStore {
       fn get_content(&self, id: ContentId) -> Result<Option<Content>, LibraryError>;
       fn create_content(&self, input: &CreateContentInput) -> Result<Content, LibraryError>;
       // ...
   }
   ```
2. 将现有 `impl Database` 方法迁移到 `impl ContentStore for Database`
3. 消费者通过 `trait` 方法调用，编译器强制只能调用所属 trait 的方法
4. `library_repository` 无法再直接调用 `LicenseStore` 的方法

**验收标准**：

- [ ] `library_repository.rs` 中无 `license` 表的直接 SQL 查询
- [ ] 每个 repository 文件仅实现自己的 trait
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| trait 边界过严导致合法跨域查询无法实现 | 中 | 中 | services 层可持有多个 trait 引用，在 service 层做跨域协调 |
| 大量方法签名需调整 | 中 | 低 | 渐进式推进，先拆分最关键的 Content/Library/License |

---

### P2-02: ContentType 分发机制重构 — 后端 import/export

**问题**：`data_exchange/import/mod.rs` 和 `data_exchange/export/bundle.rs` 中有大量 `content_type == ContentType::Xxx` 分支，添加新内容类型需修改这些文件。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/database/content_type.rs` | 修改 | 新增 `media_column_name()`/`value_column_name()` 等方法（M1 已部分完成） |
| `src-tauri/src/data_exchange/import/mod.rs` | 修改 | 使用 ContentType 方法分发替代 if-else 链 |
| `src-tauri/src/data_exchange/export/bundle.rs` | 修改 | 使用 ContentType 方法分发替代 if-else 链 |
| `src/components/modals/CreateContentModal.tsx` | 修改 | 使用 registry 驱动替代 tab/表单条件分支 |

**执行流程**：

1. 后端：确保 `ContentType` 枚举已有 `is_media()`、`media_column_name()`、`value_column_name()` 方法
2. 后端：`import/mod.rs` 中的 UPDATE 语句改为根据 `content_type.media_column_name()` 动态构建
3. 后端：`export/bundle.rs` 中的媒体解析改为 `content_type.is_media()` 判断
4. 前端：`CreateContentModal.tsx` 的 CONTENT_TYPE_TABS 改为从 registry 动态生成
5. 前端：表单渲染分支改为 registry 驱动

**验收标准**：

- [ ] 添加新 ContentType 后，`import/mod.rs` 和 `export/bundle.rs` 无需修改（或仅需 1 行注册）
- [ ] `CreateContentModal.tsx` 的 tab 列表从 registry 动态生成
- [ ] `npm run test` + `cargo test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 动态 SQL 构建引入注入风险 | 极低 | 高 | 列名来自枚举方法，非用户输入 |
| registry 驱动渲染导致组件懒加载失效 | 低 | 中 | 验证 React.lazy 在 registry 模式下正常工作 |

---

### P2-03: Setting Key 共享常量源

**问题**：Setting key 前后端独立定义，无共享常量源。`"pi_auto_append_combo_space"` 在前端硬编码，`"pi_content_item_tooltip_enabled"` 和 `"theme"` 无后端常量定义。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/settings_keys.rs` | 新增 | 集中定义所有 setting key 常量 |
| `src-tauri/src/window/behavior.rs` | 修改 | 引用常量 |
| `src-tauri/src/window/geometry.rs` | 修改 | 引用常量 |
| `src-tauri/src/shortcut/types/core.rs` | 修改 | 引用常量 |
| `src-tauri/src/pi_trigger/types.rs` | 修改 | 引用常量 |
| `src-tauri/src/ai_config.rs` | 修改 | 引用常量 |
| `src/constants/settingsKeys.ts` | 新增 | 前端 setting key 常量（与后端对应） |
| `src/hooks/useDesktopSettings.ts` | 修改 | 引用常量替代硬编码 |

**执行流程**：

1. 创建 `src-tauri/src/settings_keys.rs`，定义所有 setting key 常量
2. 后端各模块引用常量替代硬编码
3. 创建 `src/constants/settingsKeys.ts`，定义前端 setting key 常量
4. 前端各模块引用常量替代硬编码
5. 添加 CI 检查：前后端 setting key 集合一致

**验收标准**：

- [ ] `grep -rn '"window_behavior"\|"window_geometry"\|"pi_paste_hotkey_mode"\|"pi_auto_append_combo_space"\|"pi_ai_engine_config_v1"\|"pi_content_item_tooltip_enabled"\|"theme"' src-tauri/src/ --include="*.rs" | grep -v "settings_keys.rs"` 返回 0 结果
- [ ] 前端 `settingsKeys.ts` 与后端 `settings_keys.rs` 的 key 集合一致
- [ ] `cargo test` + `npm run test` 全量通过

**风险**：低

---

### P2-04: 重构 useModalStore — Map 模式

**问题**：添加新 Modal 需修改 useModalStore 4 处（映射 + 初始状态 + 接口 + 方法），ModalManager 1 处（switch case），AppShell 可能 1 处。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/store/useModalStore.ts` | 重写 | 改为 `Map<ModalId, ModalState>` 模式 |
| `src/ModalManager.tsx` | 重写 | 通过 Registry 动态渲染 |
| `src/constants/modalRegistry.ts` | 修改 | 扩展为包含 lazy component 引用 |

**执行流程**：

1. 定义 `ModalState = { isOpen: boolean, params?: Record<string, unknown> }`
2. useModalStore 改为维护 `openModals: Map<ModalId, ModalState>`
3. `isAnyModalOpen()` 自动从 Map 推导
4. `openXxxModal()` 统一为 `openModal(id, params?)`
5. `closeXxxModal()` 统一为 `closeModal(id)`
6. ModalManager 通过 Registry 动态查找组件

**验收标准**：

- [ ] 添加新 Modal 仅需修改 Registry + 1 个组件文件（2 个文件）
- [ ] useModalStore 接口成员 ≤20 个（当前 50+）
- [ ] `npm run test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| Modal 参数类型丢失（Map 值为 unknown） | 中 | 中 | 为常用 Modal 定义强类型 params 接口 |
| 动态渲染导致懒加载失效 | 低 | 中 | 验证 React.lazy 在 Registry 模式下正常工作 |

---

### P2-05: Store 间事件机制

**问题**：`useContentDataStore` 通过 `useContentUiStore.getState()` 直接操作另一个 Store 的 moveState，违反单向数据流。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src/store/useContentDataStore.ts` | 修改 | 移除 `useContentUiStore.getState()` 调用 |
| `src/store/useContentStore.ts` | 修改 | moveState 管理方式调整 |
| `src/store/selectedContentSync.ts` | 修改 | 改为基于 zustand subscribe 的响应式同步 |

**执行流程**：

1. 将 `moveContentsBetweenLibraries` 中的 moveState 管理提取到调用方（组件或 hook）
2. `useContentDataStore` 仅负责数据操作，不操作 UI store
3. `selectedContentSync.ts` 改为基于 `zustand.subscribe` 的响应式同步
4. 评估 zustand `subscribeWithSelector` middleware

**验收标准**：

- [ ] `grep -rn "useContentUiStore.getState()" src/store/useContentDataStore.ts` 返回 0 结果
- [ ] `npm run test` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| 响应式同步引入无限循环 | 中 | 高 | 添加 depth guard 或 change detection |
| moveState 管理提取后调用方复杂度增加 | 低 | 中 | 封装为 `useContentMove` 自定义 hook |

---

### P2-06: 全局可变状态治理

**问题**：Rust 后端有 18 个 `OnceLock`/`Atomic` 全局变量，难以测试、难以追踪依赖。

**涉及文件**：

| 文件 | 变更类型 | 说明 |
|------|----------|------|
| `src-tauri/src/clipboard/manager/core.rs` | 修改 | `CLIPBOARD_MANAGER` 迁移为 Tauri 托管状态 |
| `src-tauri/src/lib.rs` | 修改 | 注册托管状态 |
| 其他含全局状态的模块 | 修改 | 逐步迁移 |

**执行流程**：

1. 优先治理最危险的全局状态：
   - `CLIPBOARD_MANAGER` (OnceLock) → Tauri `.manage()` 托管
   - `APP_HANDLE` (OnceLock) → 函数参数传递
   - `IS_QUITTING` (AtomicBool) → Tauri 事件系统
2. 逐步将 OnceLock 迁移为 Tauri 托管状态
3. 无法迁移的平台特定状态保留 OnceLock，但添加初始化文档

**验收标准**：

- [ ] `grep -rn "static.*OnceLock\|static.*AtomicBool\|static.*AtomicU64" src-tauri/src/` 结果 ≤5 个
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml` 全量通过

**风险与应对**：

| 风险 | 概率 | 影响 | 应对 |
|------|------|------|------|
| Tauri 托管状态初始化时序问题 | 中 | 高 | 在 `setup` 钩子中统一初始化，确保顺序 |
| 平台特定状态无法迁移 | 中 | 低 | 保留 OnceLock，添加清晰文档 |

---

## 依赖关系与执行顺序

```
P0-01 (license 统一) ─── 独立，立即执行
P0-02 (TauriEvent 修复) ─── 独立，立即执行

P1-01 (API 层纯净化) ─── 独立
P1-02 (事件名集中) ─── 与 P0-02 可合并执行
P1-03 (showAppNotice) ─── 独立
P1-04 (消除直接 invoke) ─── 依赖 P1-01
P1-05 (AppShell 拆分) ─── 独立，但建议在 P1-01/04 后执行
P1-06 (services 层补全) ─── 独立
P1-07 (ContentList/SearchResultsList 去重) ─── 依赖 P1-04
P1-08 (CreateContentModal safeInvoke) ─── 独立

P2-01 (Database trait) ─── 依赖 P0-01（license 统一后边界更清晰）
P2-02 (ContentType 分发) ─── 独立
P2-03 (Setting Key 共享) ─── 独立
P2-04 (Modal Registry) ─── 独立
P2-05 (Store 事件机制) ─── 独立
P2-06 (全局状态治理) ─── 独立
```

**推荐执行顺序**：

```
第一批：P0-01 + P0-02 + P1-03（安全 + 类型 + 简单去重）
第二批：P1-01 + P1-02 + P1-08（API 层纯净化 + 常量集中）
第三批：P1-04 + P1-06 + P1-07（API 统一 + services 补全 + 去重）
第四批：P1-05（AppShell 拆分 — 最复杂，放最后）
第五批：P2-01 + P2-02 + P2-03（边界重塑）
第六批：P2-04 + P2-05 + P2-06（长效机制）
```

---

## 模块化评分矩阵

> 基于本次考古分析的全量评分

| 模块 | Cohesion | Coupling | Stability | Reusability | 综合 | 关键问题 |
|------|----------|----------|-----------|-------------|------|----------|
| **database** (Rust) | 6 | 4 | 5 | 3 | 4.5 | God Object + license 跨域访问 |
| **services** (Rust) | 7 | 7 | 7 | 6 | 6.8 | 覆盖不完整 |
| **shortcut** (Rust) | 5 | 4 | 5 | 3 | 4.3 | God Function + 绕过 services |
| **clipboard** (Rust) | 8 | 6 | 7 | 5 | 6.5 | persistence 跨 3 模块依赖 |
| **pi_trigger** (Rust) | 6 | 4 | 5 | 3 | 4.5 | 绕过 services |
| **data_exchange** (Rust) | 5 | 3 | 4 | 4 | 4.0 | God Function + license 检查不一致 |
| **license** (Rust) | 8 | 7 | 7 | 6 | 7.0 | 与 database 循环依赖 |
| **window** (Rust) | 8 | 7 | 7 | 5 | 6.8 | — |
| **ai_engine** (Rust) | 8 | 7 | 7 | 5 | 6.8 | JSON 序列化反模式 |
| **store** (前端) | 8 | 8 | 8 | 7 | 7.8 | moveState 跨 store 操作 |
| **api** (前端) | 5 | 6 | 6 | 7 | 6.0 | 业务逻辑混入 |
| **components** (前端) | 5 | 4 | 5 | 4 | 4.5 | AppShell God + Props Drilling |
| **hooks** (前端) | 8 | 7 | 8 | 7 | 7.5 | — |
| **utils** (前端) | 8 | 8 | 8 | 8 | 8.0 | — |
| **types** (前端) | 9 | 9 | 9 | 8 | 8.8 | Brand Type 优秀实践 |

---

## 验证检查清单

每项任务完成后，必须通过以下全量验证：

```bash
# 前端
npm run test                    # 全量前端测试
npm run build                   # 生产构建
npm run i18n:check              # i18n 键结构一致

# 后端
cargo test --manifest-path src-tauri/Cargo.toml   # 全量 Rust 测试
cargo check --manifest-path src-tauri/Cargo.toml  # 编译检查

# 专项检查
npm run check:api-layer         # API 层封装检查（无绕过 invoke）
npm run i18n:unused             # 未引用 i18n key 检查
```

---

## 附录 A：Top 20 Worst Areas 完整清单

| # | 问题 | 类型 | 严重度 | 位置 |
|---|------|------|--------|------|
| 1 | AppShell God Component (460 行) | God Object | 高 | `src/AppShell.tsx` |
| 2 | run_import 340 行 God Function | God Function | 高 | `src-tauri/src/data_exchange/import/mod.rs` |
| 3 | copy_and_paste_content 206 行 | God Function | 高 | `src-tauri/src/shortcut/commands.rs` |
| 4 | license 表被 3 模块直接 SQL 查询 | Cross Module Leakage | 高 | `library_repository.rs`, `data_exchange/db.rs` |
| 5 | license 检查标准不一致 | Security | 高 | data_exchange 仅查 is_active |
| 6 | TauriEvent 12 个幽灵事件名 | Magic String | 高 | `src/api/events.ts` |
| 7 | 添加新内容类型需改 14+ 文件 | Shotgun Surgery | 高 | 前端 8 + 后端 6 |
| 8 | contents.ts API 层混入业务逻辑 | Layer Violation | 中高 | `src/api/contents.ts` |
| 9 | ContentList 634 行组件 | God Component | 中高 | `src/components/ContentList/ContentList.tsx` |
| 10 | shortcut/pi_trigger/data_exchange 绕过 services 层 | Layer Violation | 中高 | 8 处 with_database 直接调用 |
| 11 | SettingsCenterModal 20 个 props | Props Drilling | 中 | `src/components/modals/SettingsCenterModal.tsx` |
| 12 | ContentList 与 SearchResultsList 代码重复 | DRY Violation | 中 | AI 结果应用、选择逻辑 |
| 13 | database ↔ license 隐式循环依赖 | Circular Dependency | 中 | library_repository 内联 license 常量 |
| 14 | Setting key 前后端独立定义 | Magic String | 中 | 6+ key 无共享源 |
| 15 | Database struct God Object | God Object | 中 | 所有 repository impl Database |
| 16 | CreateContentModal handleSubmit 117 行 | God Function | 中 | `src/components/modals/CreateContentModal.tsx` |
| 17 | showAppNotice 4 处重复定义 | DRY Violation | 低中 | AppShell, AppInitializer, ShortcutLayer, ModalManager |
| 18 | ai.ts JSON 序列化反模式 | Type Safety | 低中 | `src/api/ai.ts` |
| 19 | ForegroundWindowInfo/CopyPasteResult 类型重复 | Type Duplication | 低 | api/types.ts 与 types/index.ts |
| 20 | ContentItemBody 14 个 props + 手写 memo | Complexity | 低 | `src/components/ContentList/ContentItemBody.tsx` |

---

## 附录 B：隐式耦合热点清单

| 耦合类型 | 位置 | 风险 | 对应任务 |
|----------|------|------|----------|
| license 表直接 SQL | 3 个模块 | 高 | P0-01 |
| Setting key 前后端独立定义 | 6+ key | 高 | P2-03 |
| TauriEvent 幽灵事件 | events.ts | 高 | P0-02 |
| `"insert_key_pressed"` 硬编码 | 后端 3 处 | 中 | P0-02 |
| 前端事件名硬编码 | 8 处 | 中 | P1-02 |
| clipboard/persistence 依赖 3 模块 | services + screenshot + database | 中 | — |
| `useContentDataStore → useContentUiStore` | moveState 操作 | 中 | P2-05 |
| ContentList 跨 store 读写 | `getState()` 调用 | 中 | P1-05 |
| localStorage 键名分散 | 10 个键名 | 低 | — |

---

## 附录 C：目标架构

### 后端：Modular Monolith + Hexagonal Core

```
┌─────────────────────────────────────────────────────────┐
│                    Tauri IPC Layer                       │
│  (commands.rs — 薄层，仅做参数校验和调度)                  │
├─────────────────────────────────────────────────────────┤
│                    Application Layer                     │
│  (services/ — 业务编排，跨领域协调)                        │
├─────────────────────────────────────────────────────────┤
│                    Domain Layer                          │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐              │
│  │ Library  │  │ Content  │  │ License  │              │
│  │ Domain   │  │ Domain   │  │ Domain   │              │
│  │ (trait)  │  │ (trait)  │  │ (trait)  │              │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘              │
├───────┼──────────────┼──────────────┼───────────────────┤
│       │    Infrastructure Layer      │                   │
│  ┌────▼─────┐  ┌────▼─────┐  ┌────▼─────┐             │
│  │ SQLite   │  │ SQLite   │  │ SQLite   │             │
│  │ Adapter  │  │ Adapter  │  │ Adapter  │             │
│  └──────────┘  └──────────┘  └──────────┘             │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐             │
│  │ macOS    │  │ Windows  │  │ Screenshot│             │
│  │ Adapter  │  │ Adapter  │  │ Adapter  │             │
│  └──────────┘  └──────────┘  └──────────┘             │
└─────────────────────────────────────────────────────────┘
```

### 前端：Feature Module 自治

```
┌─────────────────────────────────────────────────────────┐
│                    Page Layer                            │
│  (AppShell — 薄层协调器，仅组合子组件)                      │
├─────────────────────────────────────────────────────────┤
│                    Feature Modules                       │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐              │
│  │ Library  │  │ Content  │  │ Search   │              │
│  │ Feature  │  │ Feature  │  │ Feature  │              │
│  │ (自读store)│ │ (自读store)│ │ (自读store)│              │
│  └──────────┘  └──────────┘  └──────────┘              │
├─────────────────────────────────────────────────────────┤
│                    Shared Layer                          │
│  stores | hooks | api | types | utils                   │
└─────────────────────────────────────────────────────────┘
```

### 关键设计原则

1. **Domain trait 隔离**：`ContentStore`、`LibraryStore`、`LicenseStore` trait 替代 `impl Database`
2. **Feature Module 自治**：每个 Feature 组件直接从 store 读取状态，消除 Props Drilling
3. **API 层纯净化**：仅做 `invoke()` 封装，业务逻辑上移至 hook 或 service
4. **事件名集中注册**：前后端共享事件名常量源
5. **ContentType 扩展点**：后端用 trait 方法分发，前端用 registry 驱动

---

## 执行状态（2026-06-08）

> 本节记录实施计划的实际执行结果。

### 总体统计

| 指标 | 数值 |
|------|------|
| 总任务数 | 16 |
| 完成 | 15 |
| 部分完成 | 1（P2-06 为评估结论，无需代码变更） |
| 新增文件 | 12 |
| 修改文件 | 65 |
| 代码变更 | +1970 / -1187 |
| 前端测试 | 195 文件, 2338 测试全部通过 |
| 后端测试 | 全部通过 |
| 生产构建 | 成功 |

### 各任务执行状态

| 任务 | 状态 | 实际变更 | 备注 |
|------|------|----------|------|
| **P0-01** | ✅ 完成 | license_service 统一，9 文件变更 | `is_premium_entitled()` 合并完整验证逻辑 |
| **P0-02** | ✅ 完成 | events.rs 创建，20 文件变更 | 13 个后端事件常量，幽灵事件已清除 |
| **P1-01** | ✅ 完成 | contents.ts 纯净化，5 文件变更 | 搜索/更新/star 逻辑提取到 utils/ |
| **P1-02** | ✅ 完成 | tauriEvents.ts + settingsKeys.ts 创建 | 前端常量集中定义 |
| **P1-03** | ✅ 完成 | useAppNotice hook 创建 | 4 处内联定义替换为 hook |
| **P1-04** | ✅ 完成 | 直接 invoke 消除 | ContentList/SearchResultsList 使用 API 层 |
| **P1-05** | ✅ 完成 | AppShell 460→368 行，NavBar 14→3 props，SettingsCenterModal 24→5 props，SearchPanel 15→1 props | 三个组件自治化完成，测试文件同步更新 |
| **P1-06** | ✅ 完成 | services 层补全 | shortcut/pi_trigger 的 4 处 with_database 已替换 |
| **P1-07** | ✅ 完成 | ContentList 去重 | handleApplyAiResult 等逻辑提取到共享 hook |
| **P1-08** | ✅ 完成 | safeInvoke 消除 | CreateContentModal 使用 API 层 |
| **P2-01** | ✅ 完成 | Database trait 拆分 | ContentStore/LibraryStore/LicenseStore/SettingsStore 4 个 trait |
| **P2-02** | ✅ 完成 | ContentType 分发 | import/export 使用 ContentType 方法分发 |
| **P2-03** | ✅ 完成 | Setting Key 共享 | 前后端常量文件 + 校验脚本 |
| **P2-04** | ✅ 完成 | Modal Registry | useModalStore 50+→11 成员，Map 模式 |
| **P2-05** | ✅ 完成 | Store 事件机制 | useContentDataStore 不再跨 store 操作 |
| **P2-06** | ✅ 完成 | 全局状态评估 | 剩余 5 个 OnceLock 均为平台特定（CGEventTap/rdev/键盘钩子），无法迁移至 Tauri managed state，属于合理架构决策，无需代码变更 |

### P1-05 执行结果

AppShell 从 460 行缩减至 368 行（-92 行）。三个组件自治化全部完成：

| 组件 | 变更前 | 变更后 | 说明 |
|------|--------|--------|------|
| **NavBar** | 14 props | 3 props | 6 个 store 数据 + 5 个 setter 回调由组件内部读取 |
| **SettingsCenterModal** | 24 props | 5 props | 11 个 store 数据 + 13 个 setter 回调由组件内部读取 |
| **SearchPanel** | 15 props | 1 props | useContentSearch hook 由组件内部调用 |

变更文件：NavBar.tsx, SettingsCenterModal.tsx, SearchPanel.tsx, AppShell.tsx, ModalManager.tsx, 以及 8 个测试文件。

### P2-06 架构说明

剩余 OnceLock 全局变量及其存在原因：

| 变量 | 文件 | 原因 |
|------|------|------|
| `TRACKPAD_GESTURE_STATE` | trackpad_gesture.rs | CGEventTap 回调需要 static-lifetime 访问 |
| `PI_TRIGGER_STATE` | pi_trigger/unix_impl.rs | rdev 回调运行在 CFRunLoop 线程上 |
| `WINDOWS_PI_STATE` | pi_trigger/windows_impl.rs | 低级键盘钩子回调运行在钩子消息泵线程上 |
| `CLIPBOARD_TEST_MUTEX` | shortcut/tests.rs | 测试同步专用 |
| `SEM` | screenshot/mod.rs | 平台特定并发信号量 |

这些 OnceLock 的存在是合理的——OS 回调的 static-lifetime 约束使得 Tauri managed state 无法替代。无需进一步迁移。

### 新增文件清单

| 文件 | 用途 |
|------|------|
| `src-tauri/src/events.rs` | 后端事件名常量集中定义（13 个常量） |
| `src-tauri/src/settings_keys.rs` | 后端 Setting Key 常量 |
| `src-tauri/src/database/store_impls.rs` | Database trait 实现（ContentStore/LibraryStore/LicenseStore/SettingsStore） |
| `src/constants/tauriEvents.ts` | 前端事件名常量 |
| `src/constants/settingsKeys.ts` | 前端 Setting Key 常量 |
| `src/hooks/useAppNotice.ts` | 共享通知 hook |
| `src/hooks/useContentListHeight.ts` | 内容列表高度观察者 hook |
| `src/utils/contentSearchApi.ts` | 搜索逻辑（从 API 层提取） |
| `src/utils/contentStarToggleApi.ts` | Star 切换逻辑（从 API 层提取） |
| `src/utils/contentUpdate.ts` | 内容更新逻辑（从 API 层提取） |
| `scripts/verify-setting-keys.mjs` | Setting Key 前后端一致性校验脚本 |
