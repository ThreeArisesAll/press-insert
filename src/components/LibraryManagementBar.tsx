import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { LibraryItem } from "./LibraryItem";
import { ScrollEdgeIndicators } from "./ScrollEdgeIndicators";
import { Tooltip } from "./Tooltip";
import { ArrowLeft, ArrowRight, Edit, Eraser, List, Plus, Settings, Trash } from "./Icon";
import { useNotificationStore } from "../store";
import { useContentUiStore } from "../store/useContentStore";
import { blurAllFocusableElements } from "../utils/domFocus";
import { playSound } from "../utils/sound";
import { smartTruncate } from "../utils/textTruncation";
import { detectOS } from "../lib/detectOS";
import { dropdownTransitionClass } from "../hooks/useMountedTransition";
import { endContentDrag, readContentDrag } from "../utils/dragTransfer";
import type { ContentId } from "../types";

interface Library {
  id: string;
  name: string;
  contentCount: number;
  isClipboardHistory?: boolean;
}

interface LibraryManagementBarProps {
  libraries: Library[];
  selectedLibraryId: string;
  variant?: "horizontal" | "sidebar";
  onSelectLibrary: (libraryId: string) => void;
  onCreateLibrary?: () => void;
  onLibraryContextMenu?: (libraryId: string, event: React.MouseEvent) => void;
  onRenameLibrary?: (libraryId: string) => void;
  onDeleteLibrary?: (libraryId: string) => void;
  onClearLibrary?: () => void;
  onMoveLibraryLeft?: (libraryId: string) => void;
  onMoveLibraryRight?: (libraryId: string) => void;
  onTransferToLibrary?: (libraryId: string) => void;
  onDropContentsToLibrary?: (contentIds: ContentId[], libraryId: string) => void;
  onOpenSettings?: () => void;
}

interface AllLibrariesDropdownProps {
  isOpen: boolean;
  libraries: Library[];
  selectedLibraryId: string;
  onToggle: () => void;
  onSelectLibrary: (libraryId: string) => void;
  hasFollowingButtons?: boolean;
  compact?: boolean;
}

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

