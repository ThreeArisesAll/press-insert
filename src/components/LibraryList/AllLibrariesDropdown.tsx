/**
 * AllLibrariesDropdown Component
 *
 * Displays a dropdown menu of all libraries with search filtering support.
 *
 * @module LibraryList/AllLibrariesDropdown
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../i18n";
import { TopContentIndicator, MoreContentIndicator } from "../ScrollEdgeIndicators";
import { Tooltip } from "../Tooltip";
import type { AllLibrariesDropdownProps } from "./types";
import { blurAllFocusableElements } from "../../utils/domFocus";
import { List } from "../Icon";
import { truncateLibraryName } from "../../utils/textTruncation";

const filterVisibleLibraries = (libraries: AllLibrariesDropdownProps["libraries"], query: string) => {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return libraries;
  }
  return libraries.filter((library) => library.name.toLowerCase().includes(normalizedQuery));
};

export const AllLibrariesDropdown: React.FC<AllLibrariesDropdownProps> = ({
  isOpen,
  libraries,
  selectedLibraryId,
  onToggle,
  onSelectLibrary,
  hasFollowingButtons = false,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [scrollContainer, setScrollContainer] = useState<HTMLUListElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const visibleLibraries = useMemo(() => filterVisibleLibraries(libraries, query), [libraries, query]);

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
      setScrollContainer(null);
      return;
    }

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
    if (!isOpen) {
      return;
    }

    const syncScrollContainer = () => {
      const nextNode = listRef.current;
      setScrollContainer((previous) => (previous === nextNode ? previous : nextNode));
    };

    syncScrollContainer();
    const rafId = window.requestAnimationFrame(syncScrollContainer);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen, visibleLibraries.length]);

  useEffect(() => {
    if (isOpen || !menuRef.current) {
      return;
    }
    blurAllFocusableElements(menuRef.current);
  }, [isOpen]);

  const resolveActiveScrollContainer = useCallback(() => {
    if (scrollContainer?.isConnected) {
      return scrollContainer;
    }
    return listRef.current;
  }, [scrollContainer]);

  return (
    <div className="relative" onPointerDown={(event) => event.stopPropagation()}>
      <Tooltip content={t("libraryList.title")} placement="bottom">
        <button
          ref={buttonRef}
          type="button"
          aria-label={t("libraryList.title")}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          onClick={onToggle}
          className={`
            h-10 px-3 ${
              hasFollowingButtons ? "rounded-l-xl" : "rounded-xl"
            } text-sm font-semibold perfect-flat transition-colors duration-200
            flex items-center justify-center
            border border-border/20
            ${
              isOpen ?
                "bg-secondary text-background border-secondary"
              : "bg-surface text-foreground hover:bg-surface-variant"
            }
          `}
        >
          <List className="w-4 h-4" />
        </button>
      </Tooltip>

      {isOpen && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label={t("libraryList.title")}
          className="
            absolute right-0 top-full mt-2 z-30 w-72 rounded-xl border border-border/20 bg-surface-variant
            perfect-flat overflow-hidden
          "
        >
          <div className="p-2 border-b border-border/20">
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t("libraryList.searchPlaceholder")}
              aria-label={t("libraryList.searchPlaceholder")}
              autoFocus
              className="w-full px-3 py-2 rounded-sm bg-background text-xs text-foreground placeholder:text-foreground-variant perfect-flat"
            />
          </div>

          {visibleLibraries.length === 0 ?
            <p className="p-3 text-xs text-foreground-variant">{t("libraryList.noResults")}</p>
          : <div className="relative">
              <TopContentIndicator
                scrollContainer={resolveActiveScrollContainer()}
                isEmpty={false}
                backgroundColor="hsl(var(--surface-variant))"
              />
              <ul ref={listRef} className="max-h-64 overflow-y-auto scrollbar-hide">
                {visibleLibraries.map((library) => {
                  const isSelected = selectedLibraryId === library.id;
                  return (
                    <li key={`all-libraries-item-${library.id}`}>
                      <button
                        type="button"
                        onClick={() => handleSelectFromMenu(library.id)}
                        className={`
                          w-full px-3 py-2 text-left text-xs transition-colors duration-200 perfect-flat
                          flex items-center justify-between gap-3
                          ${isSelected ? "bg-secondary font-bold" : "text-foreground/70 hover:bg-primary"}
                        `}
                      >
                        <span className="truncate">
                          {library.isClipboardHistory ?
                            t("libraryList.clipboardName")
                          : truncateLibraryName(library.name)}
                        </span>
                        <span className={isSelected ? "text-foreground font-bold" : "text-foreground/70 text-xs"}>
                          ({library.contentCount})
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <MoreContentIndicator
                scrollContainer={resolveActiveScrollContainer()}
                isEmpty={false}
                backgroundColor="hsl(var(--surface-variant))"
              />
            </div>
          }
        </div>
      )}
    </div>
  );
};
