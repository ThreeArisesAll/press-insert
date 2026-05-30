import { create } from "zustand";

// Check if we're in development mode
const isDevelopment = import.meta.env?.DEV ?? process.env?.NODE_ENV === "development";

const STORE_NAME = "ModalStore" as const;

// Define initial modal state once to reuse in both initialization and closeAllModals
const INITIAL_MODAL_STATE = {
  externalDialogOpenCount: 0,
  isSettingsCenterOpen: false,
  isUserGuideModalOpen: false,
  isLicenseManagerOpen: false,
  isCreateContentModalOpen: false,
  isEditContentModalOpen: false,
  isDeleteContentModalOpen: false,
  isMoveContentModalOpen: false,
  editingContentId: null,
  deletingContentId: null,
  deletingContentIds: [] as number[],
  movingContentId: null,
  movingContentIds: [] as number[],
  isCreateLibraryModalOpen: false,
  isRenameLibraryModalOpen: false,
  isDeleteLibraryModalOpen: false,
  isClearLibraryModalOpen: false,
  isImportExportWizardOpen: false,
  renamingLibraryId: null,
  deletingLibraryId: null,
  isFullTextEditorModalOpen: false,
  longTextEditValue: "",
  longTextEditSource: null as "create" | "edit" | null,
  longTextEditPlaceholder: "Enter text content...",
} as const;

export type LongTextEditSource = "create" | "edit";

export interface ModalStore {
  // External dialog state (for dialogs not managed by this store)
  externalDialogOpenCount: number;
  isSettingsCenterOpen: boolean;
  isUserGuideModalOpen: boolean;
  isLicenseManagerOpen: boolean;

  // Content modal state
  isCreateContentModalOpen: boolean;
  isEditContentModalOpen: boolean;
  isDeleteContentModalOpen: boolean;
  isMoveContentModalOpen: boolean;
  editingContentId: number | null;
  deletingContentId: number | null;
  deletingContentIds: number[];
  movingContentId: number | null;
  movingContentIds: number[];

  // Library modal state
  isCreateLibraryModalOpen: boolean;
  isRenameLibraryModalOpen: boolean;
  isDeleteLibraryModalOpen: boolean;
  isClearLibraryModalOpen: boolean;
  isImportExportWizardOpen: boolean;
  renamingLibraryId: number | null;
  deletingLibraryId: number | null;

  // Long text editor modal state
  isFullTextEditorModalOpen: boolean;
  longTextEditValue: string;
  longTextEditSource: LongTextEditSource | null;
  longTextEditPlaceholder: string;

  // Content modal operations
  openCreateContentModal: () => void;
  closeCreateContentModal: () => void;
  openEditContentModal: (contentId: number) => void;
  closeEditContentModal: () => void;
  openDeleteContentModal: (contentId: number, contentIds?: number[]) => void;
  closeDeleteContentModal: () => void;
  openMoveContentModal: (contentId: number, contentIds?: number[]) => void;
  closeMoveContentModal: () => void;

  // Library modal operations
  openCreateLibraryModal: () => void;
  closeCreateLibraryModal: () => void;
  openRenameLibraryModal: (libraryId: number) => void;
  closeRenameLibraryModal: () => void;
  openDeleteLibraryModal: (libraryId: number) => void;
  closeDeleteLibraryModal: () => void;
  openImportExportWizard: () => void;
  closeImportExportWizard: () => void;
  openClearLibraryModal: () => void;
  closeClearLibraryModal: () => void;
  openSettingsCenter: () => void;
  closeSettingsCenter: () => void;
  openUserGuideModal: () => void;
  closeUserGuideModal: () => void;
  openLicenseManager: () => void;
  closeLicenseManager: () => void;

  // Long text editor modal operations
  openFullTextEditorModal: (value: string, source: LongTextEditSource, placeholder?: string) => void;
  closeFullTextEditorModal: () => void;
  updateLongTextEditValue: (value: string) => void;

  // Close all modals
  closeAllModals: () => void;

  // Check if any modal is currently open
  isAnyModalOpen: () => boolean;

  // Register/unregister external dialogs (for dialogs using local state)
  registerExternalDialog: () => void;
  unregisterExternalDialog: () => void;
}

