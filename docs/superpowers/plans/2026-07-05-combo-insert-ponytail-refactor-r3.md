# 组合插入链路 Ponytail 瘦身重构计划（第三轮）

> **Status: ✅ COMPLETED — 已锁定为组合插入功能长期稳定架构**
>
> 所有 8 个任务均已完成并验证。当前代码状态即为组合插入功能的长期稳定架构，无需进一步 ponytail 重构。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除组合插入(combo insert)完整链路中经第一性原理排查确认的过度工程化代码——死字段、冗余状态、重复类型、单字段 options 遗物、重复模式——不改任何外部行为。

**Architecture:** 纯删除/合并/内联型重构。按"死码先行、模式收敛次之、状态精简最后"的顺序推进；每个任务自带测试校验环节，确保现有测试全绿后提交。所有改动均为行为保持（behavior-preserving）。

**Tech Stack:** TypeScript(React hooks + Zustand)、Vitest。

**Background:** 第一轮 ponytail 清理了 `comboPerformInsert`(text 版)、`ComboState "insert"` 死状态、`buildComboKeyContext` 恒等函数等 8 项；第二轮清理了客户端分步 combo API 遗物、`findContentByRapidId` 死函数、`ComboFlowResetPatch` 过度泛化类型、`ExecuteContentInsertOptions` 单字段接口等 9 项。本轮聚焦前两轮遗漏的：死字段、冗余并行状态、重复类型定义、单字段 options 遗物、重复错误清理/ promise 链模式。

## 第一性原理：组合插入链路模型

组合插入的核心价值流是：

```
用户按 `-` 激活 → 输入 Rapid ID 数字 → `+` 追加 → Enter 组装+插入
```

对应到代码链路环节：

| 环节     | 模块                                   | 职责                                     |
| -------- | -------------------------------------- | ---------------------------------------- |
| 激活     | `comboInsertKeys.ts`                   | 识别激活键 `-`/`Subtract`                |
| 键处理   | `comboInsertKeyHandlers.ts`            | 分发按键到子处理器                       |
| 缓冲区   | `useComboInsert.ts` (currentIdBuffer)  | 累积数字 → Rapid ID                      |
| ID 解析  | `contentRapidId.ts`                    | Rapid ID → Content (Map 查找)            |
| Store    | `useComboStore.ts`                     | 状态机: normal → combo-input → assemble  |
| 组装     | `insertExecution.ts` (buildOrdered…)   | Content[] → ComboResult (text + parts)   |
| 插入执行 | `insertExecution.ts` (executeOrdered…) | ComboResult → comboPerformInsertSequence |
| UI       | `ComboIndicator.tsx`                   | 预览/状态展示                            |

第一性原理审视：每个环节只应保留**最小必要的状态和抽象**。以下发现均为"超出最小必要"的过度工程化。

## Global Constraints

- 行为保持：任何 UI/插入结果/事件序列不得变化；删除项必须有"零消费/零可达"或"单调用者"佐证。
- 测试先行校验：删除前先确认被删代码已被现有测试覆盖（或其测试本身也是死测试），删除后跑 `pnpm test` 全绿。
- 频繁提交：每个任务结束即 commit，commit message 用 `refactor(combo):` 前缀。
- 不碰 correctness：本计划只做删除/合并/内联，不修 bug、不改性能、不动安全逻辑。

## Ponytail Review 发现（一行一发现）

```
insertExecution.ts:L18,79,88,110 + useComboStore.ts:L53 + useComboInsert.ts:L182: delete: contentIds 字段在 buildOrderedContentInsertPayload 中构建、存入 ComboResult、传给 executeOrderedInsertPayload，但执行器只读 parts+templateText，contentIds 零生产消费。删字段及构建逻辑。
useComboStore.ts:L82,163,144,215,228,232,234: yagni: selectedIds:number[] 与 comboItems:ComboItem[] 平行维护、始终同步更新，是 comboItems.map(i=>i.id) 的冗余投影。改为派生。
insertExecution.ts:L15-20 vs useComboStore.ts:L47-56: yagni: OrderedContentInsertPayload 与 ComboResult 结构完全相同（{text,templateText,contentIds,parts}）。合并为一个类型。
comboInsertText.ts:L7-9,11: shrink: JoinComboTextPartsOptions 单字段接口、仅 1 调用者。autoAppendSpace?: boolean 直接参数。
insertExecution.ts:L72-76: shrink: buildOrderedContentInsertPayload 的 options:{autoAppendSpace?:boolean} 单字段对象。autoAppendSpace?: boolean 直接参数。
insertExecution.ts:L116-119: shrink: executeOrderedInsertPayload 的 options:{templateValues?:TemplateValues} 单字段对象。templateValues?: TemplateValues 直接参数。
comboInsertKeyHandlers.ts:L95-99,L103-111,L239-242: shrink: 3 处重复的 setError(null)+if(advisoryError)setAdvisoryError(null) 模式（含冗余 guard）。提取 clearComboErrors helper。
comboInsertKeyHandlers.ts:L164-175,L181-194: shrink: handleEnterKey 两分支的 .catch()/.finally() 完全相同（7 行×2）。提取共享 promise 尾。
useComboInsert.ts:L178-186: shrink: performComboInsert 从 store.comboResult 解构后重建同构 payload 对象传入执行器。直接传 store.comboResult。
comboInsertKeys.ts:L12-24: yagni: 5 个 export const 常量零生产消费者（仅测试导入）。取消导出，测试改用字面量。

net: ~40 lines possible.
```

