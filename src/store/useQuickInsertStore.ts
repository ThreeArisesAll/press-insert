import { create } from "zustand";

export type QuickInsertFlowState = "normal" | "inputting" | "insert";

export interface QuickInsertError {
  key: string;
  params?: Record<string, string | number>;
}

interface QuickInsertStore {
  quickInsertState: QuickInsertFlowState;

  error: QuickInsertError | null;

  advisoryError: QuickInsertError | null;

  confirmedTokens: string[];

  activateInputMode: () => void;

  enterInsertState: () => void;

  returnToNormal: () => void;

  setError: (error: QuickInsertError | null) => void;

  setAdvisoryError: (error: QuickInsertError | null) => void;

  clearErrors: () => void;

  addConfirmedToken: (token: string) => void;

  removeLastConfirmedToken: () => void;
}

export const useQuickInsertStore = create<QuickInsertStore>((set) => {
  return {
    quickInsertState: "normal",
    error: null,
    advisoryError: null,
    confirmedTokens: [],

    activateInputMode: () => {
      set({ quickInsertState: "inputting", error: null, advisoryError: null, confirmedTokens: [] });
    },

    enterInsertState: () => {
      set({ quickInsertState: "insert", error: null, advisoryError: null });
    },

    returnToNormal: () => {
      set({ quickInsertState: "normal", error: null, advisoryError: null, confirmedTokens: [] });
    },

    setError: (error) => {
      set({ error });
    },

    setAdvisoryError: (advisoryError) => {
      set({ advisoryError });
    },

    // ponytail: no-op when already clear so callers can fire unconditionally without extra renders
    clearErrors: () => {
      set((state) => (state.error || state.advisoryError ? { error: null, advisoryError: null } : state));
    },

    addConfirmedToken: (token) => {
      set((state) => ({ confirmedTokens: [...state.confirmedTokens, token], error: null }));
    },

    removeLastConfirmedToken: () => {
      set((state) => ({ confirmedTokens: state.confirmedTokens.slice(0, -1) }));
    },
  };
});
