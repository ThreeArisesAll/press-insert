# 库排序功能实现计划

## Summary

在库列表按钮组中添加左右箭头按钮，实现库的左右移动排序功能。剪贴板历史库始终固定在最左侧，不可移动。

## Current State Analysis

### 关键文件

- **LibraryList.tsx** (line 206-289): 按钮组容器，包含 AllLibrariesDropdown、Rename、Clear、Delete、Create 按钮
- **LibraryList/types.ts** (line 21-30): LibraryListProps 接口，定义按钮回调
- **App.tsx** (line 611-620): LibraryList 使用处，传入 onClearLibrary 等回调
- **icons.tsx**: 图标定义文件，当前无箭头图标
- **i18n/en.ts** & **i18n/zh.ts**: 翻译文件

### 当前按钮顺序（从左到右）

1. AllLibrariesDropdown
2. Rename (非剪贴板历史库时显示)
3. Clear (Eraser 图标)
4. Delete (非剪贴板历史库时显示)
5. Create

### 库数据流

- `useAppStore().libraries`: 完整 Library 对象，含 `id`, `position` 等
- `libraryListData`: 简化版，仅含 `id`, `name`, `contentCount`, `isClipboardHistory`
- 排序基于 `position` 字段，通过 `libraryApi.reorder(libraryIds)` 持久化

## Proposed Changes

### 1. 添加箭头图标

**文件**: `src/components/icons.tsx`

添加 ArrowLeft 和 ArrowRight SVG 图标组件：

```typescript
export const ArrowLeft: React.FC<{ className?: string }> = ({ className = "w-5 h-5" }) => (...)
export const ArrowRight: React.FC<{ className?: string }> = ({ className = "w-5 h-5" }) => (...)
```

### 2. 更新 LibraryListProps 类型

**文件**: `src/components/LibraryList/types.ts`

新增两个回调属性：

```typescript
onMoveLibraryLeft?: (libraryId: string) => void;
onMoveLibraryRight?: (libraryId: string) => void;
```

### 3. 更新 LibraryList 组件

**文件**: `src/components/LibraryList.tsx`

- 导入 ArrowLeft, ArrowRight 图标
- 在 Clear 按钮左侧添加两个新按钮
- 逻辑：
  - Move Left 按钮：当前库不是剪贴板历史库且不是第一个可移动库时可用
  - Move Right 按钮：当前库不是剪贴板历史库且不是最后一个可移动库时可用
  - 按钮禁用状态基于 `customLibraries` 数组中的位置计算

**新增按钮位置**：在 `onClearLibrary` 按钮之前（line 233-254 附近）

### 4. 添加 i18n 翻译

**文件**: `src/i18n/en.ts` 和 `src/i18n/zh.ts`

在 `libraryItem` 下添加：

```typescript
libraryItem: {
  // ... existing
  moveLeft: "Move library left",
  moveRight: "Move library right",
}
```

### 5. 实现 App.tsx 中的移动逻辑

**文件**: `src/App.tsx`

新增 `handleMoveLibraryLeft` 和 `handleMoveLibraryRight` 回调：

```typescript
const handleMoveLibraryLeft = useCallback(
  (libraryId: string) => {
    // 1. 获取完整库列表（带 position）
    // 2. 找到当前库在 customLibraries 中的索引（排除剪贴板历史库）
    // 3. 如果索引 > 0，与前一个库交换 position
    // 4. 调用 libraryApi.reorder() 持久化
    // 5. 更新本地状态
  },
  [...dependencies],
);

const handleMoveLibraryRight = useCallback(
  (libraryId: string) => {
    // 类似逻辑，与后一个库交换
  },
  [...dependencies],
);
```

### 6. 传递 Props

**文件**: `src/App.tsx` (line 611-620)

```tsx
<LibraryList
  libraries={libraryListData}
  selectedLibraryId={selectedLibraryId?.toString() || ""}
  onSelectLibrary={handleSelectLibrary}
  onCreateLibrary={openCreateLibraryModal}
  onLibraryContextMenu={handleLibraryContextMenu}
  onRenameLibrary={handleRenameLibraryClick}
  onDeleteLibrary={handleDeleteLibraryClick}
  onClearLibrary={handleClearLibrary}
  onMoveLibraryLeft={handleMoveLibraryLeft}
  onMoveLibraryRight={handleMoveLibraryRight}
/>
```

## Assumptions & Decisions

1. **剪贴板历史库固定**: 移动逻辑只考虑 `customLibraries`（过滤掉 `isClipboardHistory` 的库）
2. **移动范围限制**: Move Left 仅在库不是第一个可移动库时启用；Move Right 仅在不是最后一个时启用
3. **持久化**: 使用现有的 `libraryApi.reorder()` API，传入新顺序的 libraryId 数组
4. **按钮样式**: 与现有按钮保持一致（h-10 px-3），使用 Tooltip 显示提示

## Verification Steps

1. 启动应用 `npm run tauri:dev`
2. 创建多个自定义库
3. 选中某个自定义库，点击向左/向右按钮验证排序变化
4. 刷新页面验证排序是否持久化
5. 选中剪贴板历史库验证左右按钮不显示
6. 验证左右按钮在边界情况下正确禁用
