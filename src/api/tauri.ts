/**
 * Tauri API Wrapper
 * Provides type-safe Tauri invoke call interfaces
 *
 * Note: This file defines the API interfaces called by the frontend
 * Actual Tauri commands need to be implemented in the Rust backend
 */

import { invoke } from "@tauri-apps/api/core";
import type {
  Library,
  Content,
  ActivationResult,
  LicenseValidationResult,
  AiEngineConfig,
  AiTaskInput,
  AiStartTaskResult,
  AiValidateProviderResult,
} from "../types";
import { filterContentsForSearch, getSearchResultsSortMode } from "../utils/contentSearch";
import { DEFAULT_AI_ENGINE_CONFIG } from "../types/ai";

export interface ContentPositionUpdateItem {
  id: number;
  position: number;
}

type ContentEditableFields = Pick<
  Content,
  | "text_value"
  | "image_path"
  | "video_path"
  | "audio_path"
  | "note_text"
  | "note_image_path"
>;

type ContentUpdateFields = Partial<
  ContentEditableFields &
    Pick<Content, "is_starred" | "position">
>;

const CONTENT_EDITABLE_FIELD_KEYS: Array<keyof ContentEditableFields> = [
  "text_value",
  "image_path",
  "video_path",
  "audio_path",
  "note_text",
  "note_image_path",
];

function isNotFoundErrorMessage(message: string): boolean {
  const normalizedMessage = message.toLowerCase();
  return normalizedMessage.includes("not found") || normalizedMessage.includes("no rows");
}

function hasEditableContentUpdates(updates: ContentUpdateFields): boolean {
  return CONTENT_EDITABLE_FIELD_KEYS.some((key) => updates[key] !== undefined);
}

function buildContentUpdateInput(id: number, latest: Content, updates: ContentUpdateFields): {
  id: number;
} & ContentEditableFields {
  return {
    id,
    text_value: updates.text_value ?? latest.text_value,
    image_path: updates.image_path ?? latest.image_path,
    video_path: updates.video_path ?? latest.video_path,
    audio_path: updates.audio_path ?? latest.audio_path,
    note_text: updates.note_text ?? latest.note_text,
    note_image_path: updates.note_image_path ?? latest.note_image_path,
  };
}

async function getRequiredContent(id: number): Promise<Content> {
  const content = await getContent(id);
  if (!content) {
    throw new Error(`Content ${id} not found`);
  }
  return content;
}

// ============================================================================
// Library Management API
// ============================================================================

/**
 * Get all libraries
 */
export async function getLibraries(): Promise<Library[]> {
  return invoke<Library[]>("get_libraries");
}

/**
 * Get single library by ID
 */
export async function getLibrary(id: number): Promise<Library | null> {
  return invoke<Library | null>("get_library", { id });
}

/**
 * Create new library
 */
export async function createLibrary(
  name: string,
  libraryType: "clipboard" | "custom"
): Promise<Library> {
  return invoke<Library>("create_library", {
    input: {
      name,
      library_type: libraryType,
    },
  });
}

/**
 * Update library name
 * Note: Backend only supports updating name, position needs to use updateLibraryPosition
 */
export async function updateLibrary(id: number, name: string): Promise<Library> {
  return invoke<Library>("update_library", {
    input: {
      id,
      name,
    },
  });
}

/**
 * Delete library
 */
export async function deleteLibrary(id: number): Promise<void> {
  return invoke<void>("delete_library", { id });
}

/**
 * Reorder libraries
 */
export async function reorderLibraries(libraryIds: number[]): Promise<void> {
  await Promise.all(
    libraryIds.map((id, index) =>
      invoke<void>("update_library_position", {
        input: {
          id,
          position: index,
        },
      })
    )
  );
}

// ============================================================================
// Content Management API
// ============================================================================

/**
 * Get all contents of specified library
 *
 * Note: Tauri 2.0 automatically converts camelCase to snake_case,
 * so { libraryId } becomes { library_id } on the Rust side.
 */
export async function getContents(libraryId: number): Promise<Content[]> {
  return invoke<Content[]>("get_contents", { libraryId });
}

/**
 * Get contents for multiple libraries in a single backend round trip.
 */
