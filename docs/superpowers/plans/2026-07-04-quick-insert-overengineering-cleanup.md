# 快速插入功能过度工程化清理计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 基于第一性原理排查快速插入功能完整链路中的过度工程化问题，删除死代码、消除过度抽象、简化状态机，在不改变任何用户可感知行为的前提下缩减代码体积和认知负担。

**Architecture:** 快速插入链路由 6 个环节组成：(1) 窗口生命周期 `useQuickInsertWindow` → (2) 数字 ID 输入 `useQuickInsert` → (3) 选中项 Enter 插入 `useQuickInsertKeyHandler` → (4) 组合插入 `useComboInsert` → (5) ESC 拦截 `useEscKeyInterceptor` → (6) 全局快捷键 `useGlobalAppShortcuts`。本计划按"死代码 → 过度抽象 → 架构简化"三阶段递进重构，每阶段独立可交付。

**Tech Stack:** React 18 + TypeScript + Zustand + Tauri + Vitest

## Global Constraints

- 不改变任何用户可感知行为（键位、音效、UI 动画、错误提示文案）
- 每个任务结束后 `npm test` 全绿
- 遵循现有 TDD 模式：先删/改测试，再删/改实现
- 删除导出时同步清理 `store/index.ts` 和 `hooks/index.ts` 的 re-export
- 优先删除而非重写

---

## 问题清单与佐证

### 问题 1：死选择器钩子（18 个未使用导出）

**链路环节：** 状态管理层（`useComboStore` / `useQuickInsertStore` / `useInputModeStore`）

**佐证：**

| Store                 | 死选择器                                                                                                                                                                                                                 | 验证方式                                                                                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useComboStore`       | `useComboState`, `useComboSelectedIds`, `useComboItems`, `useComboResult`, `useComboError`, `useIsInserting`, `useIsComboInputMode`, `useIsAssembleState`, `useIsInsertState`, `useComboActions`, `useComboStats` (11个) | grep 全仓库：仅出现在 `useComboStore.ts` 定义处、`store/index.ts` re-export、`useComboStore.test.ts`。无任何组件 import。实际消费者（`useComboInsert`）直接用 `useComboStore((s) => s.xxx)` |
| `useQuickInsertStore` | `useQuickInsertFlowState`, `useQuickInsertError`, `useIsQuickInserting` (3个)                                                                                                                                            | grep 全仓库：仅出现在 `useQuickInsertStore.ts` 定义处、`store/index.ts` re-export。无任何组件 import                                                                                        |
| `useInputModeStore`   | `useInputMode`, `useInputBuffer`, `useIsLocateMode`, `useInputActions` (4个)                                                                                                                                             | grep 全仓库：仅出现在 `useInputModeStore.ts` 定义处、`store/index.ts` re-export。无任何组件 import                                                                                          |

**第一性原理：** Zustand 已提供 `useStore((s) => s.xxx)` 内联选择器语法。预构建选择器钩子增加了一层间接引用，但无任何消费者使用。一个没有人调用的函数就是死代码。

### 问题 2：死 Store 方法（`useComboStore`）

**链路环节：** 状态管理层（`useComboStore`）

**佐证：**

| 方法                | 位置                   | 验证                                                                                                                                                                                                  |
| ------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enterInsertState`  | `useComboStore.ts:255` | grep：仅 `useComboStore.test.ts:91` 和 `useEscKeyInterceptor.locateMode.test.tsx:394` 调用。生产代码中 `useComboInsert` 用 `useComboStore.setState({ isInserting: true })` 直接绕过此方法（line 226） |
| `getComboItemCount` | `useComboStore.ts:378` | grep：仅 `useComboStore.ts` 定义和 `useComboStore.test.ts`。实际计数由 `useComboInsert` 的 `useMemo` 完成（line 399）                                                                                 |
| `getTextItemCount`  | `useComboStore.ts:386` | 同上                                                                                                                                                                                                  |
| `getFileItemCount`  | `useComboStore.ts:394` | 同上                                                                                                                                                                                                  |
| `removeSelectedId`  | `useComboStore.ts:310` | grep：仅 store 定义和测试。生产中仅用 `removeLastSelectedId`                                                                                                                                          |
| `clearSelectedIds`  | `useComboStore.ts:330` | 同上                                                                                                                                                                                                  |
| `isIdSelected`      | `useComboStore.ts:337` | 同上                                                                                                                                                                                                  |
| `getLastSelectedId` | `useComboStore.ts:345` | 同上                                                                                                                                                                                                  |

**第一性原理：** Store 方法是公共 API。没有调用者的 API 是维护负担——每次 Store 重构都要考虑这些方法，但它们不产生任何价值。

### 问题 3：死 Store 方法（`useInputModeStore`）

**链路环节：** 状态管理层（`useInputModeStore`）

**佐证：**

