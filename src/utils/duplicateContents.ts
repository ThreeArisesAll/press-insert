/**
 * Shared content duplication logic for ContentList and SearchResultsList.
 *
 * Creates copies of the given source contents, preserving star status, tags,
 * and all editable fields (except rapid_alias). Each copy is repositioned
 * immediately after its source, mirroring the swap position-rebuild pattern.
 */
import { createContent, getContents, setContentStarred, setContentTags, updateContentsPositions } from "../api";
import { useContentDataStore, useNotificationStore } from "../store";
import { mergeRefreshedLibrariesContents } from "./libraryContentSync";
import { repositionAfterDuplicate } from "./contentPlacement";
import { playSound } from "./sound";
import type { Content, ContentId, LibraryId } from "../types";

interface DuplicateOptions {
  /** i18n translate function, for error messages */
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Called with the last created copy's ID on success */
  onLastCreatedId?: (id: ContentId) => void;
  /** Log prefix for console.error (e.g. "ContentList") */
  logPrefix: string;
}

export async function duplicateContents(sources: Content[], options: DuplicateOptions): Promise<void> {
  const { t, onLastCreatedId, logPrefix } = options;
  if (sources.length === 0) return;

  const copyBySourceId = new Map<ContentId, ContentId>();
  let lastCreatedId: ContentId | null = null;

  try {
    for (const source of sources) {
      const created = await createContent(
        source.library_id,
        source.content_type,
        source.text_value,
        source.file_path ?? null,
        source.note_text ?? null,
        source.url_value ?? null,
        source.thumbnail_path ?? null,
        null, // ponytail: rapid_alias intentionally not copied per requirement
      );
      if (source.is_starred) {
        await setContentStarred(created.id, true);
      }
      if (source.tags && source.tags.length > 0) {
        try {
          await setContentTags(created.id, source.tags);
        } catch (tagError) {
          console.error(`[${logPrefix}] Failed to copy tags for duplicate:`, tagError);
        }
      }
      copyBySourceId.set(source.id, created.id);
      lastCreatedId = created.id;
    }

    // Reposition copies next to their sources (mirrors swap rebuild)
    const affectedLibraryIds = [...new Set(sources.map((c) => c.library_id))];
    const refreshed = await Promise.all(affectedLibraryIds.map((lid) => getContents(lid)));
    const refreshedFlat = refreshed.flat();

    const changesByLibrary = new Map<LibraryId, { id: ContentId; position: number }[]>();
    const repositioned = new Map<LibraryId, Content[]>();
    for (const libId of affectedLibraryIds) {
      const libContents = refreshedFlat.filter((c) => c.library_id === libId);
      const { updated, changes } = repositionAfterDuplicate(libContents, copyBySourceId);
      repositioned.set(libId, updated);
      if (changes.length > 0) changesByLibrary.set(libId, changes);
    }

    const contentDataState = useContentDataStore.getState();
    const preRepositionContents = contentDataState.contents;
    contentDataState.setContents(
      mergeRefreshedLibrariesContents(preRepositionContents, [...repositioned.values()].flat()),
    );

    if (changesByLibrary.size > 0) {
      try {
        await Promise.all(
          [...changesByLibrary.entries()].map(([libId, changes]) => updateContentsPositions(libId, changes)),
        );
      } catch (persistError) {
        console.error(`[${logPrefix}] Failed to persist duplicate positions:`, persistError);
        const reFetched = await Promise.all(affectedLibraryIds.map((lid) => getContents(lid)));
        contentDataState.setContents(mergeRefreshedLibrariesContents(preRepositionContents, reFetched.flat()));
      }
    }

    if (lastCreatedId !== null) {
      onLastCreatedId?.(lastCreatedId);
    }
    playSound("/sounds/success-3.mp3");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    useNotificationStore.getState().enqueue({ message: t("contentItem.duplicateFailed", { message }), type: "error" });
  }
}
