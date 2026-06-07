import React from "react";
import { Sparkles } from "../icons";

export interface AiActionTriggerProps {
  rootButtonClassName: string;
  ariaLabel: string;
  isMenuOpen: boolean;
  onClick: () => void;
}

export function AiActionTrigger({ rootButtonClassName, ariaLabel, isMenuOpen, onClick }: AiActionTriggerProps) {
  return (
    <button
      type="button"
      className={rootButtonClassName}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      aria-haspopup="menu"
      aria-expanded={isMenuOpen}
      aria-label={ariaLabel}
    >
      <span className="flex items-center justify-center">
        <Sparkles className="h-5 w-5" />
      </span>
    </button>
  );
}

AiActionTrigger.displayName = "AiActionTrigger";