| 方法                   | 位置                      | 验证                                                                                                                                   |
| ---------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `appendInputBuffer`    | `useInputModeStore.ts:33` | grep：仅 store 定义和 `useInputModeStore.test.ts`。实际 buffer 操作通过 `createRapidIdBufferController` 调用 `setInputBuffer` 直接写入 |
| `backspaceInputBuffer` | `useInputModeStore.ts:34` | 同上                                                                                                                                   |
| `clearInputBuffer`     | `useInputModeStore.ts:35` | 同上                                                                                                                                   |
| `resetInputState`      | `useInputModeStore.ts:37` | grep：仅 store 定义和 `useInputModeStore.test.ts`                                                                                      |

### 问题 4：死向后兼容导出（`useQuickInsert`）

**链路环节：** 输入处理层（`useQuickInsert`）

**佐证：**

| 函数                | 位置                    | 注释                              | 验证                                                                                  |
| ------------------- | ----------------------- | --------------------------------- | ------------------------------------------------------------------------------------- |
| `isValidContentId`  | `useQuickInsert.ts:408` | "kept for backward compatibility" | grep：仅出现在 `useQuickInsert.ts` 定义处和 `hooks/index.ts` re-export。无任何 import |
| `getContentByIndex` | `useQuickInsert.ts:412` | 同上                              | 同上                                                                                  |
| `formatInputBuffer` | `useQuickInsert.ts:416` | 同上                              | 同上                                                                                  |

**第一性原理：** "向后兼容"的导出如果没有任何消费者在 import，就不需要兼容。

### 问题 5：`RapidIdBufferController` — 过度抽象

**链路环节：** 输入处理层（`useQuickInsert` + `useComboInsert` 共享）

**佐证：**

- `rapidIdBuffer.ts`：117 行（含接口 + JSDoc），包装以下操作：
  - `appendRapidIdDigit`：`return options.replace ? digit : buffer + digit;`（一个三元表达式）
  - `parseRapidIdBuffer`：`parseInt(buffer, 10)` + NaN 检查（stdlib 一行）
  - `backspace`：`getValue().slice(0, -1)`（stdlib 一行）
  - `clear`：`setValue("")`（一行）
  - `hasValue`：`getValue().length > 0`（一行）
- 两个接口（`RapidIdBufferAccess`、`RapidIdBufferController`）+ 一个工厂函数 + options 接口
- 在 `useQuickInsert` 中通过 `useMemo` 创建（line 119-122），在 `useComboInsert` 中同样通过 `useMemo` 创建（line 150-152）
- 实际存储后端：quick insert 用 `useInputModeStore.inputBuffer`，combo insert 用 local `useState`

**第一性原理：** Ponytail 阶梯第 3 级——stdlib 已经做到了。`buffer + digit` 和 `parseInt` 是一行代码。控制器模式增加了接口层、工厂层、options 对象，但没有增加任何行为。一个接口只有一个实现（工厂函数），是教科书级的过度抽象。

### 问题 6：`DIGIT_KEY_MAP` — 恒等映射

**链路环节：** 输入处理层（`useQuickInsert` + `useComboInsert` 共享）

**佐证：**

- `digitKeys.ts`：16 行。`Record<string, string>` 映射 "0"→"0", "1"→"1", ..., "9"→"9"
- `isDigitKey(key)`：`return key in DIGIT_KEY_MAP;` — 可替换为 `/^[0-9]$/.test(key)`
- `DIGIT_KEY_MAP[key]` 的所有调用点（`useQuickInsert.ts:236`、`comboInsertKeyHandlers.ts:229`）拿到的值就是 `key` 本身
- 数字键盘键（"Numpad0"-"Numpad9"）不在映射中，所以映射既不支持 numpad，也不是为了 numpad

**第一性原理：** 一个把每个键映射到自身的 Map 就是一个 Set。单字符数字的 Set 就是 `/^[0-9]$/`。

### 问题 7：`findContentByRapidIdIndexed` 的 fallback — 死分支

**链路环节：** 数据查找层（`contentRapidId.ts`）

**佐证：**

```ts
export function findContentByRapidIdIndexed(
  index: ContentRapidIdIndex,
  contents: Content[],
  rapidId: number,
): Content | null {
  return index.get(rapidId) ?? findContentByRapidId(contents, rapidId);
}
```

- `index` 由 `buildContentRapidIdIndex(contents)` 构建——遍历同一个 `contents` 数组
- 如果 item 在 `contents` 中，则一定在 `index` 中。fallback 线性扫描不可能找到 Map 没找到的东西
- 调用点：`useQuickInsert.ts:167,353`、`useComboInsert.ts:55,182,369`——全部传入同一个 `contents` 构建的 `index`

**第一性原理：** 从同一个数组构建的 Map 已包含数组的全部信息。Fallback 线性扫描是 O(n) 的死代码。

### 问题 8：`createComboPreviewItem` 重复定义

**链路环节：** 输入处理层 + 状态管理层

**佐证：**

- `useComboInsert.ts:39-49`：本地函数 `createComboPreviewItem(id, content): ComboItem`
- `insertExecution.ts:192-205`：导出函数 `createComboPreviewItem(id, content)` — 同样的逻辑
- `useComboStore.ts:16`：`import { createComboPreviewItem } from "../utils/insertExecution"` — 使用导出版
- 两份实现完全相同（同样的三元链计算 preview 字段）

