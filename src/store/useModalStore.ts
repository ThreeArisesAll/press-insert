import { create } from "zustand";
import type { ModalId } from "../constants/modalRegistry";
import type { ContentId, LibraryId } from "../types";

// Check if we're in development mode
const isDevelopment = import.meta.env?.DEV ?? process.env?.NODE_ENV === "development";

const STORE_NAME = "ModalStore" as const;

// ========================================================================
// ModalId → boolean field name mapping
// Used to keep individual booleans in sync with the centralized openModals.
// ========================================================================

type ModalStoreFields = Record<string, any>;

// Modals managed by useModalStore have a corresponding boolean field.
// Modals managed by other stores (e.g. templateVariables) are omitted.
const MODAL_ID_TO_BOOLEAN: Partial<Record<ModalId, keyof ModalStoreFields>> = {
  settingsCenter: "isSettingsCenterOpen",
  userGuide: "isUserGuideModalOpen",
  licenseManager: "isLicenseManagerOpen",
  createContent: "isCreateContentModalOpen",
  editContent: "isEditContentModalOpen",
  deleteContent: "isDeleteContentModalOpen",
  moveContent: "isMoveContentModalOpen",
  createLibrary: "isCreateLibraryModalOpen",
  renameLibrary: "isRenameLibraryModalOpen",
  deleteLibrary: "isDeleteLibraryModalOpen",
  clearLibrary: "isClearLibraryModalOpen",
  importExportWizard: "isImportExportWizardOpen",
  fullTextEditor: "isFullTextEditorModalOpen",
};

// ========================================================================
// Initial state — used by closeAllModals to reset everything cleanly.
// ========================================================================

const INITIAL_MODAL_STATE = {
  externalDialogOpenCount: 0,
  openModals: [] as ModalId[],
  isSettingsCenterOpen: false,
  isUserGuideModalOpen: false,
  isLicenseManagerOpen: false,
  isCreateContentModalOpen: false,
  isEditContentModalOpen: false,
  isDeleteContentModalOpen: false,
  isMoveContentModalOpen: false,
  editingContentId: null,
  deletingContentId: null,
  deletingContentIds: [] as ContentId[],
  movingContentId: null,
  movingContentIds: [] as ContentId[],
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
};

export type LongTextEditSource = "create" | "edit";

export interface ModalStore {
  // External dialog state (for dialogs not managed by this store)
  externalDialogOpenCount: number;

  // ── Centralized modal state ──
  openModals: ModalId[];

  // ── Individual boolean fields (backward compat) ──
  isSettingsCenterOpen: boolean;
  isUserGuideModalOpen: boolean;
  isLicenseManagerOpen: boolean;

  // Content modal state
  isCreateContentModalOpen: boolean;
  isEditContentModalOpen: boolean;
  isDeleteContentModalOpen: boolean;
  isMoveContentModalOpen: boolean;
  editingContentId: ContentId | null;
  deletingContentId: ContentId | null;
  deletingContentIds: ContentId[];
  movingContentId: ContentId | null;
  movingContentIds: ContentId[];

  // Library modal state
  isCreateLibraryModalOpen: boolean;
  isRenameLibraryModalOpen: boolean;
  isDeleteLibraryModalOpen: boolean;
  isClearLibraryModalOpen: boolean;
  isImportExportWizardOpen: boolean;
  renamingLibraryId: LibraryId | null;
  deletingLibraryId: LibraryId | null;

  // Long text editor modal state
  isFullTextEditorModalOpen: boolean;
  longTextEditValue: string;
  longTextEditSource: LongTextEditSource | null;
  longTextEditPlaceholder: string;

  // ── Generic modal methods ──
  openModal: (id: ModalId, params?: Record<string, any>) => void;
  closeModal: (id: ModalId) => void;
  isModalOpen: (id: ModalId) => boolean;

  // Content modal operations
  openCreateContentModal: () => void;
  closeCreateContentModal: () => void;
  openEditContentModal: (contentId: ContentId) => void;
  closeEditContentModal: () => void;
  openDeleteContentModal: (contentId: ContentId, contentIds?: ContentId[]) => void;
  closeDeleteContentModal: () => void;
  openMoveContentModal: (contentId: ContentId, contentIds?: ContentId[]) => void;
  closeMoveContentModal: () => void;

