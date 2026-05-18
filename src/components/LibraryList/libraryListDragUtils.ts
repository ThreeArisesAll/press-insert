/**
 * LibraryList 拖拽工具函数模块
 *
 * 本模块包含与拖拽相关的纯函数工具，不依赖 React 状态：
 * - parseLibraryOverId: 从 DnD over ID 中提取 library ID
 * - getLibraryDropLinePosition: 计算 drop line 的位置
 * - createEmptyContentDragRuntime: 创建空的内容拖拽运行时状态
 * - isValidLibraryId: 验证 library ID 是否有效
 *
 * @module LibraryList/libraryListDragUtils
 */

import type { Library, ContentDragRuntime, LibraryDropLine } from "./types";
import { resolveDestinationIndexFromInsertion } from "../../utils/contentReorder";

const EDGE_FADE_WIDTH = 32;
const MIN_POSITION_CHANGE_THRESHOLD = 0.5;

/**
 * 从 DnD over ID 中提取 library ID
 *
 * 支持两种格式：
 * 1. "library-{id}" 格式
 * 2. 直接的 library ID
 */
export const parseLibraryOverId = (overId: string | null, libraries: Library[]): number | null => {
  if (!overId) {
    return null;
  }

  if (overId.startsWith("library-")) {
    const parsed = Number(overId.replace("library-", ""));
    if (Number.isNaN(parsed)) {
      return null;
    }
    return libraries.some((lib) => Number(lib.id) === parsed) ? parsed : null;
  }

  if (libraries.some((lib) => lib.id === overId)) {
    const parsed = Number(overId);
    return Number.isNaN(parsed) ? null : parsed;
  }

  return null;
};

/**
 * 验证 library ID 是否有效
 */
export const isValidLibraryId = (libraryId: string | null): libraryId is string => {
  if (!libraryId) {
    return false;
  }
  const parsed = Number(libraryId);
  return Number.isInteger(parsed);
};

/**
 * 创建空的内容拖拽运行时状态
 */
export const createEmptyContentDragRuntime = (): ContentDragRuntime => ({
  sourceLibraryId: null,
  pointerClientX: null,
  pointerClientY: null,
});

/**
 * 创建空的 library 拖拽运行时状态
 */
export const createEmptyLibraryDragRuntime = () => ({
  activeLibraryId: null,
  dragCenterX: null,
  pointerClientX: null,
  pointerToCenterOffsetX: null,
});

/**
 * 计算 drop line 的位置
 *
 * 根据插入索引和当前拖拽状态，计算 drop line 在视口中的 X 坐标
 */
export const getLibraryDropLinePosition = ({
  activeLibraryId,
  insertionIndex,
  customLibraries,
  sortableItemNodes,
  viewportRect,
}: {
  activeLibraryId: string | null;
  insertionIndex: number | null;
  customLibraries: Library[];
  sortableItemNodes: Map<string, HTMLDivElement>;
  viewportRect: DOMRect;
}): LibraryDropLine => {
  if (!activeLibraryId || insertionIndex === null) {
    return { visible: false, left: 0 };
  }

  const activeIndex = customLibraries.findIndex((library) => library.id === activeLibraryId);
  if (activeIndex === -1) {
    return { visible: false, left: 0 };
  }

  const destinationIndex = resolveDestinationIndexFromInsertion(insertionIndex, activeIndex, customLibraries.length);

  if (destinationIndex === activeIndex) {
    return { visible: false, left: 0 };
  }

  let previousLibrary: Library | null = null;
  for (let index = insertionIndex - 1; index >= 0; index -= 1) {
    const candidate = customLibraries[index];
    if (candidate && candidate.id !== activeLibraryId) {
      previousLibrary = candidate;
      break;
    }
  }

  let nextLibrary: Library | null = null;
  for (let index = insertionIndex; index < customLibraries.length; index += 1) {
    const candidate = customLibraries[index];
    if (candidate && candidate.id !== activeLibraryId) {
      nextLibrary = candidate;
      break;
    }
  }

  const previousNode = previousLibrary ? (sortableItemNodes.get(previousLibrary.id) ?? null) : null;
  const nextNode = nextLibrary ? (sortableItemNodes.get(nextLibrary.id) ?? null) : null;

  if (!previousNode && !nextNode) {
    return { visible: false, left: 0 };
  }

  let insertionX: number;
  if (previousNode && nextNode) {
    const previousRect = previousNode.getBoundingClientRect();
    const nextRect = nextNode.getBoundingClientRect();
    insertionX = (previousRect.right + nextRect.left) / 2;
  } else if (previousNode) {
    insertionX = previousNode.getBoundingClientRect().right;
  } else {
    insertionX = nextNode!.getBoundingClientRect().left;
  }

  const left = Math.max(0, insertionX - viewportRect.left);

  return { visible: true, left };
};

