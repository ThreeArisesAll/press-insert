import type { TransferContentsResult } from "../api/contents";
import type { Content, ContentId, LibraryId } from "../types";

export function mergeRefreshedLibrariesContents(
  existingContents: Content[],
  refreshedContents: Content[],
  libraryIds: LibraryId[] = refreshedContents.map((content) => content.library_id),
): Content[] {
  const refreshedLibraryIds = new Set(libraryIds);
  if (refreshedLibraryIds.size === 0) {
    return existingContents;
  }

  const refreshedContentIds = new Set(refreshedContents.map((content) => content.id));
  return existingContents
    .filter((content) => !refreshedLibraryIds.has(content.library_id) && !refreshedContentIds.has(content.id))
    .concat(refreshedContents);
}

export interface TransferContentsMergeFacts {
  deletedContentIds: ReadonlySet<ContentId>;
  clearedLibraryIds: ReadonlySet<LibraryId>;
  deletedLibraryIds: ReadonlySet<LibraryId>;
}

const payloadFields = [
  "rapid_id",
  "rapid_alias",
  "content_type",
  "text_value",
  "file_path",
  "url_value",
  "thumbnail_path",
  "note_text",
  "is_starred",
  "updated_at",
] as const;

function preserveChangedField<Key extends keyof Content>(
  merged: Content,
  start: Content,
  current: Content,
  key: Key,
): void {
  if (current[key] !== start[key]) {
    merged[key] = current[key];
  }
}

function mergeTransferredContent(start: Content, current: Content, native: Content, moved: boolean): Content {
  const merged = { ...native };
  for (const field of payloadFields) {
    preserveChangedField(merged, start, current, field);
  }

  const startTags = start.tags ?? [];
  const currentTags = current.tags ?? [];
  if (startTags.length !== currentTags.length || startTags.some((tag, index) => tag !== currentTags[index])) {
    merged.tags = current.tags;
  }

  if (current.library_id !== start.library_id || (moved && current.library_id === native.library_id)) {
    merged.library_id = current.library_id;
    merged.position = current.position;
    merged.created_at = current.created_at;
  } else if (!moved) {
    preserveChangedField(merged, start, current, "position");
    preserveChangedField(merged, start, current, "created_at");
  }

  return merged;
}

/** Apply native transfer snapshots without replacing edits made while the command was pending. */
export function mergeTransferredLibrariesContents(
  startContents: Content[],
  currentContents: Content[],
  result: TransferContentsResult,
  facts: TransferContentsMergeFacts,
): Content[] {
  const startById = new Map(startContents.map((content) => [content.id, content]));
  const currentById = new Map(currentContents.map((content) => [content.id, content]));
  const affectedLibraryIds = new Set(result.affected_libraries.map((snapshot) => snapshot.library_id));
  const nativeById = new Map(
    result.affected_libraries.flatMap((snapshot) => snapshot.contents.map((content) => [content.id, content] as const)),
  );
  const movedIdSet = new Set(result.moved_content_ids);
  const mergedById = new Map<ContentId, Content>();

  for (const current of currentContents) {
    if (facts.deletedContentIds.has(current.id)) continue;

    const start = startById.get(current.id);
    const native = nativeById.get(current.id);
    if (
      !movedIdSet.has(current.id) &&
      start &&
      current.library_id !== start.library_id &&
      !affectedLibraryIds.has(current.library_id)
    ) {
      if (!facts.deletedLibraryIds.has(current.library_id)) {
        mergedById.set(current.id, current);
      }
      continue;
    }

    if (!native) {
      // Only IDs allocated after the native snapshot establish a newer row in an affected library.
      if (
        !movedIdSet.has(current.id) &&
        (!affectedLibraryIds.has(current.library_id) ||
          (start ? current.library_id !== start.library_id : current.id > result.content_id_watermark)) &&
        !facts.deletedLibraryIds.has(current.library_id)
      ) {
        mergedById.set(current.id, current);
      }
      continue;
    }

    const nativeLibraryRemoved =
      facts.clearedLibraryIds.has(native.library_id) || facts.deletedLibraryIds.has(native.library_id);
    if (nativeLibraryRemoved) {
      if (
        (!start || current.library_id !== native.library_id) &&
        (!movedIdSet.has(current.id) || (start && current.library_id !== start.library_id)) &&
        !facts.deletedLibraryIds.has(current.library_id)
      ) {
        mergedById.set(current.id, current);
      }
      continue;
    }

    const merged =
      start ? mergeTransferredContent(start, current, native, movedIdSet.has(current.id))
      : current.library_id === native.library_id ?
        { ...current, library_id: native.library_id, position: native.position, created_at: native.created_at }
      : current;
    if (!facts.deletedLibraryIds.has(merged.library_id)) {
      mergedById.set(current.id, merged);
    }
  }

  for (const native of nativeById.values()) {
    if (
      currentById.has(native.id) ||
      (startById.has(native.id) && !movedIdSet.has(native.id)) ||
      facts.deletedContentIds.has(native.id) ||
      facts.clearedLibraryIds.has(native.library_id) ||
      facts.deletedLibraryIds.has(native.library_id)
    ) {
      continue;
    }
    mergedById.set(native.id, native);
  }

  return [...mergedById.values()];
}