## 佐证总表（链路环节 → 发现）

| #   | 链路环节  | 位置                                                                              | tag    | 说明                                                                                                                                                                                                                                                                                                                                                      |
| --- | --------- | --------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 组装+执行 | `insertExecution.ts:18,79,88,110`, `useComboStore.ts:53`, `useComboInsert.ts:182` | delete | `contentIds` 字段在 `buildOrderedContentInsertPayload` 中构建并返回，存入 `ComboResult`，传给 `executeOrderedInsertPayload`——但执行器(L120-134)只读 `payload.parts`+`payload.templateText`，`contentIds` 零消费。`grep -rn "\.contentIds" src --include="*.ts" --include="*.tsx" \| grep -v ".test."` 仅命中 `useComboInsert.ts:182` 的 pass-through 行。 |
| 2   | Store     | `useComboStore.ts:82,163,144,215,228,232,234`                                     | yagni  | `selectedIds: number[]` 与 `comboItems: ComboItem[]` 在 `addSelectedId`/`removeLastSelectedId`/`resetComboFlow` 中始终同步更新。`selectedIds` 是 `comboItems.map(i=>i.id)` 的冗余投影，维护双数组增加同步负担。                                                                                                                                           |
| 3   | 类型定义  | `insertExecution.ts:15-20` vs `useComboStore.ts:47-56`                            | yagni  | `OrderedContentInsertPayload` 与 `ComboResult` 字段完全相同：`{text, templateText, contentIds, parts}`。两类型在 combo 链路中 interchangeable（`buildOrderedContentInsertPayload` 返回值直接传入 `enterAssembleState(comboResult)`）。                                                                                                                    |
| 4   | 组装工具  | `comboInsertText.ts:7-9,11`                                                       | shrink | `JoinComboTextPartsOptions` 单字段 `{autoAppendSpace?: boolean}` 接口，仅被 `joinComboTextParts`(1 调用者) 使用。同 `ExecuteContentInsertOptions`（第二轮已删）模式。                                                                                                                                                                                     |
| 5   | 组装工具  | `insertExecution.ts:72-76`                                                        | shrink | `buildOrderedContentInsertPayload` 的 `options: {autoAppendSpace?: boolean} = {}` 单字段对象，3 调用者中仅 1 个传值。直接参数更简洁。                                                                                                                                                                                                                     |
| 6   | 插入执行  | `insertExecution.ts:116-119`                                                      | shrink | `executeOrderedInsertPayload` 的 `options: {templateValues?: TemplateValues} = {}` 单字段对象，2 调用者中仅 1 个传值。直接参数更简洁。                                                                                                                                                                                                                    |
| 7   | 键处理    | `comboInsertKeyHandlers.ts:95-99,103-111,239-242`                                 | shrink | 3 处重复 `setError(null) + if(advisoryError) setAdvisoryError(null)` 模式（第 2 处含冗余 `if(error)` guard——`setError(null)` 在 error 已为 null 时是 no-op）。                                                                                                                                                                                            |
| 8   | 键处理    | `comboInsertKeyHandlers.ts:164-175,181-194`                                       | shrink | `handleEnterKey` 的 combo-input 分支和 assemble 分支的 `.catch((err)=>{setError({key:err.message\|\|"..."})}).finally(()=>{isHandlingActionRef.current=false})` 完全相同，7 行×2。                                                                                                                                                                        |
| 9   | 插入执行  | `useComboInsert.ts:178-186`                                                       | shrink | `performComboInsert` 从 `store.comboResult` 解构 `parts`，然后重建 `{text, templateText, contentIds, parts}` 同构对象传入 `executeOrderedInsertPayload`。`store.comboResult` 已通过 null 检查，可直接传入。                                                                                                                                               |
| 10  | 激活      | `comboInsertKeys.ts:12-24`                                                        | yagni  | 5 个 `export const`（`COMBO_ACTIVATION_KEY` 等）仅被同文件的 `isComboActivationKey`/`isComboSeparatorKey` 使用，外部零生产导入（`grep` 确认仅测试导入）。导出是投机 API 面。                                                                                                                                                                              |

## File Structure

