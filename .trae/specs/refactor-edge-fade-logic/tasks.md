# Tasks

- [x] Task 1: 提取遮罩判断逻辑为独立纯函数
  - [x] SubTask 1.1: 在 `LibraryList.tsx` 同级或 `utils` 目录下创建 `computeEdgeFadeVisibility` 纯函数，接受 `{ scrollLeft, scrollWidth, clientWidth }` 参数，返回 `{ hideLeft: boolean, hideRight: boolean }`
  - [x] SubTask 1.2: 函数逻辑：`hideLeft = scrollWidth <= clientWidth || scrollLeft <= 0`，`hideRight = scrollWidth <= clientWidth || scrollLeft + clientWidth >= scrollWidth - 1`

- [x] Task 2: 重构 LibraryList 组件状态与逻辑
  - [x] SubTask 2.1: 将 `showLeftEdgeFade` / `showRightEdgeFade` 状态重命名为 `hideLeftEdgeFade` / `hideRightEdgeFade`，初始值设为 `false`（即默认不隐藏 = 默认显示）
  - [x] SubTask 2.2: 重构 `syncEdgeFades`：调用 `computeEdgeFadeVisibility` 纯函数，将结果映射到 `setHideLeftEdgeFade` / `setHideRightEdgeFade`
  - [x] SubTask 2.3: 重构 `listEdgeMaskStyle`：根据 `hideLeftEdgeFade` / `hideRightEdgeFade` 计算遮罩样式，隐藏时 fade 宽度为 `"0"`，显示时为 `"40px"`
  - [x] SubTask 2.4: 处理 DOM ref 为 null 的情况：保持初始状态（两侧不隐藏），不额外 setState

- [x] Task 3: 编写单元测试
  - [x] SubTask 3.1: 创建 `src/tests/LibraryList.edgeFade.test.tsx`
  - [x] SubTask 3.2: 测试 `computeEdgeFadeVisibility` 纯函数的各种场景：无溢出、左侧起始、右侧末尾、中间位置、精确溢出 1px、空/零值输入
  - [x] SubTask 3.3: 测试组件初始渲染时遮罩默认显示（hideLeft=false, hideRight=false）

# Task Dependencies

- Task 2 depends on Task 1
- Task 3 depends on Task 1
