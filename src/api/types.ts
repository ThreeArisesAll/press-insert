/**
 * Shared types used across API domain modules.
 */

import type { ContentId } from "../types";

export interface ContentPositionUpdateItem {
  id: ContentId;
  position: number;
}

export interface ForegroundWindowInfo {
  window_title: string | null;
  process_name: string | null;
  window_handle: string | null;
  focus_handle: string | null;
}

export interface FocusAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FocusAnchorContext {
  anchor: FocusAnchorRect;
  monitor_work_area: FocusAnchorRect;
}

export interface CopyPasteResult {
  success: boolean;
  message: string;
  needs_manual_paste: boolean;
}

export type ComboInsertPart =
  | { kind: "text"; text: string }
  | { kind: "image"; imagePath: string }
  | { kind: "video"; videoPath: string }
  | { kind: "audio"; audioPath: string };

export type TemplateValues = Record<string, string>;

export interface DirectInsertTemplateValuesRequest {
  requestId: string;
  variables: string[];
}
