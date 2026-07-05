# 组合插入链路 Ponytail 瘦身重构计划（第二轮）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除组合插入(combo insert)完整链路中经佐证确认的过度工程化代码——死 API、死函数、YAGNI 抽象——不改任何外部行为。

**Architecture:** 纯删除/合并型重构。按"死码先行、抽象收敛次之"的顺序推进；每个任务自带测试校验环节，确保现有测试全绿后提交。所有改动均为行为保持（behavior-preserving）。

**Tech Stack:** TypeScript(React hooks + Zustand)、Rust(Tauri commands)、Vitest、`cargo test`。

**Background:** 第一轮 ponytail（已完成）清理了 `comboPerformInsert`(text 版)、`ComboState "insert"` 死状态、`buildComboKeyContext` 恒等函数、`cancelledResult` 投机参数等 8 项。本轮聚焦第一轮遗漏的：客户端分步组合 API 遗物、死函数、单调用者抽象。

## Global Constraints

- 行为保持：任何 UI/插入结果/事件序列不得变化；删除项必须有"零调用/零可达"佐证。
- 测试先行校验：删除前先确认被删代码已被现有测试覆盖（或其测试本身也是死测试），删除后跑 `pnpm test` / `cargo test` 全绿。
- 频繁提交：每个任务结束即 commit，commit message 用 `refactor(combo):` 前缀。
- 不碰 correctness：本计划只做删除/合并，不修 bug、不改性能、不动安全逻辑。

## 佐证总表（链路环节 → 发现）

| #   | 链路环节     | 位置                                                                                   | tag    | 说明                                                                                                                                                             |
| --- | ------------ | -------------------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | API 层       | `src/api/insert.ts:57-71`, `src/api/index.ts:62-64`                                    | delete | `comboWriteClipboard`/`comboSimulatePaste`/`comboReturnToPreviousWindow` 三 API 死码——客户端分步组合序列遗物，生产链路已由 `comboPerformInsertSequence` 全权接管 |
| 2   | API 测试     | `src/tests/tauriApi.misc.test.ts:22-24,267-305`, `src/tests/apiReexport.test.ts:79-81` | delete | 上述三死 API 的测试与 re-export 断言                                                                                                                             |
| 3   | Rust 命令    | `src-tauri/src/shortcut/commands.rs:415-440`, `commands.rs:17,26`, `main.rs:469-471`   | delete | `combo_write_clipboard`/`combo_simulate_paste`/`combo_return_to_previous_window` 三 Rust 命令零前端调用者，及删除后变为未使用的 2 行导入                         |
| 4   | 内容查找工具 | `src/utils/contentRapidId.ts:26-28`                                                    | delete | `findContentByRapidId` 线性搜索函数零生产调用者（全部使用 `findContentByRapidIdIndexed` Map 查找）                                                               |
| 5   | 内容查找测试 | `src/tests/contentRapidId.test.ts:6,84-108`                                            | delete | 死函数 `findContentByRapidId` 的 import 与 4 个测试                                                                                                              |
| 6   | Store 状态机 | `src/store/useComboStore.ts:69-77`                                                     | yagni  | `ComboFlowResetPatch` 9 行 partial 类型，实际仅 `comboState` 被覆写（`activateComboMode` 传 `{ comboState: "combo-input" }`，其余传 `{}`）                       |
| 7   | Store 内部   | `src/store/useComboStore.ts:168-172,251`                                               | yagni  | `normalizeComboStateIfSelectionEmpty` 5 行单调用者 helper                                                                                                        |
| 8   | Hook 组装    | `src/hooks/useComboInsert.ts:40-49,93-97`                                              | yagni  | `buildComboResultFromItems` 10 行单调用者模块函数                                                                                                                |
| 9   | 插入执行工具 | `src/utils/insertExecution.ts:15-17,58-60`                                             | yagni  | `ExecuteContentInsertOptions` 单字段接口（仅 `content?: Content \| null`）                                                                                       |

