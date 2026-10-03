import type { TransferContentsResult } from "../api/contents";
import type { Content, ContentId, Library, LibraryId } from "../types";

export function mergeQueriedLibraries(
  start: Library[],
  current: Library[],
  queried: Library[],
  deleted: ReadonlySet<LibraryId>,
): Library[] {
  const startById = new Map(start.map((library) => [library.id, library]));
  const currentById = new Map(current.map((library) => [library.id, library]));
  const merged = new Map<LibraryId, Library>();
  for (const library of queried) {
    if (deleted.has(library.id) || (startById.has(library.id) && !currentById.has(library.id))) continue;
    const previous = startById.get(library.id);
    const local = currentById.get(library.id);
    merged.set(library.id, previous && local && local !== previous ? local : library);
  }
  for (const library of current) {
    if (!startById.has(library.id) || (library !== startById.get(library.id) && !merged.has(library.id)))
      merged.set(library.id, library);
  }
  return [...merged.values()];
}

/** A query replaces unchanged rows only. Edits/deletes/creation/moves made
 * while it was in flight remain owned by the current read model. */
export function mergeQueriedContents(
  start: Content[],
  current: Content[],
  queried: Content[],
  libraryIds: LibraryId[],
  deletedIds: ReadonlySet<ContentId>,
  clearedIds: ReadonlySet<LibraryId>,
  changedFields: ReadonlyMap<ContentId, ReadonlySet<keyof Content>>,
): Content[] {
  const scope = new Set(libraryIds);
  const startById = new Map(start.map((content) => [content.id, content]));
  const currentById = new Map(current.map((content) => [content.id, content]));
  const nativeById = new Map(
    queried.filter((content) => scope.has(content.library_id)).map((content) => [content.id, content]),
  );
  const merged = new Map<ContentId, Content>();
  for (const local of current) {
    const previous = startById.get(local.id);
    const native = nativeById.get(local.id);
    if (!scope.has(local.library_id) && !native) {
      merged.set(local.id, local);
      continue;
    }
    if (deletedIds.has(local.id)) continue;
    if (!native) {
      if (!previous || previous !== local) merged.set(local.id, local);
      continue;
    }
    if (clearedIds.has(native.library_id)) {
      if (!previous || local.library_id !== previous.library_id) merged.set(local.id, local);
      continue;
    }
    merged.set(
      local.id,
      previous ? mergeTransferredContent(previous, local, native, false, changedFields.get(local.id)) : local,
    );
  }
  for (const native of nativeById.values()) {
    if (
      currentById.has(native.id) ||
      startById.has(native.id) ||
      deletedIds.has(native.id) ||
      clearedIds.has(native.library_id)
    )
      continue;
    merged.set(native.id, native);
  }
  return [...merged.values()];
}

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
  confirmedLaterContentIds: ReadonlySet<ContentId>;
  changedFields: ReadonlyMap<ContentId, ReadonlySet<keyof Content>>;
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

export function changedContentFields(previous: Content, current: Content): Set<keyof Content> {
  const fields = new Set<keyof Content>();
  for (const field of [...payloadFields, "library_id", "position", "created_at"] as const)
    if (previous[field] !== current[field]) fields.add(field);
  const previousTags = previous.tags ?? [];
  const currentTags = current.tags ?? [];
  if (previousTags.length !== currentTags.length || previousTags.some((tag, index) => tag !== currentTags[index]))
    fields.add("tags");
  return fields;
}

function preserveChangedField<Key extends keyof Content>(
  merged: Content,
  start: Content,
  current: Content,
  key: Key,
  changedFields: ReadonlySet<keyof Content> | undefined,
): void {
  if (current[key] !== start[key] || changedFields?.has(key)) {
    merged[key] = current[key];
  }
}

function mergeTransferredContent(
  start: Content,
  current: Content,
  native: Content,
  moved: boolean,
  changedFields: ReadonlySet<keyof Content> | undefined,
): Content {
  const merged = { ...native };
  for (const field of payloadFields) {
    preserveChangedField(merged, start, current, field, changedFields);
  }

  const startTags = start.tags ?? [];
  const currentTags = current.tags ?? [];
  if (
    changedFields?.has("tags") ||
    startTags.length !== currentTags.length ||
    startTags.some((tag, index) => tag !== currentTags[index])
  ) {
    merged.tags = current.tags;
  }

  if (
    current.library_id !== start.library_id ||
    (!moved && changedFields?.has("library_id")) ||
    (moved && current.library_id === native.library_id)
  ) {
    merged.library_id = current.library_id;
    merged.position = current.position;
    merged.created_at = current.created_at;
  } else if (!moved) {
    preserveChangedField(merged, start, current, "position", changedFields);
    preserveChangedField(merged, start, current, "created_at", changedFields);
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
    if (facts.confirmedLaterContentIds.has(current.id)) {
      if (!facts.deletedLibraryIds.has(current.library_id)) mergedById.set(current.id, current);
      continue;
    }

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
      start ?
        mergeTransferredContent(start, current, native, movedIdSet.has(current.id), facts.changedFields.get(current.id))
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
