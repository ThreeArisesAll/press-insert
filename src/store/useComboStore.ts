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
import type { ComboInsertPart } from "../api/tauri";
import { createComboPreviewItem } from "../utils/insertExecution";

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
  /** User-visible Rapid ID */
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
  /** List of included Rapid IDs */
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

  /** Enter assemble state with a pre-built combo result */
  enterAssembleState: (comboResult: ComboResult) => void;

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
  const resetComboFlow = (overrides: ComboFlowResetPatch = {}) => {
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
    set({ selectedIds: [], comboItems: [], comboResult: null, isInserting: false, error: null });
  };

  const setComboErrorState = (error: string | null) => {
    set({ isInserting: false, error });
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
     * Enter assemble state with a pre-built combo result
     */
    enterAssembleState: (comboResult: ComboResult) => {
      const { comboItems } = get();
      if (comboItems.length === 0) {
        setComboErrorState("comboIndicator.notFound");
        return;
      }

      set({ comboResult, comboState: "assemble", isInserting: false, error: null });
    },
    /**
     * Enter insert state
     */
    enterInsertState: () => set({ comboState: "insert", isInserting: true, error: null }),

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
      set({ comboState: "combo-input", isInserting: false, error: null });
    },

    // ====================================================================
    // ID Management Methods
    // ====================================================================

    /**
     * Add selected ID
     */
    addSelectedId: (id, content = null) => {
      const state = get();
      const comboItem: ComboItem =
        content ? createComboPreviewItem(id, content) : { id, content, isImage: false, preview: "" };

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

      set({ selectedIds: state.selectedIds.slice(0, -1), comboItems: state.comboItems.slice(0, -1), error: null });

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

      set({ selectedIds: newSelectedIds, comboItems: newComboItems, error: null });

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
export const useIsComboInputMode = () => useComboStore((state) => state.comboState === "combo-input");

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
    return { totalItems: items.length, textItems, imageItems };
  });