export async function getContentsBulk(libraryIds: number[]): Promise<Content[]> {
  if (libraryIds.length === 0) {
    return [];
  }
  return invoke<Content[]>("get_contents_bulk", {
    input: {
      library_ids: libraryIds,
    },
  });
}

/**
 * Get single content by ID
 */
export async function getContent(id: number): Promise<Content | null> {
  try {
    return await invoke<Content>("get_content", { id });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isNotFoundErrorMessage(message)) {
      return null;
    }
    throw error;
  }
}

/**
 * Create new content
 */
export async function createContent(
  libraryId: number,
  contentType: "text" | "image" | "video" | "audio",
  textValue: string | null,
  imagePath: string | null,
  noteText: string | null = null,
  noteImagePath: string | null = null,
  videoPath: string | null = null,
  audioPath: string | null = null
): Promise<Content> {
  return invoke<Content>("create_content", {
    input: {
      library_id: libraryId,
      content_type: contentType,
      text_value: textValue,
      image_path: imagePath,
      video_path: videoPath,
      audio_path: audioPath,
      note_text: noteText,
      note_image_path: noteImagePath,
    },
  });
}

/**
 * Update content
 */
export async function updateContent(
  id: number,
  updates: ContentUpdateFields
): Promise<Content> {
  let latest = await getRequiredContent(id);

  if (hasEditableContentUpdates(updates)) {
    latest = await invoke<Content>("update_content", {
      input: buildContentUpdateInput(id, latest, updates),
    });
  }

  if (updates.is_starred !== undefined) {
    latest = await invoke<Content>("update_content_starred", {
      input: {
        id,
        is_starred: updates.is_starred,
      },
    });
  }

  if (updates.position !== undefined) {
    await invoke<void>("update_content_position", {
      input: {
        id,
        position: updates.position,
      },
    });
    latest = { ...latest, position: updates.position };
  }

  return latest;
}

/**
 * Replace all tags for a content item.
 */
export async function setContentTags(id: number, tags: string[]): Promise<Content> {
  return invoke<Content>("set_content_tags", {
    input: {
      id,
      tags,
    },
  });
}

/**
 * Delete content
 */
export async function deleteContent(id: number): Promise<void> {
  return invoke<void>("delete_content", { id });
}

/**
 * Move content to another library
 */
export async function moveContentToLibrary(
  contentId: number,
  newLibraryId: number
): Promise<Content> {
  return invoke<Content>("move_content_to_library", {
    input: { content_id: contentId, new_library_id: newLibraryId },
  });
}

/**
 * Reorder contents
 */
export async function reorderContents(contentIds: number[]): Promise<void> {
  await Promise.all(
    contentIds.map((id, index) =>
      invoke<void>("update_content_position", {
        input: {
          id,
          position: index,
        },
      })
    )
  );
}

/**
 * Batch update content positions in one library
 */
export async function updateContentsPositions(
  libraryId: number,
  positions: ContentPositionUpdateItem[]
): Promise<void> {
  return invoke<void>("update_contents_positions", {
    input: {
      library_id: libraryId,
      positions,
    },
  });
}

/**
 * Toggle content star status
 */
export async function toggleContentStar(id: number): Promise<Content> {
  const content = await getRequiredContent(id);

  return invoke<Content>("update_content_starred", {
    input: {
      id,
      is_starred: !content.is_starred,
    },
  });
}

/**
 * Search content
 */
export async function searchContents(query: string, libraryId?: number): Promise<Content[]> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    return [];
  }

  if (libraryId !== undefined) {
    const libraryContents = await getContents(libraryId);
    return filterContentsForSearch(
      libraryContents,
      {
        query: normalizedQuery,
        scope: "current",
        contentTypes: [],
        selectedTags: [],
        selectedLibraryId: libraryId,
        matchRapidId: true,
      },
      new Map(),
      { mode: getSearchResultsSortMode("current") }
    );
  }

  const libraries = await getLibraries();
  const libraryNamesById = new Map(libraries.map((library) => [library.id, library.name]));
  const libraryOrderById = new Map(libraries.map((library) => [library.id, library.position]));
  const contentChunks = await Promise.all(libraries.map((library) => getContents(library.id)));

  return filterContentsForSearch(
    contentChunks.flat(),
    {
      query: normalizedQuery,
      scope: "global",
      contentTypes: [],
      selectedTags: [],
      selectedLibraryId: null,
      matchRapidId: true,
    },
    libraryNamesById,
    {
      libraryOrderById,
      mode: getSearchResultsSortMode("global"),
    }
  );
}

