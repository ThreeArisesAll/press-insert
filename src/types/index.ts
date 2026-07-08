import type { LibraryId, ContentId } from "./brands";
import { asLibraryId, asContentId } from "./brands";
export type { LibraryId, ContentId };
export { asLibraryId, asContentId };

/**
 * Library type definition
 * Represents a content library, which can be a clipboard history library or a custom library
 */
export interface Library {
  /** Unique identifier for the library */
  id: LibraryId;
  /** Library name */
  name: string;
  /** Library type: clipboard history library or custom library */
  library_type: "clipboard" | "custom";
  /** Sort position */
  position: number;
  /** Creation timestamp */
  created_at: number;
  /** Update timestamp */
  updated_at: number;
}

import { CONTENT_TYPE } from "../constants/contentType";

/**
 * Content type definition
 * Represents a content item in a library
 */
export interface Content {
  /** Unique identifier for the content */
  id: ContentId;
  /** User-visible ID (global incremental ID across libraries) */
  rapid_id?: number;
  /** ID of the library this content belongs to */
  library_id: LibraryId;
  /** Content type: text, url, or file */
  content_type: (typeof CONTENT_TYPE)[keyof typeof CONTENT_TYPE];
  /** Text content (used when content_type is 'text') */
  text_value: string | null;
  /** URL value (used when content_type is 'url') */
  url_value?: string | null;
  /** Page thumbnail path (used when content_type is 'url') */
  thumbnail_path?: string | null;
  /** Rapid Alias — user-defined text alias for Rapid expression (case-insensitive lookup) */
  rapid_alias?: string | null;
  /** File path (used when content_type is 'file') */
  file_path?: string | null;
  /** Text note for image/video/audio/url content (optional) */
  note_text?: string | null;
  /** Content tags for search/filtering */
  tags?: string[];
  /** Whether starred */
  is_starred: boolean;
  /** Sort position */
  position: number;
  /** Creation timestamp */
  created_at: number;
  /** Update timestamp */
  updated_at: number;
}

export interface SetContentTagsResult {
  content: Content;
  truncated_tags: string[];
}

/**
 * License information returned from backend commands
 */
export interface LicenseInfo {
  is_active: boolean;
  is_premium: boolean;
  license_key: string | null;
  machine_code: string;
  activated_at: number | null;
  last_validated_at: number | null;
  validation_status: string;
  instance_id: string | null;
  deactivated_at: number | null;
  deactivation_pending_sync: boolean;
  deactivation_sync_attempts: number;
  last_deactivation_sync_error: string | null;
}

/**
 * License type definition
 * Represents the application's license information (extends LicenseInfo with local store fields)
 */
// ponytail: License = LicenseInfo + local id; machine_code stays string (inherited).
// store-level `license: License | null` covers the no-license case.
export interface License extends LicenseInfo {
  id: number;
}

/**
 * License activation result
 */
export interface ActivationResult {
  success: boolean;
  message: string;
  license_info: LicenseInfo | null;
  requires_migration: boolean;
}

/**
 * StoreKit purchase result (macOS only)
 */
export interface PurchaseResult {
  success: boolean;
  message: string;
}

/**
 * License validation result
 */
export interface LicenseValidationResult {
  valid: boolean;
  error: string | null;
  license_key: string | null;
  activation_limit: number | null;
  usage_count: number | null;
  instance_count: number | null;
  instance_id: string | null;
}

/**
 * Theme mode type
 */
export type ThemeMode = "light" | "dark" | "system";

/**
 * Window behavior mode type
 */
export type WindowBehavior = "normal" | "minimize" | "always-on-top";

/**
 * Input mode type
 */
export type InputMode = "normal" | "locate";

/**
 * Foreground window info
 */
export interface ForegroundWindowInfo {
  window_title: string | null;
  process_name: string | null;
  window_handle: string | null;
  focus_handle: string | null;
  window_id: number | null;
}

/**
 * Copy paste result
 */
export interface CopyPasteResult {
  success: boolean;
  message: string;
  needs_manual_paste: boolean;
}

/**
 * Quick insert state
 */
export type QuickInsertState = "hidden" | "showing" | "visible" | "hiding";

export * from "./ai";