`net: ~140 lines possible.`

## File Structure

| 文件                                                                                                             | 改动类型 | 责任                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- |
| `src/api/insert.ts`                                                                                              | Modify   | 删 `comboWriteClipboard`/`comboSimulatePaste`/`comboReturnToPreviousWindow`                                          |
| `src/api/index.ts`                                                                                               | Modify   | 删对应 3 行 re-export                                                                                                |
| `src/tests/tauriApi.misc.test.ts`                                                                                | Modify   | 删 3 个死 API 的 import 与测试                                                                                       |
| `src/tests/apiReexport.test.ts`                                                                                  | Modify   | 删 3 行 re-export 断言                                                                                               |
| `src-tauri/src/shortcut/commands.rs`                                                                             | Modify   | 删 3 个死 Rust 命令 + 2 行未使用导入                                                                                 |
| `src-tauri/src/main.rs`                                                                                          | Modify   | 删 3 行命令注册                                                                                                      |
| `src/utils/contentRapidId.ts`                                                                                    | Modify   | 删 `findContentByRapidId` 函数                                                                                       |
| `src/tests/contentRapidId.test.ts`                                                                               | Modify   | 删 `findContentByRapidId` import 与 describe 块                                                                      |
| `src/store/useComboStore.ts`                                                                                     | Modify   | 删 `ComboFlowResetPatch` 类型，`resetComboFlow` 改为接 `ComboState` 参数；内联 `normalizeComboStateIfSelectionEmpty` |
| `src/hooks/useComboInsert.ts`                                                                                    | Modify   | 内联 `buildComboResultFromItems` 到 `enterAssembleState`                                                             |
| `src/utils/insertExecution.ts`                                                                                   | Modify   | 删 `ExecuteContentInsertOptions` 接口，`executeContentInsert` 改为接 `content?` 参数                                 |
| 调用点(`useQuickInsertKeyHandler.ts`, `useMiddleClickInsert.ts`, `useQuickInsert.ts`, `insertExecution.test.ts`) | Modify   | `{ content: X }` → `X`                                                                                               |

## 重构优先级与预期收益

- **P0（零风险死码，先做）**：
  - Task 1（#1~#2）：删 3 个死客户端 combo step API + 测试。佐证：`grep comboWriteClipboard\|comboSimulatePaste\|comboReturnToPreviousWindow src --include="*.ts" --include="*.tsx" | grep -v ".test."` 无生产命中。
  - Task 2（#3）：删 3 个死 Rust 命令 + 未使用导入 + 注册。佐证：前端零调用 → Rust 命令不可达。
  - Task 3（#4~#5）：删 `findContentByRapidId` 死函数 + 测试。佐证：`grep findContentByRapidId[^I] src --include="*.ts" --include="*.tsx" | grep -v ".test."` 无生产命中。
- **P1（抽象收敛，中风险）**：
  - Task 4（#6）：删 `ComboFlowResetPatch` 类型，`resetComboFlow` 改为接 `ComboState` 参数。
  - Task 5（#7）：内联 `normalizeComboStateIfSelectionEmpty` 到 `removeLastSelectedId`。
  - Task 6（#8）：内联 `buildComboResultFromItems` 到 `enterAssembleState`。
  - Task 7（#9）：删 `ExecuteContentInsertOptions` 接口，`executeContentInsert` 改为接 `content?` 参数。

预期总收益：净删 ~140 行（含死测试），消除 3 个死 API、3 个死 Rust 命令、1 个死工具函数、1 个过度泛化类型、2 个单调用者 helper、1 个单字段接口；组合插入链路心智模型从"客户端分步序列遗物 + 过度泛化 reset"收敛为"单 `comboPerformInsertSequence` 路径 + 精简 store 内部"。

## 分阶段落地步骤

### Task 1 (P0): 删除死客户端 combo step API

**Files:**

