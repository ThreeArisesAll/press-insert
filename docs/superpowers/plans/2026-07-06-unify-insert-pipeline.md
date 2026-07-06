# 统一插入链路重构计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将快速插入、组合插入、直接插入收束为一条链路，快速插入和直接插入作为两种触发方式，组合插入降级为插入功能的自然子功能（通过 `+`/`,` 连接多个 Rapid ID），消除单条与组合的人为区分。

**Architecture:** 前端将 `useQuickInsert` + `useComboInsert` 合并为一个统一 hook，原生支持 `+`/`,` 分隔符；将 `useQuickInsertStore` + `useComboStore` 合并为一个统一 store；将 `InputIndicator` + `ComboIndicator` 合并为一个统一指示器组件。后端 `execute_insert_sequence` 已是统一出口，直接插入路径已支持多 ID，基本不动。前端 `insertExecution.ts` 中的单条分支 (`if length === 1`) 被移除，所有数量统一走 `buildOrderedContentInsertPayload` → `executeOrderedInsertPayload` → `comboPerformInsertSequence`。

**Tech Stack:** React 18, TypeScript, Zustand, Tauri (Rust backend), Vitest

## Global Constraints

- 前端测试框架：Vitest + React Testing Library，测试文件放在 `src/tests/` 下
- 后端测试框架：Rust 内置 `#[cfg(test)]` 模块
- i18n 文件：`src/i18n/zh-CN.ts`、`src/i18n/zh-TW.ts`、`src/i18n/en.ts`
- 用户指南键盘映射：`src/i18n/*.ts` 的 `step5Items` 数组
- `InputMode` 类型定义在 `src/types/index.ts`，当前为 `"normal" | "locate" | "combo"`
- 全局键盘事件优先级：ESC 拦截器=100，组合插入=70，快速插入=60，Enter 插入=50
- 后端 Tauri 命令注册在 `src-tauri/src/lib.rs` 或 `src-tauri/src/main.rs`
- `comboPerformInsertSequence` 调用后端 `combo_perform_insert` 命令，该命令已支持任意数量的 parts
- `copyAndPasteContent` 调用后端 `copy_and_paste_content` 命令，专用于单条内容
- 直接插入路径 (`pi_trigger`) 不在本次重构范围内——它已支持多 ID，无需改动

---

## File Structure

### 前端——修改

| 文件                                                      | 职责               | 改动                                                                                         |
| --------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| `src/store/useQuickInsertStore.ts`                        | 统一插入状态机     | 新增 `confirmedIds` 列表和 `addConfirmedId`/`removeLastConfirmedId`/`resetConfirmedIds` 方法 |
| `src/hooks/useQuickInsert.ts`                             | 统一插入 hook      | 吸收 `useComboInsert` 的 `+`/`,` 分隔、多 ID 预览、Backspace 删最后一个 ID 逻辑              |
| `src/components/InputIndicator.tsx`                       | 统一输入指示器     | 吸收 `ComboIndicator` 的多 ID 显示、文件计数、`+`/`,` 按键提示                               |
| `src/utils/insertExecution.ts`                            | 插入执行工具       | 移除 `executeOrderedContentInsert` 中的单条分支                                              |
| `src/hooks/useQuickInsertKeyHandler.ts`                   | Enter 键插入处理器 | 移除单条分支，统一用 `executeOrderedContentInsert`                                           |
| `src/hooks/useContentListActions/useMiddleClickInsert.ts` | 中键插入           | 移除单条分支，统一用 `executeOrderedContentInsert`                                           |
| `src/hooks/useAppShellData.ts`                            | AppShell 数据聚合  | 移除 `useComboInsert` 调用，只返回 `quickInsert`                                             |
| `src/AppShell.tsx`                                        | 主布局             | 移除 `ComboIndicator`，只渲染 `InputIndicator`                                               |
| `src/hooks/useEscKeyInterceptor.ts`                       | ESC 拦截器         | 移除 `useComboStore` 引用，改为检查 `useQuickInsertStore` 状态                               |
| `src/types/index.ts`                                      | 类型定义           | `InputMode` 移除 `"combo"`                                                                   |
| `src/store/index.ts`                                      | store 导出         | 移除 `useComboStore` 导出                                                                    |
| `src/hooks/index.ts`                                      | hook 导出          | 移除 `useComboInsert` 导出                                                                   |
| `src/components/index.ts`                                 | 组件导出           | 移除 `ComboIndicator` 导出                                                                   |
| `src/store/useInputModeStore.ts`                          | 输入模式 store     | 无代码改动（`"combo"` 从类型中移除后自动生效）                                               |
| `src/i18n/zh-CN.ts`                                       | 简体中文 i18n      | 更新 `step5Items` 键盘映射                                                                   |
| `src/i18n/zh-TW.ts`                                       | 繁体中文 i18n      | 更新 `step5Items` 键盘映射                                                                   |
| `src/i18n/en.ts`                                          | 英文 i18n          | 更新 `step5Items` 键盘映射                                                                   |

### 前端——删除

