/**
 * ContentList 拖拽工具函数模块
 *
 * 本模块包含拖拽相关的纯函数工具，不依赖 React 状态：
 * - 坐标计算函数
 * - 排序able ID 解析函数
 * - 插入位置计算函数
 * - 自动滚动增量计算函数
 * - DropLine 位置计算函数
 *
 * @module ContentList/dragUtils
 */

import { getEventCoordinates } from "@dnd-kit/utilities";
import { Content } from "../../types";
import { AUTO_SCROLL_EDGE_PX, AUTO_SCROLL_MAX_STEP_PX } from "./constants";
import type { DropLineState, VirtualInsertionPlacement } from "./types";
import { evaluateStarGroupReorder, resolveDestinationIndexFromInsertion } from "../../utils/contentReorder";

// ============================================================
// Sortable ID 解析
// ============================================================

/**
 * 从 sortable ID 中提取 libraryId
 * Sortable ID 格式: "contentId-libraryId"
 *
 * @example
 * getLibraryIdFromSortableId("123-456") // returns 456
 * getLibraryIdFromSortableId("invalid") // returns null
 */
export const getLibraryIdFromSortableId = (sortableId: string | null): number | null => {
  if (!sortableId || !sortableId.includes("-")) {
    return null;
  }

  const parts = sortableId.split("-");
  const parsed = Number(parts[parts.length - 1]);
  return Number.isNaN(parsed) ? null : parsed;
};

// ============================================================
// 坐标提取函数
// ============================================================

/**
 * 从 activator event 中获取指针的 Y 坐标
 */
export const getPointerClientYFromActivatorEvent = (event: Event | null | undefined): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.y)) {
    return null;
  }

  return coordinates.y;
};

/**
 * 从 activator event 中获取指针的 X 坐标
 */
export const getPointerClientXFromActivatorEvent = (event: Event | null | undefined): number | null => {
  if (!event) {
    return null;
  }

  const coordinates = getEventCoordinates(event);
  if (!coordinates || Number.isNaN(coordinates.x)) {
    return null;
  }

  return coordinates.x;
};

/**
 * 从 move event（带 delta）中获取指针的 Y 坐标
 */
export const getPointerClientYFromMoveEvent = (
  event: Event | null | undefined,
  deltaY: number | undefined,
): number | null => {
  const baseY = getPointerClientYFromActivatorEvent(event);
  if (baseY == null) {
    return null;
  }
  if (typeof deltaY !== "number" || Number.isNaN(deltaY)) {
    return baseY;
  }
  return baseY + deltaY;
};

/**
 * 从 move event（带 delta）中获取指针的 X 坐标
 */
export const getPointerClientXFromMoveEvent = (
  event: Event | null | undefined,
  deltaX: number | undefined,
): number | null => {
  const baseX = getPointerClientXFromActivatorEvent(event);
  if (baseX == null) {
    return null;
  }
  if (typeof deltaX !== "number" || Number.isNaN(deltaX)) {
    return baseX;
  }
  return baseX + deltaX;
};

// ============================================================
// 虚拟插入位置计算
// ============================================================

/**
 * 根据指针位置计算虚拟插入索引
 * 使用二分查找在 O(log n) 时间内找到最近的插入边界
 */