// ============================================================================
// Clipboard API
// ============================================================================

/**
 * Get current clipboard text
 */
export async function getClipboardText(): Promise<string> {
  return invoke<string>("get_clipboard_text");
}

/**
 * Set clipboard text
 */
export async function setClipboardText(text: string): Promise<void> {
  return invoke<void>("set_clipboard_text", { text });
}

/**
 * Get current clipboard image (returns image path)
 */
export async function getClipboardImage(): Promise<string | null> {
  return invoke<string | null>("get_clipboard_image");
}

/**
 * Start clipboard monitoring
 */
export async function startClipboardMonitoring(): Promise<void> {
  return invoke<void>("start_clipboard_monitoring");
}

/**
 * Stop clipboard monitoring
 */
export async function stopClipboardMonitoring(): Promise<void> {
  return invoke<void>("stop_clipboard_monitoring");
}

/**
 * Check if clipboard monitoring is running
 */
export async function isClipboardMonitoringEnabled(): Promise<boolean> {
  return invoke<boolean>("is_clipboard_monitoring_enabled");
}

/**
 * Get clipboard history max item limit (single source from backend constant)
 */
export async function getClipboardMaxItems(): Promise<number> {
  return invoke<number>("get_clipboard_max_items");
}

// ============================================================================
// Shortcut and Insert API
// ============================================================================

/**
 * Foreground window info
 */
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

/**
 * Copy paste result
 */
export interface CopyPasteResult {
  success: boolean;
  message: string;
  needs_manual_paste: boolean;
}

export type TemplateValues = Record<string, string>;

export interface DirectInsertTemplateValuesRequest {
  requestId: string;
  variables: string[];
}

/**
 * Register global shortcut (Insert key)
 */
export async function registerGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("register_insert_shortcut");
}

/**
 * Unregister global shortcut
 */
export async function unregisterGlobalShortcut(): Promise<boolean> {
  return invoke<boolean>("unregister_insert_shortcut");
}

/**
 * Show insert window
 */
export async function showInsertWindow(): Promise<ForegroundWindowInfo> {
  return invoke<ForegroundWindowInfo>("show_insert_window");
}

/**
 * Hide insert window
 */
export async function hideInsertWindow(): Promise<boolean> {
  return invoke<boolean>("hide_insert_window");
}

/**
 * Get foreground window info
 */
export async function getForegroundWindowInfo(): Promise<ForegroundWindowInfo> {
  return invoke<ForegroundWindowInfo>("get_foreground_window_info_cmd");
}

/**
 * Get previous target focus/input rectangle captured by quick insert flow.
 */
export async function getPreviousFocusAnchorRect(): Promise<FocusAnchorRect | null> {
  return invoke<FocusAnchorRect | null>("get_previous_focus_anchor_rect");
}

/**
 * Get previous target focus rectangle with monitor work area for multi-display placement.
 */
export async function getPreviousFocusAnchorContext(): Promise<FocusAnchorContext | null> {
  return invoke<FocusAnchorContext | null>("get_previous_focus_anchor_context");
}

/**
 * Copy and paste content
 *
 * Note: Tauri 2.0 automatically converts camelCase to snake_case,
 * so { contentId } becomes { content_id } on the Rust side.
 */
export async function copyAndPasteContent(
  contentId: number,
  templateValues?: TemplateValues
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("copy_and_paste_content", {
      contentId,
      templateValues,
    });
  }
  return invoke<CopyPasteResult>("copy_and_paste_content", { contentId });
}

// ============================================================================
// Combo Insert API
// ============================================================================

export type ComboInsertPart =
  | { kind: "text"; text: string }
  | { kind: "image"; imagePath: string }
  | { kind: "video"; videoPath: string }
  | { kind: "audio"; audioPath: string };

/**
 * Write text to clipboard for combo insert
 */
export async function comboWriteClipboard(text: string): Promise<void> {
  return invoke<void>("combo_write_clipboard", { text });
}

/**
 * Simulate paste key press for combo insert
 */
export async function comboSimulatePaste(): Promise<void> {
  return invoke<void>("combo_simulate_paste");
}