  // Library modal operations
  openCreateLibraryModal: () => void;
  closeCreateLibraryModal: () => void;
  openRenameLibraryModal: (libraryId: LibraryId) => void;
  closeRenameLibraryModal: () => void;
  openDeleteLibraryModal: (libraryId: LibraryId) => void;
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

/**
 * Helper to build a partial state update that keeps both the individual
 * boolean field and the centralized openModals array in sync.
 */
function setModal(
  modalId: ModalId,
  open: boolean,
  extraFields?: Record<string, any>,
): (state: ModalStore) => Partial<ModalStore> {
  return (state) => {
    const boolKey = MODAL_ID_TO_BOOLEAN[modalId];
    const openModals = open
      ? state.openModals.includes(modalId)
        ? state.openModals
        : [...state.openModals, modalId]
      : state.openModals.filter((id) => id !== modalId);

    const result: Record<string, any> = {
      openModals,
      ...(extraFields || {}),
    };
    if (boolKey !== undefined) {
      result[boolKey] = open;
    }
    return result as Partial<ModalStore>;
  };
}

export const useModalStore = create<ModalStore>((set, get) => ({
  ...INITIAL_MODAL_STATE,

  // ========================================================================
  // Generic Modal Methods
  // ========================================================================

  openModal: (id, params) => set(setModal(id, true, params)),

  closeModal: (id) => set(setModal(id, false)),

  isModalOpen: (id) => get().openModals.includes(id),

  // ========================================================================
  // Content Modal Operations
  // ========================================================================

  openCreateContentModal: () => set(setModal("createContent", true)),
  closeCreateContentModal: () => set(setModal("createContent", false)),

  openEditContentModal: (contentId) =>
    set(setModal("editContent", true, { editingContentId: contentId })),
  closeEditContentModal: () =>
    set(setModal("editContent", false, { editingContentId: null })),

  openDeleteContentModal: (contentId, contentIds) =>
    set(
      setModal("deleteContent", true, {
        deletingContentId: contentId,
        deletingContentIds:
          contentIds && contentIds.length > 0 ? Array.from(new Set(contentIds)) : [contentId],
      }),
    ),
  closeDeleteContentModal: () =>
    set(setModal("deleteContent", false, { deletingContentId: null, deletingContentIds: [] })),

  openMoveContentModal: (contentId, contentIds) =>
    set(
      setModal("moveContent", true, {
        movingContentId: contentId,
        movingContentIds:
          contentIds && contentIds.length > 0 ? Array.from(new Set(contentIds)) : [contentId],
      }),
    ),
  closeMoveContentModal: () =>
    set(setModal("moveContent", false, { movingContentId: null, movingContentIds: [] })),

  // ========================================================================
  // Library Modal Operations
  // ========================================================================

  openCreateLibraryModal: () => set(setModal("createLibrary", true)),
  closeCreateLibraryModal: () => set(setModal("createLibrary", false)),

  openRenameLibraryModal: (libraryId) =>
    set(setModal("renameLibrary", true, { renamingLibraryId: libraryId })),
  closeRenameLibraryModal: () =>
    set(setModal("renameLibrary", false, { renamingLibraryId: null })),

  openDeleteLibraryModal: (libraryId) =>
    set(setModal("deleteLibrary", true, { deletingLibraryId: libraryId })),
  closeDeleteLibraryModal: () =>
    set(setModal("deleteLibrary", false, { deletingLibraryId: null })),

  openImportExportWizard: () => set(setModal("importExportWizard", true)),
  closeImportExportWizard: () => set(setModal("importExportWizard", false)),
  openClearLibraryModal: () => set(setModal("clearLibrary", true)),
  closeClearLibraryModal: () => set(setModal("clearLibrary", false)),
  openSettingsCenter: () => set(setModal("settingsCenter", true)),
  closeSettingsCenter: () => set(setModal("settingsCenter", false)),
  openUserGuideModal: () => set(setModal("userGuide", true)),
  closeUserGuideModal: () => set(setModal("userGuide", false)),
  openLicenseManager: () => set(setModal("licenseManager", true)),
  closeLicenseManager: () => set(setModal("licenseManager", false)),

  // ========================================================================
  // Long Text Editor Modal Operations
  // ========================================================================

  openFullTextEditorModal: (value, source, placeholder) =>
    set(
      setModal("fullTextEditor", true, {
        longTextEditValue: value,
        longTextEditSource: source,
        longTextEditPlaceholder: placeholder ?? "Enter text content...",
      }),
    ),
  closeFullTextEditorModal: () =>
    set(
      setModal("fullTextEditor", false, {
        longTextEditSource: null,
        longTextEditPlaceholder: "Enter text content...",
        // Keep longTextEditValue so parent can read it after modal closes
      }),
    ),
  updateLongTextEditValue: (value) => set({ longTextEditValue: value }),

  // ========================================================================
  // Close All Modals
  // ========================================================================

  closeAllModals: () => set({ ...INITIAL_MODAL_STATE, openModals: [] }),

  // ========================================================================
  // Helper: Check if any modal is open
  // ========================================================================

  isAnyModalOpen: () => {
    const state = get();
    return state.openModals.length > 0 || state.externalDialogOpenCount > 0;
  },

  // ========================================================================
  // External Dialog Registration
  // ========================================================================

  registerExternalDialog: () =>
    set((state) => ({ externalDialogOpenCount: state.externalDialogOpenCount + 1 })),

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