| 文件                                  | 原职责                                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/hooks/useComboInsert.ts`         | 组合插入 hook（被 `useQuickInsert` 吸收）                                                                         |
| `src/store/useComboStore.ts`          | 组合插入 store（被 `useQuickInsertStore` 吸收）                                                                   |
| `src/hooks/comboInsertKeyHandlers.ts` | 组合插入按键子处理器（逻辑搬入 `useQuickInsert`）                                                                 |
| `src/utils/comboInsertKeys.ts`        | 组合插入按键工具函数（`isComboActivationKey` 删除，`isComboSeparatorKey` 搬入 `useQuickInsert` 或保留为内联逻辑） |
| `src/components/ComboIndicator.tsx`   | 组合指示器组件（被 `InputIndicator` 吸收）                                                                        |

### 前端——测试修改/删除

| 文件                                                      | 改动                                          |
| --------------------------------------------------------- | --------------------------------------------- |
| `src/tests/useQuickInsert.test.ts`                        | 更新：验证 `+`/`,` 分隔多 ID 行为             |
| `src/tests/useQuickInsert.debounce.test.tsx`              | 更新：验证多 ID 场景下的防抖                  |
| `src/tests/useQuickInsertKeyHandler.test.tsx`             | 更新：验证统一路径                            |
| `src/tests/useQuickInsertKeyHandler.arbitration.test.tsx` | 更新：移除 combo 模式检查                     |
| `src/tests/insertExecution.test.ts`                       | 更新：移除单条分支测试                        |
| `src/tests/useComboInsert.stateMachine.test.tsx`          | 删除（逻辑已搬入 `useQuickInsert` 测试）      |
| `src/tests/useComboInsert.preview.test.tsx`               | 删除（逻辑已搬入 `useQuickInsert` 测试）      |
| `src/tests/useComboStore.test.ts`                         | 删除（逻辑已搬入 `useQuickInsertStore` 测试） |
| `src/tests/comboInsertKeyHandlers.test.ts`                | 删除                                          |
| `src/tests/useQuickInsertWindow.escape.test.tsx`          | 更新：移除 combo 模式引用                     |
| `src/tests/useEscKeyInterceptor.swapMode.test.tsx`        | 更新：移除 combo 引用                         |
| `src/tests/useEscKeyInterceptor.locateMode.test.tsx`      | 更新：移除 combo 引用                         |
| `src/tests/apiReexport.test.ts`                           | 更新：移除 `useComboStore` 导出检查           |

### 后端——无改动

`combo_perform_insert` 和 `copy_and_paste_content` 命令保持不变。`execute_insert_sequence` 已是统一出口。直接插入路径 (`pi_trigger`) 不动。

---

### Task 1: 移除 insertExecution.ts 中的单条分支

**Files:**

- Modify: `src/utils/insertExecution.ts:137-151`
- Test: `src/tests/insertExecution.test.ts`

**Interfaces:**

- Produces: `executeOrderedContentInsert(contents: Array<Content | null | undefined>): Promise<CopyPasteResult | null>` — 不再根据数量分支，统一走 `buildOrderedContentInsertPayload` → `executeOrderedInsertPayload`

**Why first:** 这是最低风险的改动，独立于前端 hook/store 重构。移除单条分支后，所有数量的内容都走同一条 `comboPerformInsertSequence` 路径，为后续统一 hook 铺路。

- [ ] **Step 1: 更新现有测试以反映统一路径**

修改 `src/tests/insertExecution.test.ts` 中的 `keeps the single-item insert path for one content item` 测试：

```typescript
it("routes single-item insert through the unified ordered path", async () => {
  const content = createContent({ id: asContentId(9), text_value: "Solo" });

  await executeOrderedContentInsert([content]);

  // Single item now goes through comboPerformInsertSequence, not copyAndPasteContent
  expect(mockResolveTemplateValuesForText).toHaveBeenCalledWith("Solo");
  expect(mockComboPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Solo" }], {});
  expect(mockCopyAndPasteContent).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: 运行测试验证它失败**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/insertExecution.test.ts --reporter=verbose 2>&1 | cat`
Expected: FAIL — `mockCopyAndPasteContent` 被调用而非 `mockComboPerformInsertSequence`

- [ ] **Step 3: 移除单条分支**

将 `src/utils/insertExecution.ts` 中的 `executeOrderedContentInsert` 函数替换为：

```typescript
/**
 * Execute one or more content items in the provided order.
 * All quantities go through the unified ordered insert path.
 */
export async function executeOrderedContentInsert(
  contents: Array<Content | null | undefined>,
): Promise<CopyPasteResult | null> {
  const orderedContents = contents.filter((content): content is Content => Boolean(content));
  if (orderedContents.length === 0) {
    return null;
  }

  const payload = buildOrderedContentInsertPayload(orderedContents);
  return executeOrderedInsertPayload(payload);
}
```

同时删除 `executeContentInsert` 函数（如果其他文件仍引用它，保留并标记 deprecated；但根据分析，`useQuickInsertKeyHandler` 和 `useMiddleClickInsert` 仍直接调用它，这些在 Task 5 中迁移）。

**注意：** 暂时保留 `executeContentInsert` 函数本身，因为 `useQuickInsertKeyHandler.ts` 和 `useMiddleClickInsert.ts` 仍在调用它。只移除 `executeOrderedContentInsert` 中的单条分支。

- [ ] **Step 4: 运行测试验证通过**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/insertExecution.test.ts --reporter=verbose 2>&1 | cat`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/utils/insertExecution.ts src/tests/insertExecution.test.ts && git commit -m "refactor: remove single-item branch in executeOrderedContentInsert

All content quantities now go through buildOrderedContentInsertPayload →
executeOrderedInsertPayload → comboPerformInsertSequence. The single-item
short-circuit via copyAndPasteContent is removed."
```

---

### Task 2: 更新 useQuickInsertKeyHandler 和 useMiddleClickInsert 统一路径

**Files:**

- Modify: `src/hooks/useQuickInsertKeyHandler.ts:93-96`
- Modify: `src/hooks/useContentListActions/useMiddleClickInsert.ts:86-94`
- Test: `src/tests/useQuickInsertKeyHandler.test.tsx`
- Test: `src/tests/useQuickInsertKeyHandler.arbitration.test.tsx`

**Interfaces:**

- Consumes: `executeOrderedContentInsert` from Task 1 (now always uses unified path)

- [ ] **Step 1: 更新 useQuickInsertKeyHandler 测试**

在 `src/tests/useQuickInsertKeyHandler.test.tsx` 中，找到验证 `copy_and_paste_content` 被调用的测试，改为验证 `combo_perform_insert` 被调用：

```typescript
it("handles Enter in normal mode to trigger quick insert", async () => {
  renderHook(() => useQuickInsertKeyHandler());

  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

  await waitFor(() => {
    expect(mockInvoke).toHaveBeenCalledWith(
      "combo_perform_insert",
      expect.objectContaining({ parts: expect.arrayContaining([expect.objectContaining({ kind: "text" })]) }),
    );
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsertKeyHandler.test.tsx --reporter=verbose 2>&1 | cat`
Expected: FAIL — 仍在调用 `copy_and_paste_content`

- [ ] **Step 3: 修改 useQuickInsertKeyHandler**

将 `src/hooks/useQuickInsertKeyHandler.ts` 中的 Enter 处理逻辑统一：

```typescript
import { executeOrderedContentInsert } from "../utils/insertExecution";
// 移除 executeContentInsert 导入

// ... 在 handleKeyDown 中：

// Fire async insert without blocking the synchronous event dispatch chain
void executeOrderedContentInsert(
  orderedSelectedContents.length > 0 ?
    orderedSelectedContents
  : [useContentDataStore.getState().contents.find((c) => c.id === currentSelectedContentId) ?? null],
)
  .then((result) => {
    if (!result) return;
    if (result.success) {
      playSound("/sounds/success-2.mp3");
    }
    onInserted?.(result);
  })
  .catch((error: unknown) => {
    console.error("[useQuickInsertKeyHandler] Quick insert failed:", error);
    onError?.(error);
  });
```

- [ ] **Step 4: 修改 useMiddleClickInsert**

将 `src/hooks/useContentListActions/useMiddleClickInsert.ts` 中的单条分支移除：

```typescript
import { executeOrderedContentInsert, resolveOrderedSelectionMiddleClickInsert } from "../../utils/insertExecution";
// 移除 executeContentInsert 导入

// ... 在 handleMiddleClickInsert 中：

try {
  const content = contentByIdRef?.current?.get(contentId) ?? contentById.get(contentId);
  const currentOrderedSelectedIds = orderedSelectedContentIdsRef?.current ?? orderedSelectedContentIds;
  const lookupFn = (selectedId: number) =>
    contentByIdRef?.current?.get(selectedId) ?? contentById.get(selectedId) ?? null;

  const { shouldInsertOrderedSelection, orderedContents } = resolveOrderedSelectionMiddleClickInsert(
    contentId,
    currentOrderedSelectedIds,
    lookupFn,
  );

  const contentsToInsert = shouldInsertOrderedSelection ? orderedContents : [content];
  const result = await executeOrderedContentInsert(contentsToInsert);
  if (result?.success) {
    playSound("/sounds/success-2.mp3");
  }
} catch (error) {
  console.error(`[${scope}] Middle click insert failed:`, error);
}
```

- [ ] **Step 5: 运行测试验证通过**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsertKeyHandler.test.tsx src/tests/useQuickInsertKeyHandler.arbitration.test.tsx --reporter=verbose 2>&1 | cat`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/hooks/useQuickInsertKeyHandler.ts src/hooks/useContentListActions/useMiddleClickInsert.ts src/tests/useQuickInsertKeyHandler.test.tsx src/tests/useQuickInsertKeyHandler.arbitration.test.tsx && git commit -m "refactor: unify useQuickInsertKeyHandler and useMiddleClickInsert to always use executeOrderedContentInsert"
```

---

### Task 3: 扩展 useQuickInsertStore 支持多 ID

**Files:**

- Modify: `src/store/useQuickInsertStore.ts`
- Test: `src/tests/useQuickInsertStore.test.ts` (新建，或扩展现有测试)

**Interfaces:**

- Produces: 扩展后的 `useQuickInsertStore` 接口：

```typescript
interface QuickInsertStore {
  // 原有状态
  quickInsertState: QuickInsertFlowState; // "normal" | "inputting" | "insert"
  isInserting: boolean;
  error: QuickInsertError | null;
  advisoryError: QuickInsertError | null;

  // 新增：已确认的 Rapid ID 列表
  confirmedIds: number[];

  // 原有方法
  activateInputMode: () => void;
  enterInsertState: () => void;
  returnToNormal: () => void;
  setError: (error: QuickInsertError | null) => void;
  setAdvisoryError: (error: QuickInsertError | null) => void;

  // 新增方法
  addConfirmedId: (id: number) => void;
  removeLastConfirmedId: () => void;
  clearConfirmedIds: () => void;
}
```

- [ ] **Step 1: 编写 store 新功能的失败测试**

创建 `src/tests/useQuickInsertStore.test.ts`：

```typescript
import { describe, it, expect, beforeEach } from "vitest";
import { useQuickInsertStore } from "../store/useQuickInsertStore";

describe("useQuickInsertStore — multi-ID support", () => {
  beforeEach(() => {
    useQuickInsertStore.getState().returnToNormal();
    useQuickInsertStore.getState().clearConfirmedIds();
  });

  it("starts with empty confirmedIds", () => {
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("addConfirmedId appends to the list", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([1, 2]);
  });

  it("removeLastConfirmedId removes the last entry", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    useQuickInsertStore.getState().removeLastConfirmedId();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([1]);
  });

  it("removeLastConfirmedId is a no-op when empty", () => {
    useQuickInsertStore.getState().removeLastConfirmedId();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("clearConfirmedIds empties the list", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    useQuickInsertStore.getState().clearConfirmedIds();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("returnToNormal clears confirmedIds", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().activateInputMode();
    useQuickInsertStore.getState().returnToNormal();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("activateInputMode clears confirmedIds for a fresh session", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().activateInputMode();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("addConfirmedId clears errors", () => {
    useQuickInsertStore.getState().setError({ key: "test" });
    useQuickInsertStore.getState().addConfirmedId(1);
    expect(useQuickInsertStore.getState().error).toBeNull();
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsertStore.test.ts --reporter=verbose 2>&1 | cat`
Expected: FAIL — `confirmedIds`/`addConfirmedId`/`removeLastConfirmedId`/`clearConfirmedIds` 不存在

- [ ] **Step 3: 实现 store 扩展**

修改 `src/store/useQuickInsertStore.ts`，在 store interface 和 implementation 中添加 `confirmedIds` 及相关方法：

```typescript
interface QuickInsertStore {
  quickInsertState: QuickInsertFlowState;
  isInserting: boolean;
  error: QuickInsertError | null;
  advisoryError: QuickInsertError | null;
  confirmedIds: number[];

  activateInputMode: () => void;
  enterInsertState: () => void;
  returnToNormal: () => void;
  setError: (error: QuickInsertError | null) => void;
  setAdvisoryError: (error: QuickInsertError | null) => void;
  addConfirmedId: (id: number) => void;
  removeLastConfirmedId: () => void;
  clearConfirmedIds: () => void;
}
```

实现中：

- `confirmedIds: []` 初始值
- `activateInputMode`: 同时清空 `confirmedIds`
- `returnToNormal`: 同时清空 `confirmedIds`
- `addConfirmedId`: `set((s) => ({ confirmedIds: [...s.confirmedIds, id], error: null, advisoryError: null }))`
- `removeLastConfirmedId`: `set((s) => ({ confirmedIds: s.confirmedIds.slice(0, -1) }))`
- `clearConfirmedIds`: `set({ confirmedIds: [] })`

- [ ] **Step 4: 运行测试验证通过**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsertStore.test.ts --reporter=verbose 2>&1 | cat`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/store/useQuickInsertStore.ts src/tests/useQuickInsertStore.test.ts && git commit -m "feat: extend useQuickInsertStore with confirmedIds for multi-ID support"
```

---

### Task 4: 统一 useQuickInsert hook 支持 + / , 分隔符

**Files:**

- Modify: `src/hooks/useQuickInsert.ts`
- Test: `src/tests/useQuickInsert.test.ts`
- Test: `src/tests/useQuickInsert.debounce.test.tsx`

**Interfaces:**

- Consumes: 扩展后的 `useQuickInsertStore` (Task 3)
- Produces: 统一后的 `useQuickInsert` hook，返回类型新增 `confirmedIds: number[]`、`displayCount: number`、`fileCount: number`

- [ ] **Step 1: 编写多 ID 输入的失败测试**

在 `src/tests/useQuickInsert.test.ts` 中新增测试：

```typescript
describe("useQuickInsert — multi-ID via + separator", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    act(() => {
      useContentDataStore
        .getState()
        .setContents([
          createContent({ id: asContentId(1), rapid_id: asContentId(1), text_value: "Alpha" }),
          createContent({ id: asContentId(2), rapid_id: asContentId(2), text_value: "Beta" }),
          createContent({ id: asContentId(3), rapid_id: asContentId(3), text_value: "Gamma" }),
        ]);
      useInputModeStore.getState().setInputMode("normal");
      useInputModeStore.getState().setInputBuffer("");
      useQuickInsertStore.getState().returnToNormal();
    });
  });

  it("commits current ID on + and continues inputting", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedIds).toEqual([1]);
    expect(result.current.quickInsertState).toBe("inputting");
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("commits current ID on , and continues inputting", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: ",", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedIds).toEqual([1]);
    expect(result.current.currentIdBuffer).toBe("");
  });

  it("accumulates multiple IDs via +", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedIds).toEqual([1, 2]);
  });

  it("Enter flushes buffer and inserts all confirmed + pending IDs", async () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });

    expect(mockComboPerformInsertSequence).toHaveBeenCalledWith([{ kind: "text", text: "Alpha Beta" }], {});
  });

  it("Backspace removes last confirmed ID when buffer is empty", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    });

    expect(result.current.confirmedIds).toEqual([]);
  });

  it("shows combined preview text for multiple IDs", () => {
    const { result } = renderHook(() => useQuickInsert());

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true, cancelable: true }));
    });

    expect(result.current.previewText).toBe("Alpha Beta");
  });
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsert.test.ts --reporter=verbose 2>&1 | cat`
Expected: FAIL — `+` 键被忽略，`confirmedIds` 不存在

- [ ] **Step 3: 改造 useQuickInsert hook**

在 `src/hooks/useQuickInsert.ts` 中做以下改动：

1. 新增 import `isComboSeparatorKey` from `../utils/comboInsertKeys`（暂时复用，Task 7 清理）
2. 新增 import `buildOrderedContentInsertPayload`, `executeOrderedInsertPayload` from `../utils/insertExecution`
3. 新增 import `useUiPreferencesStore` for `autoAppendComboSpace`
4. 新增 import `createComboPreviewItem` from `../utils/insertExecution`

5. 在 `handleKeyDown` 中新增 `+`/`,` 分隔符处理（在 digit 处理之后、Escape 之前）：

```typescript
// ── Separator key (+ or ,) — commit current ID and continue ──
if (isComboSeparatorKey(key) && store.quickInsertState === "inputting") {
  e.preventDefault();
  e.stopPropagation();

  const buffer = useInputModeStore.getState().inputBuffer;
  if (!buffer) return;

  const targetId = parseInt(buffer, 10);
  if (Number.isNaN(targetId)) return;

  const matchedContent = findContentByRapidIdIndexed(contentIndex, targetId);
  if (!matchedContent) {
    store.setError({ key: "inputIndicator.notFound", params: { id: String(targetId) } });
    return;
  }

  useQuickInsertStore.getState().addConfirmedId(targetId);
  setInputBuffer("");
  return;
}
```

6. 修改 `commitInsert` 以处理多 ID：

```typescript
const commitInsert = useCallback(async () => {
  const store = useQuickInsertStore.getState();
  if (store.isInserting) return;

  const latestContents = useContentDataStore.getState().contents;
  const currentBuffer = useInputModeStore.getState().inputBuffer;

  // Collect all IDs: confirmed + pending buffer
  const allIds: number[] = [...store.confirmedIds];

  if (currentBuffer) {
    const targetId = parseInt(currentBuffer, 10);
    if (Number.isNaN(targetId)) {
      store.setError({ key: "inputIndicator.invalidId" });
      return;
    }

    const matchedContent = findContentByRapidIdIndexed(contentIndex, targetId);
    if (!matchedContent) {
      store.setError({ key: "inputIndicator.notFound", params: { id: String(targetId) } });
      callbacksRef.current?.onNotFound?.(currentBuffer);
      return;
    }
    allIds.push(targetId);
  }

  if (allIds.length === 0) {
    cancel();
    return;
  }

  // Resolve all contents
  const orderedContents = allIds
    .map((id) => findContentByRapidIdIndexed(contentIndex, id))
    .filter((content): content is Content => Boolean(content));

  if (orderedContents.length === 0) {
    cancel();
    return;
  }

  store.enterInsertState();
  setInputBuffer("");

  try {
    const result = await executeOrderedContentInsert(orderedContents);
    if (result?.success) {
      playSound("/sounds/success-2.mp3");
    } else if (result?.needs_manual_paste) {
      enqueueNotification({
        message: result.message || "Manual paste required. Press your configured paste shortcut to paste.",
        type: "info",
      });
    }
  } catch (err) {
    console.error("[useQuickInsert] Failed to insert content:", err);
    callbacksRef.current?.onInsertError?.(err);
  } finally {
    useQuickInsertStore.getState().returnToNormal();
  }
}, [cancel, contentIndex, setInputBuffer, enqueueNotification]);
```

7. 修改 Backspace 处理以支持删除已确认 ID：

```typescript
// ── Backspace ────────────────────────────────────────────────────────
if (key === "Backspace" && store.quickInsertState !== "normal") {
  e.preventDefault();
  const currentBuffer = useInputModeStore.getState().inputBuffer;

  if (currentBuffer.length > 0) {
    setInputBuffer(currentBuffer.slice(0, -1));
    if (store.error) store.setError(null);
    if (store.advisoryError) store.setAdvisoryError(null);
  } else if (useQuickInsertStore.getState().confirmedIds.length > 0) {
    useQuickInsertStore.getState().removeLastConfirmedId();
  } else {
    cancel();
  }
  return;
}
```

8. 修改 preview 计算以支持多 ID：

```typescript
// 已确认 ID 对应的内容列表
const confirmedContents = useMemo(() => {
  return useQuickInsertStore
    .getState()
    .confirmedIds.map((id) => findContentByRapidIdIndexed(contentIndex, id))
    .filter((content): content is Content => Boolean(content));
}, [useQuickInsertStore.getState().confirmedIds, contentIndex, contents]);