- Modify: `src/api/insert.ts:57-71`
- Modify: `src/api/index.ts:62-64`
- Modify: `src/tests/tauriApi.misc.test.ts:22-24,267-305`
- Modify: `src/tests/apiReexport.test.ts:79-81`

**佐证：** `grep -rn "comboWriteClipboard\|comboSimulatePaste\|comboReturnToPreviousWindow" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 仅命中 `insert.ts` 定义行与 `index.ts` 导出行，无生产调用。组合插入生产链路 `insertExecution.ts:138` 调用的是 `comboPerformInsertSequence`。

**Chain stage：** API 层——组合插入的 IPC 边界。这三个 API 属于旧的客户端分步序列（write clipboard → simulate paste → return to window），已被服务端 `combo_perform_insert` 全量替代。

- [ ] **Step 1: 确认无生产调用**

Run: `grep -rn "comboWriteClipboard\|comboSimulatePaste\|comboReturnToPreviousWindow" src --include="*.ts" --include="*.tsx" | grep -v ".test."`
Expected: 仅 `src/api/insert.ts` 定义行与 `src/api/index.ts` 导出行。

- [ ] **Step 2: 删除 3 个 API 函数**

在 `src/api/insert.ts` 删除 57-71 行（`comboWriteClipboard`、`comboSimulatePaste`、`comboReturnToPreviousWindow` 三个函数及其间空行）。保留 `comboPerformInsertSequence`（73+）和 Combo Insert API 区段注释。

- [ ] **Step 3: 删除 re-export**

在 `src/api/index.ts` 删除 62-64 行（`comboWriteClipboard,`、`comboSimulatePaste,`、`comboReturnToPreviousWindow,`）。

- [ ] **Step 4: 删除死测试**

`src/tests/tauriApi.misc.test.ts`：

- 删 import 中 `comboWriteClipboard,`（22）、`comboSimulatePaste,`（23）、`comboReturnToPreviousWindow,`（24）；
- 删 `it("comboWriteClipboard writes text to clipboard", ...)`（267-273）；
- 删 `it("comboSimulatePaste triggers paste simulation", ...)`（275-281）；
- 删 `describe("comboReturnToPreviousWindow", ...)` 整块（283-305）。

`src/tests/apiReexport.test.ts`：删 79-81 行三行 `expect(typeof api.comboWriteClipboard)...` 等断言。

- [ ] **Step 5: 跑测试**

Run: `pnpm test src/tests/tauriApi.misc.test.ts src/tests/apiReexport.test.ts`
Expected: PASS。

- [ ] **Step 6: Commit**

```bash
git add src/api/insert.ts src/api/index.ts src/tests/tauriApi.misc.test.ts src/tests/apiReexport.test.ts
git commit -m "refactor(combo): drop dead client-side combo step APIs"
```

### Task 2 (P0): 删除死 Rust combo step 命令

**Files:**

- Modify: `src-tauri/src/shortcut/commands.rs:17,26,415-440`
- Modify: `src-tauri/src/main.rs:469-471`

**佐证：** 前端三 API 已在 Task 1 删除，Rust 命令 `combo_write_clipboard`/`combo_simulate_paste`/`combo_return_to_previous_window` 不再有前端调用者。`copy_to_clipboard_internal` 仅在 `commands.rs:418`（死命令）使用，`simulate_paste_for_app` 仅在 `commands.rs:424`（死命令）使用，删除后两导入变为未使用。`previous_window_snapshot` 仍有其他活引用（251/304/465/490），保留。

**Chain stage：** Rust 命令层——Tauri IPC 后端。这三个命令是客户端分步序列的后端陪衬，随着前端路径被 `combo_perform_insert` 替代而变为不可达。

- [ ] **Step 1: 删除 3 个 Rust 命令函数**

`src-tauri/src/shortcut/commands.rs`：删除 415-440 行（`combo_write_clipboard`、`combo_simulate_paste`、`combo_return_to_previous_window` 三个函数，含 doc comment 和 `#[tauri::command]` 属性）。

