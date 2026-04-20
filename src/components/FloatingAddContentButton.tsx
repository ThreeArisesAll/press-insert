import React from "react";
import { useDndContext } from "@dnd-kit/core";
import { Tooltip } from "./Tooltip";
import { Plus } from "./icons";

interface FloatingAddContentButtonProps {
  isVisible: boolean;
  onCreateContent: () => void;
}

export const FloatingAddContentButton: React.FC<FloatingAddContentButtonProps> = ({
  isVisible,
  onCreateContent,
}) => {
  const { active } = useDndContext();

  if (!isVisible) {
    return null;
  }

  const isDragging = active !== null;
  const button = (
    <button
      type="button"
      onClick={isDragging ? undefined : onCreateContent}
      className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center w-14 h-14 border-2 border-foreground/80 bg-secondary text-background rounded-full hover:text-foreground transition-colors duration-200 perfect-flat ${
        isDragging ? "pointer-events-none" : ""
      }`}
      aria-label="Add Content"
      aria-disabled={isDragging}
      tabIndex={isDragging ? -1 : undefined}
    >
      <Plus className="w-6 h-6" />
    </button>
  );

  if (isDragging) {
    return button;
  }

  return (
    <Tooltip content="Add Content" placement="top">
      {button}
    </Tooltip>
  );
};