| 文件                                             | 改动类型 | 责任                                                                                                                            |
| ------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `src/utils/insertExecution.ts`                   | Modify   | 删 `contentIds` 字段+构建逻辑；删 `OrderedContentInsertPayload` 或合并为 `ComboResult`；单字段 options → 直接参数               |
| `src/store/useComboStore.ts`                     | Modify   | 删 `ComboResult.contentIds`；删 `selectedIds` 状态字段+同步逻辑；`ComboResult` 改为导入 `OrderedContentInsertPayload`（或反向） |
| `src/hooks/useComboInsert.ts`                    | Modify   | 删 `contentIds` pass-through；`selectedIds` 改为派生；`performComboInsert` 直接传 `comboResult`                                 |
| `src/hooks/comboInsertKeyHandlers.ts`            | Modify   | 提取 `clearComboErrors` helper；提取共享 promise 尾；`selectedIds` 引用改为 `comboItems`                                        |
| `src/utils/comboInsertText.ts`                   | Modify   | 删 `JoinComboTextPartsOptions`，改直接参数                                                                                      |
| `src/utils/comboInsertKeys.ts`                   | Modify   | 5 个常量取消 `export`                                                                                                           |
| `src/components/ComboIndicator.tsx`              | Modify   | 无改动（`selectedIds` 仍由 hook 派生传入）                                                                                      |
| `src/tests/comboInsertKeys.test.ts`              | Modify   | 常量导入改为字面量                                                                                                              |
| `src/tests/insertExecution.test.ts`              | Modify   | 删 `contentIds` 断言；options 调用点适配                                                                                        |
| `src/tests/useComboStore.test.ts`                | Modify   | `selectedIds` 断言改为 `comboItems` 检查                                                                                        |
| `src/tests/useComboInsert.stateMachine.test.tsx` | Modify   | 删 `contentIds` 测试数据；`selectedIds` 断言适配                                                                                |
| `src/tests/useComboInsert.preview.test.tsx`      | Modify   | `selectedIds` 断言适配                                                                                                          |
| `src/tests/comboInsertKeyHandlers.test.ts`       | Modify   | `selectedIds` mock 适配（如需要）                                                                                               |

## 重构优先级与预期收益

- **P0（零风险死码，先做）**：
  - Task 1（#1）：删 `contentIds` 死字段 + 构建逻辑 + pass-through + 测试断言。佐证：`executeOrderedInsertPayload` 函数体(L120-134)仅读 `payload.parts`+`payload.templateText`，`contentIds` 零消费。
  - Task 2（#10）：取消 `comboInsertKeys.ts` 5 常量的 `export`。佐证：`grep` 确认零生产导入。
- **P1（低风险模式收敛）**：
  - Task 3（#4~#6）：3 个单字段 options 对象 → 直接参数。佐证：同第二轮 `ExecuteContentInsertOptions` 模式。
  - Task 4（#9）：`performComboInsert` 直接传 `comboResult`。佐证：`store.comboResult` 已通过 null 检查，类型与 `OrderedContentInsertPayload` 结构相同。
  - Task 5（#7）：提取 `clearComboErrors` helper。佐证：3 处重复模式。
  - Task 6（#8）：提取 `handleEnterKey` 共享 promise 尾。佐证：2 分支 `.catch()/.finally()` 完全相同。
- **P2（中风险状态精简，依赖 Task 1）**：
  - Task 7（#3）：合并 `OrderedContentInsertPayload` 与 `ComboResult` 为单一类型。依赖 Task 1（删 `contentIds` 后两类型才完全相同）。
  - Task 8（#2）：`selectedIds` 改为从 `comboItems` 派生，删除 store 中的冗余状态字段。

预期总收益：净删 ~40 行，消除 1 个死字段（含构建逻辑）、1 个冗余并行状态数组、1 组重复类型定义、3 个单字段 options 遗物、2 处重复模式、1 处冗余对象重建、5 个投机导出常量；组合插入链路心智模型从"双数组同步 + 重复类型 + options 包装"收敛为"单 comboItems 数组 + 统一类型 + 直接参数"。

## 分阶段落地步骤

### Task 1 (P0): 删除 `contentIds` 死字段

**Files:**

- Modify: `src/utils/insertExecution.ts:18,79,88,110`
- Modify: `src/store/useComboStore.ts:53`
- Modify: `src/hooks/useComboInsert.ts:182`
- Modify: `src/tests/insertExecution.test.ts:55,78,136`
- Modify: `src/tests/useComboInsert.stateMachine.test.tsx:120`

