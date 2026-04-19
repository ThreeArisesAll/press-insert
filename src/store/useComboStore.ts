/**
 * Combo insert state management Store
 * Implements state machine for combo insert functionality:
 * Normal → ComboInput → Assemble → Insert
 *
 * Features:
 * - selectedIds array management
 * - Press `-` key to activate combo insert mode
 * - Backspace to remove last selection
 * - Content assembly logic
 */

import { create } from "zustand";
import type { Content } from "../types";
import { comboPerformInsertSequence, type ComboInsertPart } from "../api/tauri";
import { joinComboTextParts } from "../utils/comboInsertText";
import {
  buildContentDisplayIdIndex,
  findContentByDisplayIdIndexed,
} from "../utils/contentDisplayId";
import { useAppStore } from "./useAppStore";
import type { TemplateValues } from "../utils/templateInsert";
import { getMediaPlaceholder, isMediaContent, MEDIA_PLACEHOLDERS } from "../utils/contentType";

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Combo insert state
 */
export type ComboState =
  | "normal" // Normal state
  | "combo-input" // Combo input state (accumulating IDs)
  | "assemble" // Assemble state (previewing combo content)
  | "insert"; // Insert state (executing insert and returning to normal)

/**
 * Combo insert content item
 */
export interface ComboItem {
  /** User-visible display ID */
  id: number;
  /** Content data (if available) */
  content: Content | null;
  /** Whether non-text content (image/video/audio) */
  isImage: boolean;
  /** Content text preview */
  preview: string;
}

/**
 * Combo insert result
 */
export interface ComboResult {
  /** Assembled combo preview text (with [Image]/[Video]/[Audio] markers) */
  text: string;
  /** Text used for template variable extraction */
  templateText: string;
  /** List of included display IDs */
  contentIds: number[];
  /** Ordered sequence to insert */
  parts: ComboInsertPart[];
}

type ComboFlowResetPatch = {
  comboState?: ComboState;
  selectedIds?: number[];
  comboItems?: ComboItem[];
  comboResult?: ComboResult | null;
  isInserting?: boolean;
  error?: string | null;
};

function buildComboResultFromItems(comboItems: ComboItem[]): ComboResult {
  const parts: ComboInsertPart[] = [];
  const pendingTextParts: string[] = [];
  const contentIds: number[] = [];
  const previewParts: string[] = [];
  const templateTextParts: string[] = [];
  const { autoAppendComboSpace, contents } = useAppStore.getState();
  const contentIndex = buildContentDisplayIdIndex(contents);

  const flushTextParts = () => {
    if (pendingTextParts.length === 0) {
      return;
    }

    const text = joinComboTextParts(pendingTextParts, { autoAppendSpace: autoAppendComboSpace });
    pendingTextParts.length = 0;

    if (!text) {
      return;
    }

    parts.push({ kind: "text", text });
    previewParts.push(text);
    templateTextParts.push(text);
  };

  comboItems.forEach((item) => {
    // Re-resolve by display ID so combo insert uses the latest content shape and payloads.
    const content = findContentByDisplayIdIndexed(contentIndex, contents, item.id) ?? item.content;

    contentIds.push(item.id);

    if (content && isMediaContent(content)) {
      flushTextParts();
      const { content_type } = content;

      if (content_type === "image") {
        const imagePath = content.image_path?.trim();
        if (imagePath) {
          parts.push({ kind: "image", imagePath });
          previewParts.push(MEDIA_PLACEHOLDERS.IMAGE);
        }
      } else if (content_type === "video") {
        const videoPath = content.video_path?.trim();
        if (videoPath) {
          parts.push({ kind: "video", videoPath });
          previewParts.push(MEDIA_PLACEHOLDERS.VIDEO);
        }
      } else if (content_type === "audio") {
        const audioPath = content.audio_path?.trim();
        if (audioPath) {
          parts.push({ kind: "audio", audioPath });
          previewParts.push(MEDIA_PLACEHOLDERS.AUDIO);
        }
      }
      return;
    }

    if (content?.text_value) {
      pendingTextParts.push(content.text_value);
    }
  });

  flushTextParts();

  return {
    text: previewParts.join(""),
    templateText: templateTextParts.join("\n"),
    contentIds,
    parts,
  };
}

// ============================================================================
// Store Interface
// ============================================================================

