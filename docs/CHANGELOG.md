# CHANGELOG.md

- 库列表横向拖拽重排时，拖到最右侧末尾有时无法成功，表现为例如将 `Keys` 拖到列表末尾时，最终只能落到 `CLI` 前面，不能稳定成为最后一个库
  - 根因：库重排投影仍使用 dnd-kit `onDragMove` 中的 `event.delta` / `active.rect.current.translated` 计算拖拽中心点；而 `LibraryDndContext` 同时启用了 `restrictToFirstScrollableAncestor` modifier，这两个坐标在运行时已经被滚动容器右边界钳制，导致拖拽指针即使已经越过最右侧空隙，投影计算看到的仍是“被夹在容器边缘内”的位置，因此末尾插入位有时永远不会被命中
  - 修复 ✅：库重排改为跟踪原始指针 `clientX`，库排序投影与边缘自动滚动都基于真实指针位置计算，不再依赖经过 modifier 钳制后的拖拽矩形；同时补充回归测试，覆盖“拖拽元素已被右边界夹住，但指针实际已越过末尾”的场景。已在真实 Tauri 运行态验证：将 `Keys` 拖到最右侧后，数据库最终顺序为 `..., CLI, Keys`
  - 验证：`npx vitest run src/tests/LibraryList.dragCancel.test.tsx src/tests/LibraryDndContext.largeListBehavior.test.tsx src/tests/LibraryDndContext.modifiers.test.tsx src/tests/CrossLibraryDrag.e2e.test.tsx` 通过，`npx tsc --noEmit` 通过
  - 提交：`src/components/LibraryList.tsx`、`src/utils/libraryReorder.ts`、`src/tests/LibraryList.dragCancel.test.tsx`
- 当窗口处于 Alway On Top 模式时，插入内容项后，焦点会回到 Press Insert，这不符合预期，预期是焦点回到被插入的应用
  - 修复 ✅：使用 Windows API `SetWindowPos(HWND_TOPMOST, ..., SWP_SHOWWINDOW | SWP_NOACTIVATE)` 显示窗口并置顶，但 `SWP_NOACTIVATE` 标志防止窗口被激活，从而不抢夺焦点。已验证修复有效
  - 提交：`src-tauri/src/shortcut.rs`
- 移除 navbar 的 Direct Insert 开关、Settings modal 中的 Direct Insert 项与 Diagnostics，并清理相关前端状态和 Tauri 命令，Direct Insert 改为默认可用
  - 验证：前端定向 Vitest 70/70 通过，`cargo check --manifest-path src-tauri/Cargo.toml` 通过
  - 提交：`src/App.tsx`、`src/components/NavBar.tsx`、`src/components/modals/SettingsCenterModal.tsx`、`src/hooks/useDesktopSettings.ts`、`src-tauri/src/main.rs`