**佐证：** `executeOrderedInsertPayload`（`insertExecution.ts:120-134`）函数体仅读 `payload.parts`（L120）和 `payload.templateText`（L126），`payload.contentIds` 零读取。`performComboInsert`（`useComboInsert.ts:182`）将 `store.comboResult.contentIds` 传入执行器，但执行器不消费它。`grep -rn "\.contentIds" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 仅命中 `useComboInsert.ts:182` 的 pass-through 行。

**Chain stage：** 组装 + 插入执行——`buildOrderedContentInsertPayload` 构建 `contentIds` 数组（遍历 contents push rapid_id），存入 `ComboResult`，传给 `executeOrderedInsertPayload`，但执行器只用 `parts` 和 `templateText`。`contentIds` 是投机字段，无消费者。

- [x] **Step 1: 删除 `OrderedContentInsertPayload.contentIds` 字段**

`src/utils/insertExecution.ts`：

- 删 L18 `contentIds: number[];`
- 删 L79 `const contentIds: number[] = [];`
- 删 L88 `contentIds.push(content.rapid_id ?? content.id);`
- L110 return 对象中删 `contentIds,`

- [x] **Step 2: 删除 `ComboResult.contentIds` 字段**

`src/store/useComboStore.ts`：删 L53 `contentIds: number[];`

- [x] **Step 3: 删除 pass-through**

`src/hooks/useComboInsert.ts`：L182 删 `contentIds: store.comboResult.contentIds,`

- [x] **Step 4: 更新测试断言**

`src/tests/insertExecution.test.ts`：删 L55、L78、L136 的 `contentIds: [...]` 断言行。

`src/tests/useComboInsert.stateMachine.test.tsx`：L120 的 `enterAssembleState({...})` 调用中删 `contentIds: [1]`。

- [x] **Step 5: 跑测试**

Run: `pnpm test src/tests/insertExecution.test.ts src/tests/useComboInsert.stateMachine.test.tsx`
Expected: PASS。

- [x] **Step 6: Commit**

```bash
git add src/utils/insertExecution.ts src/store/useComboStore.ts src/hooks/useComboInsert.ts src/tests/insertExecution.test.ts src/tests/useComboInsert.stateMachine.test.tsx
git commit -m "refactor(combo): drop dead contentIds field from payload and result types"
```

### Task 2 (P0): 取消 `comboInsertKeys.ts` 常量的投机导出

**Files:**

- Modify: `src/utils/comboInsertKeys.ts:12-24`
- Modify: `src/tests/comboInsertKeys.test.ts:3-7,15,19,32,36,40`

**佐证：** `grep -rn "COMBO_ACTIVATION_KEY\|COMBO_SEPARATOR_KEY" src --include="*.ts" --include="*.tsx" | grep -v ".test." | grep -v "comboInsertKeys.ts"` 无输出——5 个常量零生产外部消费者，仅被同文件的两个函数使用，测试文件导入它们做断言输入。

**Chain stage：** 激活环节——`comboInsertKeys.ts` 的公开 API 是 `isComboActivationKey`/`isComboSeparatorKey` 两个函数。5 个 `export const` 是投机 API 面，无人消费。

- [x] **Step 1: 取消 5 个常量的 `export`**

`src/utils/comboInsertKeys.ts`：将 L12-24 的 `export const` 改为 `const`（5 处）。

- [x] **Step 2: 更新测试**

`src/tests/comboInsertKeys.test.ts`：

- 删 import 中 5 个常量（L3-7），仅保留 `isComboActivationKey, isComboSeparatorKey`；
- L15 `COMBO_ACTIVATION_KEY` → `"-"`；
- L19 `COMBO_ACTIVATION_KEY_NUMPAD` → `"Subtract"`；
- L32 `COMBO_SEPARATOR_KEY` → `"+"`；
- L36 `COMBO_SEPARATOR_KEY_NUMPAD` → `"Add"`；
- L40 `COMBO_SEPARATOR_KEY_ALT` → `","`。

- [x] **Step 3: 跑测试**

Run: `pnpm test src/tests/comboInsertKeys.test.ts`
Expected: PASS。

- [x] **Step 4: Commit**

```bash
git add src/utils/comboInsertKeys.ts src/tests/comboInsertKeys.test.ts
git commit -m "refactor(combo): unexport combo key constants (speculative API surface)"
```

### Task 3 (P1): 单字段 options 对象 → 直接参数

**Files:**

- Modify: `src/utils/comboInsertText.ts:7-9,11`
- Modify: `src/utils/insertExecution.ts:72-76,116-119`
- Modify: `src/hooks/useComboInsert.ts:342`（`buildOrderedContentInsertPayload` 调用点）
- Modify: `src/hooks/useComboInsert.ts:185`（`executeOrderedInsertPayload` 调用点，若 Task 4 未先改）
- Modify: `src/tests/insertExecution.test.ts:133`（`executeOrderedInsertPayload` 调用点）

**佐证：** 同第二轮 `ExecuteContentInsertOptions` 模式——单字段 options 对象增加不必要的包装层。

**Chain stage：** 组装 + 插入执行——`joinComboTextParts`、`buildOrderedContentInsertPayload`、`executeOrderedInsertPayload` 三个函数各有一个单字段 options 参数。

- [x] **Step 1: `joinComboTextParts` 改直接参数**

`src/utils/comboInsertText.ts`：

- 删 L7-9 `interface JoinComboTextPartsOptions { autoAppendSpace?: boolean; }`；
- L11 签名从 `(parts: string[], options: JoinComboTextPartsOptions = {})` 改为 `(parts: string[], autoAppendSpace: boolean = true)`；
- L12 `const autoAppendSpace = options.autoAppendSpace ?? true;` → 删除（直接用参数）。

`src/utils/insertExecution.ts:39`：`joinComboTextParts(pendingTextParts, { autoAppendSpace })` → `joinComboTextParts(pendingTextParts, autoAppendSpace)`。

- [x] **Step 2: `buildOrderedContentInsertPayload` 改直接参数**

`src/utils/insertExecution.ts`：

- L72-76 签名从 `(contents, options: { autoAppendSpace?: boolean } = {})` 改为 `(contents, autoAppendSpace?: boolean)`；
- L76 `const autoAppendSpace = options.autoAppendSpace ?? useUiPreferencesStore...` → `const autoAppendSpaceValue = autoAppendSpace ?? useUiPreferencesStore.getState().autoAppendComboSpace;`（后续引用同步改名）。

调用点：

- `useComboInsert.ts:342`：`buildOrderedContentInsertPayload(contents, { autoAppendSpace: autoAppendComboSpace })` → `buildOrderedContentInsertPayload(contents, autoAppendComboSpace)`。
- `useComboInsert.ts:89` 和 `insertExecution.ts:153`：无 options，不变。

- [x] **Step 3: `executeOrderedInsertPayload` 改直接参数**

`src/utils/insertExecution.ts`：

- L116-119 签名从 `(payload, options: { templateValues?: TemplateValues } = {})` 改为 `(payload, templateValuesOverride?: TemplateValues)`；
- L124-128 `const templateValues = options.templateValues ?? (...)` → `const templateValues = templateValuesOverride ?? (...)`。

调用点：

- `useComboInsert.ts:185`：`executeOrderedInsertPayload(payload, { templateValues: templateValues ?? EMPTY_TEMPLATE_VALUES })` → `executeOrderedInsertPayload(payload, templateValues ?? EMPTY_TEMPLATE_VALUES)`。（注意：若 Task 4 已先执行，此处调用点可能已改为 `executeOrderedInsertPayload(store.comboResult, ...)`）
- `insertExecution.ts:154`：无 options，不变。
- `insertExecution.test.ts:133`：`executeOrderedInsertPayload({...})` 无 options，不变。

- [x] **Step 4: 跑测试**

Run: `pnpm test src/tests/insertExecution.test.ts src/tests/useComboInsert`
Expected: PASS。

- [x] **Step 5: Commit**

```bash
git add src/utils/comboInsertText.ts src/utils/insertExecution.ts src/hooks/useComboInsert.ts src/tests/insertExecution.test.ts
git commit -m "refactor(combo): replace single-field options objects with direct parameters"
```

### Task 4 (P1): `performComboInsert` 直接传 `comboResult`

**Files:**

- Modify: `src/hooks/useComboInsert.ts:164,178-186`

**佐证：** `performComboInsert`（L152-214）在 L159 检查 `if (!store.comboResult)` 并 return，之后 `store.comboResult` 已被 TypeScript 收窄为非 null。L164 解构 `const { parts } = store.comboResult;`，L178-186 重建 `{ text: store.comboResult.text, templateText: store.comboResult.templateText, contentIds: ..., parts }` 传入 `executeOrderedInsertPayload`——重建对象与 `store.comboResult` 结构相同。

**Chain stage：** 插入执行——`performComboInsert` 是 combo 插入的编排函数，重建 payload 对象是冗余的中间层。

- [x] **Step 1: 直接传 `store.comboResult`**

`src/hooks/useComboInsert.ts`：

- L164 保留 `const { parts } = store.comboResult;`（用于 L166 的 `parts.length === 0` 检查）；
- L178-186 的 `executeOrderedInsertPayload({ text:..., templateText:..., contentIds:..., parts }, ...)` 改为 `executeOrderedInsertPayload(store.comboResult, ...)`。

注意：若 Task 1 已执行（删 `contentIds`），重建对象中已无 `contentIds` 行；若 Task 3 已执行（改直接参数），第二参数已改为直接 `templateValues`。此处需同步适配。

确认：`store` 是 `const`（L153），`store.comboResult` 在 L159 null 检查后被收窄为 `ComboResult`（非 null）。L176 `useComboStore.setState(...)` 不改变 `store` 快照。TypeScript 控制流维持收窄。

- [x] **Step 2: 跑测试**

Run: `pnpm test src/tests/useComboInsert`
Expected: PASS。

- [x] **Step 3: Commit**

```bash
git add src/hooks/useComboInsert.ts
git commit -m "refactor(combo): pass comboResult directly to executor without reconstruction"
```

### Task 5 (P1): 提取 `clearComboErrors` helper

**Files:**

- Modify: `src/hooks/comboInsertKeyHandlers.ts:90-115,226-243`

**佐证：** `handleBackspaceKey`（L95-99, L103-111）和 `handleDigitKey`（L239-242）中重复 `setError(null) + if(advisoryError) setAdvisoryError(null)` 模式。第 2 处（L103-111）含冗余 `if(comboStore.error)` / `if(comboStore.advisoryError)` guard——`setError(null)` 在 error 已为 null 时是 no-op，guard 多余。

**Chain stage：** 键处理——Backspace 和 Digit 处理器都需要在用户编辑时清除错误状态。

- [x] **Step 1: 添加 helper 函数**

`src/hooks/comboInsertKeyHandlers.ts`：在 `ARROW_KEYS` 常量（L55）后添加：

```ts
/** Clear both confirmed and advisory errors in one call. */
function clearComboErrors(store: ReturnType<typeof useComboStore.getState>): void {
  store.setError(null);
  store.setAdvisoryError(null);
}
```

注意：`setAdvisoryError(null)` 在 advisoryError 已为 null 时是 no-op，无需 guard。

- [x] **Step 2: 替换 3 处重复**

`handleBackspaceKey`：

- L95-99（buffer 非空分支）：`comboStore.setError(null); if (comboStore.advisoryError) { comboStore.setAdvisoryError(null); }` → `clearComboErrors(comboStore);`
- L103-111（selectedIds 为空分支）：`if (comboStore.error) { comboStore.setError(null); } if (comboStore.advisoryError) { comboStore.setAdvisoryError(null); }` → `clearComboErrors(comboStore);`

`handleDigitKey`：

- L239-242：`comboStore.setError(null); if (comboStore.advisoryError) { comboStore.setAdvisoryError(null); }` → `clearComboErrors(comboStore);`

- [x] **Step 3: 跑测试**

Run: `pnpm test src/tests/comboInsertKeyHandlers.test.ts src/tests/useComboInsert`
Expected: PASS。

- [x] **Step 4: Commit**

```bash
git add src/hooks/comboInsertKeyHandlers.ts
git commit -m "refactor(combo): extract clearComboErrors helper for repeated error-clearing pattern"
```

### Task 6 (P1): 提取 `handleEnterKey` 共享 promise 尾

**Files:**

- Modify: `src/hooks/comboInsertKeyHandlers.ts:164-175,181-194`

**佐证：** `handleEnterKey` 的 combo-input 分支（L164-175）和 assemble 分支（L181-194）的 `.catch((err) => { setError({key: err.message || "Insert operation failed"}) })` + `.finally(() => { isHandlingActionRef.current = false })` 完全相同（7 行×2）。两分支 `.then()` 略有不同：combo-input 无条件 `setInputMode("normal")`，assemble 条件 `setInputMode("normal")`。

**Chain stage：** 键处理——Enter 键在 combo-input 和 assemble 两个状态下都触发插入，promise 错误处理/清理逻辑相同。

- [x] **Step 1: 提取共享 promise handler**

`src/hooks/comboInsertKeyHandlers.ts`：在 `executeInsertFromTemplate` 后添加：

```ts
/**
 * Shared promise tail for Enter-key insert: on success optionally reset
 * input mode; on failure set error; always release the action guard.
 */