interface ComboStore {
  // ------------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------------

  /** Current combo insert state */
  comboState: ComboState;

  /** Selected content ID list */
  selectedIds: number[];

  /** Combo content item list */
  comboItems: ComboItem[];

  /** Combo result */
  comboResult: ComboResult | null;

  /** Whether insert is executing */
  isInserting: boolean;

  /** Last error message */
  error: string | null;

  // ------------------------------------------------------------------------
  // State Transition Methods
  // ------------------------------------------------------------------------

  /** Activate combo input mode */
  activateComboMode: () => void;

  /** Exit combo insert mode, return to normal state */
  exitComboMode: () => void;

  /** Enter assemble state */
  enterAssembleState: () => void;

  /** Enter insert state */
  enterInsertState: () => void;

  /** Return to normal state */
  returnToNormal: () => void;

  /** Return to combo input state (from assemble state) */
  returnToComboInput: () => void;

  // ------------------------------------------------------------------------
  // ID Management Methods
  // ------------------------------------------------------------------------

  /** Add selected ID */
  addSelectedId: (id: number, content?: Content | null) => void;

  /** Remove last selected ID */
  removeLastSelectedId: () => void;

  /** Remove specified ID */
  removeSelectedId: (id: number) => void;

  /** Clear all selected IDs */
  clearSelectedIds: () => void;

  /** Check if ID is selected */
  isIdSelected: (id: number) => boolean;

  /** Get last selected ID */
  getLastSelectedId: () => number | null;

  // ------------------------------------------------------------------------
  // Content Assembly Methods
  // ------------------------------------------------------------------------

  /** Assemble content */
  assembleContent: () => void;

  /** Generate combo result preview */
  generatePreview: () => string;

  /** Execute insert operation */
  performInsert: (templateValues?: TemplateValues) => Promise<void>;

  // ------------------------------------------------------------------------
  // Utility Methods
  // ------------------------------------------------------------------------

  /** Reset combo state */
  resetComboState: () => void;

  /** Set error message */
  setError: (error: string | null) => void;

  /** Get combo item count */
  getComboItemCount: () => number;

  /** Get text item count */
  getTextItemCount: () => number;

  /** Get image item count */
  getImageItemCount: () => number;
}

// ============================================================================
// Store Implementation
// ============================================================================

