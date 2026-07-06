import { create } from "zustand";

export type QuickInsertFlowState = "normal" | "inputting" | "insert";

export interface QuickInsertError {
  key: string;
  params?: Record<string, string | number>;
}

interface QuickInsertStore {
  quickInsertState: QuickInsertFlowState;

  isInserting: boolean;

  error: QuickInsertError | null;

  advisoryError: QuickInsertError | null;

  confirmedTokens: string[];

  activateInputMode: () => void;

  enterInsertState: () => void;

  returnToNormal: () => void;

  setError: (error: QuickInsertError | null) => void;

  setAdvisoryError: (error: QuickInsertError | null) => void;

  addConfirmedToken: (token: string) => void;

  removeLastConfirmedToken: () => void;

  clearConfirmedTokens: () => void;
}

export const useQuickInsertStore = create<QuickInsertStore>((set) => {
  return {
    quickInsertState: "normal",
    isInserting: false,
    error: null,
    advisoryError: null,
    confirmedTokens: [],

    activateInputMode: () => {
      set({ quickInsertState: "inputting", isInserting: false, error: null, advisoryError: null, confirmedTokens: [] });
    },

    enterInsertState: () => {
      set({ quickInsertState: "insert", isInserting: true, error: null, advisoryError: null });
    },

    returnToNormal: () => {
      set({ quickInsertState: "normal", isInserting: false, error: null, advisoryError: null, confirmedTokens: [] });
    },

    setError: (error) => {
      set({ isInserting: false, error });
    },

    setAdvisoryError: (advisoryError) => {
      set({ advisoryError });
    },

    addConfirmedToken: (token) => {
      set((state) => ({ confirmedTokens: [...state.confirmedTokens, token], error: null }));
    },

    removeLastConfirmedToken: () => {
      set((state) => ({ confirmedTokens: state.confirmedTokens.slice(0, -1) }));
    },

    clearConfirmedTokens: () => {
      set({ confirmedTokens: [] });
    },
  };
});
