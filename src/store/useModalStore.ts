import { create } from "zustand";
import type { ModalId } from "../constants/modalRegistry";

const isDevelopment = import.meta.env?.DEV ?? process.env?.NODE_ENV === "development";
const STORE_NAME = "ModalStore" as const;

// ========================================================================
// Store interface — minimal, generic API
// ========================================================================

export interface ModalStore {
  /** Map of open modal ids to their params (presence = open) */
  openModals: Map<ModalId, Record<string, unknown> | undefined>;

  /** External dialog counter (for dialogs not managed by this store) */
  externalDialogOpenCount: number;

  // ── Generic modal methods ──
  openModal: (id: ModalId, params?: Record<string, unknown>) => void;
  closeModal: (id: ModalId) => void;
  isModalOpen: (id: ModalId) => boolean;
  getModalParams: (id: ModalId) => Record<string, unknown> | undefined;

  /** Close all modals */
  closeAllModals: () => void;

  /** Check if any modal (managed or external) is open */
  isAnyModalOpen: () => boolean;

  /** Register/unregister external dialogs */
  registerExternalDialog: () => void;
  unregisterExternalDialog: () => void;

  /** Update params for an already-open modal */
  updateModalParams: (id: ModalId, params: Record<string, unknown>) => void;
}

// ========================================================================
// Store implementation
// ========================================================================

export const useModalStore = create<ModalStore>((set, get) => ({
  openModals: new Map<ModalId, Record<string, unknown> | undefined>(),
  externalDialogOpenCount: 0,

  openModal: (id, params) =>
    set((state) => {
      const next = new Map(state.openModals);
      next.set(id, params);
      return { openModals: next };
    }),

  closeModal: (id) =>
    set((state) => {
      const next = new Map(state.openModals);
      next.delete(id);
      return { openModals: next };
    }),

  isModalOpen: (id) => get().openModals.has(id),

  getModalParams: (id) => get().openModals.get(id),

  updateModalParams: (id, params) =>
    set((state) => {
      if (!state.openModals.has(id)) return state;
      const next = new Map(state.openModals);
      next.set(id, { ...state.openModals.get(id), ...params });
      return { openModals: next };
    }),

  closeAllModals: () => set({ openModals: new Map() }),

  isAnyModalOpen: () => {
    const state = get();
    return state.openModals.size > 0 || state.externalDialogOpenCount > 0;
  },

  registerExternalDialog: () => set((state) => ({ externalDialogOpenCount: state.externalDialogOpenCount + 1 })),

  unregisterExternalDialog: () =>
    set((state) => {
      const newCount = Math.max(0, state.externalDialogOpenCount - 1);
      if (isDevelopment && state.externalDialogOpenCount <= 0) {
        console.warn(
          `[${STORE_NAME}] unregisterExternalDialog called with count <= 0 (was ${state.externalDialogOpenCount}). This may indicate a registration/unregistration mismatch.`,
        );
      }
      return { externalDialogOpenCount: newCount };
    }),
}));
