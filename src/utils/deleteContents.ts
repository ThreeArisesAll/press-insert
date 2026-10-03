import { deleteContent } from "../api";
import { useContentDataStore } from "../store/useContentDataStore";
import { removeDeletedContentSelection } from "../store/stateActions";
import type { ContentId } from "../types";

export async function deleteContents(contentIds: ContentId[]): Promise<void> {
  for (const contentId of contentIds) {
    await deleteContent(contentId);
    useContentDataStore.getState().deleteContent(contentId);
    removeDeletedContentSelection([contentId]);
  }
}
