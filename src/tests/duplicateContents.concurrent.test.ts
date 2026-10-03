import { beforeEach, expect, it, vi } from "vitest";
import { duplicateContents } from "../utils/duplicateContents";
import { useContentDataStore } from "../store/useContentDataStore";
import { useLibraryStore } from "../store/useLibraryStore";
import { asContentId, asLibraryId, type Content } from "../types";
import { createContent, createLibrary } from "./helpers/contentFactory";
import { insertContentWithPositionShift } from "../utils/contentPlacement";

const { create, query, positions } = vi.hoisted(() => ({ create: vi.fn(), query: vi.fn(), positions: vi.fn() }));
vi.mock("../api", () => ({ createContent: create, getContents: query, updateContentsPositions: positions }));
vi.mock("../utils/sound", () => ({ playSound: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  positions.mockResolvedValue(undefined);
});

it("repositions current rows after all libraries load without reviving deletions or losing edits and moves", async () => {
  const sourceId = asLibraryId(1);
  const targetId = asLibraryId(2);
  const otherId = asLibraryId(3);
  const first = createContent({ id: asContentId(1), library_id: sourceId });
  const second = createContent({ id: asContentId(2), library_id: targetId });
  const moving = createContent({ id: asContentId(3), library_id: sourceId, position: 1 });
  const firstCopy = createContent({ id: asContentId(4), library_id: sourceId });
  const secondCopy = createContent({ id: asContentId(5), library_id: targetId });
  useLibraryStore.setState({
    libraries: [sourceId, targetId, otherId].map((id) => createLibrary({ id })),
    selectedLibraryId: sourceId,
  });
  useContentDataStore.setState({ contents: [first, second, moving], selectedContentId: null, focusContentId: null });
  create.mockResolvedValueOnce(firstCopy).mockResolvedValueOnce(secondCopy);
  let finishTarget!: (contents: Content[]) => void;
  query.mockImplementation((libraryId) =>
    libraryId === sourceId ?
      Promise.resolve([{ ...first, position: 1 }, { ...moving, position: 2 }, firstCopy])
    : new Promise<Content[]>((done) => (finishTarget = done)),
  );
  const pending = duplicateContents([first, second], { t: (key) => key, logPrefix: "test" });
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  const store = useContentDataStore.getState();
  store.updateContent(first.id, { text_value: "confirmed edit" });
  store.deleteContent(firstCopy.id);
  const added = createContent({ id: asContentId(6), library_id: sourceId });
  store.setContents(insertContentWithPositionShift(useContentDataStore.getState().contents, added));
  store.setContents(
    useContentDataStore
      .getState()
      .contents.map((content) =>
        content.id === moving.id ? { ...content, library_id: otherId, position: 0 } : content,
      ),
  );
  finishTarget([{ ...second, position: 1 }, secondCopy]);
  await pending;

  const current = useContentDataStore.getState().contents;
  expect(current.find((content) => content.id === first.id)?.text_value).toBe("confirmed edit");
  expect(current.find((content) => content.id === firstCopy.id)).toBeUndefined();
  expect(current.find((content) => content.id === added.id)).toEqual(added);
  expect(current.find((content) => content.id === moving.id)).toMatchObject({ library_id: otherId, position: 0 });
  expect(positions.mock.calls.flatMap(([, changes]) => changes).some(({ id }) => id === firstCopy.id)).toBe(false);
});
