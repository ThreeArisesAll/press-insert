import { useMemo, useState, useCallback } from "react";
import { useI18n } from "../../i18n";
import { resolveMenuOptions } from "./menuOptions";
import type { AiMenuOption, AiActionsProps } from "./types";

interface UseAiMenuStateParams {
  content: AiActionsProps["content"];
  aiEngineConfig: AiActionsProps["aiEngineConfig"];
}

export interface UseAiMenuStateReturn {
  isMenuOpen: boolean;
  setIsMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isPanelOpen: boolean;
  setIsPanelOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeMenuOptionId: string | null;
  activeMenuOption: AiMenuOption | null;
  isOverlayOpen: boolean;
  activeFunctionLabel: string;
  menuOptions: AiMenuOption[];
  openPanelForOption: (option: AiMenuOption) => void;
}

export function useAiMenuState({ content, aiEngineConfig }: UseAiMenuStateParams): UseAiMenuStateReturn {
  const { t } = useI18n();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [activeMenuOptionId, setActiveMenuOptionId] = useState<string | null>(null);

  const menuOptions = useMemo<AiMenuOption[]>(
    () =>
      resolveMenuOptions(aiEngineConfig).map((option) => {
        if (option.kind === "builtin") {
          const builtinLabels: Record<string, string> = {
            translation: t("builtinAiAction.translate"),
            writing_improve: t("builtinAiAction.improveWriting"),
            prompt_optimize: t("builtinAiAction.optimizePrompt"),
            tiktok_script: t("builtinAiAction.tikTokScript"),
            x_post: t("builtinAiAction.xPost"),
          };
          return { ...option, label: builtinLabels[option.functionType] ?? option.label };
        }
        return option;
      }),
    [aiEngineConfig, t],
  );

  const activeMenuOption = useMemo(
    () => menuOptions.find((option) => option.id === activeMenuOptionId) || null,
    [activeMenuOptionId, menuOptions],
  );

  const isOverlayOpen = useMemo(() => isMenuOpen || isPanelOpen, [isMenuOpen, isPanelOpen]);
  const activeFunctionLabel = useMemo(() => activeMenuOption?.label || "AI", [activeMenuOption]);

  const openPanelForOption = useCallback((option: AiMenuOption) => {
    setActiveMenuOptionId(option.id);
    setIsPanelOpen(true);
    setIsMenuOpen(false);
  }, []);

  return {
    isMenuOpen,
    setIsMenuOpen,
    isPanelOpen,
    setIsPanelOpen,
    activeMenuOptionId,
    activeMenuOption,
    isOverlayOpen,
    activeFunctionLabel,
    menuOptions,
    openPanelForOption,
  };
}