**第一性原理：** Ponytail 阶梯第 2 级——已在本代码库中。复用而不是重复实现。

### 问题 9：`contentIndexRef` — 不必要的 ref 同步模式

**链路环节：** 输入处理层（`useQuickInsert`）

**佐证：**

- `useQuickInsert.ts:105-109`：

```ts
const contentIndex = useContentRapidIdIndex(contents);
const contentIndexRef = useRef(contentIndex);
useEffect(() => {
  contentIndexRef.current = contentIndex;
}, [contentIndex]);
```

- `commitInsert`（line 167）使用 `contentIndexRef.current` 做查找
- 但 `commitInsert` 已经在 line 153 直接从 store 读取 `latestContents = useContentDataStore.getState().contents`
- `commitInsert` 只做**一次**查找（line 167），不为单次查找构建整个 Map 索引
- `contentIndex`（useMemo 版）仅对 `matchedContent` 的 live preview 有价值（每次按键重算）

**第一性原理：** 为一次查找构建 Map 索引是 O(n) 建构 + O(1) 查找，而直接线性查找是 O(n)。当 n（contents 数量）不大且只查一次时，直接用 `findContentByRapidId(latestContents, targetId)` 更简单。ref 同步模式是为了避免 callback 重建，但问题本身（用索引做单次查找）就是错误的优化方向。

### 问题 10：`useQuickInsertWindow` 四态状态机 — 死过渡状态

**链路环节：** 窗口生命周期层（`useQuickInsertWindow`）

**佐证：**

- 4 个状态：`"hidden" | "showing" | "visible" | "hiding"`
- 200ms 定时器过渡：`showing → visible`（line 132-137）、`hiding → hidden`（line 160-166）
- 状态消费者：
  - `InsertWindow.tsx:13`：`onStateChange?.(quickInsert.state)` — 但 `onStateChange` prop **从未被任何调用者传入**（grep 确认：`onStateChange` 仅出现在 `InsertWindow.tsx` 自身）
  - `handleEscToHide`（line 256）：检查 `state === "hidden"` — 可用布尔值 `isVisible` 替代
  - `showWindow`（line 121）：`setState("showing")` → 200ms 后 `setState("visible")` — 无消费者区分 "showing" 和 "visible"
  - `hideWindow`（line 154）：`setState("hiding")` → 200ms 后 `setState("hidden")` — 无消费者区分 "hiding" 和 "hidden"
- 返回值 `foregroundWindow` 和 `previousWindow` 也从未被任何组件消费（grep 确认）

**第一性原理：** Ponytail 阶梯第 1 级——这需要存在吗？4 态状态机的存在是为了驱动动画过渡，但没有任何 UI 组件消费这些过渡状态。一个布尔值 `isVisible` 足以驱动 ESC 守卫逻辑。

### 问题 11：`returnToNormal` / `resetState` 语义重复

**链路环节：** 状态管理层（`useQuickInsertStore`）

**佐证：**

- `useQuickInsertStore.ts:118-120`：`returnToNormal: () => { resetFlow(); }`
- `useQuickInsertStore.ts:130-132`：`resetState: () => { resetFlow(); }`
- 两个方法调用同一个内部函数 `resetFlow`，行为完全相同
- `returnToNormal` 在 `useQuickInsert.ts:193` 调用（insert finally 块）
- `resetState` 在 `useQuickInsert.ts:139` 调用（cancel 函数）

**第一性原理：** 两个做完全相同事情的方法是认知负担。

### 问题 12：`buildComboResultFromItems` 重建索引 — 不必要的 O(n) 建构

**链路环节：** 输入处理层（`useComboInsert`）

**佐证：**

- `useComboInsert.ts:51-59`：

```ts
function buildComboResultFromItems(comboItems: ComboItem[]): ComboResult {
  const { contents } = useContentDataStore.getState();
  const contentIndex = buildContentRapidIdIndex(contents);
  const orderedContents = comboItems
    .map((item) => findContentByRapidIdIndexed(contentIndex, contents, item.id) ?? item.content)
    .filter(...);
  return buildOrderedContentInsertPayload(orderedContents);
}
```

- 为查找几个 comboItem 构建全量 contents 的 Map 索引
- `comboItems` 已存储 `item.content`（在 `addSelectedId` 时通过 `createComboPreviewItem` 设置）
- `?? item.content` fallback 说明作者知道索引可能找不到——但 item 自身已有 content

**第一性原理：** 已有数据（`item.content`）无需重新查找。如果担心数据过期，应在数据变更时更新 `comboItems`，而非每次组装时重建索引。

---

## 重构方案

### Phase 1：死代码清除（P0 — 零风险）

**预期收益：** 删除约 200 行死代码，消除 18 个未使用导出，降低 `store/index.ts` 和 `hooks/index.ts` 的 re-export 噪音。

