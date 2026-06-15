/**
 * ContentList content item body component module
 *
 * This module contains the BaseContentItemBody component, which composes sub-components as a lightweight coordinator:
 * - RapidIdInlineEditor: ID label display and inline editing
 * - ContentPreview: Content preview (image/video/audio/text/URL)
 * - ContentItemContextMenu: Right-click menu
 * - Action buttons (star/edit/move/delete/AI)
 *
 * @module ContentList/ContentItemBody
 */

import React, { useMemo, useRef } from "react";
import { useI18n } from "../../i18n";
import { useNotificationStore } from "../../store";
import { Star, StarFilled, Edit, Trash, MoveIcon, MapPin } from "../Icon";
import AiActions, { type AiActionsHandle } from "../AiActions";
import { playSound } from "../../utils/sound";
import { ActionButtonTooltip } from "./TooltipComponents";
import { RapidIdInlineEditor } from "./RapidIdInlineEditor";
import { ContentPreview } from "./ContentPreview";
import { ContentItemContextMenu } from "./ContentItemContextMenu";
import type { BaseContentItemBodyProps } from "./types";

const getButtonClassName = (isSelected = false): string => {
  const hoverState =
    isSelected ? "text-background hover:text-foreground hover:[&_svg]:text-foreground" : "hover:text-primary";
  return `group flex-shrink-0 p-1 rounded-md transition-all duration-200 bg-transparent ${hoverState} perfect-flat`;
};

/**
 * Content item body component (optimized with React.memo for re-rendering)
 *
 * Serves as a lightweight coordinator, composing the following sub-components:
 * - RapidIdInlineEditor: ID label display and inline editing
 * - ContentPreview: Content preview area
 * - ContentItemContextMenu: Right-click menu
 * - Action buttons bar
 */
