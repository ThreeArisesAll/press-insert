import { beforeEach, expect, it, vi } from "vitest";
import { asContentId, asLibraryId } from "../types";
import { useContentDataStore } from "../store/useContentDataStore";
import { getContentsBulk, transferContentToLibrary } from "../api";
import { createContent } from "./helpers/contentFactory";
vi.mock("../api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api")>()),
  getContentsBulk: vi.fn(),
  transferContentToLibrary: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  useContentDataStore.setState({ contents: [], selectedContentId: null, focusContentId: null });
});
it("partial_batch_failure_must_not_resurrect_moved_item_from_empty_source", async () => {
  const first = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
  const second = createContent({ id: asContentId(2), library_id: asLibraryId(2) });
  const moved = { ...second, id: asContentId(20), library_id: asLibraryId(3) };
  useContentDataStore.getState().setContents([first, second]);
  // Store transfers in reverse order: id=2 succeeds, id=1 fails.
  vi.mocked(transferContentToLibrary).mockResolvedValueOnce(moved).mockRejectedValueOnce(new Error("move failed"));
  vi.mocked(getContentsBulk).mockResolvedValue([first, moved]); // library 2 is authoritatively empty
  const result = await useContentDataStore
    .getState()
    .transferContentsToLibrary([asContentId(1), asContentId(2)], asLibraryId(3));
  expect(result.ok).toBe(false);
  expect(
    useContentDataStore
      .getState()
      .contents.map((c) => c.id)
      .sort((a, b) => a - b),
  ).toEqual([1, 20]);
});

it.each([false, true])("preserves unrelated library updates when recovery refresh fails=%s", async (refreshFails) => {
  const original = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
  const unrelated = createContent({ id: asContentId(9), library_id: asLibraryId(9), text_value: "before" });
  useContentDataStore.getState().setContents([original, unrelated]);
  vi.mocked(transferContentToLibrary).mockImplementationOnce(async () => {
    useContentDataStore.getState().updateContent(asContentId(9), { text_value: "updated while pending" });
    throw new Error("move failed");
  });
  if (refreshFails) vi.mocked(getContentsBulk).mockRejectedValueOnce(new Error("refresh failed"));
  else vi.mocked(getContentsBulk).mockResolvedValueOnce([original]);
  const result = await useContentDataStore.getState().transferContentsToLibrary([asContentId(1)], asLibraryId(2));
  expect(result.ok).toBe(false);
  expect(useContentDataStore.getState().contents.find((content) => content.id === unrelated.id)?.text_value).toBe(
    "updated while pending",
  );
});