// 当前 buffer 匹配的内容
const pendingContent = useMemo<Content | null>(() => {
  if (quickInsertState === "normal" || quickInsertState === "insert") return null;
  if (!inputBuffer) return null;
  const targetId = parseInt(inputBuffer, 10);
  if (isNaN(targetId)) return null;
  return findContentByRapidIdIndexed(contentIndex, targetId);
}, [quickInsertState, inputBuffer, contentIndex, contents]);

// 统一预览文本
const previewText = useMemo(() => {
  const allContents = pendingContent ? [...confirmedContents, pendingContent] : confirmedContents;
  if (allContents.length === 0) return "";
  return buildOrderedContentInsertPayload(allContents, autoAppendComboSpace).text;
}, [confirmedContents, pendingContent, autoAppendComboSpace]);
```

9. 新增返回值 `confirmedIds`, `displayCount`, `fileCount`：

```typescript
return {
  quickInsertState,
  currentIdBuffer: inputBuffer,
  previewText,
  error: error ?? advisoryError,
  isInserting,
  filePath,
  isFile,
  cancel,
  confirmedIds: useQuickInsertStore((s) => s.confirmedIds),
  displayCount: confirmedContents.length + (pendingContent ? 1 : 0),
  fileCount: [...confirmedContents, ...(pendingContent ? [pendingContent] : [])].filter(
    (c) => c.content_type === CONTENT_TYPE.FILE,
  ).length,
};
```

- [ ] **Step 4: 运行测试验证通过**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsert.test.ts src/tests/useQuickInsert.debounce.test.tsx --reporter=verbose 2>&1 | cat`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/hooks/useQuickInsert.ts src/tests/useQuickInsert.test.ts src/tests/useQuickInsert.debounce.test.tsx && git commit -m "feat: unify useQuickInsert to natively support + / , multi-ID input