export const BaseContentItemBody: React.FC<BaseContentItemBodyProps> = React.memo(
  ({
    content,
    isSelected,
    idLabelClassName,
    actions,
    isStarUpdating,
    showContentItemTooltip,
    aiEngineConfig,
    showActionButtons = true,
    starActionTargetContentIds,
    resolveStarActionLabel,
    onAiOverlayVisibilityChange,
    onContextMenuOpen,
    contentSortMode,
    swapSourceContentIds,
    isSwapSourceStarred,
  }) => {
    const { t } = useI18n();
    const { onToggleStar, onEdit, onInsert, onMove, onDelete } = actions;
    const isSwapPending = swapSourceContentIds.length > 0;
    const isSwapSource = swapSourceContentIds.includes(content.id);
    const swapDisabled = isSwapSourceStarred !== null && content.is_starred !== isSwapSourceStarred;

    const contextMenuAnchorRef = useRef<HTMLDivElement | null>(null);
    const aiActionsRef = useRef<AiActionsHandle | null>(null);

    const defaultStarActionLabel = useMemo(
      () => resolveStarActionLabel(starActionTargetContentIds),
      [resolveStarActionLabel, starActionTargetContentIds],
    );

    return (
      <>
        {/* ID label */}
        <div ref={contextMenuAnchorRef} className={idLabelClassName}>
          <RapidIdInlineEditor content={content} />
        </div>

        {/* Content preview */}
        <ContentPreview content={content} isSelected={isSelected} showContentItemTooltip={showContentItemTooltip} />

        {/* Action buttons */}
        {showActionButtons && (
          <div className="flex items-center">
            {/* Star button */}
            <ActionButtonTooltip content={defaultStarActionLabel}>
              <button
                type="button"
                className={`${getButtonClassName(isSelected)} ${
                  isStarUpdating ? "opacity-50 cursor-not-allowed" : ""
                }`.trim()}
                onClick={(e) => onToggleStar(content.id, e, starActionTargetContentIds)}
                aria-label={defaultStarActionLabel}
                aria-pressed={content.is_starred}
                disabled={isStarUpdating}
              >
                {content.is_starred ?
                  <StarFilled
                    className={`w-4 h-4 transition-colors duration-200 ${
                      isSelected ?
                        "text-background group-hover:text-foreground"
                      : "text-tertiary group-hover:text-primary"
                    }`.trim()}
                  />
                : <Star className="w-4 h-4" />}
              </button>
            </ActionButtonTooltip>

            {/* Swap position button */}
            {contentSortMode === "manual" && (
              <ActionButtonTooltip
                content={
                  isSwapSource ? t("contentItem.cancelSwap")
                  : isSwapPending ?
                    `${t("contentItem.swapWith")} ...`
                  : t("contentItem.swapPosition")
                }
              >
                <button
                  type="button"
                  className={`${getButtonClassName(isSelected)} ${
                    isSwapSource ? "!bg-tertiary !rounded-full text-background" : ""
                  } ${swapDisabled ? "opacity-50 cursor-not-allowed" : ""}`.trim()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (swapDisabled) {
                      playSound("/sounds/cancel-1.mp3");
                      useNotificationStore
                        .getState()
                        .enqueue({ message: t("contentItem.swapCrossGroupDisabled"), type: "error" });
                      return;
                    }
                    if (isSwapPending && !isSwapSource) {
                      actions.onSwapExecute(content.id);
                    } else {
                      actions.onSwapActivate(content.id);
                    }
                  }}
                  aria-label={t("contentItem.swapPosition")}
                >
                  <MapPin className="w-4 h-4" />
                </button>
              </ActionButtonTooltip>
            )}

            {/* Edit button */}
            <ActionButtonTooltip content={t("contentItem.edit")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onEdit(content.id);
                }}
                aria-label={t("contentItem.edit")}
              >
                <Edit className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            {/* Move button */}
            <ActionButtonTooltip content={t("contentItem.moveToLibrary")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(content.id);
                }}
                aria-label={t("contentItem.moveToLibrary")}
              >
                <MoveIcon className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>

            <AiActions
              ref={aiActionsRef}
              content={content}
              buttonClassName={getButtonClassName(isSelected)}
              aiEngineConfig={aiEngineConfig}
              onApplyResult={actions.onApplyAiResult}
              onOverlayVisibilityChange={onAiOverlayVisibilityChange}
              onSaveAsNewContent={actions.onSaveAsNewContent}
            />

            {/* Delete button */}
            <ActionButtonTooltip content={t("contentItem.delete")}>
              <button
                type="button"
                className={getButtonClassName(isSelected)}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(content.id);
                }}
                aria-label={t("contentItem.delete")}
              >
                <Trash className="w-4 h-4" />
              </button>
            </ActionButtonTooltip>
          </div>
        )}

        {/* Context menu */}
        <ContentItemContextMenu
          content={content}
          contextMenuAnchorRef={contextMenuAnchorRef}
          showActionButtons={showActionButtons}
          onContextMenuOpen={onContextMenuOpen}
          actions={actions}
          starActionTargetContentIds={starActionTargetContentIds}
          resolveStarActionLabel={resolveStarActionLabel}
          aiEngineConfig={aiEngineConfig}
          aiActionsRef={aiActionsRef}
        />
      </>
    );
  },
  (prev, next) => {
    // Compare content by ID and key properties, not by reference
    const tagsEqual =
      prev.content.tags?.length === next.content.tags?.length &&
      (prev.content.tags ?? []).every((tag, i) => tag === next.content.tags?.[i]);
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.note_text === next.content.note_text &&
      prev.content.file_path === next.content.file_path &&
      prev.content.url_value === next.content.url_value &&
      prev.content.thumbnail_path === next.content.thumbnail_path &&
      prev.content.is_starred === next.content.is_starred &&
      prev.content.updated_at === next.content.updated_at &&
      tagsEqual;

    // Note: We don't compare action function references because they
    // are memoized in the parent component.
    return (
      contentEquals &&
      prev.isSelected === next.isSelected &&
      prev.idLabelClassName === next.idLabelClassName &&
      prev.isStarUpdating === next.isStarUpdating &&
      prev.showContentItemTooltip === next.showContentItemTooltip &&
      prev.aiEngineConfig === next.aiEngineConfig &&
      prev.showActionButtons === next.showActionButtons &&
      prev.starActionTargetContentIds.length === next.starActionTargetContentIds.length &&
      prev.starActionTargetContentIds.every((contentId, index) => {
        return contentId === next.starActionTargetContentIds[index];
      }) &&
      prev.resolveStarActionLabel === next.resolveStarActionLabel &&
      prev.contentSortMode === next.contentSortMode &&
      prev.swapSourceContentIds.length === next.swapSourceContentIds.length &&
      prev.swapSourceContentIds.every((id, i) => id === next.swapSourceContentIds[i]) &&
      prev.isSwapSourceStarred === next.isSwapSourceStarred
    );
  },
);
