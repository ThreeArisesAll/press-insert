# 库列表按钮文本 → 图标

## TL;DR

将 LibraryList 中三个按钮（库列表 / 清空当前库 / 创建库）的文本替换为 SVG 图标，移除对应的 3 个 i18n key，并通过 i18n:check 和 tsc 验证。

## 改动文件

| 文件 | 改动 |
|------|------|
| `src/components/icons.tsx` | 新增 `List` 和 `Eraser` 两个 SVG 图标组件 |
| `src/components/LibraryList/AllLibrariesDropdown.tsx` | 按钮文本 → `<List>` 图标 |
| `src/components/LibraryList.tsx` | 清空按钮 → `<Eraser>`，创建按钮 → `<Plus>`（复用已有） |
| `src/i18n/zh.ts` | 删除 `sectionLabel`、`createLabel`、`buttonLabel` 三个 key |
| `src/i18n/en.ts` | 同上 |

## 保留的 i18n key

- `libraryList.title` — 库列表按钮的 tooltip + aria-label
- `libraryList.createNew` — 创建库按钮的 tooltip + aria-label
- `clearLibrary.title` — 清空库按钮的 tooltip + aria-label

## 验证

- ✅ `npm run i18n:check` — 449 keys 完全同步
- ✅ `npx tsc --noEmit` — 零类型错误
