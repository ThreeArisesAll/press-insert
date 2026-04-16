# CHANGELOG.md

- 修复：Combo Insert 链路中按 "-" 键时错误触发 ID 确认逻辑
  - 根因：`isComboSeparatorKey` 函数错误地将 `-`（activation key）包含为 separator key，导致在 `combo-input` 状态下按 `-` 时触发 `flushIdBuffer()`
  - 修复 ✅：从 `isComboSeparatorKey` 中移除 `-` 和 numpad `-`，separator key 只保留 `+` 和 numpad `+`
  - 提交：`src/utils/comboInsertKeys.ts`, `src/hooks/useComboInsert.ts`
- 新增：当添加新内容项时，Combined Preview 预览区域自动滚动到底部
  - 修复 ✅：在 ComboIndicator 中使用 `useRef` 引用 `<pre>` 元素，并通过 `useEffect` 监听 `previewText` 变化，自动设置 `scrollTop = scrollHeight`
  - 提交：`src/components/ComboIndicator.tsx`
- 修复：navbar 按钮点击后，在内容列表按 Enter 键会错误触发按钮点击而不是插入内容
  - 根因：`useQuickInsertKeyHandler` 对 BUTTON 元素返回 early 时未阻止默认行为，且按钮点击后焦点未释放导致 Enter 键继续触发按钮
  - 修复 ✅：在 NavBar 所有按钮上添加 `onFocus={blurOnFocus}` 和 `onMouseDown={blurAfterClick}`，双重机制确保按钮永远不会持有焦点（`onFocus` 在 focus 时立即 blur，`setTimeout(blur, 0)` 在点击序列完成后兜底）
  - 提交：`src/components/NavBar.tsx`
- 当窗口处于 Alway On Top 模式时，插入内容项后，焦点会回到 Press Insert，这不符合预期，预期是焦点回到被插入的应用
  - 修复 ✅：使用 Windows API `SetWindowPos(HWND_TOPMOST, ..., SWP_SHOWWINDOW | SWP_NOACTIVATE)` 显示窗口并置顶，但 `SWP_NOACTIVATE` 标志防止窗口被激活，从而不抢夺焦点。已验证修复有效
  - 提交：`src-tauri/src/shortcut.rs`
