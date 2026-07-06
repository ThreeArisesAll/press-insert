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

  confirmedIds: number[];

  activateInputMode: () => void;

  enterInsertState: () => void;

  returnToNormal: () => void;

  setError: (error: QuickInsertError | null) => void;

  setAdvisoryError: (error: QuickInsertError | null) => void;

  addConfirmedId: (id: number) => void;

  removeLastConfirmedId: () => void;

  clearConfirmedIds: () => void;
}

export const useQuickInsertStore = create<QuickInsertStore>((set) => {
  return {
    quickInsertState: "normal",
    isInserting: false,
    error: null,
    advisoryError: null,
    confirmedIds: [],

    activateInputMode: () => {
      set({ quickInsertState: "inputting", isInserting: false, error: null, advisoryError: null, confirmedIds: [] });
    },

    enterInsertState: () => {
      set({ quickInsertState: "insert", isInserting: true, error: null, advisoryError: null });
    },

    returnToNormal: () => {
      set({ quickInsertState: "normal", isInserting: false, error: null, advisoryError: null, confirmedIds: [] });
    },

    setError: (error) => {
      set({ isInserting: false, error });
    },

    setAdvisoryError: (advisoryError) => {
      set({ advisoryError });
    },

    addConfirmedId: (id) => {
      set((state) => ({ confirmedIds: [...state.confirmedIds, id], error: null }));
    },

    removeLastConfirmedId: () => {
      set((state) => ({ confirmedIds: state.confirmedIds.slice(0, -1) }));
    },

    clearConfirmedIds: () => {
      set({ confirmedIds: [] });
    },
  };
});