/**
 * Return to previous window (before combo insert mode)
 */
export async function comboReturnToPreviousWindow(): Promise<ForegroundWindowInfo | null> {
  try {
    return invoke<ForegroundWindowInfo>("combo_return_to_previous_window");
  } catch (error) {
    // If no previous window info, return null
    return null;
  }
}

/**
 * Complete combo insert operation
 * Writes to clipboard, hides window, and simulates paste
 */
export async function comboPerformInsert(
  text: string,
  templateValues?: TemplateValues
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("combo_perform_insert", {
      text,
      templateValues,
    });
  }
  return invoke<CopyPasteResult>("combo_perform_insert", { text });
}

/**
 * Complete combo insert operation with an ordered text/image sequence.
 * Writes each part to clipboard in order, switches focus once, then pastes sequentially.
 */
export async function comboPerformInsertSequence(
  parts: ComboInsertPart[],
  templateValues?: TemplateValues
): Promise<CopyPasteResult> {
  if (templateValues && Object.keys(templateValues).length > 0) {
    return invoke<CopyPasteResult>("combo_perform_insert", {
      parts,
      templateValues,
    });
  }
  return invoke<CopyPasteResult>("combo_perform_insert", { parts });
}

// ============================================================================
// Template API
// ============================================================================

/**
 * Extract template variables from text using backend parser.
 */
export async function extractTemplateVariables(text: string): Promise<string[]> {
  return invoke<string[]>("extract_template_variables", { text });
}

/**
 * Render template text with provided variable values using backend renderer.
 */
export async function renderTemplateText(text: string, values: TemplateValues): Promise<string> {
  return invoke<string>("render_template_text", {
    input: {
      text,
      values,
    },
  });
}

export async function resolveDirectInsertTemplateValues(
  requestId: string,
  values: TemplateValues | null,
  error?: string
): Promise<void> {
  return invoke<void>("resolve_pi_direct_insert_template_values", {
    input: {
      requestId,
      values,
      error,
    },
  });
}

// ============================================================================
// License API
// ============================================================================

/**
 * Activate license
 */
export async function activateLicense(licenseKey: string): Promise<ActivationResult> {
  return invoke<ActivationResult>("activate_license_command", { licenseKey });
}

/**
 * Validate license (online validation)
 */
export async function validateLicense(): Promise<LicenseValidationResult> {
  return invoke<LicenseValidationResult>("validate_license_command");
}

/**
 * Get machine code
 */
export async function getMachineCode(): Promise<string> {
  return invoke<string>("get_machine_code_command");
}

/**
 * Check if is premium user
 */
export async function checkIsPremium(): Promise<boolean> {
  return invoke<boolean>("check_is_premium_command");
}

// ============================================================================
// Settings API
// ============================================================================

/**
 * Get single setting value
 */
export async function getSetting(key: string): Promise<string | null> {
  return invoke<string | null>("get_setting", { key });
}

/**
 * Set configuration value
 */
export async function setSetting(key: string, value: string): Promise<void> {
  return invoke<void>("set_setting", {
    input: {
      key,
      value,
    },
  });
}

/**
 * Get whether launch at startup is enabled.
 */
export async function getAutostartEnabled(): Promise<boolean> {
  return invoke<boolean>("is_autostart_enabled");
}

/**
 * Enable or disable launch at startup.
 * Returns the effective status after update.
 */
export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

// ============================================================================
// AI Engine API
// ============================================================================

function normalizeConfigSection<T extends Record<string, unknown>>(value: unknown): Partial<T> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return value as Partial<T>;
}

