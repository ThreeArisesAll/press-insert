import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../i18n";
import { resolveAiMenuOptions, type AiActionsHandle } from "../AiActions";
import type { ContentItemActions } from "./types";
import type { AiEngineConfig, Content, ContentId } from "../../types";

const CONTEXT_MENU_VIEWPORT_MARGIN_PX = 8;
const CONTEXT_MENU_WIDTH_PX = 176;
const CONTEXT_MENU_FALLBACK_HEIGHT_PX = 180;

interface ContentItemContextMenuProps {
  content: Content;
  contextMenuAnchorRef: React.RefObject<HTMLDivElement | null>;
  showActionButtons: boolean;
  onContextMenuOpen?: (contentId: ContentId) => ContentId[];
  actions: Pick<ContentItemActions, "onToggleStar" | "onEdit" | "onInsert" | "onDelete" | "onDuplicate">;
  starActionTargetContentIds: ContentId[];
  resolveStarActionLabel: (contentIds: ContentId[]) => string;
  aiEngineConfig: AiEngineConfig;
  aiActionsRef: React.RefObject<AiActionsHandle | null>;
}

export const ContentItemContextMenu: React.FC<ContentItemContextMenuProps> = ({
  content,
  contextMenuAnchorRef,
  showActionButtons,
  onContextMenuOpen,
  actions,
  starActionTargetContentIds,
  resolveStarActionLabel,
  aiEngineConfig,
  aiActionsRef,
}) => {
  const { t } = useI18n();
  const { onToggleStar, onEdit, onInsert, onDelete, onDuplicate } = actions;

  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false);
  const [isContextMenuMounted, setIsContextMenuMounted] = useState(false);
  const [isContextAiSubmenuOpen, setIsContextAiSubmenuOpen] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState({ left: 0, top: 0 });
  const [contextAiSubmenuPosition, setContextAiSubmenuPosition] = useState({ left: 0, top: 0 });
  const [contextMenuActionContentIds, setContextMenuActionContentIds] = useState<ContentId[]>([]);
  const aiMenuOptions = useMemo(() => resolveAiMenuOptions(aiEngineConfig), [aiEngineConfig]);

  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const contextMenuAiSubmenuRef = useRef<HTMLDivElement | null>(null);
  const rowClickSuppressionTimeoutRef = useRef<number | null>(null);
  const contextMenuCloseTimerRef = useRef<number | null>(null);

  const contextMenuButtonClassName =
    "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs text-foreground transition-colors duration-200 hover:bg-primary perfect-flat";

  const clampContextMenuCoordinates = useCallback(
    (left: number, top: number, width = CONTEXT_MENU_WIDTH_PX, height = CONTEXT_MENU_FALLBACK_HEIGHT_PX) => {
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
      const maxLeft = Math.max(
        CONTEXT_MENU_VIEWPORT_MARGIN_PX,
        viewportWidth - width - CONTEXT_MENU_VIEWPORT_MARGIN_PX,
      );
      const maxTop = Math.max(
        CONTEXT_MENU_VIEWPORT_MARGIN_PX,
        viewportHeight - height - CONTEXT_MENU_VIEWPORT_MARGIN_PX,
      );

      return {
        left: Math.min(Math.max(left, CONTEXT_MENU_VIEWPORT_MARGIN_PX), maxLeft),
        top: Math.min(Math.max(top, CONTEXT_MENU_VIEWPORT_MARGIN_PX), maxTop),
      };
    },
    [],
  );

  const clearRowClickSuppressionTimeout = useCallback(() => {
    if (rowClickSuppressionTimeoutRef.current === null) {
      return;
    }

    window.clearTimeout(rowClickSuppressionTimeoutRef.current);
    rowClickSuppressionTimeoutRef.current = null;
  }, []);

  const clearRowClickSuppression = useCallback(() => {
    clearRowClickSuppressionTimeout();
    const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
    host?.removeAttribute("data-suppress-next-row-click");
  }, [clearRowClickSuppressionTimeout, contextMenuAnchorRef]);

  const suppressNextRowClick = useCallback(
    (options?: { autoClearAfterMs?: number }) => {
      const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
      if (!host) {
        return;
      }

      clearRowClickSuppressionTimeout();
      host.setAttribute("data-suppress-next-row-click", "true");

      if (options?.autoClearAfterMs !== undefined) {
        rowClickSuppressionTimeoutRef.current = window.setTimeout(() => {
          host.removeAttribute("data-suppress-next-row-click");
          rowClickSuppressionTimeoutRef.current = null;
        }, options.autoClearAfterMs);
      }
    },
    [clearRowClickSuppressionTimeout, contextMenuAnchorRef],
  );

  const closeContextMenu = useCallback(
    (options?: { preserveRowClickSuppression?: boolean }) => {
      if (!options?.preserveRowClickSuppression) {
        clearRowClickSuppression();
      }
      setIsContextMenuOpen(false);
      setIsContextAiSubmenuOpen(false);
      setContextMenuActionContentIds([]);
      if (contextMenuCloseTimerRef.current !== null) {
        clearTimeout(contextMenuCloseTimerRef.current);
      }
      contextMenuCloseTimerRef.current = window.setTimeout(() => {
        setIsContextMenuMounted(false);
        contextMenuCloseTimerRef.current = null;
      }, 200);
    },
    [clearRowClickSuppression],
  );

  useEffect(() => {
    return () => {
      if (contextMenuCloseTimerRef.current !== null) {
        clearTimeout(contextMenuCloseTimerRef.current);
      }
    };
  }, []);

  const openContextAiSubmenu = useCallback(() => {
    if (!isContextMenuOpen || !contextMenuRef.current) {
      return;
    }

    const menuRect = contextMenuRef.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const submenuLeft =
      menuRect.right + CONTEXT_MENU_WIDTH_PX + CONTEXT_MENU_VIEWPORT_MARGIN_PX <= viewportWidth ?
        menuRect.right + 2
      : menuRect.left - CONTEXT_MENU_WIDTH_PX - 2;
    const { left, top } = clampContextMenuCoordinates(submenuLeft, menuRect.top);
    setContextAiSubmenuPosition({ left, top });
    setIsContextAiSubmenuOpen(true);
  }, [clampContextMenuCoordinates, isContextMenuOpen]);

  useEffect(() => {
    if (!isContextMenuOpen || !contextMenuRef.current) {
      return;
    }

    const menuRect = contextMenuRef.current.getBoundingClientRect();
    const nextPosition = clampContextMenuCoordinates(
      menuRect.left,
      menuRect.top,
      menuRect.width || CONTEXT_MENU_WIDTH_PX,
      menuRect.height || CONTEXT_MENU_FALLBACK_HEIGHT_PX,
    );

    setContextMenuPosition((previous) =>
      previous.left === nextPosition.left && previous.top === nextPosition.top ? previous : nextPosition,
    );
  }, [clampContextMenuCoordinates, isContextMenuOpen]);

  useEffect(() => {
    if (!isContextAiSubmenuOpen || !contextMenuRef.current || !contextMenuAiSubmenuRef.current) {
      return;
    }

    const menuRect = contextMenuRef.current.getBoundingClientRect();
    const submenuRect = contextMenuAiSubmenuRef.current.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const preferredLeft =
      menuRect.right + submenuRect.width + CONTEXT_MENU_VIEWPORT_MARGIN_PX <= viewportWidth ?
        menuRect.right + 2
      : menuRect.left - submenuRect.width - 2;
    const nextPosition = clampContextMenuCoordinates(
      preferredLeft,
      menuRect.top,
      submenuRect.width || CONTEXT_MENU_WIDTH_PX,
      submenuRect.height || CONTEXT_MENU_FALLBACK_HEIGHT_PX,
    );

    setContextAiSubmenuPosition((previous) =>
      previous.left === nextPosition.left && previous.top === nextPosition.top ? previous : nextPosition,
    );
  }, [clampContextMenuCoordinates, isContextAiSubmenuOpen]);

  useEffect(() => {
    if (!showActionButtons) {
      closeContextMenu();
      return;
    }

    const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
    if (!host) {
      return;
    }

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      suppressNextRowClick();
      const actionContentIds = onContextMenuOpen?.(content.id) ?? [content.id];
      setContextMenuActionContentIds([...actionContentIds]);
      const { left, top } = clampContextMenuCoordinates(event.clientX, event.clientY);
      setContextMenuPosition({ left, top });
      setIsContextAiSubmenuOpen(false);
      if (contextMenuCloseTimerRef.current !== null) {
        clearTimeout(contextMenuCloseTimerRef.current);
        contextMenuCloseTimerRef.current = null;
      }
      setIsContextMenuMounted(true);
      requestAnimationFrame(() => setIsContextMenuOpen(true));
    };

    host.addEventListener("contextmenu", handleContextMenu);
    return () => {
      host.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [
    clampContextMenuCoordinates,
    closeContextMenu,
    content.id,
    onContextMenuOpen,
    suppressNextRowClick,
    showActionButtons,
  ]);

  useEffect(() => {
    if (!isContextMenuOpen) {
      return;
    }

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }

      if (contextMenuRef.current?.contains(target)) {
        return;
      }
      if (contextMenuAiSubmenuRef.current?.contains(target)) {
        return;
      }

      const host = contextMenuAnchorRef.current?.closest("[data-content-id]");
      closeContextMenu({ preserveRowClickSuppression: Boolean(host && host.contains(target)) });
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeContextMenu();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [closeContextMenu, isContextMenuOpen]);

  useEffect(() => {
    return () => {
      clearRowClickSuppressionTimeout();
    };
  }, [clearRowClickSuppressionTimeout]);

  const resolveCurrentStarActionLabel = useCallback(() => {
    const targetContentIds =
      contextMenuActionContentIds.length > 0 ? contextMenuActionContentIds : starActionTargetContentIds;

    return resolveStarActionLabel(targetContentIds);
  }, [contextMenuActionContentIds, resolveStarActionLabel, starActionTargetContentIds]);

  const handleContextMenuAction = useCallback(
    (action: "star" | "edit" | "insert" | "duplicate" | "delete", event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      suppressNextRowClick({ autoClearAfterMs: 250 });
      closeContextMenu({ preserveRowClickSuppression: true });

      if (action === "star") {
        onToggleStar(content.id, event, contextMenuActionContentIds);
        return;
      }
      if (action === "edit") {
        onEdit(content.id);
        return;
      }
      if (action === "insert") {
        void onInsert(content.id, contextMenuActionContentIds);
        return;
      }
      if (action === "duplicate") {
        void onDuplicate(content.id, contextMenuActionContentIds);
        return;
      }
      onDelete(content.id, contextMenuActionContentIds);
    },
    [closeContextMenu, content.id, contextMenuActionContentIds, onDelete, onDuplicate, onEdit, onInsert, onToggleStar],
  );

  if (!isContextMenuMounted) {
    return null;
  }

  return createPortal(
    <>
      <div
        ref={contextMenuRef}
        data-testid="content-item-context-menu"
        data-content-context-menu="true"
        aria-hidden={!isContextMenuOpen}
        className={`fixed z-[1200] w-44 overflow-hidden rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat transition-opacity duration-200 ${
          isContextMenuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        style={{ left: `${contextMenuPosition.left}px`, top: `${contextMenuPosition.top}px` }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="overflow-y-auto scrollbar-hide">
          <button
            type="button"
            className={contextMenuButtonClassName}
            onClick={(event) => handleContextMenuAction("insert", event)}
          >
            {t("contentItem.insert")}
          </button>
          <button
            type="button"
            className={contextMenuButtonClassName}
            onClick={(event) => handleContextMenuAction("star", event)}
          >
            {resolveCurrentStarActionLabel()}
          </button>
          <button
            type="button"
            className={contextMenuButtonClassName}
            onClick={(event) => handleContextMenuAction("edit", event)}
          >
            {t("contentItem.edit")}
          </button>
          <button
            type="button"
            className={contextMenuButtonClassName}
            onClick={(event) => handleContextMenuAction("duplicate", event)}
          >
            {t("contentItem.duplicate")}
          </button>
          <button
            type="button"
            className={contextMenuButtonClassName}
            onMouseEnter={openContextAiSubmenu}
            onMouseLeave={(event) => {
              const nextTarget = event.relatedTarget as Node | null;
              if (nextTarget && contextMenuAiSubmenuRef.current?.contains(nextTarget)) {
                return;
              }
              setIsContextAiSubmenuOpen(false);
            }}
            onClick={(event) => {
              event.stopPropagation();
              openContextAiSubmenu();
            }}
            aria-haspopup="menu"
            aria-expanded={isContextAiSubmenuOpen}
          >
            {t("contentItem.aiActions")}
            <span aria-hidden="true">{">"}</span>
          </button>
          <button
            type="button"
            className={contextMenuButtonClassName}
            onClick={(event) => handleContextMenuAction("delete", event)}
          >
            {t("contentItem.delete")}
          </button>
        </div>
      </div>

      <div
        ref={contextMenuAiSubmenuRef}
        data-testid="content-item-context-ai-submenu"
        data-content-context-menu="true"
        aria-hidden={!isContextAiSubmenuOpen}
        className={`fixed z-[1201] w-44 overflow-hidden rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat transition-opacity duration-200 ${
          isContextAiSubmenuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        style={{ left: `${contextAiSubmenuPosition.left}px`, top: `${contextAiSubmenuPosition.top}px` }}
        onMouseDown={(event) => event.stopPropagation()}
        onMouseLeave={(event) => {
          const nextTarget = event.relatedTarget as Node | null;
          if (nextTarget && contextMenuRef.current?.contains(nextTarget)) {
            return;
          }
          setIsContextAiSubmenuOpen(false);
        }}
      >
        <div className="overflow-y-auto scrollbar-hide">
          {aiMenuOptions.map((option) => (
            <button
              key={option.id}
              type="button"
              className={contextMenuButtonClassName}
              onClick={(event) => {
                event.stopPropagation();
                suppressNextRowClick({ autoClearAfterMs: 200 });
                aiActionsRef.current?.runAiActionById(option.id);
                closeContextMenu({ preserveRowClickSuppression: true });
              }}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <option.icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{option.label}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </>,
    document.body,
  );
};