- [ ] **Step 2: 删除未使用导入**

`src-tauri/src/shortcut/commands.rs`：

- 删 17 行 `use crate::shortcut::clipboard_ops::copy_to_clipboard_internal;`
- 删 26 行 `use crate::shortcut::paste::simulate_paste_for_app;`

- [ ] **Step 3: 删除命令注册**

`src-tauri/src/main.rs`：删 469-471 行（`shortcut::combo_write_clipboard,`、`shortcut::combo_simulate_paste,`、`shortcut::combo_return_to_previous_window,`）。

- [ ] **Step 4: 更新模块 doc comment（可选）**

`commands.rs:10-11` 的 `combo_*` 描述可更新为仅提及 `combo_perform_insert`。

- [ ] **Step 5: 跑 Rust 编译与测试**

Run: `cd src-tauri && cargo build && cargo test`
Expected: 编译无 warning，测试 PASS。

- [ ] **Step 6: Commit**

```bash
git add src-tauri/src/shortcut/commands.rs src-tauri/src/main.rs
git commit -m "refactor(combo): drop dead Rust combo step commands"
```

### Task 3 (P0): 删除死 `findContentByRapidId` 函数

**Files:**

- Modify: `src/utils/contentRapidId.ts:26-28`
- Modify: `src/tests/contentRapidId.test.ts:6,84-108`

**佐证：** `grep -rn "findContentByRapidId[^I]" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 无生产命中。生产代码全部使用 `findContentByRapidIdIndexed`（Map 查找）。`findContentByRapidId` 是线性搜索的旧实现，已被索引版本替代。

**Chain stage：** 内容查找工具——组合插入的 ID→Content 解析环节。`useComboInsert.ts` 的 `flushIdBuffer`（138 行）和 `pendingPreviewItem`（327 行）均调用 `findContentByRapidIdIndexed`，线性版本无人使用。

- [ ] **Step 1: 确认零生产调用**

Run: `grep -rn "findContentByRapidId[^I]" src --include="*.ts" --include="*.tsx" | grep -v ".test."`
Expected: 无输出。

- [ ] **Step 2: 删除函数**

`src/utils/contentRapidId.ts`：删除 26-28 行 `findContentByRapidId` 函数及其上方的 doc comment。

- [ ] **Step 3: 删除测试**

`src/tests/contentRapidId.test.ts`：

- 删 import 中 `findContentByRapidId,`（6）；
- 删 `describe("findContentByRapidId", ...)` 整块（84-108）。

- [ ] **Step 4: 跑测试**

Run: `pnpm test src/tests/contentRapidId.test.ts`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add src/utils/contentRapidId.ts src/tests/contentRapidId.test.ts
git commit -m "refactor(combo): drop dead findContentByRapidId linear search"
```

### Task 4 (P1): 收敛 `ComboFlowResetPatch` 过度泛化类型

**Files:**

- Modify: `src/store/useComboStore.ts:69-77,151-162,194-196`

**佐证：** `ComboFlowResetPatch` 定义为 7 个 optional 字段的 partial 类型（69-77），但 `resetComboFlow` 仅被两处调用：`resetComboFlow()`（默认 `{}`，即全量重置）和 `resetComboFlow({ comboState: "combo-input" })`（`activateComboMode`，194-196）。唯一被覆写的字段是 `comboState`。

**Chain stage：** Store 状态机——组合插入的状态重置环节。`resetComboFlow` 是所有重置路径的底层函数（`resetComboState`/`activateComboMode` 均委托给它），类型过度泛化为 partial-state patch，实际仅需一个 `ComboState` 参数。

- [ ] **Step 1: 删除类型，改 `resetComboFlow` 签名**

`src/store/useComboStore.ts`：

