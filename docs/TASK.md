# TASK.md

## TODO

## PROCESSING

## DONE

- 当窗口处于 Alway On Top 模式时，插入内容项后，焦点会回到 Press Insert，这不符合预期，预期是焦点回到被插入的应用
  - 修复 ✅：使用 Windows API `SetWindowPos(HWND_TOPMOST, ..., SWP_SHOWWINDOW | SWP_NOACTIVATE)` 显示窗口并置顶，但 `SWP_NOACTIVATE` 标志防止窗口被激活，从而不抢夺焦点。已验证修复有效
  - 提交：`src-tauri/src/shortcut.rs`
