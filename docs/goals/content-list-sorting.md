# 内容列表多模式排序

## 目标

在内容列表中增加可切换的排序模式，让用户能够按不同维度排列内容，同时保留现有的星标分组 + 拖拽自定义排序能力。

---

## 功能需求

### 1. 排序模式定义

新增以下排序模式（枚举）：

| 模式             | 排序依据                                      | 第二排序                                              | 说明                        |
| ---------------- | --------------------------------------------- | ----------------------------------------------------- | --------------------------- |
| `manual`（默认） | 星标组 → position → id                        | —                                                     | 现有逻辑，拖拽修改 position |
| `content-type`   | 星标组 → content_type → position → id         | content_type 顺序：text → image → video → audio       |                             |
| `rapid-id`       | 星标组 → rapid_id → id                        | rapid_id 升序，null 值排在末尾                        |                             |
| `content`        | 星标组 → text_value/note_text → position → id | 优先按 text_value 排序，null 时 fallback 到 note_text |                             |

要点：

- **所有模式下星标分组保持在前**（starred 始终在 non-starred 前面），与当前行为一致。
- 非 `manual` 模式时，拖拽 reorder 不可用（列表顺序由排序键决定，不存储 position 变更）。
- 切换到 `manual` 模式时恢复拖拽自定义排序。

### 2. 排序选择器 UI

在内容列表上方添加一个排序模式下拉选择器（或按钮组），包含：

- 当前排序模式的标签
- 点击展开所有可选模式
- 选中后立即切换排序

UI 位置建议：内容列表顶部，搜索框下方或与搜索框同行。

### 3. 状态管理

- 在 `useAppStore` 或 `useContentUiStore` 中新增 `contentSortMode: SortMode` 字段
- 持久化到 localStorage（persist），跨会话保持用户选择
- 添加 action：`setContentSortMode(mode: SortMode)`

### 4. 排序逻辑

修改或替换 `sortContentsForDisplay`，使其接受 `sortMode` 参数：

```typescript
export type SortMode = "manual" | "content-type" | "rapid-id" | "content";

export function sortContentsForDisplay(contents: Content[], sortMode: SortMode): Content[] {
  // 先按星标分组
  // 再按 mode 指定的键排序
  // manual: position → id
  // content-type: content_type → position → id
  // rapid-id: rapid_id → id
  // content: text_value/note_text → position → id
}
```

### 5. 拖拽 reorder 与排序模式的关系

- `manual` 模式：拖拽 reorder 完全可用（现有行为不变）
- 非 `manual` 模式：`@dnd-kit` SortableContext 保留但禁用拖拽（或移除 sortable wrapper），用普通列表替代
  - 在 `ContentList` 中根据 `sortMode` 条件渲染 `SortableContentItem` 或普通 `BaseContentItem`
  - 显示提示文字："切换到手动排序以使用拖拽排序"
- 从非 `manual` 切回 `manual` 时：保持当前的星标/位置状态不变

### 6. 拖拽保持

当用户从 `manual` 切换到其他模式再切回：

- `manual` 模式下的 position 数据在内部保持不变（不因切到其他模式而丢失）
- 切回 `manual` 时恢复到之前的自定义排序状态

### 7. 无障碍与国际化

- 排序选择器按钮/下拉菜单有适当的 aria-label
- 排序模式选项文本通过 i18n 加载

---

## 受影响的文件

| 文件                                              | 变更                                                                  |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `src/utils/contentReorder.ts`                     | 新增 `SortMode` 类型、修改 `sortContentsForDisplay`、新增模式排序函数 |
| `src/components/ContentList/ContentList.tsx`      | 集成排序模式状态、条件渲染 sortable/non-sortable、添加排序 UI         |
| `src/store/useContentStore.ts` / `useAppStore.ts` | 新增 `contentSortMode` 状态与 action                                  |
| `src/i18n/en.ts` + `src/i18n/zh.ts`               | 添加排序模式相关文案                                                  |
| `src/components/ContentList/types.ts`             | 可能需要新增排序相关 props                                            |
| `src/components/ContentList/constants.ts`         | 可能需要添加排序 UI 高度常量                                          |

---

## 非目标（No-go）

- 不修改后端/Rust 侧的排序逻辑（所有排序在前端内存中进行）
- 不在非 `manual` 模式下持久化排序顺序到数据库
- 不改变搜索结果的排序（SearchResultsList 已有独立的 sortMode）
- 不添加新的后端 API

---

## 技术约束

- 前端使用 React + TypeScript、Zustand 状态管理、react-window 虚拟列表
- @dnd-kit 用于拖拽，仅在 `manual` 模式下启用
- 排序选择器 UI 保持简洁，不引入新 UI 组件库
- 注意 `ContentList` 已使用 `useMemo` 缓存 `sortedContents`，需确保 `sortMode` 变化时重新计算
- 修改 `sortContentsForDisplay` 后，调用方（`ContentList.tsx:288`、`useContentStore.ts:293`、`LibraryDndContext.tsx:240`）需相应更新
