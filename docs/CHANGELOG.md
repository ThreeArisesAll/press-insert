# CHANGELOG.md

- 当窗口处于 Alway On Top 模式时，插入内容项后，焦点会回到 Press Insert，这不符合预期，预期是焦点回到被插入的应用
  - 修复 ✅：使用 Windows API `SetWindowPos(HWND_TOPMOST, ..., SWP_SHOWWINDOW | SWP_NOACTIVATE)` 显示窗口并置顶，但 `SWP_NOACTIVATE` 标志防止窗口被激活，从而不抢夺焦点。已验证修复有效
  - 提交：`src-tauri/src/shortcut.rs`
- 移除 navbar 的 Direct Insert 开关、Settings modal 中的 Direct Insert 项与 Diagnostics，并清理相关前端状态和 Tauri 命令，Direct Insert 改为默认可用
  - 验证：前端定向 Vitest 70/70 通过，`cargo check --manifest-path src-tauri/Cargo.toml` 通过
  - 提交：`src/App.tsx`、`src/components/NavBar.tsx`、`src/components/modals/SettingsCenterModal.tsx`、`src/hooks/useDesktopSettings.ts`、`src-tauri/src/main.rs`
