# Debug Session: dropline-offset-bias

## Session Meta

- **Session ID**: `dropline-offset-bias`
- **Created**: 2026-06-02
- **Status**: `[OPEN]`
- **Skill**: TRAE-debugger

## 问题描述（来自用户）

- **问题**: 拖拽内容项排序时，drop line 与光标位置发生明显偏差
- **触发条件**: 光标移动到内容列表区域外部时
- **预期行为**: drop line 应跟随光标位置变化
- **实际行为**: drop line 粘在列表可视区域边缘，无法凭直觉预判落点

## 环境信息

- **OS**: macOS
- **前端框架**: React + TypeScript + Vite
- **拖拽库**: @dnd-kit
- **关键组件**: `ContentList.tsx`, `dragUtils.ts`
- **虚拟化**: react-window (FixedSizeList)

## Hypotheses (3-5 可证伪假设)

### Hypothesis A: `clampedOffset` 硬截断导致插入索引跳变

- **假设内容**: `getVirtualInsertionPlacementFromPointer` 中 `clampedOffset = Math.max(0, Math.min(pointerOffsetInContainer, scrollContainerRect.height))` 在光标越界时将偏移量截断到边界值，导致 `absolutePointerOffset` 跳变到 scrollTop 或 scrollTop+height，进而使 insertionIndex 瞬间跳变到列表边缘
- **验证点**: 在光标移出容器时，`clampedOffset` 是否被截断到 0 或 height，`insertionIndex` 是否跳变到 0 或最大索引
- **证据级别**: 高 — 静态分析已高度怀疑

### Hypothesis B: 自动滚动以最大速度运行放大偏差感

- **假设内容**: 当光标在容器上方/下方时，`getAutoScrollDelta` 的 `intensity` 被 `Math.max(0, Math.min(..., 1))` clamp 到 1，自动滚动以 `AUTO_SCROLL_MAX_STEP_PX`（20px/frame）运行，内容快速滚动但 drop line 始终粘在边缘，放大视觉偏差
- **验证点**: 在光标远离时，`intendedScrollTop`、`actualScrollTop` 是否持续变化，`intensity` 是否被 clamp 到 1

### Hypothesis C: `pointerClientY` 在光标移出后通过 Window 事件更新但未重新计算 insertionIndex

- **假设内容**: `onDragMove` 可能在光标移出列表区域后停止触发，而 Window 事件更新了 `dragPreview.pointerClientY`，但 `insertionIndex` 的计算依赖于 `computeAndApplyDropLine` 的调用时机，可能存在帧级延迟
- **验证点**: `onDragMove` 与 Window `pointermove` 的触发频率是否一致，`computeAndApplyDropLine` 是否在每次 pointermove 后被调用

### Hypothesis D: `listContainerRef` 与滚动容器的 `getBoundingClientRect` 在滚动过程中不同步

- **假设内容**: `scrollContainerRect` 或 `containerRect` 在滚动动画过程中与实际视觉位置存在微小偏差，导致 `scrollContainerOffsetTop` 计算不准确，进而影响 drop line 的 `top` 值
- **验证点**: 在滚动过程中，`scrollContainerRect.top`、`containerRect.top` 与实际元素位置是否存在可测量的偏差

## 调试进度

### Step 3: 插桩阶段 ✅

- [x] `getVirtualInsertionPlacementFromPointer` (dragUtils.ts): 入口记录 `pointerClientY/rectTop/scrollTop/ptrOffset`，三个边缘返回路径各记录 `clampedOffset/absolutePointerOffset/insertionIndex`，二分查找返回记录 `lowerDistance/upperDistance`
- [x] `getAutoScrollDelta` (dragUtils.ts): 顶部/底部边缘记录 `intensity/rawDelta/distanceToTop/distanceToBottom`
- [x] `computeAndApplyDropLine` (ContentList.tsx:1039): 记录最终 `top/insertionIndex/pointerClientY/scrollTop/scrollContainerOffsetTop`
- **插桩修正**: 原始模板使用 `require('fs')`（Node.js 专用），已全部替换为硬编码 URL `http://127.0.0.1:7777/event` 的浏览器兼容版本
- ✅ TypeScript 编译通过（`npx tsc --noEmit` 退出码 0）

### Step 4: 复现与日志收集

- [ ] 用户启动 `npm run tauri:dev` 并打开内容列表
- [ ] 进入手动排序模式，拖拽内容项
- [ ] 将光标移出内容列表区域（向上/向下），触发 drop line 偏差
- [ ] 从 `.dbg/trae-debug-log-dropline-offset-bias.ndjson` 收集日志

### Step 5: 日志分析

- [ ] 从 Debug Server 获取日志（`GET /logs` 或直接读 ndjson 文件）
- [ ] 分析 Hypothesis A/B/C/D 的证据
- [ ] 确认 `clampedOffset` 是否被截断（期望：ptrOffset < 0 或 > rectHeight 时，clampedOffset = 0 或 rectHeight）
- [ ] 确认 `intensity` 是否被 clamp 到 1（期望：光标远离时 intensity ≥ 1）
- [ ] 确认 `insertionIndex` 是否跳变（期望：从正常值跳到 0 或 maxIndex）

## 修复方案（预方案，待证据确认）

**针对 Hypothesis A**:

- 修改 `getVirtualInsertionPlacementFromPointer` 中的 clamp 逻辑：允许 `clampedOffset` 在 `[−edgeZone, scrollContainerRect.height + edgeZone]` 范围内变化，其中 `edgeZone` 为一个可配置的扩展区域（如 50px），使插入索引在光标接近边缘时提前过渡而非跳变
- 或：移除 clamp，改为在计算 `absolutePointerOffset` 后使用平滑插值

**针对 Hypothesis B**:

- 修改 `getAutoScrollDelta` 的 intensity 计算：移除 `Math.max(0, Math.min(..., 1))` clamp，改为使用指数衰减或对数曲线，使滚动速度随距离平滑变化而非突变为最大速度

## 运行记录