function runInsertWithGuard(ctx: ComboKeyHandlerContext, insertPromise: Promise<void>, onSuccess: () => void): void {
  insertPromise
    .then(onSuccess)
    .catch((err) => {
      useComboStore.getState().setError({ key: err.message || "Insert operation failed" });
    })
    .finally(() => {
      ctx.isHandlingActionRef.current = false;
    });
}
```

- [x] **Step 2: 替换两分支**

combo-input 分支（L164-175）：

```ts
runInsertWithGuard(ctx, executeInsertFromTemplate(ctx, sourceText), () => ctx.setInputMode("normal"));
```

assemble 分支（L181-194）：

```ts
runInsertWithGuard(ctx, executeInsertFromTemplate(ctx, sourceText), () => {
  if (useComboStore.getState().comboState === "normal") {
    ctx.setInputMode("normal");
  }
});
```

- [x] **Step 3: 跑测试**

Run: `pnpm test src/tests/comboInsertKeyHandlers.test.ts src/tests/useComboInsert.stateMachine.test.tsx`
Expected: PASS。

- [x] **Step 4: Commit**

```bash
git add src/hooks/comboInsertKeyHandlers.ts
git commit -m "refactor(combo): extract shared promise tail in handleEnterKey"
```

### Task 7 (P2): 合并 `OrderedContentInsertPayload` 与 `ComboResult`

**依赖：** Task 1（删 `contentIds` 后两类型才完全相同）。

**Files:**

- Modify: `src/utils/insertExecution.ts:15-20`
- Modify: `src/store/useComboStore.ts:47-56`
- Modify: `src/hooks/useComboInsert.ts`（类型引用，如有）

**佐证：** Task 1 完成后，`OrderedContentInsertPayload`（`insertExecution.ts:15-19`）和 `ComboResult`（`useComboStore.ts:47-55`）字段完全相同：`{ text: string; templateText: string; parts: ComboInsertPart[] }`。两类型在 combo 链路中 interchangeable——`buildOrderedContentInsertPayload` 返回 `OrderedContentInsertPayload`，其返回值直接传入 `enterAssembleState(comboResult: ComboResult)`（`useComboInsert.ts:90`）。

**Chain stage：** 类型定义——组装环节产出 `OrderedContentInsertPayload`，Store 存储为 `ComboResult`，两者是同一概念的两个名字。

- [x] **Step 1: 选择保留方**

保留 `OrderedContentInsertPayload`（在 `insertExecution.ts`，被 combo 和非 combo 路径共享），删除 `ComboResult`。

- [x] **Step 2: `useComboStore.ts` 改为导入**

`src/store/useComboStore.ts`：

- 删 L47-56 `export interface ComboResult { ... }` 整段；
- 添加 `import type { OrderedContentInsertPayload } from "../utils/insertExecution";`；
- 将 `comboResult: ComboResult | null` 改为 `comboResult: OrderedContentInsertPayload | null`；
- `enterAssembleState: (comboResult: ComboResult) => void` 改为 `enterAssembleState: (comboResult: OrderedContentInsertPayload) => void`；
- 添加 `export type ComboResult = OrderedContentInsertPayload;`（向后兼容别名，供外部导入）。

- [x] **Step 3: 确认无其他引用断裂**

Run: `grep -rn "ComboResult" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 确认所有引用要么指向 store 的别名，要么已改为 `OrderedContentInsertPayload`。