export async function getAiEngineConfig(): Promise<AiEngineConfig> {
  const raw = await invoke<string | null>("get_ai_engine_config");
  if (!raw || !raw.trim()) {
    return DEFAULT_AI_ENGINE_CONFIG;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AiEngineConfig>;
    const parsedBindings = normalizeConfigSection<AiEngineConfig["bindings"]>(parsed.bindings);
    const parsedFunctionParams = normalizeConfigSection<AiEngineConfig["function_params"]>(
      parsed.function_params
    );

    return {
      ...DEFAULT_AI_ENGINE_CONFIG,
      ...parsed,
      bindings: {
        translation: {
          ...DEFAULT_AI_ENGINE_CONFIG.bindings.translation,
          ...normalizeConfigSection(parsedBindings.translation),
        },
        writing_improve: {
          ...DEFAULT_AI_ENGINE_CONFIG.bindings.writing_improve,
          ...normalizeConfigSection(parsedBindings.writing_improve),
        },
        prompt_optimize: {
          ...DEFAULT_AI_ENGINE_CONFIG.bindings.prompt_optimize,
          ...normalizeConfigSection(parsedBindings.prompt_optimize),
        },
        tiktok_script: {
          ...DEFAULT_AI_ENGINE_CONFIG.bindings.tiktok_script,
          ...normalizeConfigSection(parsedBindings.tiktok_script),
        },
        x_post: {
          ...DEFAULT_AI_ENGINE_CONFIG.bindings.x_post,
          ...normalizeConfigSection(parsedBindings.x_post),
        },
      },
      function_params: {
        translation: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.translation,
          ...normalizeConfigSection(parsedFunctionParams.translation),
        },
        writing_improve: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.writing_improve,
          ...normalizeConfigSection(parsedFunctionParams.writing_improve),
        },
        prompt_optimize: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.prompt_optimize,
          ...normalizeConfigSection(parsedFunctionParams.prompt_optimize),
        },
        tiktok_script: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.tiktok_script,
          ...normalizeConfigSection(parsedFunctionParams.tiktok_script),
        },
        x_post: {
          ...DEFAULT_AI_ENGINE_CONFIG.function_params.x_post,
          ...normalizeConfigSection(parsedFunctionParams.x_post),
        },
      },
      providers: Array.isArray(parsed.providers) ? parsed.providers : [],
      custom_functions: Array.isArray(parsed.custom_functions)
        ? parsed.custom_functions.map((customFunction) => ({
            ...customFunction,
            variable_defaults:
              customFunction?.variable_defaults &&
              typeof customFunction.variable_defaults === "object"
                ? customFunction.variable_defaults
                : {},
          }))
        : [],
      version: 1,
    };
  } catch {
    return DEFAULT_AI_ENGINE_CONFIG;
  }
}

export async function setAiEngineConfig(config: AiEngineConfig): Promise<void> {
  return invoke<void>("set_ai_engine_config", {
    input: {
      raw_json: JSON.stringify(config),
    },
  });
}

export async function startAiTask(input: AiTaskInput): Promise<AiStartTaskResult> {
  return invoke<AiStartTaskResult>("ai_start_task", { input });
}

export async function cancelAiTask(taskId: string): Promise<void> {
  return invoke<void>("ai_cancel_task", { taskId });
}

export async function validateAiProvider(
  input: AiTaskInput["provider"]
): Promise<AiValidateProviderResult> {
  return invoke<AiValidateProviderResult>("ai_validate_provider", { input });
}

// ============================================================================
// Window API
// ============================================================================

/**
 * Show main window
 */
export async function showMainWindow(): Promise<void> {
  return invoke<void>("show_main_window");
}

/**
 * Hide main window
 */
export async function hideMainWindow(): Promise<void> {
  return invoke<void>("hide_main_window");
}

/**
 * Toggle window always-on-top state
 */
export async function toggleAlwaysOnTop(): Promise<boolean> {
  return invoke<boolean>("toggle_always_on_top");
}

/**
 * Set window behavior mode
 */
export async function setWindowBehavior(
  mode: "normal" | "minimize" | "always-on-top"
): Promise<void> {
  return invoke<void>("set_window_behavior", { input: { mode } });
}

// ============================================================================
// Data Exchange API
// ============================================================================

export type ImportMode = "incremental" | "overwrite";
export type ExportMissingImagePolicy = "strict" | "best-effort";

export interface ImportFilePayload {
  fileName?: string;
  fileDataBase64?: string;
}

interface ExportCustomLibrariesJsonResult {
  json_data: string;
  file_name: string;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  note_image_count: number;
  skipped_image_count: number;
  skipped_video_count: number;
  skipped_audio_count: number;
  skipped_note_image_count: number;
  warnings: string[];
}

export interface ExportCustomLibrariesToFileResult {
  file_path: string;
  file_name: string;
  used_fallback: boolean;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  note_image_count: number;
  skipped_image_count: number;
  skipped_video_count: number;
  skipped_audio_count: number;
  skipped_note_image_count: number;
  warnings: string[];
}

