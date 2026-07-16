/**
 * LibraryManagementBar Component
 *
 * Horizontal tab bar and toolbar for managing libraries: switching,
 * creating, renaming, sorting, clearing, and deleting.
 *
 * @module LibraryManagementBar
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { LibraryItem } from "./LibraryItem";
import { AllLibrariesDropdown } from "./LibraryManagementBar/AllLibrariesDropdown";
import { Tooltip } from "./Tooltip";
import { ArrowLeft, ArrowRight, Edit, Eraser, Plus, Settings, Trash } from "./Icon";
import { useNotificationStore } from "../store";
import { useContentUiStore } from "../store/useContentStore";
import { playSound } from "../utils/sound";
import type { LibraryManagementBarProps } from "./LibraryManagementBar/types";

export function computeEdgeFadeVisibility({
  scrollLeft,
  scrollWidth,
  clientWidth,
}: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}): { hideLeft: boolean; hideRight: boolean } {
  const hideLeft = scrollWidth <= clientWidth || scrollLeft <= 0;
  const hideRight = scrollWidth <= clientWidth || scrollLeft + clientWidth >= scrollWidth - 1;
  return { hideLeft, hideRight };
}

export const LibraryManagementBar: React.FC<LibraryManagementBarProps> = ({
  libraries,
  selectedLibraryId,
  onSelectLibrary,
  onCreateLibrary,
  onLibraryContextMenu,
  onRenameLibrary,
  onDeleteLibrary,
  onClearLibrary,
  onMoveLibraryLeft,
  onMoveLibraryRight,
  onTransferToLibrary,
  onOpenSettings,
}) => {
  const { t } = useI18n();

  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);
  const sharedSwapSourceLibraryId = useContentUiStore((state) => state.sharedSwapSourceLibraryId);
  const isSwapModeActive = sharedSwapContentIds.length > 0;

  const [isAllLibrariesMenuOpen, setIsAllLibrariesMenuOpen] = useState(false);
  const [hideLeftEdgeFade, setHideLeftEdgeFade] = useState(false);
  const [hideRightEdgeFade, setHideRightEdgeFade] = useState(false);

  const listStripRef = useRef<HTMLDivElement>(null);
  const isScrollRafPendingRef = useRef(false);

  const customLibraries = useMemo(() => libraries.filter((lib) => !lib.isClipboardHistory), [libraries]);
  const clipboardLibrary = useMemo(() => libraries.find((lib) => lib.isClipboardHistory), [libraries]);
  const isSelectedLibraryEmpty = useMemo(() => {
    const selected = libraries.find((lib) => lib.id === selectedLibraryId);
    return !selected || selected.contentCount === 0;
  }, [libraries, selectedLibraryId]);
  const isSelectedLibraryClipboard = useMemo(() => {
    const selected = libraries.find((lib) => lib.id === selectedLibraryId);
    return selected?.isClipboardHistory ?? false;
  }, [libraries, selectedLibraryId]);

  const selectedCustomLibraryIndex = useMemo(() => {
    if (isSelectedLibraryClipboard) return -1;
    return customLibraries.findIndex((lib) => lib.id === selectedLibraryId);
  }, [customLibraries, selectedLibraryId, isSelectedLibraryClipboard]);

  const canMoveLibraryLeft = onMoveLibraryLeft && !isSelectedLibraryClipboard && selectedCustomLibraryIndex > 0;
  const canMoveLibraryRight =
    onMoveLibraryRight &&
    !isSelectedLibraryClipboard &&
    selectedCustomLibraryIndex >= 0 &&
    selectedCustomLibraryIndex < customLibraries.length - 1;

  const syncEdgeFades = () => {
    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    if (isScrollRafPendingRef.current) {
      return;
    }

    const { hideLeft, hideRight } = computeEdgeFadeVisibility(strip);
    setHideLeftEdgeFade(hideLeft);
    setHideRightEdgeFade(hideRight);
  };

  const handleListWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    const canScrollHorizontally = strip.scrollWidth > strip.clientWidth;
    if (!canScrollHorizontally) {
      return;
    }

    const horizontalDelta = event.deltaX !== 0 ? event.deltaX : event.deltaY;
    if (horizontalDelta === 0) {
      return;
    }

    strip.scrollLeft += horizontalDelta;
    event.preventDefault();
  }, []);

  useEffect(() => {
    const strip = listStripRef.current;
    if (!strip) {
      return;
    }

    syncEdgeFades();

    const handleStripScroll = () => syncEdgeFades();
    const handleWindowResize = () => syncEdgeFades();

    strip.addEventListener("scroll", handleStripScroll, { passive: true });
    window.addEventListener("resize", handleWindowResize);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => syncEdgeFades());
      resizeObserver.observe(strip);
      if (strip.firstElementChild) {
        resizeObserver.observe(strip.firstElementChild);
      }
    }

    return () => {
      strip.removeEventListener("scroll", handleStripScroll);
      window.removeEventListener("resize", handleWindowResize);
      resizeObserver?.disconnect();
    };
  }, [libraries]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    isScrollRafPendingRef.current = true;
    const rafId = window.requestAnimationFrame(() => {
      const strip = listStripRef.current;
      const selectedLibraryNode = strip?.querySelector<HTMLElement>(`[data-library-item="${selectedLibraryId}"]`);
      if (!selectedLibraryNode || !selectedLibraryNode.isConnected) {
        isScrollRafPendingRef.current = false;
        syncEdgeFades();
        return;
      }

      selectedLibraryNode.scrollIntoView({ block: "nearest", inline: "nearest" });
      isScrollRafPendingRef.current = false;
      syncEdgeFades();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      isScrollRafPendingRef.current = false;
    };
  }, [selectedLibraryId, libraries]);

  const handleSelectWithSwap = useCallback(
    (libraryId: string) => {
      if (isSwapModeActive && onTransferToLibrary) {
        // Clicking the source library in swap mode is invalid — show feedback
        if (sharedSwapSourceLibraryId?.toString() === libraryId) {
          playSound("/sounds/cancel-1.mp3");
          useNotificationStore.getState().enqueue({ message: t("contentItem.swapSameLibraryDisabled"), type: "error" });
          return;
        }
        onTransferToLibrary(libraryId);
        return;
      }
      onSelectLibrary(libraryId);
    },
    [isSwapModeActive, onTransferToLibrary, onSelectLibrary, sharedSwapSourceLibraryId, t],
  );

  const handleToggleAllLibrariesMenu = useCallback(() => {
    setIsAllLibrariesMenuOpen((open) => !open);
  }, []);

  useEffect(() => {
    const handleLibrariesMenuToggle = () => {
      setIsAllLibrariesMenuOpen((open) => !open);
    };

    window.addEventListener("libraries-menu:toggle", handleLibrariesMenuToggle);
    return () => {
      window.removeEventListener("libraries-menu:toggle", handleLibrariesMenuToggle);
    };
  }, []);

  return (
    <div className="flex items-center gap-4">
      <div className="relative flex-1 min-w-0">
        {!hideLeftEdgeFade && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-0 bottom-0 w-10 z-10"
            style={{ background: "linear-gradient(to right, hsl(var(--surface)), transparent)" }}
          />
        )}
        {!hideRightEdgeFade && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 top-0 bottom-0 w-10 z-10"
            style={{ background: "linear-gradient(to left, hsl(var(--surface)), transparent)" }}
          />
        )}
        <div
          ref={listStripRef}
          className="flex-1 overflow-x-auto overflow-y-hidden scrollbar-hide h-10 flex items-center"
          onWheel={handleListWheel}
        >
          <div className="flex items-center min-w-max rounded-sm overflow-hidden">
            {clipboardLibrary && (
              <LibraryItem
                key={clipboardLibrary.id}
                id={clipboardLibrary.id}
                name={clipboardLibrary.name}
                contentCount={clipboardLibrary.contentCount}
                isSelected={selectedLibraryId === clipboardLibrary.id}
                isClipboardHistory
                isDisabled={isSwapModeActive && sharedSwapSourceLibraryId?.toString() === clipboardLibrary.id}
                onSelect={() => handleSelectWithSwap(clipboardLibrary.id)}
                onContextMenu={(e) => onLibraryContextMenu?.(clipboardLibrary.id, e)}
              />
            )}
            {customLibraries.map((library) => (
              <LibraryItem
                key={library.id}
                id={library.id}
                name={library.name}
                contentCount={library.contentCount}
                isSelected={selectedLibraryId === library.id}
                isDisabled={isSwapModeActive && sharedSwapSourceLibraryId?.toString() === library.id}
                onSelect={() => handleSelectWithSwap(library.id)}
                onContextMenu={(e) => onLibraryContextMenu?.(library.id, e)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center flex-shrink-0">
        <AllLibrariesDropdown
          isOpen={isAllLibrariesMenuOpen}
          libraries={libraries}
          selectedLibraryId={selectedLibraryId}
          onToggle={handleToggleAllLibrariesMenu}
          onSelectLibrary={onSelectLibrary}
          hasFollowingButtons={!!(onRenameLibrary || onClearLibrary || onDeleteLibrary || onCreateLibrary)}
        />

        {onRenameLibrary && selectedLibraryId && !isSelectedLibraryClipboard && (
          <Tooltip content={t("libraryItem.rename")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryItem.rename")}
              onClick={() => onRenameLibrary(selectedLibraryId)}
              className="
                h-10 w-8 rounded-none text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              <Edit className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onMoveLibraryLeft && !isSelectedLibraryClipboard && (
          <Tooltip content={t("libraryItem.moveLeft")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryItem.moveLeft")}
              onClick={() => onMoveLibraryLeft(selectedLibraryId)}
              disabled={!canMoveLibraryLeft}
              className={`
                h-10 w-8 rounded-none text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20
                ${
                  !canMoveLibraryLeft ?
                    "bg-surface text-foreground-variant cursor-not-allowed opacity-40"
                  : "bg-surface text-foreground hover:bg-surface-variant cursor-pointer"
                }
              `}
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onMoveLibraryRight && !isSelectedLibraryClipboard && (
          <Tooltip content={t("libraryItem.moveRight")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryItem.moveRight")}
              onClick={() => onMoveLibraryRight(selectedLibraryId)}
              disabled={!canMoveLibraryRight}
              className={`
                h-10 w-8 rounded-none text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20
                ${
                  !canMoveLibraryRight ?
                    "bg-surface text-foreground-variant cursor-not-allowed opacity-40"
                  : "bg-surface text-foreground hover:bg-surface-variant cursor-pointer"
                }
              `}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onClearLibrary && (
          <Tooltip content={t("clearLibrary.title")} placement="bottom">
            <button
              type="button"
              aria-label={t("clearLibrary.title")}
              onClick={onClearLibrary}
              disabled={isSelectedLibraryEmpty}
              className={`
                h-10 w-8 rounded-none text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20
                ${
                  isSelectedLibraryEmpty ?
                    "bg-surface text-foreground-variant cursor-not-allowed opacity-40"
                  : "bg-surface text-foreground hover:bg-surface-variant cursor-pointer"
                }
              `}
            >
              <Eraser className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onDeleteLibrary && selectedLibraryId && !isSelectedLibraryClipboard && (
          <Tooltip content={t("libraryItem.delete")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryItem.delete")}
              onClick={() => onDeleteLibrary(selectedLibraryId)}
              className="
                h-10 w-8 rounded-none text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              <Trash className="w-4 h-4" />
            </button>
          </Tooltip>
        )}

        {onCreateLibrary && (
          <Tooltip content={t("libraryManagementBar.createNew")} placement="bottom">
            <button
              type="button"
              aria-label={t("libraryManagementBar.createNew")}
              onClick={onCreateLibrary}
              className="
                h-10 px-3 rounded-r-xl text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center
                border-y border-r border-border/20 bg-surface text-foreground hover:bg-surface-variant
              "
            >
              <Plus className="w-4 h-4" />
            </button>
          </Tooltip>
        )}
      </div>

      {onOpenSettings && (
        <Tooltip content={t("nav.settings")} placement="bottom">
          <button
            type="button"
            aria-label={t("nav.openSettings")}
            onClick={onOpenSettings}
            className="
              text-xs font-semibold perfect-flat transition-colors duration-200
              flex items-center justify-center text-foreground hover:text-primary
            "
          >
            <Settings className="w-4 h-4" />
          </button>
        </Tooltip>
      )}
    </div>
  );
};