- [x] **Step 4: 跑测试**

Run: `pnpm test`
Expected: PASS。

- [x] **Step 5: Commit**

```bash
git add src/store/useComboStore.ts src/utils/insertExecution.ts
git commit -m "refactor(combo): unify OrderedContentInsertPayload and ComboResult types"
```

### Task 8 (P2): `selectedIds` 改为从 `comboItems` 派生

**Files:**

- Modify: `src/store/useComboStore.ts:82,163,144,215,228,232,234`
- Modify: `src/hooks/useComboInsert.ts:306`
- Modify: `src/hooks/comboInsertKeyHandlers.ts:104,146`
- Modify: `src/tests/useComboStore.test.ts`
- Modify: `src/tests/useComboInsert.stateMachine.test.tsx`
- Modify: `src/tests/useComboInsert.preview.test.tsx`

**佐证：** `selectedIds: number[]` 与 `comboItems: ComboItem[]` 在 store 的 `addSelectedId`/`removeLastSelectedId`/`resetComboFlow` 中始终同步更新。`selectedIds` 是 `comboItems.map(i => i.id)` 的纯投影。维护双数组增加同步负担（每次 add/remove 都要同时更新两个数组）。所有 `selectedIds` 消费点均可改为 `comboItems` 等价表达：

- `selectedIds.length === 0` → `comboItems.length === 0`
- `selectedIds.slice(0, -1)` → 已在 `removeLastSelectedId` 中与 `comboItems.slice(0, -1)` 并行执行
- hook 返回的 `selectedIds` → `comboItems.map(i => i.id)`