/**
 * 检查是否需要更新 drop line（基于阈值）
 */
export const shouldUpdateDropLine = (previousDropLine: LibraryDropLine, nextLeft: number): boolean => {
  if (!previousDropLine.visible) {
    return true;
  }
  return Math.abs(previousDropLine.left - nextLeft) >= MIN_POSITION_CHANGE_THRESHOLD;
};

/**
 * 计算边缘渐变遮罩样式
 */
export const computeEdgeMaskStyle = (
  showLeftEdgeFade: boolean,
  showRightEdgeFade: boolean,
): React.CSSProperties | undefined => {
  let maskImage: string | null = null;

  if (showLeftEdgeFade && showRightEdgeFade) {
    maskImage = `linear-gradient(to right, transparent 0px, black ${EDGE_FADE_WIDTH}px, black calc(100% - ${EDGE_FADE_WIDTH}px), transparent 100%)`;
  } else if (showLeftEdgeFade) {
    maskImage = `linear-gradient(to right, transparent 0px, black ${EDGE_FADE_WIDTH}px, black 100%)`;
  } else if (showRightEdgeFade) {
    maskImage = `linear-gradient(to right, black 0px, black calc(100% - ${EDGE_FADE_WIDTH}px), transparent 100%)`;
  }

  if (!maskImage) {
    return undefined;
  }

  return {
    WebkitMaskImage: maskImage,
    maskImage,
    WebkitMaskRepeat: "no-repeat",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "100% 100%",
    maskSize: "100% 100%",
  };
};

/**
 * 计算滚动条边缘渐变显示状态
 */
export const computeEdgeFadesVisibility = (
  scrollLeft: number,
  scrollWidth: number,
  clientWidth: number,
): { showLeftEdgeFade: boolean; showRightEdgeFade: boolean } => {
  const maxScrollLeft = Math.max(0, scrollWidth - clientWidth);
  const hasOverflow = maxScrollLeft > 1;

  if (!hasOverflow) {
    return { showLeftEdgeFade: false, showRightEdgeFade: false };
  }

  const epsilon = 1;
  return { showLeftEdgeFade: scrollLeft > epsilon, showRightEdgeFade: scrollLeft < maxScrollLeft - epsilon };
};

/**
 * 检查内容拖拽指针位置是否变化（用于优化渲染）
 */
export const hasPointerPositionChanged = (
  previousX: number | null,
  previousY: number | null,
  nextX: number,
  nextY: number,
): boolean => {
  if (previousX === null || previousY === null) {
    return true;
  }

  return (
    Math.abs(previousX - nextX) >= MIN_POSITION_CHANGE_THRESHOLD ||
    Math.abs(previousY - nextY) >= MIN_POSITION_CHANGE_THRESHOLD
  );
};

/**
 * 规范化指针坐标（处理 NaN）
 */
export const normalizePointerCoordinates = (
  clientX: number,
  clientY: number,
  currentRuntime: ContentDragRuntime,
): { pointerClientX: number | null; pointerClientY: number | null } => {
  const nextPointerClientX = Number.isNaN(clientX) ? currentRuntime.pointerClientX : clientX;
  const nextPointerClientY = Number.isNaN(clientY) ? currentRuntime.pointerClientY : clientY;

  return { pointerClientX: nextPointerClientX, pointerClientY: nextPointerClientY };
};

/**
 * 过滤可见的 libraries（根据搜索查询）
 */
export const filterVisibleLibraries = (libraries: Library[], query: string): Library[] => {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return libraries;
  }
  return libraries.filter((library) => library.name.toLowerCase().includes(normalizedQuery));
};
