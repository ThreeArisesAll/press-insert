import React, { useMemo, useRef } from "react";
import { useI18n } from "../../i18n";
import { useNotificationStore } from "../../store";
import { Star, StarFilled, Edit, Trash, MapPin, CopyIcon } from "../Icon";
import AiActions, { type AiActionsHandle } from "../AiActions";
import { playSound } from "../../utils/sound";
import { Tooltip } from "../Tooltip";
import { RapidIdInlineEditor } from "./RapidIdInlineEditor";
import { ContentPreview } from "./ContentPreview";
import { ContentItemContextMenu } from "./ContentItemContextMenu";
import { detectOS } from "../../lib/detectOS";
import type { BaseContentItemBodyProps } from "./types";

const getButtonClassName = (isSelected = false): string => {
  const hoverState =
    isSelected ? "text-background hover:text-foreground hover:[&_svg]:text-foreground" : "hover:text-primary";
  return `group flex-shrink-0 p-1 rounded-sm transition-all duration-200 bg-transparent ${hoverState} perfect-flat`;
};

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
    const { onToggleStar, onEdit, onInsert, onDelete, onDuplicate } = actions;
    const isSwapPending = swapSourceContentIds.length > 0;
    const isSwapSource = swapSourceContentIds.includes(content.id);
    const swapDisabled = isSwapSourceStarred !== null && content.is_starred !== isSwapSourceStarred;

    // macOS: the key labeled "Delete" sends Backspace, so Cmd+Delete = ⌘⌫.
    // Windows: forward Delete key.
    const isMac = useMemo(() => detectOS() === "mac", []);
    const deleteShortcutLabel = isMac ? "\u2318\u232B" : "Delete";
    const deleteTooltipContent = useMemo(
      () => t("contentItem.deleteShortcutHint", { shortcut: deleteShortcutLabel }),
      [t, deleteShortcutLabel],
    );
    const starShortcutLabel = isMac ? "\u2318M" : "Ctrl+M";
    const swapShortcutLabel = isMac ? "\u2318S" : "Ctrl+S";
    const duplicateShortcutLabel = isMac ? "\u2318D" : "Ctrl+D";

    const contextMenuAnchorRef = useRef<HTMLDivElement | null>(null);
    const aiActionsRef = useRef<AiActionsHandle | null>(null);

    const defaultStarActionLabel = useMemo(
      () => resolveStarActionLabel(starActionTargetContentIds),
      [resolveStarActionLabel, starActionTargetContentIds],
    );
    const starTooltipContent = useMemo(
      () => t("contentItem.starShortcutHint", { action: defaultStarActionLabel, shortcut: starShortcutLabel }),
      [t, defaultStarActionLabel, starShortcutLabel],
    );
    const swapPositionTooltipContent = useMemo(
      () => t("contentItem.swapPositionShortcutHint", { shortcut: swapShortcutLabel }),
      [t, swapShortcutLabel],
    );
    const moveCrossLibraryTooltipContent = useMemo(
      () => t("contentItem.moveCrossLibraryShortcutHint", { shortcut: swapShortcutLabel }),
      [t, swapShortcutLabel],
    );
    const duplicateTooltipContent = useMemo(
      () => t("contentItem.duplicateShortcutHint", { shortcut: duplicateShortcutLabel }),
      [t, duplicateShortcutLabel],
    );

    return (
      <>
        <div ref={contextMenuAnchorRef} className={`${idLabelClassName}${isSwapPending ? " pointer-events-none" : ""}`}>
          <RapidIdInlineEditor content={content} />
        </div>

        <div className={`contents${isSwapPending ? " pointer-events-none" : ""}`}>
          <ContentPreview content={content} isSelected={isSelected} showContentItemTooltip={showContentItemTooltip} />
        </div>

        {showActionButtons && (
          <div className="flex items-center">
            <div className={`flex items-center${isSwapPending ? " pointer-events-none opacity-40" : ""}`}>
              <Tooltip content={starTooltipContent}>
                <button
                  type="button"
                  className={`${getButtonClassName(isSelected)} ${
                    isStarUpdating ? "opacity-40 cursor-not-allowed" : "opacity-100 cursor-pointer"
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
              </Tooltip>
            </div>

            <Tooltip
              content={
                isSwapSource ? t("contentItem.cancelSwap")
                : isSwapPending ?
                  `${t("contentItem.swapWith")} ...`
                : contentSortMode === "manual" ?
                  swapPositionTooltipContent
                : moveCrossLibraryTooltipContent
              }
            >
              <button
                type="button"
                className={`${getButtonClassName(isSelected)} ${
                  isSwapSource ? "!bg-tertiary !rounded-full text-background" : ""
                } ${swapDisabled ? "opacity-40 cursor-not-allowed" : "opacity-100 cursor-pointer"}`.trim()}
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
            </Tooltip>

            <div className={`flex items-center${isSwapPending ? " pointer-events-none opacity-40" : ""}`}>
              <Tooltip content={t("contentItem.edit")}>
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
              </Tooltip>

              <Tooltip content={duplicateTooltipContent}>
                <button
                  type="button"
                  className={getButtonClassName(isSelected)}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onDuplicate(content.id);
                  }}
                  aria-label={t("contentItem.duplicate")}
                >
                  <CopyIcon className="w-4 h-4" />
                </button>
              </Tooltip>

              <Tooltip content={deleteTooltipContent}>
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
              </Tooltip>

              <AiActions
                ref={aiActionsRef}
                content={content}
                buttonClassName={getButtonClassName(isSelected)}
                aiEngineConfig={aiEngineConfig}
                onApplyResult={actions.onApplyAiResult}
                onOverlayVisibilityChange={onAiOverlayVisibilityChange}
                onSaveAsNewContent={actions.onSaveAsNewContent}
              />
            </div>
          </div>
        )}

        {isSwapPending ? null : (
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
        )}
      </>
    );
  },
  (prev, next) => {
    const tagsEqual =
      prev.content.tags?.length === next.content.tags?.length &&
      (prev.content.tags ?? []).every((tag, i) => tag === next.content.tags?.[i]);
    const contentEquals =
      prev.content.id === next.content.id &&
      prev.content.text_value === next.content.text_value &&
      prev.content.note_text === next.content.note_text &&
      prev.content.rapid_alias === next.content.rapid_alias &&
      prev.content.file_path === next.content.file_path &&
      prev.content.url_value === next.content.url_value &&
      prev.content.thumbnail_path === next.content.thumbnail_path &&
      prev.content.is_starred === next.content.is_starred &&
      prev.content.updated_at === next.content.updated_at &&
      tagsEqual;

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