**改动范围：**

- `src/store/useComboStore.ts` — 删除 11 个选择器钩子 + 8 个死方法
- `src/store/useQuickInsertStore.ts` — 删除 3 个选择器钩子 + 合并 `returnToNormal`/`resetState`
- `src/store/useInputModeStore.ts` — 删除 4 个选择器钩子 + 4 个死方法
- `src/store/index.ts` — 清理对应 re-export
- `src/hooks/useQuickInsert.ts` — 删除 3 个向后兼容导出
- `src/hooks/index.ts` — 清理对应 re-export
- 对应测试文件 — 删除测试死方法的用例

### Phase 2：过度抽象消除（P1 — 低风险）

**预期收益：** 删除 `rapidIdBuffer.ts`（117 行）和 `digitKeys.ts`（16 行）两个文件，消除 `findContentByRapidIdIndexed` 的 fallback 死分支，消除 `createComboPreviewItem` 重复定义。总计约 150 行。

**改动范围：**

- `src/utils/digitKeys.ts` — 删除文件，替换为内联 `/^[0-9]$/.test(key)`
- `src/utils/rapidIdBuffer.ts` — 删除文件，在 `useQuickInsert` 和 `useComboInsert` 中内联操作
- `src/utils/contentRapidId.ts` — 简化 `findContentByRapidIdIndexed` 为 `index.get(rapidId) ?? null`
- `src/hooks/useComboInsert.ts` — 删除本地 `createComboPreviewItem`，改用 `insertExecution.ts` 的导出版
- `src/hooks/useQuickInsert.ts` — 移除 `createRapidIdBufferController` 依赖，内联 buffer 操作
- `src/hooks/comboInsertKeyHandlers.ts` — 同上
- 对应测试文件 — 更新/删除

### Phase 3：架构简化（P2 — 中等风险）

**预期收益：** 简化 `useQuickInsertWindow` 从 4 态到布尔值，消除 `contentIndexRef` ref 同步模式，简化 `buildComboResultFromItems`。减少认知负担约 80 行。

**改动范围：**

- `src/hooks/useQuickInsertWindow.ts` — 4 态状态机 → 布尔值 `isVisible`，删除 200ms 定时器
- `src/components/InsertWindow.tsx` — 适配新的布尔状态
- `src/hooks/useQuickInsert.ts` — 删除 `contentIndexRef`，`commitInsert` 改用 `findContentByRapidId` 直接查找
- `src/hooks/useComboInsert.ts` — `buildComboResultFromItems` 直接使用 `item.content`，跳过索引重建

---

## 分阶段落地步骤

### Task 1: 删除 `useComboStore` 死选择器钩子和死方法

**Files:**

- Modify: `src/store/useComboStore.ts`
- Modify: `src/store/index.ts`
- Modify: `src/tests/useComboStore.test.ts`

**Interfaces:**

- Removes from public API: `useComboState`, `useComboSelectedIds`, `useComboItems`, `useComboResult`, `useComboError`, `useIsInserting`, `useIsComboInputMode`, `useIsAssembleState`, `useIsInsertState`, `useComboActions`, `useComboStats`, `enterInsertState`, `getComboItemCount`, `getTextItemCount`, `getFileItemCount`, `removeSelectedId`, `clearSelectedIds`, `isIdSelected`, `getLastSelectedId`

- [ ] **Step 1: 删除 `useComboStore.ts` 中的 11 个选择器钩子（lines 404-487）**

删除从 `// Selector Hooks` 注释块到文件末尾的所有导出函数。

- [ ] **Step 2: 删除 `useComboStore.ts` 中的死方法**

从 `ComboStore` interface 中删除：`enterInsertState`、`getComboItemCount`、`getTextItemCount`、`getFileItemCount`、`removeSelectedId`、`clearSelectedIds`、`isIdSelected`、`getLastSelectedId` 的类型声明。

从 store 实现中删除对应的方法实现。

从 `useComboActions` 中删除对已删方法的引用（如果 `useComboActions` 本身被删则跳过）。

- [ ] **Step 3: 更新 `store/index.ts`**

删除对已删选择器钩子的 re-export（lines 65-75 区域）。

- [ ] **Step 4: 更新 `useComboStore.test.ts`**

删除测试已删方法的 describe 块和 it 用例。

- [ ] **Step 5: 运行测试验证**

Run: `npx vitest run src/tests/useComboStore.test.ts src/tests/storeSplit.smoke.test.ts`
Expected: PASS

