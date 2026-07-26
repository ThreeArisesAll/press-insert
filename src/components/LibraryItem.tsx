import React from "react";
import { useI18n } from "../i18n";
import { smartTruncate } from "../utils/textTruncation";

export interface LibraryItemProps {
  id: string;
  name: string;
  contentCount: number;
  isSelected: boolean;
  isClipboardHistory?: boolean;
  disableHoverStyle?: boolean;
  isDisabled?: boolean;
  onSelect: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * LibraryItem - Pure presentational component for library tab button
 */
export const LibraryItem: React.FC<LibraryItemProps> = ({
  id,
  name,
  contentCount,
  isSelected,
  isClipboardHistory = false,
  disableHoverStyle = false,
  isDisabled = false,
  onSelect,
  onContextMenu,
  className = "",
  style = {},
}) => {
  const { t } = useI18n();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " " || event.key === "Spacebar") {
      event.preventDefault();
      onSelect();
    }
  };

  const handleClick = () => {
    onSelect();
  };

  const baseClasses = ["flex-shrink-0", "p-2", "perfect-flat", "select-none"];

  if (isDisabled) {
    baseClasses.push(
      "cursor-not-allowed",
      "opacity-40",
      "bg-surface",
      "font-semibold",
      "text-xs",
      "text-foreground-variant",
    );
  } else if (isSelected) {
    baseClasses.push("cursor-pointer", "bg-secondary", "text-background", "font-semibold", "text-xs");
  } else {
    baseClasses.push(
      "cursor-pointer",
      "bg-surface",
      "font-semibold",
      "text-xs",
      "text-foreground",
      "bg-surface-variant",
    );
  }

  if (className) {
    baseClasses.push(className);
  }

  return (
    <div
      id={`desktop-e2e-library-${id}`}
      data-library-item={id}
      className={baseClasses.join(" ")}
      style={style}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onContextMenu={onContextMenu}
      tabIndex={isSelected ? 0 : -1}
      aria-selected={isSelected}
      aria-disabled={isDisabled || undefined}
      role="tab"
      aria-label={t("libraryManagementBar.itemsCount", { name, count: contentCount })}
    >
      <div
        className={`flex items-center gap-1.5 ${!isSelected && !disableHoverStyle && !isDisabled ? " transition-colors duration-200 hover:text-primary" : ""}`}
      >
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
        <span>
          {isClipboardHistory ? t("libraryManagementBar.clipboardName") : smartTruncate(name, { maxLength: 32 })}
        </span>
        <span className="text-xs">({contentCount})</span>
      </div>
    </div>
  );
};
