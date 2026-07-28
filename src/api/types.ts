/**
 * Shared types used across API domain modules.
 */

import type { ContentId } from "../types";

export interface ContentPositionUpdateItem {
  id: ContentId;
  position: number;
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
}

export type MultiTokenInsertPart = { kind: "text"; text: string } | { kind: "file"; filePath: string };

export type TemplateValues = Record<string, string>;

export interface DirectInsertTemplateValuesRequest {
  requestId: string;
  variables: string[];
}