- [ ] **Step 6: 全量测试验证**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/store/useComboStore.ts src/store/index.ts src/tests/useComboStore.test.ts
git commit -m "refactor: remove dead selectors and unused methods from useComboStore"
```

### Task 2: 删除 `useQuickInsertStore` 死选择器钩子并合并重复方法

**Files:**

- Modify: `src/store/useQuickInsertStore.ts`
- Modify: `src/store/index.ts`
- Modify: `src/tests/useQuickInsert.test.ts`

**Interfaces:**

- Removes: `useQuickInsertFlowState`, `useQuickInsertError`, `useIsQuickInserting`
- Merges: `resetState` → 统一使用 `returnToNormal`

- [ ] **Step 1: 删除 `useQuickInsertStore.ts` 中的 3 个选择器钩子（lines 140-142）**

- [ ] **Step 2: 合并 `resetState` 到 `returnToNormal`**

删除 `resetState` 方法（interface 声明 + 实现）。将 `useQuickInsert.ts:139` 中的 `store.resetState()` 改为 `store.returnToNormal()`。

- [ ] **Step 3: 更新 `store/index.ts`**

删除对已删选择器钩子的 re-export（lines 81-83 区域）。

- [ ] **Step 4: 运行测试验证**

Run: `npx vitest run src/tests/useQuickInsert.test.ts src/tests/storeSplit.smoke.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/store/useQuickInsertStore.ts src/store/index.ts src/hooks/useQuickInsert.ts src/tests/useQuickInsert.test.ts
git commit -m "refactor: remove dead selectors and merge resetState into returnToNormal"
```

### Task 3: 删除 `useInputModeStore` 死选择器钩子和死方法

**Files:**

- Modify: `src/store/useInputModeStore.ts`
- Modify: `src/store/index.ts`
- Modify: `src/tests/useInputModeStore.test.ts`

**Interfaces:**

- Removes: `useInputMode`, `useInputBuffer`, `useIsLocateMode`, `useInputActions`, `appendInputBuffer`, `backspaceInputBuffer`, `clearInputBuffer`, `resetInputState`

- [ ] **Step 1: 删除 `useInputModeStore.ts` 中的 4 个选择器钩子（lines 40-53）**

- [ ] **Step 2: 删除 `useInputModeStore.ts` 中的 4 个死方法**

从 `InputModeStoreState` interface 中删除：`appendInputBuffer`、`backspaceInputBuffer`、`clearInputBuffer`、`resetInputState`。

从 store 实现中删除对应方法。

- [ ] **Step 3: 更新 `store/index.ts`**

将 line 54 的 re-export 改为仅导出 `useInputModeStore`：

```ts
export { useInputModeStore } from "./useInputModeStore";
```

- [ ] **Step 4: 更新 `useInputModeStore.test.ts`**

删除测试已删方法的 describe 块。

- [ ] **Step 5: 运行测试验证**

Run: `npx vitest run src/tests/useInputModeStore.test.ts src/tests/storeSplit.smoke.test.ts`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/store/useInputModeStore.ts src/store/index.ts src/tests/useInputModeStore.test.ts
git commit -m "refactor: remove dead selectors and unused methods from useInputModeStore"
```

### Task 4: 删除 `useQuickInsert` 死向后兼容导出

**Files:**

- Modify: `src/hooks/useQuickInsert.ts`
- Modify: `src/hooks/index.ts`

**Interfaces:**

- Removes: `isValidContentId`, `getContentByIndex`, `formatInputBuffer`
- Removes re-export: `getContentRapidId` (only re-exported for `isValidContentId`)

- [ ] **Step 1: 删除 `useQuickInsert.ts` 底部的 3 个函数（lines 404-421）**

删除 `// Utility Functions (kept for backward compatibility)` 注释块及其下方的 3 个函数。同时删除仅为此引入的 `getContentRapidId` import（line 10 中检查是否还有其他用途）。

- [ ] **Step 2: 更新 `hooks/index.ts`**

删除对 `isValidContentId`、`getContentByIndex`、`formatInputBuffer` 的 re-export（lines 6-8）。

- [ ] **Step 3: 运行测试验证**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add src/hooks/useQuickInsert.ts src/hooks/index.ts
git commit -m "refactor: remove dead backward-compat exports from useQuickInsert"
```

### Task 5: 用正则替换 `DIGIT_KEY_MAP`

**Files:**

- Delete: `src/utils/digitKeys.ts`
- Modify: `src/hooks/useQuickInsert.ts`
- Modify: `src/hooks/comboInsertKeyHandlers.ts`
- Delete: `src/tests/digitKeys.test.ts`

**Interfaces:**

- Removes: `DIGIT_KEY_MAP`, `isDigitKey`
- Inline replacement: `isDigitKey(key)` → `/^[0-9]$/.test(key)`, `DIGIT_KEY_MAP[key]` → `key`

- [ ] **Step 1: 更新 `useQuickInsert.ts`**

将 `import { DIGIT_KEY_MAP, isDigitKey } from "../utils/digitKeys"` 替换为内联正则。

在 `handleKeyDown` 中：

- `isDigitKey(key)` → `/^[0-9]$/.test(key)`
- `DIGIT_KEY_MAP[key]` → `key`

- [ ] **Step 2: 更新 `comboInsertKeyHandlers.ts`**

将 `import { DIGIT_KEY_MAP } from "../utils/digitKeys"` 替换为内联。

在 `handleDigitKey` 中：

- `DIGIT_KEY_MAP[key]` → `key`

- [ ] **Step 3: 删除 `digitKeys.ts` 和 `digitKeys.test.ts`**

- [ ] **Step 4: 运行测试验证**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git rm src/utils/digitKeys.ts src/tests/digitKeys.test.ts
git add src/hooks/useQuickInsert.ts src/hooks/comboInsertKeyHandlers.ts
git commit -m "refactor: replace DIGIT_KEY_MAP with inline regex"
```