- 删 69-77 行 `type ComboFlowResetPatch = { ... };` 整段；
- `resetComboFlow` 签名从 `(overrides: ComboFlowResetPatch = {})` 改为 `(comboState: ComboState = "normal")`；
- 函数体中 `...overrides` 改为将 `comboState` 直接赋值：`set({ comboState, selectedIds: [], ... })`。

- [ ] **Step 2: 更新调用点**

`activateComboMode`（194-196）：`resetComboFlow({ comboState: "combo-input" })` → `resetComboFlow("combo-input")`。

- [ ] **Step 3: 跑测试**

Run: `pnpm test src/tests/useComboStore.test.ts src/tests/useComboInsert`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/store/useComboStore.ts
git commit -m "refactor(combo): replace ComboFlowResetPatch with ComboState parameter"
```

### Task 5 (P1): 内联 `normalizeComboStateIfSelectionEmpty`

**Files:**

- Modify: `src/store/useComboStore.ts:168-172,243-252`

**佐证：** `normalizeComboStateIfSelectionEmpty`（168-172）仅被 `removeLastSelectedId`（251）调用。函数体 3 行 if-block，单调用者。

**Chain stage：** Store ID 管理——`removeLastSelectedId` 在删除最后一项后将状态归零。该 helper 仅做"空则归 normal"判断，无独立复用价值。

- [ ] **Step 1: 内联 if-block**

`removeLastSelectedId`（243-252）：将 `normalizeComboStateIfSelectionEmpty();`（251）替换为：

```ts
if (get().selectedIds.length === 0) {
  set({ comboState: "normal" });
}
```

- [ ] **Step 2: 删除 helper 函数**

删 168-172 行 `const normalizeComboStateIfSelectionEmpty = () => { ... };`。

- [ ] **Step 3: 跑测试**

Run: `pnpm test src/tests/useComboStore.test.ts`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/store/useComboStore.ts
git commit -m "refactor(combo): inline normalizeComboStateIfSelectionEmpty"
```

### Task 6 (P1): 内联 `buildComboResultFromItems`

**Files:**

- Modify: `src/hooks/useComboInsert.ts:40-49,93-97`

**佐证：** `buildComboResultFromItems`（40-49）是模块级函数，仅被 `enterAssembleState` 回调（93-97）调用。函数体做"取 contents → 建 index → map+filter → buildOrderedContentInsertPayload"，10 行可内联为 5 行。

**Chain stage：** Hook 组装环节——`enterAssembleState` 在用户按 Enter 时将 `comboItems` 转为 `ComboResult`。该函数无独立复用场景（preview 路径走 `buildOrderedContentInsertPayload` 直接调用，不经此函数）。

- [ ] **Step 1: 内联到 `enterAssembleState`**

`useComboInsert.ts:93-97`：将 `const comboResult = buildComboResultFromItems(comboItems);` 替换为内联逻辑：

```ts
const { contents } = useContentDataStore.getState();
const contentIndex = buildContentRapidIdIndex(contents);
const orderedContents = comboItems
  .map((item) => findContentByRapidIdIndexed(contentIndex, item.id))
  .filter((content): content is Content => Boolean(content));
const comboResult = buildOrderedContentInsertPayload(orderedContents);
```

确认 `buildContentRapidIdIndex` 和 `findContentByRapidIdIndexed` 已在 import 中（8 行已导入）。`Content` 类型已导入（2 行）。

- [ ] **Step 2: 删除函数**

删 40-49 行 `function buildComboResultFromItems(...) { ... }` 及其上方注释。

- [ ] **Step 3: 跑测试**