The hook now accepts + or , as ID separators, committing the current
buffer to confirmedIds and continuing input. Enter flushes the buffer
and inserts all confirmed + pending IDs through executeOrderedContentInsert.
Backspace removes the last confirmed ID when the buffer is empty."
```

---

### Task 5: 统一 InputIndicator 组件

**Files:**

- Modify: `src/components/InputIndicator.tsx`
- Test: 视觉组件，通过现有 hook 测试覆盖

**Interfaces:**

- Consumes: 扩展后的 `useQuickInsert` 返回值（新增 `confirmedIds`, `displayCount`, `fileCount`）

- [ ] **Step 1: 改造 InputIndicator 吸收 ComboIndicator 功能**

修改 `src/components/InputIndicator.tsx`：

1. 新增 props：`confirmedIds: number[]`、`displayCount?: number`、`fileCount?: number`

```typescript
export interface InputIndicatorProps {
  quickInsertState: QuickInsertFlowState;
  currentIdBuffer: string;
  confirmedIds: number[];
  previewText: string;
  error: QuickInsertError | null;
  isInserting: boolean;
  filePath: string | null;
  isFile: boolean;
  displayCount?: number;
  fileCount?: number;
  cancel?: () => void;
  showAnimation?: boolean;
}
```

2. 更新 `INPUT_KEY_HINTS` 以包含 `+`/`,` 提示：

```typescript
const INPUT_KEY_HINTS: KeyHint[] = [
  { key: "Esc", label: "inputIndicator.escCancel" },
  { key: "Backspace", label: "inputIndicator.backspaceDelete" },
  { key: "+ / ,", label: "inputIndicator.addMore" },
  { key: "Enter", label: "inputIndicator.enterInsert" },
];
```

3. 新增 `getRapidIds` 函数（从 `ComboIndicator` 搬来）：

```typescript
function getRapidIds(confirmedIds: number[], currentIdBuffer: string): string {
  const confirmed = confirmedIds.join(" + ");
  const pending = currentIdBuffer;
  if (pending) return confirmed ? `${confirmed} + ${pending}` : pending;
  return confirmed;
}
```

4. 更新 `displayIndex` 使用 `getRapidIds`：

```typescript
const displayIndex = getRapidIds(confirmedIds, currentIdBuffer) || t("inputIndicator.title");
```

5. 新增文件计数显示（从 `ComboIndicator` 搬来）：

在预览区域之后，如果有 `fileCount > 0`，显示文件内容提示：

```tsx
{
  (fileCount ?? 0) > 0 && (
    <div className="mt-2 border-t border-border/20 pt-2">
      <p className="text-xs text-foreground">{t("inputIndicator.fileContentsIncluded", { count: fileCount ?? 0 })}</p>
    </div>
  );
}
```

- [ ] **Step 2: 验证 lint 通过**

Run: `cd /Users/threeaa/Dev/press-insert && npx tsc --noEmit 2>&1 | head -20`
Expected: 无类型错误（或只有预先存在的错误）

- [ ] **Step 3: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/components/InputIndicator.tsx && git commit -m "feat: unify InputIndicator to display multiple IDs and file count

Absorbs ComboIndicator's multi-ID display, file count badge, and + / ,
key hint into the unified indicator component."
```