### Task 6: 删除 `RapidIdBufferController` 抽象

**Files:**

- Delete: `src/utils/rapidIdBuffer.ts`
- Modify: `src/hooks/useQuickInsert.ts`
- Modify: `src/hooks/useComboInsert.ts`
- Modify: `src/hooks/comboInsertKeyHandlers.ts`
- Delete: `src/tests/rapidIdBuffer.test.ts`

**Interfaces:**

- Removes: `createRapidIdBufferController`, `RapidIdBufferController`, `RapidIdBufferAccess`, `RapidIdBufferAppendOptions`, `appendRapidIdDigit`, `parseRapidIdBuffer`
- Inline replacement: buffer 操作直接使用 `setInputBuffer`/`inputBuffer`（quick insert）或 `setCurrentIdBufferValue`/`currentIdBufferRef`（combo insert）

- [ ] **Step 1: 重构 `useQuickInsert.ts` — 移除 buffer controller**

删除 `createRapidIdBufferController` import 和 `idBuffer` useMemo。

在 `handleKeyDown` 的 digit key 分支中，替换 `idBuffer.appendDigit(digit, { replace: shouldReplaceBuffer })` 为：

```ts
const currentBuffer = useInputModeStore.getState().inputBuffer;
const newBuffer = shouldReplaceBuffer ? digit : currentBuffer + digit;
if (newBuffer.length > 16) return;
setInputBuffer(newBuffer);
```

在 backspace 分支中，替换 `idBuffer.backspace()` 为：

```ts
setInputBuffer(useInputModeStore.getState().inputBuffer.slice(0, -1));
```

在 `commitInsert` 中，替换 `idBuffer.parseRapidId()` 为：

```ts
const currentBuffer = useInputModeStore.getState().inputBuffer;
const targetId = currentBuffer ? parseInt(currentBuffer, 10) : null;
if (Number.isNaN(targetId)) return; // ponytail: parseInt returns NaN for empty
```

注意：`parseInt("", 10)` 返回 `NaN`，所以空串检查隐含在 NaN 检查中。

在 `cancel` 和 cleanup effect 中，替换 `idBuffer.clear()` 为 `setInputBuffer("")`。

在 `handleLibraryChange` 中，替换 `idBuffer.hasValue()` 为 `useInputModeStore.getState().inputBuffer.length > 0`。

- [ ] **Step 2: 重构 `useComboInsert.ts` — 移除 buffer controller**

删除 `createRapidIdBufferController` import 和 `idBuffer` useMemo。

在 `flushIdBuffer` 中，替换 `idBuffer.getValue()` 和 `idBuffer.parseRapidId()` 为：

```ts
const buffer = currentIdBufferRef.current;
if (!buffer) return false;
const targetId = parseInt(buffer, 10);
if (Number.isNaN(targetId)) return false;
```

在 `clearIdBuffer` 中，替换 `idBuffer.clear()` 为 `setCurrentIdBufferValue("")`。

在 `pendingPreviewItem` useMemo 中，替换 `idBuffer.parseRapidId()` 为内联 `parseInt`。

- [ ] **Step 3: 重构 `comboInsertKeyHandlers.ts` — 适配 ctx 变更**

`ComboKeyHandlerContext.idBuffer` 字段替换为 `getCurrentBuffer: () => string` 和 `setBuffer: (v: string) => void`。

或者更简单：由于 combo 的 buffer 是 local state（`currentIdBufferRef` + `setCurrentIdBufferValue`），直接在 `handleDigitKey` 和 `handleBackspaceKey` 中通过 `useComboStore.getState()` 和 ctx 传入的 getter/setter 操作。

- [ ] **Step 4: 删除 `rapidIdBuffer.ts` 和 `rapidIdBuffer.test.ts`**

- [ ] **Step 5: 更新 `useQuickInsert.test.ts` 和 `useComboInsert.stateMachine.test.tsx`**

更新 mock 和断言以适配内联 buffer 操作。

