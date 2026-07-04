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
import type { ComboInsertPart } from "../api";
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
  /** Whether this item is file content (vs text/url) */
  isFile: boolean;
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

/**
 * Structured combo error.
 * `key` is an i18n key (translated via t()) and may also be a raw fallback message
 * (t() returns the input verbatim when the key is missing).
 * `params` is the i18next interpolation payload.
 */
export interface ComboError {
  key: string;
  params?: Record<string, string | number>;
}

type ComboFlowResetPatch = {
  comboState?: ComboState;
  selectedIds?: number[];
  comboItems?: ComboItem[];
  comboResult?: ComboResult | null;
  isInserting?: boolean;
  error?: ComboError | null;
  advisoryError?: ComboError | null;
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

  /** Last confirmed error message (set on explicit flush/Enter; drives replace-on-error) */
  error: ComboError | null;

  /** Advisory error (set by debounced not-found detection while typing; display-only) */
  advisoryError: ComboError | null;

  // ------------------------------------------------------------------------
  // State Transition Methods
  // ------------------------------------------------------------------------

  /** Activate combo input mode */
  activateComboMode: () => void;

  /** Exit combo insert mode, return to normal state */
  exitComboMode: () => void;

  /** Enter assemble state with a pre-built combo result */
  enterAssembleState: (comboResult: ComboResult) => void;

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

  // ------------------------------------------------------------------------
  // Utility Methods
  // ------------------------------------------------------------------------

  /** Reset combo state */
  resetComboState: () => void;

  /** Set confirmed error message (drives replace-on-error buffer logic) */
  setError: (error: ComboError | null) => void;

  /** Set advisory error (display-only; set by debounced not-found detection) */
  setAdvisoryError: (error: ComboError | null) => void;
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
      advisoryError: null,
      ...overrides,
    });
  };

  const clearComboSelection = () => {
    set({ selectedIds: [], comboItems: [], comboResult: null, isInserting: false, error: null, advisoryError: null });
  };

  const setComboErrorState = (error: ComboError | null) => {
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
    advisoryError: null,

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
        setComboErrorState({ key: "comboIndicator.notFound" });
        return;
      }

      set({ comboResult, comboState: "assemble", isInserting: false, error: null, advisoryError: null });
    },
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
      set({ comboState: "combo-input", isInserting: false, error: null, advisoryError: null });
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
        content ? createComboPreviewItem(id, content) : { id, content, isFile: false, preview: "" };

      set({
        selectedIds: [...state.selectedIds, id],
        comboItems: [...state.comboItems, comboItem],
        comboState: "combo-input",
        error: null,
        advisoryError: null,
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
     * Set confirmed error message
     */
    setError: (error) => {
      setComboErrorState(error);
    },

    /**
     * Set advisory error (display-only; does not affect replace-on-error logic)
     */
    setAdvisoryError: (advisoryError) => {
      set({ advisoryError });
    },
  };
});

// Note: Combo state is runtime-only and should not be persisted
// Persist middleware is not used to avoid unnecessary localStorage operations