export const getVirtualInsertionPlacementFromPointer = (
  pointerClientY: number | null,
  scrollContainerRect: DOMRect,
  scrollTop: number,
  insertionOffsets: number[],
): VirtualInsertionPlacement | null => {
  if (pointerClientY == null) {
    return null;
  }

  // #region debug-point A:getVirtual-entry
  fetch("http://127.0.0.1:7777/event", {
    method: "POST",
    body: JSON.stringify({
      sessionId: "dropline-offset-bias",
      runId: "post",
      hypothesisId: "A",
      location: "dragUtils.ts:123",
      msg: "[DEBUG] getVirtual entry",
      data: {
        pointerClientY,
        rectTop: scrollContainerRect.top,
        rectHeight: scrollContainerRect.height,
        scrollTop,
        ptrOffset: pointerClientY - scrollContainerRect.top,
      },
      ts: Date.now(),
    }),
  }).catch(() => {});
  // #endregion

  const pointerOffsetInContainer = pointerClientY - scrollContainerRect.top;
  const clampedOffset = Math.min(pointerOffsetInContainer, scrollContainerRect.height);
  const absolutePointerOffset = scrollTop + clampedOffset;
  const maxIndex = insertionOffsets.length - 1;
  if (maxIndex <= 0) {
    // #region debug-point A:getVirtual-return
    fetch("http://127.0.0.1:7777/event", {
      method: "POST",
      body: JSON.stringify({
        sessionId: "dropline-offset-bias",
        runId: "pre",
        hypothesisId: "A",
        location: "dragUtils.ts:163",
        msg: "[DEBUG] getVirtual return edge",
        data: { path: "maxIndex<=0", clampedOffset, absolutePointerOffset, insertionIndex: 0, scrollTop },
        ts: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
    return { insertionIndex: 0 };
  }

  if (absolutePointerOffset <= insertionOffsets[0]) {
    // #region debug-point A:getVirtual-return
    fetch("http://127.0.0.1:7777/event", {
      method: "POST",
      body: JSON.stringify({
        sessionId: "dropline-offset-bias",
        runId: "pre",
        hypothesisId: "A",
        location: "dragUtils.ts:168",
        msg: "[DEBUG] getVirtual return edge",
        data: { path: "absPtrOffset<=offsets[0]", clampedOffset, absolutePointerOffset, insertionIndex: 0, scrollTop },
        ts: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
    return { insertionIndex: 0 };
  }

  if (absolutePointerOffset >= insertionOffsets[maxIndex]) {
    // #region debug-point A:getVirtual-return
    fetch("http://127.0.0.1:7777/event", {
      method: "POST",
      body: JSON.stringify({
        sessionId: "dropline-offset-bias",
        runId: "pre",
        hypothesisId: "A",
        location: "dragUtils.ts:173",
        msg: "[DEBUG] getVirtual return edge",
        data: {
          path: "absPtrOffset>=offsets[max]",
          clampedOffset,
          absolutePointerOffset,
          insertionIndex: maxIndex,
          scrollTop,
        },
        ts: Date.now(),
      }),
    }).catch(() => {});
    // #endregion
    return { insertionIndex: maxIndex };
  }

  // Find the closest insertion boundary in O(log n).
  let low = 0;
  let high = maxIndex;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (insertionOffsets[mid] < absolutePointerOffset) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const upperIndex = low;
  const lowerIndex = upperIndex - 1;
  const lowerDistance = Math.abs(absolutePointerOffset - insertionOffsets[lowerIndex]);
  const upperDistance = Math.abs(insertionOffsets[upperIndex] - absolutePointerOffset);
  const insertionIndex = upperDistance <= lowerDistance ? upperIndex : lowerIndex;

  // #region debug-point A:getVirtual-return
  fetch("http://127.0.0.1:7777/event", {
    method: "POST",
    body: JSON.stringify({
      sessionId: "dropline-offset-bias",
      runId: "pre",
      hypothesisId: "A",
      location: "dragUtils.ts:280",
      msg: "[DEBUG] getVirtual return binary",
      data: {
        path: "binarySearch",
        clampedOffset,
        absolutePointerOffset,
        insertionIndex,
        scrollTop,
        lowerIndex,
        upperIndex,
        lowerDistance,
        upperDistance,
      },
      ts: Date.now(),
    }),
  }).catch(() => {});
  // #endregion
  return { insertionIndex };
};

// ============================================================
// 自动滚动计算
// ============================================================

/**
 * Direction state for auto-scroll, used to dampen the step size right after
 * the user reverses the auto-scroll direction. WebKit (macOS) carries scroll
 * momentum after a direction change; without this damping, the next programmed
 * scrollTop update would either be swallowed or visibly jitter, causing the
 * drop-line placement to drift away from the cursor.
 */
export type AutoScrollDirection = -1 | 0 | 1;

export interface AutoScrollDirectionState {
  lastNonZeroDirection: AutoScrollDirection;
  framesSinceReversal: number;
}

export interface AutoScrollCooldownOptions {
  /** Number of frames after a direction reversal during which the step is clamped. */
  cooldownFrames?: number;
  /** Maximum step (in px) while inside the cooldown window. */
  cooldownMaxStepPx?: number;
}

const DEFAULT_REVERSAL_COOLDOWN_FRAMES = 5;
const DEFAULT_REVERSAL_COOLDOWN_MAX_STEP_PX = 8;

/**
 * 根据指针位置计算自动滚动增量
 * - 指针靠近顶部边缘：向上滚动（负值）
 * - 指针靠近底部边缘：向下滚动（正值）
 * - 中间区域：不滚动
 * - 当传入 directionState 且与上次非零方向相反时，在 cooldownFrames 帧内将步长
 *   限制到 cooldownMaxStepPx（默认 8px），避免 macOS WebKit 的反向动量抵消我们
 *   的 scrollTop 写入。
 */
export const getAutoScrollDelta = (
  pointerClientY: number | null,
  scrollContainerRect: DOMRect,
  directionState?: AutoScrollDirectionState,
  cooldownOptions?: AutoScrollCooldownOptions,
): number => {
  if (pointerClientY == null || scrollContainerRect.height <= 0) {
    return 0;
  }

  const edge = Math.min(AUTO_SCROLL_EDGE_PX, scrollContainerRect.height / 3);
  const distanceToTop = pointerClientY - scrollContainerRect.top;
  const distanceToBottom = scrollContainerRect.bottom - pointerClientY;

  let rawDelta: number;
  if (distanceToTop < edge) {
    const intensity = Math.max(0, (edge - distanceToTop) / edge);
    rawDelta = -Math.max(1, Math.round(intensity * AUTO_SCROLL_MAX_STEP_PX));
  } else if (distanceToBottom < edge) {
    const intensity = Math.max(0, (edge - distanceToBottom) / edge);
    rawDelta = Math.max(1, Math.round(intensity * AUTO_SCROLL_MAX_STEP_PX));
  } else {
    return 0;
  }

  if (!directionState || directionState.lastNonZeroDirection === 0) {
    return rawDelta;
  }

  const sign = rawDelta > 0 ? 1 : -1;
  if (sign === directionState.lastNonZeroDirection) {
    return rawDelta;
  }

  const cooldownFrames = cooldownOptions?.cooldownFrames ?? DEFAULT_REVERSAL_COOLDOWN_FRAMES;
  if (directionState.framesSinceReversal >= cooldownFrames) {
    return rawDelta;
  }

  const maxStep = cooldownOptions?.cooldownMaxStepPx ?? DEFAULT_REVERSAL_COOLDOWN_MAX_STEP_PX;
  return sign * Math.min(Math.abs(rawDelta), maxStep);
};

// ============================================================
// DropLine 位置计算
// ============================================================

/**
 * 根据插入索引计算 DropLine 的顶部位置
 */
export const getDropLineTopFromInsertionIndex = (
  insertionIndex: number,
  insertionOffsets: number[],
  scrollTop: number,
): number => {
  const clampedIndex = Math.max(0, Math.min(insertionIndex, insertionOffsets.length - 1));
  return insertionOffsets[clampedIndex] - scrollTop;
};

// ============================================================
// 拖拽计算核心逻辑
// ============================================================

/**
 * 计算并返回 DropLine 状态
 * 考虑星星分组的重排限制
 */
export const computeDropLineState = (
  activeIndex: number,
  insertionIndex: number,
  sortedContents: Content[],
  insertionOffsets: number[],
  currentScrollContainer: HTMLDivElement,
  scrollContainerRect: DOMRect,
  containerRect: DOMRect,
): { dropLine: DropLineState; projectedInsertionIndex: number } | null => {
  const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, sortedContents.length));
  const destinationIndex = resolveDestinationIndexFromInsertion(
    clampedInsertionIndex,
    activeIndex,
    sortedContents.length,
  );
  const reorderEvaluation = evaluateStarGroupReorder(sortedContents, activeIndex, destinationIndex);
  if (!reorderEvaluation) {
    return null;
  }

  const projectedInsertionIndex =
    reorderEvaluation.blocked ? reorderEvaluation.boundaryInsertionIndex : clampedInsertionIndex;

  const scrollContainerOffsetTop = scrollContainerRect.top - containerRect.top;
  const top =
    getDropLineTopFromInsertionIndex(projectedInsertionIndex, insertionOffsets, currentScrollContainer.scrollTop) +
    scrollContainerOffsetTop;

  return { dropLine: { visible: true, top, blocked: reorderEvaluation.blocked }, projectedInsertionIndex };
};

// ============================================================
// 其他工具函数
// ============================================================

/**
 * 模糊当前活动元素（用于取消输入焦点）
 */
export const blurActiveElement = () => {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement) {
    activeElement.blur();
  }
};

/**
 * 获取默认容器类名
 */
export const getDefaultContainerClassName = (isSelected: boolean, contentType: Content["content_type"]): string => {
  const base = "relative flex items-center rounded-l-lg rounded-r-none transition-colors duration-200 perfect-flat";
  const typeBorder =
    contentType === "text" ? "border-l-4 border-primary"
    : contentType === "image" ? "border-l-4 border-tertiary"
    : contentType === "video" ? "border-l-4 border-tertiary"
    : contentType === "audio" ? "border-l-4 border-tertiary"
    : "border-l-4 border-tertiary";
  const surfaceState = isSelected ? "bg-secondary text-foreground" : "bg-surface hover:bg-surface/80";
  return `${base} ${typeBorder} ${surfaceState}`.trim();
};

/**
 * 获取默认 ID 标签类名
 */
export const getDefaultIdLabelClassName = (): string => {
  const base = "flex-shrink-0 flex items-center justify-center rounded-md text-sm font-semibold px-2 py-1 perfect-flat";
  return `${base} bg-background`;
};

/**
 * 获取按钮基础类名
 */
export const getButtonClassName = (isSelected = false): string => {
  const hoverState =
    isSelected ? "text-background hover:text-foreground hover:[&_svg]:text-foreground" : "hover:text-primary";
  return `group flex-shrink-0 p-1 rounded-md transition-all duration-200 bg-transparent ${hoverState} perfect-flat`;
};
