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
  /** Content type: text, image, video, audio, url, or pdf */
  content_type: (typeof CONTENT_TYPE)[keyof typeof CONTENT_TYPE];
  /** Text content (used when content_type is 'text') */
  text_value: string | null;
  /** Image path (used when content_type is 'image') */
  image_path: string | null;
  /** Video path (used when content_type is 'video') */
  video_path?: string | null;
  /** Audio path (used when content_type is 'audio') */
  audio_path?: string | null;
  /** URL value (used when content_type is 'url') */
  url_value?: string | null;
  /** Page thumbnail path (used when content_type is 'url') */
  thumbnail_path?: string | null;
  /** File path (used when content_type is 'pdf') */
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
 * License type definition
 * Represents the application's license information
 */
export interface License {
  /** License ID */
  id: number;
  /** License key */
  license_key: string | null;
  /** Machine code */
  machine_code: string | null;
  /** License instance ID (device binding) */
  instance_id: string | null;
  /** Activation timestamp */
  activated_at: number | null;
  /** Last validation timestamp */
  last_validated_at: number | null;
  /** Validation status */
  validation_status: string;
  /** Deactivation timestamp */
  deactivated_at: number | null;
  /** Whether deactivation still needs server sync */
  deactivation_pending_sync: boolean;
  /** Number of sync attempts for pending deactivation */
  deactivation_sync_attempts: number;
  /** Last deactivation sync error */
  last_deactivation_sync_error: string | null;
  /** Whether active */
  is_active: boolean;
  /** Whether premium/pro license */
  is_premium: boolean;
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
 * License activation result
 */
export interface ActivationResult {
  success: boolean;
  message: string;
  license_info: LicenseInfo | null;
  requires_migration: boolean;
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
 * Paste hotkey mode type
 */
export type PasteHotkeyMode = "ctrl-v" | "ctrl-shift-v";

/**
 * Input mode type
 */
export type InputMode = "normal" | "locate" | "combo";

/**
 * Application state interface
 * Defines the structure of global application state
 */
export interface AppState {
  // Library state
  libraries: Library[];
  selectedLibraryId: LibraryId | null;

  // Content state
  contents: Content[];

  // UI state
  theme: ThemeMode;
  windowBehavior: WindowBehavior;
  autoAppendComboSpace: boolean;

  // Input state
  inputMode: InputMode;
  inputBuffer: string;
  selectedIds: ContentId[];

  // License state
  license: License | null;
  isPro: boolean;
}

/**
 * Tauri command response type
 */
export interface TauriResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Paginated response type
 */
export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  page_size: number;
}

/**
 * Foreground window info
 */
export interface ForegroundWindowInfo {
  window_title: string | null;
  process_name: string | null;
  window_handle: string | null;
  focus_handle: string | null;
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