export const useModalStore = create<ModalStore>((set, get) => ({
  ...INITIAL_MODAL_STATE,

  // ========================================================================
  // Content Modal Operations
  // ========================================================================

  openCreateContentModal: () => set({ isCreateContentModalOpen: true }),
  closeCreateContentModal: () => set({ isCreateContentModalOpen: false }),

  openEditContentModal: (contentId) => set({ isEditContentModalOpen: true, editingContentId: contentId }),
  closeEditContentModal: () => set({ isEditContentModalOpen: false, editingContentId: null }),

  openDeleteContentModal: (contentId, contentIds) =>
    set({
      isDeleteContentModalOpen: true,
      deletingContentId: contentId,
      // Keep the anchor content ID for compatibility while storing the actual
      // batch delete payload in click order for ordered multi-select deletion.
      deletingContentIds: contentIds && contentIds.length > 0 ? Array.from(new Set(contentIds)) : [contentId],
    }),
  closeDeleteContentModal: () =>
    set({ isDeleteContentModalOpen: false, deletingContentId: null, deletingContentIds: [] }),

  openMoveContentModal: (contentId, contentIds) =>
    set({
      isMoveContentModalOpen: true,
      movingContentId: contentId,
      // Keep the anchor content ID for compatibility while storing the actual
      // batch move payload in click order for bulk cross-library moves.
      movingContentIds: contentIds && contentIds.length > 0 ? Array.from(new Set(contentIds)) : [contentId],
    }),
  closeMoveContentModal: () => set({ isMoveContentModalOpen: false, movingContentId: null, movingContentIds: [] }),

  // ========================================================================
  // Library Modal Operations
  // ========================================================================

  openCreateLibraryModal: () => set({ isCreateLibraryModalOpen: true }),
  closeCreateLibraryModal: () => set({ isCreateLibraryModalOpen: false }),

  openRenameLibraryModal: (libraryId) => set({ isRenameLibraryModalOpen: true, renamingLibraryId: libraryId }),
  closeRenameLibraryModal: () => set({ isRenameLibraryModalOpen: false, renamingLibraryId: null }),

  openDeleteLibraryModal: (libraryId) => set({ isDeleteLibraryModalOpen: true, deletingLibraryId: libraryId }),
  closeDeleteLibraryModal: () => set({ isDeleteLibraryModalOpen: false, deletingLibraryId: null }),

  openImportExportWizard: () => set({ isImportExportWizardOpen: true }),
  closeImportExportWizard: () => set({ isImportExportWizardOpen: false }),
  openClearLibraryModal: () => set({ isClearLibraryModalOpen: true }),
  closeClearLibraryModal: () => set({ isClearLibraryModalOpen: false }),
  openSettingsCenter: () => set({ isSettingsCenterOpen: true }),
  closeSettingsCenter: () => set({ isSettingsCenterOpen: false }),
  openUserGuideModal: () => set({ isUserGuideModalOpen: true }),
  closeUserGuideModal: () => set({ isUserGuideModalOpen: false }),
  openLicenseManager: () => set({ isLicenseManagerOpen: true }),
  closeLicenseManager: () => set({ isLicenseManagerOpen: false }),

  // ========================================================================
  // Long Text Editor Modal Operations
  // ========================================================================

  openFullTextEditorModal: (value, source, placeholder) =>
    set({
      isFullTextEditorModalOpen: true,
      longTextEditValue: value,
      longTextEditSource: source,
      longTextEditPlaceholder: placeholder ?? "Enter text content...",
    }),
  closeFullTextEditorModal: () =>
    set({
      isFullTextEditorModalOpen: false,
      longTextEditSource: null,
      longTextEditPlaceholder: "Enter text content...",
      // Keep longTextEditValue so parent can read it after modal closes
    }),
  updateLongTextEditValue: (value) => set({ longTextEditValue: value }),

  // ========================================================================
  // Close All Modals
  // ========================================================================

  closeAllModals: () => set(INITIAL_MODAL_STATE),

  // ========================================================================
  // Helper: Check if any modal is open
  // ========================================================================

  isAnyModalOpen: () => {
    const state = get();
    return (
      state.externalDialogOpenCount > 0 ||
      state.isSettingsCenterOpen ||
      state.isUserGuideModalOpen ||
      state.isLicenseManagerOpen ||
      state.isCreateContentModalOpen ||
      state.isEditContentModalOpen ||
      state.isDeleteContentModalOpen ||
      state.isMoveContentModalOpen ||
      state.isCreateLibraryModalOpen ||
      state.isRenameLibraryModalOpen ||
      state.isDeleteLibraryModalOpen ||
      state.isClearLibraryModalOpen ||
      state.isImportExportWizardOpen ||
      state.isFullTextEditorModalOpen
    );
  },

  // ========================================================================
  // External Dialog Registration
  // ========================================================================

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
