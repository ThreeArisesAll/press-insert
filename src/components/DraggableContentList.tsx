/**
 * DraggableContentList - 统一导出入口
 *
 * 此文件作为 DraggableContentList 组件的统一入口点，
 * 实际实现已拆分到 DraggableContentList/ 目录下。
 *
 * 外部导入示例（无需修改）：
 * import { DraggableContentList } from "./components/DraggableContentList";
 *
 * @module DraggableContentList
 */

// 主组件及可复用组件导出
export { DraggableContentList } from "./DraggableContentList/DraggableContentList";
export { BaseContentItem } from "./DraggableContentList/BaseContentItem";
export { DragOverlayItem } from "./DraggableContentList/DragOverlayItem";

// 类型导出
export type {
  DraggableContentListProps,
  ContainerProps,
  ContentItemRenderConfig,
  ContentItemActions,
  BaseContentItemProps,
  ContentItemTooltipProps,
  ActionButtonTooltipProps,
  SortableContentItemProps,
  VirtualizedRowProps,
  DragOverlayItemProps,
  DragPreviewState,
  DropLineState,
  VirtualInsertionPlacement,
} from "./DraggableContentList/types";