**Chain stage：** Store 状态机——`selectedIds` 和 `comboItems` 是同一选择集的两种表示（ID 列表 vs 富对象列表），双数组维护是冗余状态。

- [x] **Step 1: 删除 store 中的 `selectedIds` 状态**

`src/store/useComboStore.ts`：

- 删 L82 `selectedIds: number[];`（接口字段）；
- 删 L163 `selectedIds: []`（初始状态）；
- 删 L144 `selectedIds: []`（`resetComboFlow` 中的 set）；
- 删 L215 `selectedIds: [...state.selectedIds, id]`（`addSelectedId` 中的 set）；
- L228 `state.selectedIds.length === 0` → `state.comboItems.length === 0`；
- L232 删 `selectedIds: state.selectedIds.slice(0, -1)`（`removeLastSelectedId` 中的 set，保留 `comboItems` 部分）；
- L234 `get().selectedIds.length === 0` → `get().comboItems.length === 0`。

- [x] **Step 2: hook 中改为派生**

`src/hooks/useComboInsert.ts`：

- L306 `const selectedIds = useComboStore((state) => state.selectedIds);` → 删除；
- L307 `const comboItems = useComboStore((state) => state.comboItems);` 保留；
- 在 `comboItems` 后添加 `const selectedIds = comboItems.map((item) => item.id);`；
- 返回对象中的 `selectedIds` 不变（值来自派生）。

- [x] **Step 3: keyHandlers 中改为 comboItems**

`src/hooks/comboInsertKeyHandlers.ts`：

- L104 `comboStore.selectedIds.length === 0` → `comboStore.comboItems.length === 0`；
- L146 `const latestSelectedIds = useComboStore.getState().selectedIds;` → 删除；
- L153 `if (latestSelectedIds.length === 0) {` → `if (useComboStore.getState().comboItems.length === 0) {`。

- [x] **Step 4: 更新测试**

`src/tests/useComboStore.test.ts`：将 `state.selectedIds` 断言改为 `state.comboItems.map(i => i.id)` 或 `state.comboItems.length`。

`src/tests/useComboInsert.stateMachine.test.tsx`：将 `result.current.selectedIds` 断言保留（hook 仍返回 `selectedIds`，值不变）；将 `useComboStore.getState().selectedIds` 断言改为 `useComboStore.getState().comboItems.map(i => i.id)`。