export interface DetectImportJsonFormatResult {
  is_supported: boolean;
  detected_format: string;
  version: number | null;
  library_count: number;
  content_count: number;
  image_count: number;
  video_count: number;
  audio_count: number;
  note_image_count: number;
  message: string;
}

export interface ImportCustomLibrariesJsonResult {
  detected_format: string;
  version: number | null;
  mode: ImportMode;
  libraries_processed: number;
  contents_added: number;
  contents_updated: number;
  contents_skipped: number;
}

export interface DataTransferProgressEvent {
  operation: "import" | "export";
  phase: string;
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface DataTransferCompletedEvent {
  operation: "import" | "export";
  message: string;
}

export interface DataTransferFailedEvent {
  operation: "import" | "export";
  code: string;
  message: string;
}

/**
 * Internal debug/migration helper.
 * Do not use this in feature UI flows; prefer `exportCustomLibrariesToFile`.
 */
async function exportCustomLibrariesJsonInternal(
  pretty = true,
  missingImagePolicy: ExportMissingImagePolicy = "strict"
): Promise<ExportCustomLibrariesJsonResult> {
  return invoke<ExportCustomLibrariesJsonResult>("export_custom_libraries_json", {
    input: {
      pretty,
      missing_image_policy: missingImagePolicy,
    },
  });
}

/**
 * Export all custom libraries directly to a ZIP bundle on disk.
 * The ZIP contains a JSON manifest and referenced media files.
 */
export async function exportCustomLibrariesToFile(
  filePath: string,
  missingImagePolicy: ExportMissingImagePolicy = "strict"
): Promise<ExportCustomLibrariesToFileResult> {
  return invoke<ExportCustomLibrariesToFileResult>("export_custom_libraries_to_file", {
    input: {
      file_path: filePath,
      missing_image_policy: missingImagePolicy,
    },
  });
}

/**
 * Internal debug/migration helper.
 * Do not use this in feature UI flows; prefer `exportCustomLibrariesToFile`.
 */
async function saveExportJsonFileInternal(filePath: string, jsonData: string): Promise<void> {
  return invoke<void>("save_export_json_file", {
    input: {
      file_path: filePath,
      json_data: jsonData,
    },
  });
}

/**
 * Detect and validate import file format
 */
export async function detectImportJsonFormat(
  payload: ImportFilePayload
): Promise<DetectImportJsonFormatResult> {
  return invoke<DetectImportJsonFormatResult>("detect_import_json_format", {
    input: {
      file_name: payload.fileName ?? null,
      file_data_base64: payload.fileDataBase64 ?? null,
    },
  });
}

/**
 * Import custom libraries from ZIP/CopyQ payload
 */
export async function importCustomLibrariesJson(
  payload: ImportFilePayload,
  mode: ImportMode
): Promise<ImportCustomLibrariesJsonResult> {
  return invoke<ImportCustomLibrariesJsonResult>("import_custom_libraries_json", {
    input: {
      file_name: payload.fileName ?? null,
      file_data_base64: payload.fileDataBase64 ?? null,
      mode,
    },
  });
}

// ============================================================================
// Event Listener Type Definitions
// ============================================================================

/**
 * Tauri event types
 */
export type TauriEvent =
  | "clipboard://new" // New clipboard content
  | "clipboard://text" // Text clipboard content
  | "clipboard://image" // Image clipboard content
  | "library://created" // Library created
  | "library://updated" // Library updated
  | "library://deleted" // Library deleted
  | "content://created" // Content created
  | "content://updated" // Content updated
  | "content://deleted" // Content deleted
  | "license://activated" // License activated
  | "license://deactivated" // License deactivated
  | "data-transfer://progress" // Import/export progress update
  | "data-transfer://completed" // Import/export completion
  | "data-transfer://failed" // Import/export failure
  | "pi://lookup_failed" // *- lookup failed
  | "pi://template_values_requested" // Direct Insert template values requested
  | "theme://changed" // Theme changed
  | "shortcut://triggered" // Shortcut triggered
  | "insert_key_pressed" // Insert key pressed
  | "ai://stream" // AI streaming chunk
  | "ai://completed" // AI request completed
  | "ai://failed"; // AI request failed

/**
 * Event listener function type
 */
export type EventListener<T = unknown> = (payload: T) => void;