---

### Task 6: 更新调用方接线

**Files:**

- Modify: `src/hooks/useAppShellData.ts`
- Modify: `src/AppShell.tsx`
- Modify: `src/hooks/useEscKeyInterceptor.ts`
- Modify: `src/types/index.ts`

- [ ] **Step 1: 更新 useAppShellData**

修改 `src/hooks/useAppShellData.ts`：

1. 移除 `useComboInsert` 导入和调用
2. 移除返回值中的 `comboInsert`

```typescript
// 移除: import { useComboInsert } from "./useComboInsert";
// 移除: const comboInsert = useComboInsert();

// 返回值中移除: comboInsert,
```

- [ ] **Step 2: 更新 AppShell**

修改 `src/AppShell.tsx`：

1. 移除 `ComboIndicator` 导入
2. 移除 `<ComboIndicator {...data.comboInsert} />`

```tsx
// 移除: import { ComboIndicator } from "./components/ComboIndicator";
// 移除: <ComboIndicator {...data.comboInsert} />

// 保留: <InputIndicator {...data.quickInsert} />
```

- [ ] **Step 3: 更新 InputMode 类型**

修改 `src/types/index.ts`：

```typescript
export type InputMode = "normal" | "locate";
```

- [ ] **Step 4: 更新 useEscKeyInterceptor**