- [ ] **Step 6: 运行测试验证**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git rm src/utils/rapidIdBuffer.ts src/tests/rapidIdBuffer.test.ts
git add src/hooks/useQuickInsert.ts src/hooks/useComboInsert.ts src/hooks/comboInsertKeyHandlers.ts src/tests/
git commit -m "refactor: inline RapidIdBufferController, delete rapidIdBuffer.ts"
```

### Task 7: 简化 `findContentByRapidIdIndexed` 并删除重复 `createComboPreviewItem`

**Files:**

- Modify: `src/utils/contentRapidId.ts`
- Modify: `src/hooks/useComboInsert.ts`
- Modify: `src/tests/contentRapidId.test.ts`

**Interfaces:**

- `findContentByRapidIdIndexed` 签名不变，但 fallback 分支删除
- `useComboInsert.ts` 中的本地 `createComboPreviewItem` 删除，改用 `insertExecution.ts` 的导出版

- [ ] **Step 1: 简化 `findContentByRapidIdIndexed`**

```ts
export function findContentByRapidIdIndexed(
  index: ContentRapidIdIndex,
  _contents: Content[], // ponytail: kept in signature to avoid breaking callers, unused
  rapidId: number,
): Content | null {
  return index.get(rapidId) ?? null;
}
```

注意：保留 `contents` 参数以避免破坏所有调用点签名。加 `ponytail:` 注释说明。

或者：如果所有调用点都能轻易改，直接去掉 `contents` 参数。评估调用点数量后决定。

- [ ] **Step 2: 删除 `useComboInsert.ts` 中的本地 `createComboPreviewItem`**

删除 `useComboInsert.ts:39-49` 的本地函数。

添加 import：`import { createComboPreviewItem } from "../utils/insertExecution"`。

在 `pendingPreviewItem` useMemo（line 374）中调用导出版。

注意类型兼容性：本地版返回 `ComboItem`（含 `content: Content`），导出版返回 `{ id, content: Content, isFile, preview }`。检查 `ComboItem` 接口是否兼容——`useComboStore.ts` 的 `ComboItem.content` 是 `Content | null`，而导出版返回 `Content`（非空）。需要确认 `pendingPreviewItem` 上下文中 content 一定非空（是的，因为 `findContentByRapidIdIndexed` 返回 null 时已提前 return）。

- [ ] **Step 3: 更新 `contentRapidId.test.ts`**

删除测试 fallback 分支的用例（如果有）。

- [ ] **Step 4: 运行测试验证**

Run: `npx vitest run src/tests/contentRapidId.test.ts src/tests/useComboInsert.preview.test.tsx src/tests/useComboInsert.stateMachine.test.tsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/utils/contentRapidId.ts src/hooks/useComboInsert.ts src/tests/contentRapidId.test.ts
git commit -m "refactor: simplify findContentByRapidIdIndexed, deduplicate createComboPreviewItem"
```

### Task 8: 简化 `useQuickInsertWindow` 四态状态机

**Files:**

- Modify: `src/hooks/useQuickInsertWindow.ts`
- Modify: `src/components/InsertWindow.tsx`
- Modify: `src/tests/useQuickInsertWindow.behavior.test.tsx`
- Modify: `src/tests/useQuickInsertWindow.escape.test.tsx`
- Modify: `src/tests/useQuickInsertWindow.listenerCleanup.test.tsx`

**Interfaces:**

- `QuickInsertState` type 删除，返回值 `state` 改为 `isVisible: boolean`
- 删除 `foregroundWindow` 和 `previousWindow` 返回值（无消费者）

- [ ] **Step 1: 重构 `useQuickInsertWindow.ts`**

将 4 态状态机替换为布尔值：

```ts
const [isVisible, setIsVisible] = useState(false);
```

`showWindow`：调用 `showInsertWindow()` 后直接 `setIsVisible(true)`，删除 200ms 定时器。
`hideWindow`：调用 `hideInsertWindow()` 后直接 `setIsVisible(false)`，删除 200ms 定时器。

删除 `stateTimeoutRef`、`WINDOW_STATE_TRANSITION_DELAY_MS`。

`handleEscToHide`：将 `state === "hidden"` 改为 `!isVisible`。

返回值改为 `{ isVisible, showWindow, hideWindow }`。删除 `foregroundWindow`、`previousWindow`、`state`。

保留 `onInsertPressed`、`onWindowShown`、`onWindowHidden` 回调（它们有实际逻辑）。

- [ ] **Step 2: 更新 `InsertWindow.tsx`**

删除 `QuickInsertState` import。将 `quickInsert.state` 改为 `quickInsert.isVisible`。

由于 `onStateChange` 从未被传入，可以安全删除该 prop 和对应 useEffect。或者保留 prop 但传布尔值——评估是否需要保持兼容。建议直接删除 `onStateChange`（ponytail: 无调用者的 prop 是死代码）。

- [ ] **Step 3: 更新测试文件**

将所有 `result.current.state === "visible"` 改为 `result.current.isVisible === true`。
删除测试 200ms 过渡的 `vi.advanceTimersByTime` 步骤。

- [ ] **Step 4: 运行测试验证**

Run: `npx vitest run src/tests/useQuickInsertWindow.behavior.test.tsx src/tests/useQuickInsertWindow.escape.test.tsx src/tests/useQuickInsertWindow.listenerCleanup.test.tsx`
Expected: PASS

- [ ] **Step 5: 全量测试验证**

Run: `npx vitest run`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add src/hooks/useQuickInsertWindow.ts src/components/InsertWindow.tsx src/tests/useQuickInsertWindow.*.test.tsx
git commit -m "refactor: simplify useQuickInsertWindow from 4-state machine to boolean"
```

