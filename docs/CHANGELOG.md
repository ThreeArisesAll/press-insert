# CHANGELOG.md

- 库列表横向拖拽重排时，拖到最右侧末尾有时无法成功，表现为例如将 `Keys` 拖到列表末尾时，最终只能落到 `CLI` 前面，不能稳定成为最后一个库
  - 根因：库重排投影仍使用 dnd-kit `onDragMove` 中的 `event.delta` / `active.rect.current.translated` 计算拖拽中心点；而 `LibraryDndContext` 同时启用了 `restrictToFirstScrollableAncestor` modifier，这两个坐标在运行时已经被滚动容器右边界钳制，导致拖拽指针即使已经越过最右侧空隙，投影计算看到的仍是“被夹在容器边缘内”的位置，因此末尾插入位有时永远不会被命中
  - 修复 ✅：库重排改为跟踪原始指针 `clientX`，库排序投影与边缘自动滚动都基于真实指针位置计算，不再依赖经过 modifier 钳制后的拖拽矩形；同时补充回归测试，覆盖“拖拽元素已被右边界夹住，但指针实际已越过末尾”的场景。已在真实 Tauri 运行态验证：将 `Keys` 拖到最右侧后，数据库最终顺序为 `..., CLI, Keys`
  - 验证：`npx vitest run src/tests/LibraryList.dragCancel.test.tsx src/tests/LibraryDndContext.largeListBehavior.test.tsx src/tests/LibraryDndContext.modifiers.test.tsx src/tests/CrossLibraryDrag.e2e.test.tsx` 通过，`npx tsc --noEmit` 通过
  - 提交：`src/components/LibraryList.tsx`、`src/utils/libraryReorder.ts`、`src/tests/LibraryList.dragCancel.test.tsx`
- 当窗口处于 Alway On Top 模式时，插入内容项后，焦点会回到 Press Insert，这不符合预期，预期是焦点回到被插入的应用
  - 修复 ✅：使用 Windows API `SetWindowPos(HWND_TOPMOST, ..., SWP_SHOWWINDOW | SWP_NOACTIVATE)` 显示窗口并置顶，但 `SWP_NOACTIVATE` 标志防止窗口被激活，从而不抢夺焦点。已验证修复有效
  - 提交：`src-tauri/src/shortcut.rs`
- 点击已选中的内容项无法取消选中，必须按 Ctrl 才行
  - 任务：Desired Outcome 为多选逻辑不应影响单选逻辑；约束为不得破坏已实现的多选功能
  - 修复 ✅：新增普通点击专用的单选 toggle 同步逻辑；主列表与搜索结果的普通点击可再次点击已选中项来取消选择，Ctrl 多选路径和多选块折叠行为保持不变
  - 验证：`npx vitest run src/tests/selectedContentSync.test.ts src/tests/ContentList.multiSelect.test.tsx src/tests/SearchResultsList.test.tsx` 通过；`npx tsc --noEmit` 通过
  - 提交：`src/store/selectedContentSync.ts`、`src/components/ContentList/ContentList.tsx`、`src/App.tsx`、`src/tests/ContentList.multiSelect.test.tsx`、`src/tests/selectedContentSync.test.ts`
