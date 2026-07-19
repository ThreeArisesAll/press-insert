import React from "react";
import { Tooltip } from "./Tooltip";
import { Plus } from "./Icon";
import { useI18n } from "../i18n";

interface CreateContentButtonProps {
  isVisible: boolean;
  onCreateContent: () => void;
}

export const CreateContentButton: React.FC<CreateContentButtonProps> = ({ isVisible, onCreateContent }) => {
  const { t } = useI18n();

  if (!isVisible) {
    return null;
  }

  return (
    <Tooltip
      content={t("tooltip.createContent")}
      placement="top"
      wrapperClassName="absolute bottom-4 left-1/2 -translate-x-1/2 z-20"
    >
      <button
        type="button"
        onClick={onCreateContent}
        className="flex items-center justify-center w-16 h-16 bg-surface-variant/60 backdrop-blur-[2px] text-foreground rounded-full border border-border/20 hover:bg-primary hover:text-background transition-colors duration-200 perfect-flat"
        aria-label={t("tooltip.createContent")}
      >
        <Plus className="w-8 h-8" />
      </button>
    </Tooltip>
  );
};
