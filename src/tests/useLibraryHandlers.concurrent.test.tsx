import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "./testUtils";
import { createContent } from "./helpers/contentFactory";
import { useLibraryHandlers } from "../hooks/useLibraryHandlers";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { asContentId, asLibraryId, type Library, type LibraryId } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

function renderHandlers(selectedLibraryId: LibraryId | null) {
  return renderHook(() =>
    useLibraryHandlers({
      libraryById: new Map<LibraryId, Library>(),
      selectedLibraryId,
      openRenameLibraryModal: vi.fn(),
      openDeleteLibraryModal: vi.fn(),
      openClearLibraryModal: vi.fn(),
      openCreateContentModal: vi.fn(),
    }),
  );
}

describe("useLibraryHandlers clear-library completion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
    useLibraryStore.setState({ libraries: [], selectedLibraryId: null });
  });

  afterEach(() => vi.restoreAllMocks());

  it("routes confirmed library clearing through the content store removal action", () => {
    const clearing = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const retained = createContent({ id: asContentId(2), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([clearing, retained]);
    const removeContents = vi.spyOn(useContentDataStore.getState(), "removeContentsByLibrary");
    const { result } = renderHandlers(asLibraryId(1));

    act(() => result.current.handleClearLibrarySuccess());

    expect(removeContents).toHaveBeenCalledExactlyOnceWith(asLibraryId(1));
    expect(useContentDataStore.getState().contents).toEqual([retained]);
  });

  it("clears the latest library contents and retains concurrent edits and moves into other libraries", () => {
    const first = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    const moved = createContent({ id: asContentId(2), library_id: asLibraryId(1) });
    const retained = createContent({ id: asContentId(3), library_id: asLibraryId(2) });
    useContentDataStore.getState().setContents([first, moved, retained]);
    const { result } = renderHandlers(asLibraryId(1));

    const store = useContentDataStore.getState();
    store.setContents(
      useContentDataStore
        .getState()
        .contents.map((item) => (item.id === moved.id ? { ...item, library_id: asLibraryId(2) } : item)),
    );
    store.updateContent(asContentId(2), { note_text: "saved after moving" });
    store.updateContent(asContentId(3), { text_value: "edited while clearing" });
    store.createContent(createContent({ id: asContentId(4), library_id: asLibraryId(1) }));
    store.createContent(createContent({ id: asContentId(5), library_id: asLibraryId(2) }));
    const latestRetained = useContentDataStore.getState().contents.filter((item) => item.library_id === asLibraryId(2));

    act(() => result.current.handleClearLibrarySuccess());

    expect(useContentDataStore.getState().contents).toEqual(latestRetained);
  });

  it("does not remove any contents when no library is selected", () => {
    const existing = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
    useContentDataStore.getState().setContents([existing]);
    const removeContents = vi.spyOn(useContentDataStore.getState(), "removeContentsByLibrary");
    const { result } = renderHandlers(null);

    act(() => result.current.handleClearLibrarySuccess());

    expect(removeContents).not.toHaveBeenCalled();
    expect(useContentDataStore.getState().contents).toEqual([existing]);
  });
});