export const useComboStore = create<ComboStore>((set, get) => {
  // Encapsulated timer state - no longer global
  let comboErrorClearTimer: ReturnType<typeof setTimeout> | null = null;
  let comboErrorClearToken = 0;

  const clearComboErrorTimer = () => {
    comboErrorClearToken += 1;
    if (comboErrorClearTimer) {
      clearTimeout(comboErrorClearTimer);
      comboErrorClearTimer = null;
    }
  };

  const scheduleComboErrorClear = (delayMs = 3000) => {
    clearComboErrorTimer();
    const token = comboErrorClearToken;
    comboErrorClearTimer = setTimeout(() => {
      if (token !== comboErrorClearToken) {
        return;
      }
      comboErrorClearTimer = null;
      set((state) => (state.error ? { error: null } : {}));
    }, delayMs);
  };

  const resetComboFlow = (overrides: ComboFlowResetPatch = {}) => {
    clearComboErrorTimer();
    set({
      comboState: "normal",
      selectedIds: [],
      comboItems: [],
      comboResult: null,
      isInserting: false,
      error: null,
      ...overrides,
    });
  };

  const clearComboSelection = () => {
    clearComboErrorTimer();
    set({
      selectedIds: [],
      comboItems: [],
      comboResult: null,
      isInserting: false,
      error: null,
    });
  };

  const setComboErrorState = (error: string | null) => {
    clearComboErrorTimer();
    set({
      isInserting: false,
      error,
    });
  };

  const normalizeComboStateIfSelectionEmpty = () => {
    if (get().selectedIds.length === 0) {
      set({ comboState: "normal" });
    }
  };

  return {
    // ====================================================================
    // Initial State
    // ====================================================================

    comboState: "normal",
    selectedIds: [],
    comboItems: [],
    comboResult: null,
    isInserting: false,
    error: null,

    // ====================================================================
    // State Transition Methods
    // ====================================================================

    /**
     * Activate combo input mode
     */
    activateComboMode: () => {
      resetComboFlow({ comboState: "combo-input" });
    },

    /**
     * Exit combo insert mode, return to normal state
     */
    exitComboMode: () => {
      resetComboFlow();
    },

    /**
     * Enter assemble state
     */
    enterAssembleState: () => {
      const { comboItems } = get();
      if (comboItems.length === 0) {
        setComboErrorState("Content not found");
        return;
      }

      // CRITICAL: Assemble content BEFORE entering assemble state.
      // This generates comboResult which is required by performInsert.
      const result = buildComboResultFromItems(comboItems);

      // Set combo result first, then change state
      clearComboErrorTimer();
      set({
        comboResult: result,
        comboState: "assemble",
        isInserting: false,
        error: null,
      });
    },
    /**
     * Enter insert state
     */
    enterInsertState: () =>
      set({
        comboState: "insert",
        isInserting: true,
        error: null,
      }),

    /**
     * Return to normal state
     */
    returnToNormal: () => {
      resetComboFlow();
    },

    /**
     * Return to combo input state (from assemble state)
     * Allows user to continue adding items to the combo
     */
    returnToComboInput: () => {
      clearComboErrorTimer();
      set({
        comboState: "combo-input",
        isInserting: false,
        error: null,
      });
    },

    // ====================================================================
    // ID Management Methods
    // ====================================================================

    /**
     * Add selected ID
     */
    addSelectedId: (id, content = null) => {
      const state = get();

      const comboItem: ComboItem = {
        id,
        content,
        isImage: isMediaContent(content),
        preview: content
          ? content.content_type === "text"
            ? content.text_value || ""
            : getMediaPlaceholder(content.content_type)
          : "",
      };

      set({
        selectedIds: [...state.selectedIds, id],
        comboItems: [...state.comboItems, comboItem],
        comboState: "combo-input",
        error: null,
      });
    },

    /**
     * Remove last selected ID
     */
    removeLastSelectedId: () => {
      const state = get();
      if (state.selectedIds.length === 0) {
        return;
      }

      set({
        selectedIds: state.selectedIds.slice(0, -1),
        comboItems: state.comboItems.slice(0, -1),
        error: null,
      });

      normalizeComboStateIfSelectionEmpty();
    },

    /**
     * Remove selected ID by ID
     */
    removeSelectedId: (id: number) => {
      const state = get();
      const idIndex = state.selectedIds.indexOf(id);
      if (idIndex === -1) {
        return;
      }

      const newSelectedIds = [...state.selectedIds];
      const newComboItems = [...state.comboItems];
      newSelectedIds.splice(idIndex, 1);
      newComboItems.splice(idIndex, 1);

      set({
        selectedIds: newSelectedIds,
        comboItems: newComboItems,
        error: null,
      });

      normalizeComboStateIfSelectionEmpty();
    },

    /**
     * Clear all selected IDs
     */
    clearSelectedIds: () => {
      clearComboSelection();
    },

    /**
     * Check if ID is selected
     */
    isIdSelected: (id) => {
      const state = get();
      return state.selectedIds.includes(id);
    },

    /**
     * Get last selected ID
     */
    getLastSelectedId: () => {
      const state = get();
      return state.selectedIds[state.selectedIds.length - 1] || null;
    },

    // ====================================================================
    // Content Assembly Methods
    // ====================================================================

    /**
     * Assemble content
     * Build ordered text/image insert sequence in selection order
     */
    assembleContent: () => {
      const state = get();

      if (state.comboItems.length === 0) {
        setComboErrorState("No content available to combine");
        return;
      }

      const result = buildComboResultFromItems(state.comboItems);

      clearComboErrorTimer();
      set({
        comboResult: result,
        isInserting: false,
        error: null,
      });
    },

    /**
     * Generate combo result preview
     */
    generatePreview: () => {
      const state = get();
      if (!state.comboResult) {
        return "";
      }

      return state.comboResult.text;
    },

    /**
     * Execute insert operation
     * Copy to clipboard, paste to previous app, return to normal mode
     */
    performInsert: async (templateValues) => {
      if (get().isInserting) {
        return;
      }

      const state = get();

      // Validation: Check if combo result exists
      if (!state.comboResult) {
        setComboErrorState("No content selected for insertion");
        return;
      }

      const { parts } = state.comboResult;

      if (parts.length === 0) {
        if (state.comboItems.length > 0) {
          // All selected items resolved to non-insertable payloads (for example
          // missing media files). Treat as a no-op success.
          resetComboFlow();
          return;
        }
        setComboErrorState("Assembled content is empty");
        return;
      }

      try {
        clearComboErrorTimer();
        set({ isInserting: true, error: null });

        // Call the backend to perform the complete insert operation
        const result =
          templateValues && Object.keys(templateValues).length > 0
            ? await comboPerformInsertSequence(parts, templateValues)
            : await comboPerformInsertSequence(parts);

        if (result.success) {
          // Success: Clear all state and return to normal mode
          resetComboFlow();
        } else if (result.needs_manual_paste) {
          // Paste simulation failed, but clipboard has content
          // Show informational message and exit combo insert mode
          resetComboFlow({
            error: result.message, // e.g. "Content copied to clipboard - please paste manually (Ctrl+V)"
          });

          // Clear error after 3 seconds
          scheduleComboErrorClear();
        } else {
          // Other error
          setComboErrorState(result.message || "Insert operation failed");
        }
      } catch (err) {
        // Handle any unexpected errors
        const errorMessage = err instanceof Error ? err.message : "Failed to insert content";

        setComboErrorState(errorMessage);
      }
    },

    // ====================================================================
    // Utility Methods
    // ====================================================================

    /**
     * Reset combo state
     */
    resetComboState: () => {
      resetComboFlow();
    },

    /**
     * Set error message
     */
    setError: (error) => {
      setComboErrorState(error);
    },

    /**
     * Get combo item count
     */
    getComboItemCount: () => {
      const state = get();
      return state.comboItems.length;
    },

    /**
     * Get text item count
     */
    getTextItemCount: () => {
      const state = get();
      return state.comboItems.filter((item) => !item.isImage).length;
    },

    /**
     * Get image item count
     */
    getImageItemCount: () => {
      const state = get();
      return state.comboItems.filter((item) => item.isImage).length;
    },
  };
});

