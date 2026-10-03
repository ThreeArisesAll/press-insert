import { asContentId, asLibraryId } from "../types";
import { describe, expect, it } from "vitest";
import type { Content, ContentId, LibraryId } from "../types";
import type { LibraryContentsSnapshot, TransferContentsResult } from "../api/contents";
import {
  mergeRefreshedLibrariesContents,
  mergeTransferredLibrariesContents,
  type TransferContentsMergeFacts,
} from "../utils/libraryContentSync";
import { createContent } from "./helpers/contentFactory";

describe("libraryContentSync utils", () => {
  describe("mergeRefreshedLibrariesContents", () => {
    it("returns existing contents when refreshed is empty", () => {
      const existing = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
      ];
      const refreshed: Content[] = [];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(existing);
    });

    it("clears explicitly refreshed empty libraries while preserving others", () => {
      const existing = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
      ];
      expect(mergeRefreshedLibrariesContents(existing, [], [asLibraryId(1)])).toEqual([existing[1]]);
    });

    it("replaces contents from refreshed libraries", () => {
      const existing = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(3), library_id: asLibraryId(2) }),
        createContent({ id: asContentId(4), library_id: asLibraryId(3) }),
      ];
      const refreshed = [
        createContent({ id: asContentId(10), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(11), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(12), library_id: asLibraryId(3) }),
      ];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toContain(3);
      expect(ids).not.toContain(1);
      expect(ids).not.toContain(2);
      expect(ids).not.toContain(4);
      expect(ids).toContain(10);
      expect(ids).toContain(11);
      expect(ids).toContain(12);
    });

    it("preserves contents from non-refreshed libraries", () => {
      const existing = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
        createContent({ id: asContentId(3), library_id: asLibraryId(3) }),
      ];
      const refreshed = [createContent({ id: asContentId(10), library_id: asLibraryId(1) })];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toContain(2);
      expect(ids).toContain(3);
    });

    it("handles empty existing contents", () => {
      const existing: Content[] = [];
      const refreshed = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(2) }),
      ];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      expect(result).toEqual(refreshed);
    });

    it("handles single library refresh", () => {
      const existing = [
        createContent({ id: asContentId(1), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(2), library_id: asLibraryId(1) }),
        createContent({ id: asContentId(3), library_id: asLibraryId(2) }),
      ];
      const refreshed = [createContent({ id: asContentId(10), library_id: asLibraryId(1) })];

      const result = mergeRefreshedLibrariesContents(existing, refreshed);
      const ids = result.map((c) => c.id);

      expect(ids).toEqual([3, 10]);
    });

    it("replaces a moved row globally when a target-only query observes it before the transfer response", () => {
      const moved = createContent({ id: asContentId(1), library_id: asLibraryId(1) });
      const sourceNeighbor = createContent({ id: asContentId(2), library_id: asLibraryId(1) });
      const targetNeighbor = createContent({ id: asContentId(3), library_id: asLibraryId(2) });
      const observedMoved = { ...moved, library_id: asLibraryId(2), position: 0 };

      const result = mergeRefreshedLibrariesContents(
        [moved, sourceNeighbor, targetNeighbor],
        [observedMoved, targetNeighbor],
        [asLibraryId(2)],
      );

      expect(result).toEqual([sourceNeighbor, observedMoved, targetNeighbor]);
      expect(result.filter((content) => content.id === moved.id)).toHaveLength(1);
    });
  });

  describe("mergeTransferredLibrariesContents", () => {
    const sourceId = asLibraryId(1);
    const targetId = asLibraryId(2);
    const otherId = asLibraryId(3);
    const contentId = asContentId(1);
    const snapshot = (library_id: LibraryId, contents: Content[]): LibraryContentsSnapshot => ({
      library_id,
      contents,
    });
    const facts = (overrides: Partial<TransferContentsMergeFacts> = {}): TransferContentsMergeFacts => ({
      deletedContentIds: new Set(),
      clearedLibraryIds: new Set(),
      deletedLibraryIds: new Set(),
      confirmedLaterContentIds: new Set(),
      changedFields: new Map(),
      ...overrides,
    });
    const movedSnapshot = (content: Content) => [snapshot(sourceId, []), snapshot(targetId, [content])];
    const transferResult = (
      affected_libraries: LibraryContentsSnapshot[],
      moved_content_ids: ContentId[],
      content_id_watermark: number,
    ): TransferContentsResult => ({ affected_libraries, moved_content_ids, content_id_watermark });

    it("keeps pending payload edits while taking native placement for a row still in its source library", () => {
      const start = createContent({ id: contentId, library_id: sourceId, tags: ["old"] });
      const current = {
        ...start,
        text_value: "edited text",
        url_value: "https://edited.example",
        file_path: "/edited/file",
        thumbnail_path: "/edited/thumbnail",
        note_text: "edited note",
        rapid_alias: "edited-alias",
        rapid_id: 77,
        is_starred: true,
        tags: ["new"],
        updated_at: 10,
        position: 50,
      };
      const native = { ...start, library_id: targetId, position: 9, created_at: 8, updated_at: 7 };

      const result = mergeTransferredLibrariesContents(
        [start],
        [current],
        transferResult(movedSnapshot(native), [contentId], 1),
        facts(),
      );

      expect(result).toEqual([{ ...current, library_id: targetId, position: 9, created_at: 8 }]);
      expect(current.library_id).toBe(sourceId);
    });

    it("uses native changes for fields that have not changed since the command started", () => {
      const start = createContent({ tags: ["original"], note_text: "original" });
      const current = { ...start, tags: [...start.tags!], text_value: "current edit" };
      const native = { ...start, library_id: targetId, tags: ["native"], note_text: "native", updated_at: 20 };

      const [result] = mergeTransferredLibrariesContents(
        [start],
        [current],
        transferResult(movedSnapshot(native), [contentId], 1),
        facts(),
      );

      expect(result.text_value).toBe("current edit");
      expect(result.tags).toEqual(["native"]);
      expect(result.note_text).toBe("native");
      expect(result.updated_at).toBe(20);
    });

    it("keeps observed target placement even when its position equals the starting source position", () => {
      const start = createContent({ position: 4, created_at: 1 });
      const current = { ...start, library_id: targetId, position: 4, created_at: 12 };
      const native = { ...start, library_id: targetId, position: 8, created_at: 9 };

      const [result] = mergeTransferredLibrariesContents(
        [start],
        [current],
        transferResult(movedSnapshot(native), [contentId], 1),
        facts(),
      );

      expect(result).toMatchObject({ library_id: targetId, position: 4, created_at: 12 });
    });

    it("keeps placement from an observed later move to a third library", () => {
      const start = createContent();
      const current = { ...start, library_id: otherId, position: 6, created_at: 13 };
      const native = { ...start, library_id: targetId, position: 8, created_at: 9 };

      const [result] = mergeTransferredLibrariesContents(
        [start],
        [current],
        transferResult(movedSnapshot(native), [contentId], 1),
        facts(),
      );

      expect(result).toMatchObject({ library_id: otherId, position: 6, created_at: 13 });
    });

    it("restores the native moved row when a source-only refresh has omitted it from current contents", () => {
      const start = createContent();
      const native = { ...start, library_id: targetId, position: 8 };

      expect(
        mergeTransferredLibrariesContents([start], [], transferResult(movedSnapshot(native), [contentId], 1), facts()),
      ).toEqual([native]);
    });

    it("does not resurrect native capacity evictions despite pending payload edits", () => {
      const moved = createContent();
      const existingTarget = createContent({ id: asContentId(2), library_id: targetId });
      const current = [moved, { ...existingTarget, text_value: "pending edit" }];
      const nativeMoved = { ...moved, library_id: targetId };

      expect(
        mergeTransferredLibrariesContents(
          [moved, existingTarget],
          current,
          transferResult(movedSnapshot(nativeMoved), [contentId], 2),
          facts(),
        ),
      ).toEqual([nativeMoved]);
    });

    it("does not restore target rows evicted by a newer create and query after the native transfer snapshot", () => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const targetA = createContent({ id: asContentId(2), library_id: targetId, position: 0 });
      const targetB = createContent({ id: asContentId(3), library_id: targetId, position: 1 });
      const nativeMoved = { ...moved, library_id: targetId, position: 0 };
      const observedMoved = { ...nativeMoved, position: 1 };
      const newer = createContent({ id: asContentId(4), library_id: targetId, position: 0 });

      const result = mergeTransferredLibrariesContents(
        [moved, targetA, targetB],
        [newer, observedMoved],
        transferResult(
          [snapshot(sourceId, []), snapshot(targetId, [nativeMoved, { ...targetA, position: 1 }])],
          [contentId],
          3,
        ),
        facts(),
      );

      expect(result).toEqual([newer, observedMoved]);
      expect(result).toHaveLength(2);
      expect(result.map((content) => content.id)).not.toContain(targetA.id);
      expect(result.map((content) => content.id)).not.toContain(targetB.id);
    });

    it("keeps contents added during the transfer, including additions absent from native snapshots", () => {
      const start = createContent();
      const native = { ...start, library_id: targetId };
      const added = createContent({ id: asContentId(2), library_id: targetId, text_value: "new" });

      const result = mergeTransferredLibrariesContents(
        [start],
        [start, added],
        transferResult(movedSnapshot(native), [contentId], 1),
        facts(),
      );

      expect(result).toContainEqual(added);
      expect(result).toContainEqual(native);
    });

    it("uses native shifted placement for a pre-batch creation response while preserving its latest payload", () => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const nativeMoved = { ...moved, library_id: targetId, position: 0 };
      const created = createContent({ id: asContentId(2), library_id: targetId, position: 0, created_at: 8 });
      const lateCreated = {
        ...created,
        text_value: "edited while pending",
        tags: ["latest"],
        note_text: "latest note",
      };
      const nativeCreated = { ...created, position: 1 };

      const result = mergeTransferredLibrariesContents(
        [moved],
        [moved, lateCreated],
        transferResult([snapshot(sourceId, []), snapshot(targetId, [nativeMoved, nativeCreated])], [contentId], 2),
        facts(),
      );

      expect(result).toEqual([nativeMoved, { ...lateCreated, position: 1 }]);
      expect(lateCreated.position).toBe(0);
    });

    it("keeps an unknown row's observed placement in another library rather than its batch target placement", () => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const nativeMoved = { ...moved, library_id: targetId };
      const created = createContent({ id: asContentId(2), library_id: targetId, position: 1, created_at: 8 });
      const observedCreated = { ...created, library_id: otherId, position: 7, created_at: 12, tags: ["latest"] };

      const result = mergeTransferredLibrariesContents(
        [moved],
        [moved, observedCreated],
        transferResult([snapshot(sourceId, []), snapshot(targetId, [nativeMoved, created])], [contentId], 2),
        facts(),
      );

      expect(result).toEqual([nativeMoved, observedCreated]);
    });

    it("retains a post-watermark target row without restoring a moved row whose later absence was confirmed", () => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const targetA = createContent({ id: asContentId(2), library_id: targetId });
      const targetB = createContent({ id: asContentId(3), library_id: targetId });
      const nativeMoved = { ...moved, library_id: targetId };
      const newer = createContent({ id: asContentId(4), library_id: targetId });

      const result = mergeTransferredLibrariesContents(
        [moved, targetA, targetB],
        [newer],
        transferResult([snapshot(sourceId, []), snapshot(targetId, [nativeMoved, targetA])], [contentId], 3),
        facts({ deletedContentIds: new Set([contentId]) }),
      );

      expect(result).toEqual([newer]);
    });

    it.each([
      ["the first create before the second create evicted it", asContentId(3)],
      ["the second create before the batch evicted it", asContentId(4)],
    ])("rejects a delayed target query showing %s without suppressing the moved row", (_, delayedId) => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const initialTarget = createContent({ id: asContentId(2), library_id: targetId });
      const nativeMoved = { ...moved, library_id: targetId };
      const delayedRow = createContent({ id: delayedId, library_id: targetId });

      // X=3 was evicted by Y=4, then the batch evicted Y. The sequence still proves neither delayed row is newer.
      const result = mergeTransferredLibrariesContents(
        [moved, initialTarget],
        [delayedRow],
        transferResult(movedSnapshot(nativeMoved), [contentId], 4),
        facts(),
      );

      expect(result).toEqual([nativeMoved]);
      expect(result).toHaveLength(1);
    });

    it("preserves pre-watermark rows in libraries outside the batch query scope", () => {
      const moved = createContent({ id: contentId, library_id: sourceId });
      const nativeMoved = { ...moved, library_id: targetId };
      const unrelated = createContent({ id: asContentId(3), library_id: otherId });

      const result = mergeTransferredLibrariesContents(
        [moved],
        [moved, unrelated],
        transferResult(movedSnapshot(nativeMoved), [contentId], 4),
        facts(),
      );

      expect(result).toEqual([nativeMoved, unrelated]);
    });

    it("keeps an unmoved row that has moved outside affected libraries without duplicating its native source row", () => {
      const start = createContent();
      const current = { ...start, library_id: otherId, text_value: "later", position: 5 };

      expect(
        mergeTransferredLibrariesContents(
          [start],
          [current],
          transferResult(
            [snapshot(sourceId, [{ ...start, note_text: "old snapshot note" }]), snapshot(targetId, [])],
            [],
            1,
          ),
          facts(),
        ),
      ).toEqual([current]);
    });

    it("keeps an unmoved row that has moved to another affected library even when missing from old snapshots", () => {
      const start = createContent();
      const current = { ...start, library_id: targetId, position: 5 };

      expect(
        mergeTransferredLibrariesContents(
          [start],
          [current],
          transferResult([snapshot(sourceId, []), snapshot(targetId, [])], [], 1),
          facts(),
        ),
      ).toEqual([current]);
    });

    it("takes native reordering for unchanged rows and preserves an observed later reorder", () => {
      const first = createContent({ id: asContentId(1), position: 1 });
      const second = createContent({ id: asContentId(2), position: 2 });
      const currentSecond = { ...second, position: 10 };
      const result = mergeTransferredLibrariesContents(
        [first, second],
        [first, currentSecond],
        transferResult(
          [
            snapshot(sourceId, [
              { ...first, position: 4 },
              { ...second, position: 5 },
            ]),
          ],
          [],
          2,
        ),
        facts(),
      );

      expect(result.map((content) => content.position)).toEqual([4, 10]);
    });

    it("suppresses confirmed deleted IDs whether their current rows remain present or are already absent", () => {
      const first = createContent();
      const second = createContent({ id: asContentId(2) });
      const native = [
        { ...first, library_id: targetId },
        { ...second, library_id: targetId },
      ];

      expect(
        mergeTransferredLibrariesContents(
          [first, second],
          [first],
          transferResult([snapshot(sourceId, []), snapshot(targetId, native)], [contentId, second.id], 2),
          facts({ deletedContentIds: new Set([contentId, second.id]) }),
        ),
      ).toEqual([]);
    });

    it("suppresses a cleared target snapshot and retains contents added after that clear", () => {
      const start = createContent();
      const native = { ...start, library_id: targetId };
      const added = createContent({ id: asContentId(2), library_id: targetId, text_value: "after clear" });

      expect(
        mergeTransferredLibrariesContents(
          [start],
          [start, added],
          transferResult(movedSnapshot(native), [contentId], 1),
          facts({ clearedLibraryIds: new Set([targetId]) }),
        ),
      ).toEqual([added]);
    });

    it("does not suppress a moved target row merely because the source library was cleared", () => {
      const start = createContent();
      const native = { ...start, library_id: targetId };

      expect(
        mergeTransferredLibrariesContents(
          [start],
          [],
          transferResult(movedSnapshot(native), [contentId], 1),
          facts({ clearedLibraryIds: new Set([sourceId]) }),
        ),
      ).toEqual([native]);
    });

    it("suppresses contents of deleted libraries while accepting a move out of a deleted source", () => {
      const start = createContent();
      const native = { ...start, library_id: targetId };

      expect(
        mergeTransferredLibrariesContents(
          [start],
          [start],
          transferResult(movedSnapshot(native), [contentId], 1),
          facts({ deletedLibraryIds: new Set([sourceId]) }),
        ),
      ).toEqual([native]);
      expect(
        mergeTransferredLibrariesContents(
          [start],
          [],
          transferResult(movedSnapshot(native), [contentId], 1),
          facts({ deletedLibraryIds: new Set([targetId]) }),
        ),
      ).toEqual([]);
    });
  });
});