修改 `src/hooks/useEscKeyInterceptor.ts`：

1. 移除 `useComboStore` 导入
2. 将 combo 状态检查改为 quick insert 状态检查

```typescript
// 移除: import { useComboStore } from "../store/useComboStore";
import { useQuickInsertStore } from "../store/useQuickInsertStore";

const shouldPassthroughEsc = (): boolean => {
  if (useInputModeStore.getState().isLocateMode) {
    return true;
  }
  if (useQuickInsertStore.getState().quickInsertState !== "normal") {
    return true;
  }
  if (useContentUiStore.getState().sharedSwapContentIds.length > 0) {
    return true;
  }
  return false;
};
```

- [ ] **Step 5: 运行现有测试验证无破坏**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/useQuickInsertWindow.escape.test.tsx src/tests/useEscKeyInterceptor.swapMode.test.tsx src/tests/useEscKeyInterceptor.locateMode.test.tsx --reporter=verbose 2>&1 | cat`
Expected: PASS（如有失败，更新测试中的 combo 引用）

- [ ] **Step 6: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/hooks/useAppShellData.ts src/AppShell.tsx src/hooks/useEscKeyInterceptor.ts src/types/index.ts src/tests/ && git commit -m "refactor: wire up callers to unified quick insert, remove combo references

- useAppShellData no longer calls useComboInsert
- AppShell no longer renders ComboIndicator
- InputMode type removes 'combo' variant
- useEscKeyInterceptor checks quickInsertState instead of comboState"
```