const AllLibrariesDropdown: React.FC<AllLibrariesDropdownProps> = ({
  isOpen,
  libraries,
  selectedLibraryId,
  onToggle,
  onSelectLibrary,
  hasFollowingButtons = false,
  compact = false,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [scrollContainer, setScrollContainer] = useState<HTMLUListElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // macOS: Cmd+L = ⌘L; Windows: Ctrl+L
  const titleShortcutLabel = useMemo(() => (detectOS() === "mac" ? "\u2318L" : "Ctrl+L"), []);
  const titleTooltipContent = useMemo(
    () => t("libraryManagementBar.titleShortcutHint", { shortcut: titleShortcutLabel }),
    [t, titleShortcutLabel],
  );

  const visibleLibraries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? libraries.filter((l) => l.name.toLowerCase().includes(q)) : libraries;
  }, [libraries, query]);

  const handleSelectFromMenu = useCallback(
    (libraryId: string) => {
      onSelectLibrary(libraryId);
      setQuery("");
      onToggle();
    },
    [onSelectLibrary, onToggle],
  );

  const handleSearchKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onToggle();
        buttonRef.current?.focus();
        return;
      }

      if (event.key === "Enter" && visibleLibraries.length > 0) {
        event.preventDefault();
        handleSelectFromMenu(visibleLibraries[0].id);
      }
    },
    [onToggle, handleSelectFromMenu, visibleLibraries],
  );

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      return;
    }

    inputRef.current?.focus();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) {
        return;
      }
      onToggle();
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isOpen, onToggle]);

  useEffect(() => {
    if (isOpen || !menuRef.current) {
      return;
    }
    blurAllFocusableElements(menuRef.current);
  }, [isOpen]);

  return (
    <div className="relative" onPointerDown={(event) => event.stopPropagation()}>
      <Tooltip content={titleTooltipContent} placement="bottom">
        <button
          ref={buttonRef}
          type="button"
          aria-label={t("libraryManagementBar.title")}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={onToggle}
          className={
            compact ?
              `h-7 w-7 rounded-md text-xs font-semibold perfect-flat transition-colors duration-150 flex items-center justify-center ${
                isOpen ? "bg-secondary text-background" : (
                  "text-foreground-variant hover:text-foreground hover:bg-surface-variant/70"
                )
              }`
            : `
            h-10 px-3 ${
              hasFollowingButtons ? "rounded-l-xl" : "rounded-xl"
            } text-xs font-semibold perfect-flat transition-colors duration-200
            flex items-center justify-center
            border border-border/20
            ${
              isOpen ?
                "bg-secondary text-background border-secondary"
              : "bg-surface text-foreground hover:bg-surface-variant"
            }
          `
          }
        >
          <List className={compact ? "w-3.5 h-3.5" : "w-4 h-4"} />
        </button>
      </Tooltip>

      <div
        ref={menuRef}
        role="dialog"
        aria-label={t("libraryManagementBar.title")}
        aria-hidden={!isOpen}
        className={`absolute ${compact ? "left-0" : "right-0"} top-full mt-2 z-30 w-64 rounded-xl bg-surface-variant/80 backdrop-blur-[2px] perfect-flat overflow-hidden ${dropdownTransitionClass(isOpen)}`}
      >
        <div className="p-2 border-b border-border/20">
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t("libraryManagementBar.searchPlaceholder")}
            aria-label={t("libraryManagementBar.searchPlaceholder")}
            ref={inputRef}
            className="w-full px-3 py-2 rounded-sm bg-background text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
          />
        </div>

        {visibleLibraries.length === 0 ?
          <p className="px-3 py-2 text-xs text-foreground">{t("libraryManagementBar.noResults")}</p>
        : <div className="relative">
            <ScrollEdgeIndicators
              scrollContainer={scrollContainer}
              isEmpty={false}
              backgroundColor="hsl(var(--surface-variant))"
            />
            <ul ref={setScrollContainer} className="max-h-64 overflow-y-auto scrollbar-hide">
              {visibleLibraries.map((library) => {
                const isSelected = selectedLibraryId === library.id;
                return (
                  <li key={`all-libraries-item-${library.id}`}>
                    <button
                      type="button"
                      onClick={() => handleSelectFromMenu(library.id)}
                      className={`
                          w-full p-3 text-left text-xs transition-colors duration-200 perfect-flat
                          flex items-center justify-between gap-1.5
                          ${isSelected ? "text-foreground bg-secondary/80 font-semibold" : "text-foreground/80 hover:bg-primary"}
                        `}
                    >
                      <span className="truncate">
                        {library.isClipboardHistory ?
                          t("libraryManagementBar.clipboardName")
                        : smartTruncate(library.name, { maxLength: 32 })}
                      </span>
                      <span className={isSelected ? "font-semibold" : ""}>({library.contentCount})</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        }
      </div>
    </div>
  );
};

export const LibraryManagementBar: React.FC<LibraryManagementBarProps> = ({
  libraries,
  selectedLibraryId,
  variant = "horizontal",
  onSelectLibrary,
  onCreateLibrary,
  onLibraryContextMenu,
  onRenameLibrary,
  onDeleteLibrary,
  onClearLibrary,
  onMoveLibraryLeft,
  onMoveLibraryRight,
  onTransferToLibrary,
  onDropContentsToLibrary,
  onOpenSettings,
}) => {
  const { t } = useI18n();

  const sharedSwapContentIds = useContentUiStore((state) => state.sharedSwapContentIds);
  const sharedSwapSourceLibraryId = useContentUiStore((state) => state.sharedSwapSourceLibraryId);
  const isSwapModeActive = sharedSwapContentIds.length > 0;

  // Platform-specific shortcut labels for library management bar tooltips.
  // macOS uses ⌘ symbol; Windows uses "Ctrl+" prefix.
  const isMac = useMemo(() => detectOS() === "mac", []);
  const moveLeftShortcutLabel = isMac ? "\u2318\u2190" : "Ctrl+\u2190";
  const moveRightShortcutLabel = isMac ? "\u2318\u2192" : "Ctrl+\u2192";
  const createNewShortcutLabel = isMac ? "\u2318\u21E7N" : "Ctrl+Shift+N";
  const moveLeftTooltipContent = useMemo(
    () => t("libraryItem.moveLeftShortcutHint", { shortcut: moveLeftShortcutLabel }),
    [t, moveLeftShortcutLabel],
  );
  const moveRightTooltipContent = useMemo(
    () => t("libraryItem.moveRightShortcutHint", { shortcut: moveRightShortcutLabel }),
    [t, moveRightShortcutLabel],
  );
  const createNewTooltipContent = useMemo(
    () => t("libraryManagementBar.createNewShortcutHint", { shortcut: createNewShortcutLabel }),
    [t, createNewShortcutLabel],
  );

  const [isAllLibrariesMenuOpen, setIsAllLibrariesMenuOpen] = useState(false);
  const [hideLeftEdgeFade, setHideLeftEdgeFade] = useState(false);
  const [hideRightEdgeFade, setHideRightEdgeFade] = useState(false);
  const [dragOverLibraryId, setDragOverLibraryId] = useState<string | null>(null);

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

  const handleLibraryDragOver = useCallback(
    (targetLibraryId: string, event: React.DragEvent<HTMLDivElement>) => {
      if (!onDropContentsToLibrary) return;
      const payload = readContentDrag(event.dataTransfer);
      if (!payload || payload.contentIds.length === 0) return;
      if (payload.sourceLibraryId?.toString() === targetLibraryId) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
      setDragOverLibraryId((current) => (current === targetLibraryId ? current : targetLibraryId));
    },
    [onDropContentsToLibrary],
  );

  const handleLibraryDragLeave = useCallback((targetLibraryId: string, event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragOverLibraryId((current) => (current === targetLibraryId ? null : current));
    }
  }, []);

  const handleLibraryDrop = useCallback(
    (targetLibraryId: string, event: React.DragEvent<HTMLDivElement>) => {
      setDragOverLibraryId(null);
      if (!onDropContentsToLibrary) return;
      const payload = readContentDrag(event.dataTransfer);
      endContentDrag();
      if (!payload || payload.contentIds.length === 0) return;
      if (payload.sourceLibraryId?.toString() === targetLibraryId) return;
      event.preventDefault();
      event.stopPropagation();
      onDropContentsToLibrary(payload.contentIds, targetLibraryId);
    },
    [onDropContentsToLibrary],
  );

  const handleSelectWithSwap = useCallback(
    (libraryId: string) => {
      if (isSwapModeActive && onTransferToLibrary) {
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

  if (variant === "sidebar") {
    const sidebarActionBtnBase =
      "h-7 flex-1 min-w-[28px] rounded-md text-xs font-semibold perfect-flat transition-colors duration-150 flex items-center justify-center border border-border/25";

    return (
      <aside
        id="desktop-e2e-split-sidebar"
        data-testid="split-library-sidebar"
        className="w-[214px] flex-shrink-0 h-full border-r border-border/25 bg-surface flex flex-col min-h-0"
      >
        <div className="flex items-center justify-between gap-1 px-3 pt-2.5 pb-1.5 flex-shrink-0">
          <span
            data-testid="split-sidebar-header"
            className="text-[11px] font-mono font-bold tracking-wider uppercase text-foreground-variant select-none truncate"
          >
            {t("libraryManagementBar.sidebarHeader")}
          </span>
          <div className={`flex items-center gap-0.5${isSwapModeActive ? " pointer-events-none opacity-40" : ""}`}>
            <AllLibrariesDropdown
              isOpen={isAllLibrariesMenuOpen}
              libraries={libraries}
              selectedLibraryId={selectedLibraryId}
              onToggle={handleToggleAllLibrariesMenu}
              onSelectLibrary={onSelectLibrary}
              compact
            />
            {onOpenSettings && (
              <Tooltip content={t("nav.settings")} placement="bottom">
                <button
                  type="button"
                  aria-label={t("nav.openSettings")}
                  onClick={onOpenSettings}
                  className="h-7 w-7 rounded-md perfect-flat transition-colors duration-150 flex items-center justify-center text-foreground-variant hover:text-primary hover:bg-surface-variant/70"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        <div
          ref={listStripRef}
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("libraryManagementBar.title")}
          className="flex-1 min-h-0 overflow-y-auto scrollbar-hide px-2 py-1 space-y-1"
        >
          {clipboardLibrary && (
            <LibraryItem
              key={clipboardLibrary.id}
              id={clipboardLibrary.id}
              name={clipboardLibrary.name}
              contentCount={clipboardLibrary.contentCount}
              isSelected={selectedLibraryId === clipboardLibrary.id}
              isClipboardHistory
              variant="sidebar"
              isDisabled={isSwapModeActive && sharedSwapSourceLibraryId?.toString() === clipboardLibrary.id}
              isDropTarget={dragOverLibraryId === clipboardLibrary.id}
              onSelect={() => handleSelectWithSwap(clipboardLibrary.id)}
              onContextMenu={(e) => onLibraryContextMenu?.(clipboardLibrary.id, e)}
              onDragOver={(e) => handleLibraryDragOver(clipboardLibrary.id, e)}
              onDragLeave={(e) => handleLibraryDragLeave(clipboardLibrary.id, e)}
              onDrop={(e) => handleLibraryDrop(clipboardLibrary.id, e)}
            />
          )}
          {customLibraries.map((library) => (
            <LibraryItem
              key={library.id}
              id={library.id}
              name={library.name}
              contentCount={library.contentCount}
              isSelected={selectedLibraryId === library.id}
              variant="sidebar"
              isDisabled={isSwapModeActive && sharedSwapSourceLibraryId?.toString() === library.id}
              isDropTarget={dragOverLibraryId === library.id}
              onSelect={() => handleSelectWithSwap(library.id)}
              onContextMenu={(e) => onLibraryContextMenu?.(library.id, e)}
              onDragOver={(e) => handleLibraryDragOver(library.id, e)}
              onDragLeave={(e) => handleLibraryDragLeave(library.id, e)}
              onDrop={(e) => handleLibraryDrop(library.id, e)}
            />
          ))}
        </div>

        <div
          data-testid="split-sidebar-actions"
          className={`border-t border-border/25 px-2 py-2 flex items-center gap-1 flex-shrink-0${
            isSwapModeActive ? " pointer-events-none opacity-40" : ""
          }`}
        >
          {onCreateLibrary && (
            <Tooltip content={createNewTooltipContent} placement="top">
              <button
                id="desktop-e2e-create-library"
                type="button"
                aria-label={t("libraryManagementBar.createNew")}
                onClick={onCreateLibrary}
                className={`${sidebarActionBtnBase} bg-background text-foreground hover:bg-surface-variant cursor-pointer`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {onRenameLibrary && selectedLibraryId && !isSelectedLibraryClipboard && (
            <Tooltip content={t("libraryItem.rename")} placement="top">
              <button
                type="button"
                aria-label={t("libraryItem.rename")}
                onClick={() => onRenameLibrary(selectedLibraryId)}
                className={`${sidebarActionBtnBase} bg-background text-foreground hover:bg-surface-variant cursor-pointer`}
              >
                <Edit className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {onMoveLibraryLeft && !isSelectedLibraryClipboard && (
            <Tooltip content={moveLeftTooltipContent} placement="top">
              <button
                type="button"
                aria-label={t("libraryItem.moveLeft")}
                onClick={() => onMoveLibraryLeft(selectedLibraryId)}
                disabled={!canMoveLibraryLeft}
                className={`${sidebarActionBtnBase} ${
                  !canMoveLibraryLeft ?
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
                  : "bg-background text-foreground hover:bg-surface-variant cursor-pointer"
                }`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {onMoveLibraryRight && !isSelectedLibraryClipboard && (
            <Tooltip content={moveRightTooltipContent} placement="top">
              <button
                type="button"
                aria-label={t("libraryItem.moveRight")}
                onClick={() => onMoveLibraryRight(selectedLibraryId)}
                disabled={!canMoveLibraryRight}
                className={`${sidebarActionBtnBase} ${
                  !canMoveLibraryRight ?
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
                  : "bg-background text-foreground hover:bg-surface-variant cursor-pointer"
                }`}
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {onClearLibrary && (
            <Tooltip content={t("clearLibrary.title")} placement="top">
              <button
                type="button"
                aria-label={t("clearLibrary.title")}
                onClick={onClearLibrary}
                disabled={isSelectedLibraryEmpty}
                className={`${sidebarActionBtnBase} ${
                  isSelectedLibraryEmpty ?
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
                  : "bg-background text-foreground hover:bg-surface-variant cursor-pointer"
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
          {onDeleteLibrary && selectedLibraryId && !isSelectedLibraryClipboard && (
            <Tooltip content={t("libraryItem.delete")} placement="top">
              <button
                type="button"
                aria-label={t("libraryItem.delete")}
                onClick={() => onDeleteLibrary(selectedLibraryId)}
                className={`${sidebarActionBtnBase} bg-background text-foreground hover:bg-destructive/15 hover:text-destructive cursor-pointer`}
              >
                <Trash className="w-3.5 h-3.5" />
              </button>
            </Tooltip>
          )}
        </div>
      </aside>
    );
  }

  return (
    <div className="flex items-center gap-4" data-testid="horizontal-library-bar">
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
                isDropTarget={dragOverLibraryId === clipboardLibrary.id}
                onSelect={() => handleSelectWithSwap(clipboardLibrary.id)}
                onContextMenu={(e) => onLibraryContextMenu?.(clipboardLibrary.id, e)}
                onDragOver={(e) => handleLibraryDragOver(clipboardLibrary.id, e)}
                onDragLeave={(e) => handleLibraryDragLeave(clipboardLibrary.id, e)}
                onDrop={(e) => handleLibraryDrop(clipboardLibrary.id, e)}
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
                isDropTarget={dragOverLibraryId === library.id}
                onSelect={() => handleSelectWithSwap(library.id)}
                onContextMenu={(e) => onLibraryContextMenu?.(library.id, e)}
                onDragOver={(e) => handleLibraryDragOver(library.id, e)}
                onDragLeave={(e) => handleLibraryDragLeave(library.id, e)}
                onDrop={(e) => handleLibraryDrop(library.id, e)}
              />
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center flex-shrink-0">
        <div className={isSwapModeActive ? "pointer-events-none opacity-40" : undefined}>
          <AllLibrariesDropdown
            isOpen={isAllLibrariesMenuOpen}
            libraries={libraries}
            selectedLibraryId={selectedLibraryId}
            onToggle={handleToggleAllLibrariesMenu}
            onSelectLibrary={onSelectLibrary}
            hasFollowingButtons={!!(onRenameLibrary || onClearLibrary || onDeleteLibrary || onCreateLibrary)}
          />
        </div>

        <div className={`flex items-center${isSwapModeActive ? " pointer-events-none opacity-40" : ""}`}>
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
            <Tooltip content={moveLeftTooltipContent} placement="bottom">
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
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
                  : "bg-surface text-foreground hover:bg-surface-variant cursor-pointer"
                }
              `}
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            </Tooltip>
          )}

          {onMoveLibraryRight && !isSelectedLibraryClipboard && (
            <Tooltip content={moveRightTooltipContent} placement="bottom">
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
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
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
                    "bg-surface text-foreground-variant/40 cursor-not-allowed"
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
            <Tooltip content={createNewTooltipContent} placement="bottom">
              <button
                id="desktop-e2e-create-library"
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
      </div>

      {onOpenSettings && (
        <div className={isSwapModeActive ? "pointer-events-none opacity-40" : undefined}>
          <Tooltip content={t("nav.settings")} placement="bottom">
            <button
              type="button"
              aria-label={t("nav.openSettings")}
              onClick={onOpenSettings}
              className="
                mt-1.5 text-xs font-semibold perfect-flat transition-colors duration-200
                flex items-center justify-center text-foreground hover:text-primary
              "
            >
              <Settings className="w-4 h-4" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
};
