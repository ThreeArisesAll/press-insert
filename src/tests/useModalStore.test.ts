import { act } from "./testUtils";
import { beforeEach, describe, expect, it } from "vitest";
import { useModalStore } from "../store/useModalStore";

function resetModalStore() {
  useModalStore.setState({
    openModals: [],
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
    deletingContentIds: [],
    movingContentId: null,
    movingContentIds: [],
    isCreateLibraryModalOpen: false,
    isRenameLibraryModalOpen: false,
    isDeleteLibraryModalOpen: false,
    isImportExportWizardOpen: false,
    renamingLibraryId: null,
    deletingLibraryId: null,
  });
}

describe("useModalStore", () => {
  beforeEach(() => {
    act(() => {
      resetModalStore();
    });
  });

  it("opens and closes content modals with related ids", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openCreateContentModal();
      store.openEditContentModal(42);
      store.openDeleteContentModal(43, [43, 44]);
      store.openMoveContentModal(44, [44, 45]);
    });

    let state = useModalStore.getState();
    expect(state.isCreateContentModalOpen).toBe(true);
    expect(state.isEditContentModalOpen).toBe(true);
    expect(state.isDeleteContentModalOpen).toBe(true);
    expect(state.isMoveContentModalOpen).toBe(true);
    expect(state.editingContentId).toBe(42);
    expect(state.deletingContentId).toBe(43);
    expect(state.deletingContentIds).toEqual([43, 44]);
    expect(state.movingContentId).toBe(44);
    expect(state.movingContentIds).toEqual([44, 45]);

    act(() => {
      const store = useModalStore.getState();
      store.closeCreateContentModal();
      store.closeEditContentModal();
      store.closeDeleteContentModal();
      store.closeMoveContentModal();
    });

    state = useModalStore.getState();
    expect(state.isCreateContentModalOpen).toBe(false);
    expect(state.isEditContentModalOpen).toBe(false);
    expect(state.isDeleteContentModalOpen).toBe(false);
    expect(state.isMoveContentModalOpen).toBe(false);
    expect(state.editingContentId).toBeNull();
    expect(state.deletingContentId).toBeNull();
    expect(state.deletingContentIds).toEqual([]);
    expect(state.movingContentId).toBeNull();
    expect(state.movingContentIds).toEqual([]);
  });

  it("opens and closes library modals with related ids", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openCreateLibraryModal();
      store.openRenameLibraryModal(100);
      store.openDeleteLibraryModal(101);
      store.openImportExportWizard();
    });

    let state = useModalStore.getState();
    expect(state.isCreateLibraryModalOpen).toBe(true);
    expect(state.isRenameLibraryModalOpen).toBe(true);
    expect(state.isDeleteLibraryModalOpen).toBe(true);
    expect(state.isImportExportWizardOpen).toBe(true);
    expect(state.renamingLibraryId).toBe(100);
    expect(state.deletingLibraryId).toBe(101);

    act(() => {
      const store = useModalStore.getState();
      store.closeCreateLibraryModal();
      store.closeRenameLibraryModal();
      store.closeDeleteLibraryModal();
      store.closeImportExportWizard();
    });

    state = useModalStore.getState();
    expect(state.isCreateLibraryModalOpen).toBe(false);
    expect(state.isRenameLibraryModalOpen).toBe(false);
    expect(state.isDeleteLibraryModalOpen).toBe(false);
    expect(state.isImportExportWizardOpen).toBe(false);
    expect(state.renamingLibraryId).toBeNull();
    expect(state.deletingLibraryId).toBeNull();
  });

  it("opens and closes License Manager as a first-class modal state", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openLicenseManager();
    });

    let state = useModalStore.getState();
    expect(state.isLicenseManagerOpen).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      const store = useModalStore.getState();
      store.closeLicenseManager();
    });

    state = useModalStore.getState();
    expect(state.isLicenseManagerOpen).toBe(false);
  });

  it("opens and closes Settings Center as a first-class modal state", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openSettingsCenter();
    });

    let state = useModalStore.getState();
    expect(state.isSettingsCenterOpen).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      const store = useModalStore.getState();
      store.closeSettingsCenter();
    });

    state = useModalStore.getState();
    expect(state.isSettingsCenterOpen).toBe(false);
  });

  it("opens and closes User Guide modal as a first-class modal state", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openSettingsCenter();
      store.openUserGuideModal();
    });

    let state = useModalStore.getState();
    expect(state.isUserGuideModalOpen).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      const store = useModalStore.getState();
      store.closeUserGuideModal();
    });

    state = useModalStore.getState();
    expect(state.isUserGuideModalOpen).toBe(false);
  });

  it("closeAllModals resets every modal flag and contextual id", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openUserGuideModal();
      store.openLicenseManager();
      store.openCreateContentModal();
      store.openEditContentModal(42);
      store.openDeleteContentModal(43, [43, 44]);
      store.openMoveContentModal(44, [44, 45]);
      store.openCreateLibraryModal();
      store.openRenameLibraryModal(100);
      store.openDeleteLibraryModal(101);
      store.openImportExportWizard();
      store.closeAllModals();
    });

    const state = useModalStore.getState();
    expect(state.isSettingsCenterOpen).toBe(false);
    expect(state.isUserGuideModalOpen).toBe(false);
    expect(state.isLicenseManagerOpen).toBe(false);
    expect(state.isCreateContentModalOpen).toBe(false);
    expect(state.isEditContentModalOpen).toBe(false);
    expect(state.isDeleteContentModalOpen).toBe(false);
    expect(state.isMoveContentModalOpen).toBe(false);
    expect(state.editingContentId).toBeNull();
    expect(state.deletingContentId).toBeNull();
    expect(state.deletingContentIds).toEqual([]);
    expect(state.movingContentId).toBeNull();
    expect(state.movingContentIds).toEqual([]);
    expect(state.isCreateLibraryModalOpen).toBe(false);
    expect(state.isRenameLibraryModalOpen).toBe(false);
    expect(state.isDeleteLibraryModalOpen).toBe(false);
    expect(state.isImportExportWizardOpen).toBe(false);
    expect(state.renamingLibraryId).toBeNull();
    expect(state.deletingLibraryId).toBeNull();
  });
});