---

### Task 7: 删除组合插入死代码

**Files:**

- Delete: `src/hooks/useComboInsert.ts`
- Delete: `src/store/useComboStore.ts`
- Delete: `src/hooks/comboInsertKeyHandlers.ts`
- Delete: `src/components/ComboIndicator.tsx`
- Delete: `src/tests/useComboInsert.stateMachine.test.tsx`
- Delete: `src/tests/useComboInsert.preview.test.tsx`
- Delete: `src/tests/useComboStore.test.ts`
- Delete: `src/tests/comboInsertKeyHandlers.test.ts`
- Modify: `src/utils/comboInsertKeys.ts` — 保留 `isComboSeparatorKey`，删除 `isComboActivationKey`
- Modify: `src/store/index.ts` — 移除 `useComboStore` 导出
- Modify: `src/hooks/index.ts` — 移除 `useComboInsert` 导出
- Modify: `src/components/index.ts` — 移除 `ComboIndicator` 导出
- Modify: `src/utils/insertExecution.ts` — 删除 `executeContentInsert` 函数（如已无引用方）
- Modify: `src/api/insert.ts` — 可选：标记 `copyAndPasteContent` 为 deprecated

- [ ] **Step 1: 确认无残留引用**

Run: `cd /Users/threeaa/Dev/press-insert && grep -r "useComboInsert\|useComboStore\|ComboIndicator\|comboInsertKeyHandlers\|isComboActivationKey" src/ --include="*.ts" --include="*.tsx" | grep -v "tests/" | grep -v ".test."`
Expected: 无输出（所有引用已在 Task 6 中移除）

- [ ] **Step 2: 删除文件**

```bash
cd /Users/threeaa/Dev/press-insert && rm src/hooks/useComboInsert.ts src/store/useComboStore.ts src/hooks/comboInsertKeyHandlers.ts src/components/ComboIndicator.tsx src/tests/useComboInsert.stateMachine.test.tsx src/tests/useComboInsert.preview.test.tsx src/tests/useComboStore.test.ts src/tests/comboInsertKeyHandlers.test.ts
```

- [ ] **Step 3: 清理导出**

修改 `src/store/index.ts`：移除 `useComboStore` 导出和 `ComboState`/`ComboItem`/`ComboResult` 类型导出。

修改 `src/hooks/index.ts`：移除 `useComboInsert` 和 `ComboInsertCallbacks` 导出。

修改 `src/components/index.ts`：移除 `ComboIndicator` 导出。

修改 `src/utils/comboInsertKeys.ts`：删除 `isComboActivationKey` 函数和相关常量。

- [ ] **Step 4: 检查 executeContentInsert 是否仍有引用**

Run: `cd /Users/threeaa/Dev/press-insert && grep -r "executeContentInsert" src/ --include="*.ts" --include="*.tsx" | grep -v ".test."`

如果有引用：保留函数。如果无引用：删除函数和对应的 `copyAndPasteContent` 导入。

- [ ] **Step 5: 更新 apiReexport.test.ts**

修改 `src/tests/apiReexport.test.ts`，移除对 `useComboStore` 导出的检查。

