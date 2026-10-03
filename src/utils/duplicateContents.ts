import { createContent, setContentStarred, setContentTags, updateContentsPositions } from "../api";
import { useContentDataStore, useNotificationStore } from "../store";
import { refreshLibraryData } from "../store/useContentDataStore";
import { mergeRefreshedLibrariesContents } from "./libraryContentSync";
import { insertContentWithPositionShift, repositionAfterDuplicate } from "./contentPlacement";
import { errorMessage } from "./errors";
import { playSound } from "./sound";
import type { Content, ContentId, LibraryId } from "../types";

interface DuplicateOptions {
  t: (key: string, params?: Record<string, string | number>) => string;
  onCreatedIds?: (ids: ContentId[]) => void;
  logPrefix: string;
}

export async function duplicateContents(sources: Content[], options: DuplicateOptions): Promise<void> {
  const { t, onCreatedIds, logPrefix } = options;
  if (sources.length === 0) return;

  const copyBySourceId = new Map<ContentId, ContentId>();
  const createdIds: ContentId[] = [];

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
        null,
      );
      const state = useContentDataStore.getState();
      state.setContents(insertContentWithPositionShift(state.contents, created));
      if (source.is_starred) {
        const starred = await setContentStarred(created.id, true);
        useContentDataStore.getState().updateContent(created.id, starred);
      }
      if (source.tags && source.tags.length > 0) {
        try {
          const tagged = await setContentTags(created.id, source.tags);
          useContentDataStore.getState().updateContent(created.id, tagged.content);
        } catch (tagError) {
          console.error(`[${logPrefix}] Failed to copy tags for duplicate:`, tagError);
        }
      }
      copyBySourceId.set(source.id, created.id);
      createdIds.push(created.id);
    }

    const affectedLibraryIds = [...new Set(sources.map((c) => c.library_id))];
    await Promise.all(affectedLibraryIds.map((lid) => refreshLibraryData(lid)));

    const changesByLibrary = new Map<LibraryId, { id: ContentId; position: number }[]>();
    const allRepositioned: Content[] = [];
    for (const libId of affectedLibraryIds) {
      const { updated, changes } = repositionAfterDuplicate(
        useContentDataStore.getState().contents.filter((content) => content.library_id === libId),
        copyBySourceId,
      );
      allRepositioned.push(...updated);
      if (changes.length > 0) changesByLibrary.set(libId, changes);
    }

    const contentDataState = useContentDataStore.getState();
    const preRepositionContents = contentDataState.contents;
    contentDataState.setContents(
      mergeRefreshedLibrariesContents(preRepositionContents, allRepositioned, affectedLibraryIds),
    );

    if (changesByLibrary.size > 0) {
      try {
        await Promise.all(
          [...changesByLibrary.entries()].map(([libId, changes]) => updateContentsPositions(libId, changes)),
        );
      } catch (persistError) {
        console.error(`[${logPrefix}] Failed to persist duplicate positions:`, persistError);
        await Promise.all(affectedLibraryIds.map((lid) => refreshLibraryData(lid)));
      }
    }

    onCreatedIds?.(createdIds);
    playSound("/sounds/success-3.mp3");
  } catch (error) {
    const message = errorMessage(error);
    useNotificationStore.getState().enqueue({ message: t("contentItem.duplicateFailed", { message }), type: "error" });
  }
}
