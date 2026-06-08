import { act } from "./testUtils";
import { beforeEach, describe, expect, it } from "vitest";
import { useModalStore } from "../store/useModalStore";

function resetModalStore() {
  useModalStore.setState({
    openModals: new Map(),
    externalDialogOpenCount: 0,
  });
}

describe("useModalStore", () => {
  beforeEach(() => {
    act(() => {
      resetModalStore();
    });
  });

  it("opens and closes content modals with params", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openModal("createContent");
      store.openModal("editContent", { contentId: 42 });
      store.openModal("deleteContent", { contentId: 43, contentIds: [43, 44] });
      store.openModal("moveContent", { contentId: 44, contentIds: [44, 45] });
    });

    let state = useModalStore.getState();
    expect(state.isModalOpen("createContent")).toBe(true);
    expect(state.isModalOpen("editContent")).toBe(true);
    expect(state.isModalOpen("deleteContent")).toBe(true);
    expect(state.isModalOpen("moveContent")).toBe(true);
    expect(state.getModalParams("editContent")?.contentId).toBe(42);
    expect(state.getModalParams("deleteContent")?.contentId).toBe(43);
    expect(state.getModalParams("deleteContent")?.contentIds).toEqual([43, 44]);
    expect(state.getModalParams("moveContent")?.contentId).toBe(44);
    expect(state.getModalParams("moveContent")?.contentIds).toEqual([44, 45]);

    act(() => {
      const store = useModalStore.getState();
      store.closeModal("createContent");
      store.closeModal("editContent");
      store.closeModal("deleteContent");
      store.closeModal("moveContent");
    });

    state = useModalStore.getState();
    expect(state.isModalOpen("createContent")).toBe(false);
    expect(state.isModalOpen("editContent")).toBe(false);
    expect(state.isModalOpen("deleteContent")).toBe(false);
    expect(state.isModalOpen("moveContent")).toBe(false);
    expect(state.getModalParams("editContent")).toBeUndefined();
  });

  it("opens and closes library modals with params", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openModal("createLibrary");
      store.openModal("renameLibrary", { libraryId: 100 });
      store.openModal("deleteLibrary", { libraryId: 101 });
      store.openModal("importExportWizard");
    });

    let state = useModalStore.getState();
    expect(state.isModalOpen("createLibrary")).toBe(true);
    expect(state.isModalOpen("renameLibrary")).toBe(true);
    expect(state.isModalOpen("deleteLibrary")).toBe(true);
    expect(state.isModalOpen("importExportWizard")).toBe(true);
    expect(state.getModalParams("renameLibrary")?.libraryId).toBe(100);
    expect(state.getModalParams("deleteLibrary")?.libraryId).toBe(101);

    act(() => {
      const store = useModalStore.getState();
      store.closeModal("createLibrary");
      store.closeModal("renameLibrary");
      store.closeModal("deleteLibrary");
      store.closeModal("importExportWizard");
    });

    state = useModalStore.getState();
    expect(state.isModalOpen("createLibrary")).toBe(false);
    expect(state.isModalOpen("renameLibrary")).toBe(false);
    expect(state.isModalOpen("deleteLibrary")).toBe(false);
    expect(state.isModalOpen("importExportWizard")).toBe(false);
  });

  it("opens and closes License Manager", () => {
    act(() => {
      useModalStore.getState().openModal("licenseManager");
    });

    let state = useModalStore.getState();
    expect(state.isModalOpen("licenseManager")).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      useModalStore.getState().closeModal("licenseManager");
    });

    state = useModalStore.getState();
    expect(state.isModalOpen("licenseManager")).toBe(false);
  });

  it("opens and closes Settings Center", () => {
    act(() => {
      useModalStore.getState().openModal("settingsCenter");
    });

    let state = useModalStore.getState();
    expect(state.isModalOpen("settingsCenter")).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      useModalStore.getState().closeModal("settingsCenter");
    });

    state = useModalStore.getState();
    expect(state.isModalOpen("settingsCenter")).toBe(false);
  });

  it("opens and closes User Guide modal", () => {
    act(() => {
      useModalStore.getState().openModal("settingsCenter");
      useModalStore.getState().openModal("userGuide");
    });

    let state = useModalStore.getState();
    expect(state.isModalOpen("userGuide")).toBe(true);
    expect(state.isAnyModalOpen()).toBe(true);

    act(() => {
      useModalStore.getState().closeModal("userGuide");
    });

    state = useModalStore.getState();
    expect(state.isModalOpen("userGuide")).toBe(false);
  });

  it("closeAllModals resets every modal", () => {
    act(() => {
      const store = useModalStore.getState();
      store.openModal("userGuide");
      store.openModal("licenseManager");
      store.openModal("createContent");
      store.openModal("editContent", { contentId: 42 });
      store.openModal("deleteContent", { contentId: 43, contentIds: [43, 44] });
      store.openModal("moveContent", { contentId: 44, contentIds: [44, 45] });
      store.openModal("createLibrary");
      store.openModal("renameLibrary", { libraryId: 100 });
      store.openModal("deleteLibrary", { libraryId: 101 });
      store.openModal("importExportWizard");
      store.closeAllModals();
    });

    const state = useModalStore.getState();
    expect(state.openModals.size).toBe(0);
    expect(state.isModalOpen("settingsCenter")).toBe(false);
    expect(state.isModalOpen("userGuide")).toBe(false);
    expect(state.isModalOpen("licenseManager")).toBe(false);
    expect(state.isModalOpen("createContent")).toBe(false);
    expect(state.isModalOpen("editContent")).toBe(false);
    expect(state.isModalOpen("deleteContent")).toBe(false);
    expect(state.isModalOpen("moveContent")).toBe(false);
    expect(state.isModalOpen("createLibrary")).toBe(false);
    expect(state.isModalOpen("renameLibrary")).toBe(false);
    expect(state.isModalOpen("deleteLibrary")).toBe(false);
    expect(state.isModalOpen("importExportWizard")).toBe(false);
  });

  it("isAnyModalOpen returns true when external dialogs are registered", () => {
    act(() => {
      useModalStore.getState().registerExternalDialog();
    });

    expect(useModalStore.getState().isAnyModalOpen()).toBe(true);

    act(() => {
      useModalStore.getState().unregisterExternalDialog();
    });

    expect(useModalStore.getState().isAnyModalOpen()).toBe(false);
  });

  it("updateModalParams merges params for an open modal", () => {
    act(() => {
      useModalStore.getState().openModal("fullTextEditor", { value: "hello", source: "create" });
    });

    expect(useModalStore.getState().getModalParams("fullTextEditor")?.value).toBe("hello");

    act(() => {
      useModalStore.getState().updateModalParams("fullTextEditor", { value: "world" });
    });

    const params = useModalStore.getState().getModalParams("fullTextEditor");
    expect(params?.value).toBe("world");
    expect(params?.source).toBe("create");
  });
});