- [ ] **Step 6: 运行全量测试**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run --reporter=verbose 2>&1 | tail -30`
Expected: 所有测试 PASS（如有失败，修复残留引用）

- [ ] **Step 7: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add -A && git commit -m "refactor: delete combo insert dead code

Removed: useComboInsert, useComboStore, comboInsertKeyHandlers,
ComboIndicator, and their tests. Combo insert is no longer a separate
feature — multi-ID input is a natural capability of the unified
useQuickInsert hook."
```

---

### Task 8: 更新 i18n 和用户指南

**Files:**

- Modify: `src/i18n/zh-CN.ts`
- Modify: `src/i18n/zh-TW.ts`
- Modify: `src/i18n/en.ts`

- [ ] **Step 1: 更新键盘映射**

在三个 i18n文件的 `step5Items` 数组中，将组合插入的独立条目合并到快速插入条目中：

**`src/i18n/zh-CN.ts`:**

```typescript
{ keys: "0-9", desc: "快速插入：输入 Rapid ID（可用 + 或 , 连接多个）" },
{ keys: "+ / ,", desc: "快速插入：添加下一个 Rapid ID" },
{ keys: "Enter", desc: "快速插入：确认并插入" },
{ keys: "Backspace", desc: "快速插入：删除最后一位数字或上一个 ID" },
// 删除组合插入的 4 条独立条目
{ keys: "*- 或 --", desc: "直接插入：在任意输入框中输入触发符 + Rapid ID" },
{ keys: "Enter", desc: "直接插入：确认并在光标处插入内容" },
```

**`src/i18n/zh-TW.ts`:**

```typescript
{ keys: "0-9", desc: "快速插入：輸入 Rapid ID（可用 + 或 , 連接多個）" },
{ keys: "+ / ,", desc: "快速插入：添加下一個 Rapid ID" },
{ keys: "Enter", desc: "快速插入：確認並插入" },
{ keys: "Backspace", desc: "快速插入：刪除最後一位數字或上一個 ID" },
// 删除組合插入的 4 條獨立條目
{ keys: "*- 或 --", desc: "直接插入：在任意輸入框中輸入觸發符 + Rapid ID" },
{ keys: "Enter", desc: "直接插入：確認並在游標處插入內容" },
```

**`src/i18n/en.ts`:**

```typescript
{ keys: "0-9", desc: "Quick Insert — type a Rapid ID (use + or , to chain multiple)" },
{ keys: "+ / ,", desc: "Quick Insert — add another Rapid ID" },
{ keys: "Enter", desc: "Quick Insert — confirm and insert" },
{ keys: "Backspace", desc: "Quick Insert — delete last digit or previous ID" },
// Delete the 4 combo insert entries
{ keys: "*- or --", desc: "Direct Insert — in any input field, type a trigger then a Rapid ID" },
{ keys: "Enter", desc: "Direct Insert — confirm and insert at the cursor" },
```

- [ ] **Step 2: 新增 InputIndicator 需要的 i18n key**

确保以下 key 存在于三个 i18n 文件中（从 `comboIndicator.*` 搬来或新建）：

- `inputIndicator.addMore` — "+ / , 添加下一个"
- `inputIndicator.fileContentsIncluded` — "包含 {count} 个文件内容"

- [ ] **Step 3: 运行测试验证**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run --reporter=verbose 2>&1 | tail -30`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
cd /Users/threeaa/Dev/press-insert && git add src/i18n/ && git commit -m "docs: update i18n keyboard map for unified insert pipeline

Combo insert is no longer listed as a separate feature. Quick Insert
entry now documents + / , as the multi-ID chaining mechanism."
```

---

## Self-Review

### 1. Spec coverage

| 需求                                   | 对应 Task                                                 |
| -------------------------------------- | --------------------------------------------------------- |
| 将插入功能收束为一条链路               | Task 1 (移除单条分支), Task 4 (统一 hook)                 |
| 快速插入和直接插入作为两种触发方式     | Task 4 (快速插入), 直接插入不动 (已支持)                  |
| 不再为组合插入提供专用触发方式（- 键） | Task 4 (hook 不再响应 `-` 激活), Task 7 (删除 combo 代码) |
| 组合插入降级为子功能                   | Task 4 (+ / , 是输入框的自然行为)                         |
| 不区分单条和组合                       | Task 1, 2 (移除所有单条分支)                              |
| 系统默认允许 + / , 组装多个 ID         | Task 3, 4 (store + hook 支持)                             |
| 多条内容按顺序一次性插入               | Task 4 (commitInsert 统一走 executeOrderedContentInsert)  |

**无遗漏。**

### 2. Placeholder scan

- 无 "TBD"、"TODO"、"implement later"
- 每个步骤都有具体代码或具体命令
- 测试代码完整

### 3. Type consistency

- `confirmedIds: number[]` — Task 3 定义，Task 4 使用，Task 5 传入组件 ✓
- `QuickInsertFlowState` — Task 3 不改，Task 4 沿用 `"normal" | "inputting" | "insert"` ✓
- `InputMode` — Task 6 移除 `"combo"`，Task 4 中 hook 不再设置 `"combo"` ✓
- `isComboSeparatorKey` — Task 4 导入使用，Task 7 保留函数本身 ✓
- `executeOrderedContentInsert` — Task 1 修改签名（移除分支），Task 2/4 调用 ✓

**类型一致。**
