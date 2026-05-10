import React from "react";
import { useDndContext } from "@dnd-kit/core";
import { Tooltip } from "./Tooltip";
import { Plus } from "./icons";
import { useI18n } from "../i18n";

interface CreateContentButtonProps {
  isVisible: boolean;
  onCreateContent: () => void;
}

export const CreateContentButton: React.FC<CreateContentButtonProps> = ({
  isVisible,
  onCreateContent,
}) => {
  const { t } = useI18n();
  const { active } = useDndContext();

  if (!isVisible) {
    return null;
  }

  const isDragging = active !== null;
  const button = (
    <button
      type="button"
      onClick={isDragging ? undefined : onCreateContent}
      className={`absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center w-14 h-14 bg-surface-variant text-foreground rounded-full hover:bg-primary transition-colors duration-200 perfect-flat ${
        isDragging ? "pointer-events-none" : ""
      }`}
      aria-label={t("tooltip.createContent")}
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
    <Tooltip content={t("tooltip.createContent")} placement="top">
      {button}
    </Tooltip>
  );
};
