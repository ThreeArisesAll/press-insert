import React from "react";
import { Edit, Trash } from "./icons";
import { Tooltip } from "./Tooltip";
import { useI18n } from "../i18n";

export interface LibraryItemProps {
  id: string;
  name: string;
  contentCount: number;
  isSelected: boolean;
  isClipboardHistory?: boolean;
  disableHoverStyle?: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  onRename?: () => void;
  onDelete?: () => void;
  /** Additional class names for styling (e.g., for drag state) */
  className?: string;
  /** Inline styles (e.g., for transform during drag) */
  style?: React.CSSProperties;
  /** DnD attributes to spread on the element */
  dndAttributes?: React.HTMLAttributes<HTMLElement>;
  /** DnD listeners to spread on the element */
  dndListeners?: React.HTMLAttributes<HTMLElement>;
}

/**
 * LibraryItem - Pure presentational component for library tab button
 *
 * This component does NOT contain any DnD logic. All DnD-related props
 * (attributes, listeners, styles) are passed in from the parent component.
 *
 * This separates concerns: LibraryItem handles presentation and user interaction,
 * while SortableLibraryItem handles all drag-and-drop logic.
 */
export const LibraryItem: React.FC<LibraryItemProps> = ({
  id,
  name,
  contentCount,
  isSelected,
  isClipboardHistory = false,
  disableHoverStyle = false,
  onSelect,
  onContextMenu,
  onRename,
  onDelete,
  className = "",
  style = {},
  dndAttributes = {},
  dndListeners = {},
}) => {
  const { t } = useI18n();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      onSelect();
    }
  };

  const baseClasses = [
    "flex-shrink-0",
    "px-2.5",
    "py-2",
    "transition-colors",
    "duration-200",
    "perfect-flat",
    "focus:outline-none",
    "cursor-pointer",
    "select-none",
  ];

  if (isSelected) {
    baseClasses.push("bg-secondary", "text-background", "font-semibold", "text-xs");
  } else {
    baseClasses.push(
      "bg-surface",
      "font-semibold",
      "text-xs",
      "text-foreground",
      "bg-surface-variant"
    );
    if (!disableHoverStyle) {
      baseClasses.push("hover:text-primary");
    }
  }

  // Add any additional classes passed in (e.g., for drag state)
  if (className) {
    baseClasses.push(className);
  }

  return (
    <div
      data-library-item={id}
      className={baseClasses.join(" ")}
      style={style}
      onClick={onSelect}
      onKeyDown={handleKeyDown}
      onContextMenu={onContextMenu}
      tabIndex={isSelected ? 0 : -1}
      aria-selected={isSelected}
      role="tab"
      aria-label={t("libraryList.itemsCount", { name, count: contentCount })}
      {...dndAttributes}
      {...dndListeners}
    >
      <div className="flex items-center gap-1">
        {isClipboardHistory && (
          <svg
            className="w-4 h-4"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
            />
          </svg>
        )}
        <span className="truncate max-w-[128px]">
          {isClipboardHistory ? t("libraryList.clipboardName") : name}
        </span>
        <span className="text-xs">({contentCount})</span>
        {/* Action buttons - Only show when selected and not clipboard library */}
        {isSelected && !isClipboardHistory && (
          <div
            className="flex items-center gap-1"
            onPointerDown={(e) => {
              // Prevent drag event from propagating to parent element
              e.stopPropagation();
            }}
          >
            {onRename && (
              <Tooltip content={t("libraryItem.rename")}>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRename();
                  }}
                  className="ml-1 hover:text-foreground transition-colors duration-200 perfect-flat"
                  aria-label={t("libraryItem.rename")}
                >
                  <Edit className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            )}
            {onDelete && (
              <Tooltip content={t("libraryItem.delete")}>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                  }}
                  className="hover:text-foreground transition-colors duration-200 perfect-flat"
                  aria-label={t("libraryItem.delete")}
                >
                  <Trash className="w-3.5 h-3.5" />
                </button>
              </Tooltip>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
