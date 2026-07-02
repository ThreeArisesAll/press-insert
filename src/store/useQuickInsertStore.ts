/**
 * Quick insert state management Store.
 * Implements a state machine for quick insert (Rapid ID) functionality:
 * Normal → Inputting → Insert
 *
 * This store mirrors the architecture of useComboStore:
 * - State is managed in a dedicated Zustand store (not local component state)
 * - Structured errors with i18n keys (QuickInsertError)
 * - Explicit "insert" state for the insert execution phase
 * - Two error slots: `error` (confirmed, set on Enter, drives replace-on-error)
 *   and `advisoryError` (display-only, set by the hook's debounced not-found
 *   detection so the error flow can surface without requiring Enter)
 *
 * Unlike the old locate-based flow, there is no "located" intermediate state
 * and no list-highlight side-effect. Resolution and insert happen in a single
 * step on Enter.
 */

import { create } from "zustand";

// ============================================================================
// Type Definitions
// ============================================================================

/**
 * Quick insert state machine states.
 */
export type QuickInsertFlowState =
  | "normal" // Not active
  | "inputting" // User is typing Rapid ID digits
  | "insert"; // Insert is executing

/**
 * Structured quick insert error.
 * `key` is an i18n key (translated via t()); may also be a raw fallback message.
 * `params` is the i18next interpolation payload.
 */
export interface QuickInsertError {
  key: string;
  params?: Record<string, string | number>;
}

// ============================================================================
// Store Interface
// ============================================================================

interface QuickInsertStore {
  // ------------------------------------------------------------------------
  // State
  // ------------------------------------------------------------------------

  /** Current quick insert state */
  quickInsertState: QuickInsertFlowState;

  /** Whether insert is executing */
  isInserting: boolean;

  /** Last confirmed error (set on explicit Enter commit; drives replace-on-error) */
  error: QuickInsertError | null;

  /** Advisory error (set by debounced not-found detection while typing; display-only) */
  advisoryError: QuickInsertError | null;

  // ------------------------------------------------------------------------
  // State Transition Methods
  // ------------------------------------------------------------------------

  /** Activate inputting mode (user started typing digits) */
  activateInputMode: () => void;

  /** Enter insert state (insert is executing) */
  enterInsertState: () => void;

  /** Return to normal state */
  returnToNormal: () => void;

  /** Set confirmed error (drives replace-on-error buffer logic) */
  setError: (error: QuickInsertError | null) => void;

  /** Set advisory error (display-only; does not trigger replace-on-error) */
  setAdvisoryError: (error: QuickInsertError | null) => void;

  /** Reset all quick insert state */
  resetState: () => void;
}

// ============================================================================
// Store Implementation
// ============================================================================

export const useQuickInsertStore = create<QuickInsertStore>((set) => {
  const resetFlow = () => {
    set({ quickInsertState: "normal", isInserting: false, error: null, advisoryError: null });
  };

  return {
    // ====================================================================
    // Initial State
    // ====================================================================

    quickInsertState: "normal",
    isInserting: false,
    error: null,
    advisoryError: null,

    // ====================================================================
    // State Transition Methods
    // ====================================================================

    activateInputMode: () => {
      set({ quickInsertState: "inputting", isInserting: false, error: null, advisoryError: null });
    },

    enterInsertState: () => {
      set({ quickInsertState: "insert", isInserting: true, error: null, advisoryError: null });
    },

    returnToNormal: () => {
      resetFlow();
    },

    setError: (error) => {
      set({ isInserting: false, error });
    },

    setAdvisoryError: (advisoryError) => {
      set({ advisoryError });
    },

    resetState: () => {
      resetFlow();
    },
  };
});

// ============================================================================
// Selector Hooks
// ============================================================================

export const useQuickInsertFlowState = () => useQuickInsertStore((state) => state.quickInsertState);
export const useQuickInsertError = () => useQuickInsertStore((state) => state.error);
export const useIsQuickInserting = () => useQuickInsertStore((state) => state.isInserting);