// Note: Combo state is runtime-only and should not be persisted
// Persist middleware is not used to avoid unnecessary localStorage operations

// ============================================================================
// Selector Hooks
// ============================================================================

/**
 * Get combo insert state
 */
export const useComboState = () => useComboStore((state) => state.comboState);

/**
 * Get selected ID list
 */
export const useComboSelectedIds = () => useComboStore((state) => state.selectedIds);

/**
 * Get combo item list
 */
export const useComboItems = () => useComboStore((state) => state.comboItems);

/**
 * Get combo result
 */
export const useComboResult = () => useComboStore((state) => state.comboResult);

/**
 * Get combo insert mode error message
 */
export const useComboError = () => useComboStore((state) => state.error);

/**
 * Get whether inserting
 */
export const useIsInserting = () => useComboStore((state) => state.isInserting);

/**
 * Get whether in combo input mode
 */
export const useIsComboInputMode = () =>
  useComboStore((state) => state.comboState === "combo-input");

/**
 * Get whether in assemble state
 */
export const useIsAssembleState = () => useComboStore((state) => state.comboState === "assemble");

/**
 * Get whether in insert state
 */
export const useIsInsertState = () => useComboStore((state) => state.comboState === "insert");

// ============================================================================
// Action Hooks
// ============================================================================

/**
 * Combo insert actions
 */
export const useComboActions = () =>
  useComboStore((state) => ({
    activateComboMode: state.activateComboMode,
    exitComboMode: state.exitComboMode,
    enterAssembleState: state.enterAssembleState,
    enterInsertState: state.enterInsertState,
    returnToNormal: state.returnToNormal,
    returnToComboInput: state.returnToComboInput,
    addSelectedId: state.addSelectedId,
    removeLastSelectedId: state.removeLastSelectedId,
    removeSelectedId: state.removeSelectedId,
    clearSelectedIds: state.clearSelectedIds,
    isIdSelected: state.isIdSelected,
    assembleContent: state.assembleContent,
    performInsert: state.performInsert,
    resetComboState: state.resetComboState,
    setError: state.setError,
  }));

/**
 * Combo insert statistics
 */
export const useComboStats = () =>
  useComboStore((state) => {
    const items = state.comboItems;
    const textItems = items.filter((item) => !item.isImage).length;
    const imageItems = items.length - textItems;
    return {
      totalItems: items.length,
      textItems,
      imageItems,
    };
  });
