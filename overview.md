# macOS 文件对话框类型过滤 + 错误提示可见性 BugFix — 交付摘要

## TL;DR

**第一轮**：增强 `validateMediaFile()` 增加 MIME 类型 + 扩展名校验，防止 macOS 上选错文件类型导致预览失效。
**第二轮**：将错误提示从全局通知 toast（被 modal 遮住）改为 modal 内部 inline 红底错误条。

## 修改文件

| 文件 | 变更 |
|------|------|
| `src/utils/contentImage.ts` | 增强 `validateMediaFile()` — MIME + 扩展名双重校验 |
| `src/tests/contentImage.test.ts` | 新增 14 个测试 (17→31) |
| `src/components/modals/CreateContentModal.tsx` | 新增 `fileTypeError` state + inline 错误显示 |
| `src/components/modals/EditContentModal.tsx` | 新增 `fileTypeError` state + inline 错误显示 |

## 测试结果

| 指标 | 结果 |
|------|------|
| 单元测试 + 回归 | **115/115 passed** |
| TypeScript | **tsc --noEmit clean** |

## 问题 → 修复对照

| 问题 | 修复 |
|------|------|
| macOS 不强制 `accept` 过滤 → 可选 PDF 当图片 | MIME `image/` 前缀 + `.png` 等扩展名校验 |
| 错误通知在 modal 遮罩后看不到 | inline `bg-red-50` 红底错误条显示在 MediaContentField 下 |
