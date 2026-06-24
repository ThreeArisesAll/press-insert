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
    <Tooltip content={t("tooltip.createContent")} placement="top">
      <button
        type="button"
        onClick={onCreateContent}
        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center justify-center w-14 h-14 bg-surface-variant/80 backdrop-blur-[4px] text-foreground rounded-full hover:bg-primary transition-colors duration-200 perfect-flat"
        aria-label={t("tooltip.createContent")}
      >
        <Plus className="w-6 h-6" />
      </button>
    </Tooltip>
  );
};