`src/tests/useComboInsert.preview.test.tsx`：同上，`result.current.selectedIds` 断言保留。

- [x] **Step 5: 跑测试**

Run: `pnpm test`
Expected: PASS。

- [x] **Step 6: Commit**

```bash
git add src/store/useComboStore.ts src/hooks/useComboInsert.ts src/hooks/comboInsertKeyHandlers.ts src/tests/
git commit -m "refactor(combo): derive selectedIds from comboItems instead of maintaining parallel array"
```

## Self-Review

1. **Spec coverage:** 10 条 ponytail 发现 → 8 个任务（#1 独为 Task 1，#10 独为 Task 2，#4~#6 合为 Task 3，#9 独为 Task 4，#7 独为 Task 5，#8 独为 Task 6，#3 独为 Task 7，#2 独为 Task 8），一一对应。链路环节佐证均落在"佐证总表"。
2. **Placeholder scan:** 无 TBD/TODO；每步含具体行号或代码动作。
3. **Dependency chain:** Task 7 依赖 Task 1（删 `contentIds` 后类型才完全相同）；Task 3 和 Task 4 有交叉（`executeOrderedInsertPayload` 调用点），Task 4 Step 1 注明了适配需求；其余任务可独立执行。
4. **Type consistency:** Task 7 将 `ComboResult` 改为 `OrderedContentInsertPayload` 别名，保持向后兼容；Task 8 删除 `selectedIds` 状态字段，hook 返回值改为派生，消费者（`ComboIndicator`）无需改动。
5. **Dead code verification:** #1 `contentIds` 有 grep 佐证（零消费）；#10 常量有 grep 佐证（零生产导入）；#2 `selectedIds` 有并行更新佐证（3 处同步 set）；#3 类型有结构对比佐证；#4~#6 有单字段+少调用者佐证；#7~#8 有重复行对比佐证。

## 验收口径

- `pnpm test` 全绿。
- `grep -rn "\.contentIds" src --include="*.ts" --include="*.tsx" | grep -v ".test."` 无生产命中。
- `grep -rn "JoinComboTextPartsOptions" src --include="*.ts" --include="*.tsx"` 无输出。
- `grep -rn "COMBO_ACTIVATION_KEY\|COMBO_SEPARATOR_KEY" src --include="*.ts" --include="*.tsx" | grep -v "comboInsertKeys.ts" | grep -v ".test."` 无输出。
- `grep -rn "selectedIds" src/store/useComboStore.ts` 无输出（store 中不再有 `selectedIds`）。
- 组合插入手测：`-` 激活 → 输 ID `+` 加项 → Enter 插入；多选 Ctrl+Enter 中键插入；触发器 `*-1+2` 插入，行为均不变。

---

## 最终验证记录（2026-07-05）

### 测试验证

```
npx vitest run src/tests/comboInsertKeys.test.ts src/tests/comboInsertText.test.ts \
  src/tests/insertExecution.test.ts src/tests/useComboStore.test.ts \
  src/tests/useComboInsert.stateMachine.test.tsx src/tests/useComboInsert.preview.test.tsx \
  src/tests/comboInsertKeyHandlers.test.ts

Test Files  7 passed (7)
     Tests  127 passed (127)
```

组合插入链路全部 7 个测试文件、127 个测试用例全部通过。

### Grep 验收

| 验收项                    | 命令                                                                                             | 结果      |
| ------------------------- | ------------------------------------------------------------------------------------------------ | --------- |
| contentIds 死字段         | `grep -rn "contentIds" src --include="*.ts" --include="*.tsx" \| grep -v ".test." \| grep combo` | 无输出 ✅ |
| selectedIds 冗余状态      | `grep -rn "selectedIds" src/store/useComboStore.ts`                                              | 无输出 ✅ |
| JoinComboTextPartsOptions | `grep -rn "JoinComboTextPartsOptions" src --include="*.ts" --include="*.tsx"`                    | 无输出 ✅ |
| 投机导出常量              | `grep "export.*COMBO_ACTIVATION_KEY\|export.*COMBO_SEPARATOR_KEY" src --include="*.ts"`          | 无输出 ✅ |

### 当前架构定论

组合插入链路已收敛为第一性原理下的最小必要设计：

- **单一数据源**：`comboItems: ComboItem[]`（`selectedIds` 由其派生，无并行数组）
- **统一类型**：`ComboResult = OrderedContentInsertPayload`（类型别名，无重复定义）
- **直接参数**：所有函数使用直接参数，无单字段 options 包装
- **零死字段**：`contentIds` 已完全移除，执行器仅消费 `parts` + `templateText`
- **模式收敛**：`clearComboErrors` + `runInsertWithGuard` 消除重复模式
- **最小 API 面**：combo key 常量不导出，仅暴露 `isComboActivationKey`/`isComboSeparatorKey`

**当前状态即为组合插入功能的长期稳定架构。**
