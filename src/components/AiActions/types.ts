import React from "react";
import type { AiEngineConfig, AiFunctionType, CustomAiFunctionConfig, Content } from "../../types";

export type OverlayDirection = "down" | "up";
export type PendingResultAction = "apply" | "save" | null;

export interface PanelLayout {
  top: number;
  left: number;
  maxHeight: number;
}

export interface MenuLayout {
  top: number;
  left: number;
  maxHeight: number;
}

export interface BuiltinAiMenuOption {
  id: string;
  kind: "builtin";
  functionType: AiFunctionType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconTestId: string;
}

export interface CustomAiMenuOption {
  id: string;
  kind: "custom";
  config: CustomAiFunctionConfig;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconTestId: string;
}

export type AiMenuOption = BuiltinAiMenuOption | CustomAiMenuOption;

export interface AiActionsProps {
  content: Content;
  buttonClassName: string;
  aiEngineConfig: AiEngineConfig;
  onApplyResult: (contentId: number, nextValue: string) => Promise<void>;
  onOverlayVisibilityChange?: (open: boolean) => void;
  onSaveAsNewContent?: (text: string, libraryId: number) => Promise<void>;
}

export interface AiMenuOptionSummary {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface AiActionsHandle {
  runAiActionById: (optionId: string, options?: { bypassTriggerInterval?: boolean }) => boolean;
  closeOverlays: () => void;
}