Run: `pnpm test src/tests/useComboInsert`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/hooks/useComboInsert.ts
git commit -m "refactor(combo): inline buildComboResultFromItems into enterAssembleState"
```

### Task 7 (P1): 删除 `ExecuteContentInsertOptions` 单字段接口

**Files:**

- Modify: `src/utils/insertExecution.ts:15-17,58-71`
- Modify: `src/hooks/useQuickInsertKeyHandler.ts:96`
- Modify: `src/hooks/useContentListActions/useMiddleClickInsert.ts:94`
- Modify: `src/hooks/useQuickInsert.ts:163`
- Modify: `src/tests/insertExecution.test.ts:147`

**佐证：** `ExecuteContentInsertOptions`（15-17）仅含 `content?: Content | null` 一个字段。`executeContentInsert` 被四处调用，全部传 `{ content: X }` 或不传。单字段 options 对象是 YAGNI——直接参数更简洁。

**Chain stage：** 插入执行工具——`executeContentInsert` 是单项插入的入口（快捷插入、中键插入、多选单项路径），被 combo 和非 combo 路径共享。单字段接口增加了一层不必要的包装。

- [ ] **Step 1: 改 `executeContentInsert` 签名**

`src/utils/insertExecution.ts`：

- 删 15-17 行 `export interface ExecuteContentInsertOptions { content?: Content | null; }`；
- `executeContentInsert` 签名从 `(contentId: number, options: ExecuteContentInsertOptions = {})` 改为 `(contentId: number, content?: Content | null)`；
- 函数体中 `options.content` 改为 `content`。

- [ ] **Step 2: 更新调用点**

- `insertExecution.ts:154`（`executeOrderedContentInsert` 内）：`executeContentInsert(orderedContents[0].id, { content: orderedContents[0] })` → `executeContentInsert(orderedContents[0].id, orderedContents[0])`
- `useQuickInsertKeyHandler.ts:96`：`executeContentInsert(currentSelectedContentId)` → 不变（无 options）
- `useMiddleClickInsert.ts:94`：`executeContentInsert(contentId, { content })` → `executeContentInsert(contentId, content)`
- `useQuickInsert.ts:163`：`executeContentInsert(matchedContent.id, { content: matchedContent })` → `executeContentInsert(matchedContent.id, matchedContent)`
- `insertExecution.test.ts:147`：`executeContentInsert(42)` → 不变

- [ ] **Step 3: 跑测试**

Run: `pnpm test src/tests/insertExecution.test.ts`
Expected: PASS。

- [ ] **Step 4: Commit**

```bash
git add src/utils/insertExecution.ts src/hooks/useQuickInsertKeyHandler.ts src/hooks/useContentListActions/useMiddleClickInsert.ts src/hooks/useQuickInsert.ts src/tests/insertExecution.test.ts
git commit -m "refactor(combo): replace ExecuteContentInsertOptions with direct content parameter"
```

## Self-Review

1. **Spec coverage:** 9 条 ponytail 发现 → 7 个任务（#1~#2 合为 Task 1，#3 独为 Task 2，#4~#5 合为 Task 3，#6~#9 各为 Task 4~7），一一对应。链路环节佐证均落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Type consistency:** Task 4 `resetComboFlow` 参数从 `ComboFlowResetPatch` 改为 `ComboState`，调用点同步；Task 7 `executeContentInsert` 参数从 `ExecuteContentInsertOptions` 改为 `content?`，4 个调用点同步。
4. **Dead code verification:** 所有 delete 项均有 grep 佐证（零生产调用者）；YAGNI 项均有单调用者佐证。

## 验收口径

- `pnpm test` 全绿；`cd src-tauri && cargo test` 全绿。
- `grep -rn "comboWriteClipboard\|comboSimulatePaste\|comboReturnToPreviousWindow\|findContentByRapidId[^I]\|ComboFlowResetPatch\|normalizeComboStateIfSelectionEmpty\|buildComboResultFromItems\|ExecuteContentInsertOptions" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 无生产命中。
- `cd src-tauri && cargo build` 无 unused import warning。
- 组合插入手测：`-` 激活 → 输 ID `+` 加项 → Enter 插入；多选 Ctrl+Enter 中键插入；触发器 `*-1+2` 插入，行为均不变。
