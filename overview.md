# Clear Library Contents Feature — 交付总结

## 功能
在库列表和"创建库"按钮之间新增了一个"全部清空"按钮，点击后弹出确认对话框，确认后将当前选中库中的所有内容项全部删除（含图片等媒体文件清理）。

## 实现概览

| 层 | 改动 |
|---|---|
| **Rust 后端** | 新增 `clear_library_contents` Tauri command，逐项删除内容并清理关联图片 |
| **前端 API** | 新增 `clearLibraryContents()` 绑定 |
| **Modal** | 新建 `ClearLibraryModal` 组件，确认后异步调用清空接口 |
| **UI** | LibraryList 中新增清空按钮，带 Tooltip 提示 |
| **数据刷新** | 清空成功后自动更新 store，移除已删除的内容项 |
| **国际化** | 中英文完整翻译 |

## 文件清单

- `src-tauri/src/database/content_repository.rs` — `get_contents_by_library()` + `clear_library_contents()`
- `src-tauri/src/database.rs` — command 注册
- `src-tauri/src/main.rs` — invoke_handler 注册
- `src/api/tauri.ts` — JS 绑定
- `src/i18n/en.ts` / `src/i18n/zh.ts` — 翻译
- `src/store/useModalStore.ts` — 模态框状态
- `src/components/modals/ClearLibraryModal.tsx` — 新组件
- `src/components/modals/index.ts` — 导出
- `src/components/LibraryList/types.ts` — prop 类型
- `src/components/LibraryList.tsx` — 清空按钮
- `src/App.tsx` — 连线

## 验证状态

- ✅ 前端 `npm run build` 通过
- ✅ Rust `cargo check` 通过
- ✅ 已提交两个 commit