### Task 9: 移除 `contentIndexRef` 模式

**Files:**

- Modify: `src/hooks/useQuickInsert.ts`

**Interfaces:**

- `commitInsert` 不再使用 `contentIndexRef`，改用 `findContentByRapidId` 直接线性查找

- [ ] **Step 1: 重构 `useQuickInsert.ts` 的 `commitInsert`**

删除 `contentIndexRef`（lines 106-109）。

在 `commitInsert` 中，替换：

```ts
const matchedContent = findContentByRapidIdIndexed(contentIndexRef.current, latestContents, targetId);
```

为：

```ts
const matchedContent = findContentByRapidId(latestContents, targetId);
```

从 `commitInsert` 的依赖数组中删除 `contentIndexRef`。

注意：`contentIndex`（useMemo 版）保留，因为 `matchedContent` 的 live preview useMemo（line 342-354）仍需要它。

- [ ] **Step 2: 运行测试验证**

Run: `npx vitest run src/tests/useQuickInsert.test.ts src/tests/useQuickInsert.debounce.test.tsx`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useQuickInsert.ts
git commit -m "refactor: remove contentIndexRef, use direct lookup in commitInsert"
```

### Task 10: 简化 `buildComboResultFromItems`

**Files:**

- Modify: `src/hooks/useComboInsert.ts`

**Interfaces:**

- `buildComboResultFromItems` 直接使用 `item.content`，跳过索引重建

- [ ] **Step 1: 重构 `buildComboResultFromItems`**

```ts
function buildComboResultFromItems(comboItems: ComboItem[]): ComboResult {
  const orderedContents = comboItems
    .map((item) => item.content)
    .filter((content): content is Content => Boolean(content));
  return buildOrderedContentInsertPayload(orderedContents);
}
```

删除 `useContentDataStore`、`buildContentRapidIdIndex`、`findContentByRapidIdIndexed` 的 import（如果不再被其他代码使用）。

注意：`findContentByRapidIdIndexed` 仍在 `flushIdBuffer`（line 182）和 `pendingPreviewItem`（line 369）中使用，所以 import 保留。

- [ ] **Step 2: 运行测试验证**

Run: `npx vitest run src/tests/useComboInsert.stateMachine.test.tsx src/tests/useComboInsert.preview.test.tsx`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useComboInsert.ts
git commit -m "refactor: simplify buildComboResultFromItems, use stored content directly"
```

---

## Self-Review

### 1. Spec coverage

| 问题                                         | 对应 Task    | 状态    |
| -------------------------------------------- | ------------ | ------- |
| 问题 1：死选择器钩子                         | Task 1, 2, 3 | ✅ 覆盖 |
| 问题 2：死 Store 方法（Combo）               | Task 1       | ✅ 覆盖 |
| 问题 3：死 Store 方法（Input）               | Task 3       | ✅ 覆盖 |
| 问题 4：死向后兼容导出                       | Task 4       | ✅ 覆盖 |
| 问题 5：RapidIdBufferController              | Task 6       | ✅ 覆盖 |
| 问题 6：DIGIT_KEY_MAP                        | Task 5       | ✅ 覆盖 |
| 问题 7：findContentByRapidIdIndexed fallback | Task 7       | ✅ 覆盖 |
| 问题 8：createComboPreviewItem 重复          | Task 7       | ✅ 覆盖 |
| 问题 9：contentIndexRef                      | Task 9       | ✅ 覆盖 |
| 问题 10：四态状态机                          | Task 8       | ✅ 覆盖 |
| 问题 11：returnToNormal/resetState 重复      | Task 2       | ✅ 覆盖 |
| 问题 12：buildComboResultFromItems           | Task 10      | ✅ 覆盖 |

### 2. Placeholder scan

无 "TBD"、"TODO"、"implement later"。每个步骤都有具体代码或具体操作指令。

### 3. Type consistency

- `findContentByRapidIdIndexed` 在 Task 7 中签名保持不变（`contents` 参数保留），后续 Task 9 中 `commitInsert` 改用 `findContentByRapidId`（非 indexed 版），不冲突。
- `createComboPreviewItem` 在 Task 7 中统一使用 `insertExecution.ts` 导出版，返回类型 `{ id, content: Content, isFile, preview }` 兼容 `ComboItem`（`content: Content | null` 的子集）。
- `useQuickInsertWindow` 在 Task 8 中返回值从 `state` 改为 `isVisible`，`InsertWindow.tsx` 同步更新。

### 4. 依赖顺序

- Task 1-4 互相独立，可并行。
- Task 5 独立于 1-4。
- Task 6 依赖 Task 5（digitKeys 已删除，避免 import 冲突）。
- Task 7 独立于 5-6。
- Task 8 独立于其他。
- Task 9 依赖 Task 6（buffer controller 已移除后，commitInsert 的 buffer 读取方式已变更）。
- Task 10 独立于其他。

建议执行顺序：1 → 2 → 3 → 4 → 5 → 7 → 6 → 8 → 9 → 10
