import type { ContentId, LibraryId } from "../types";

export const CONTENT_DRAG_MIME = "application/x-press-insert-content-ids";

export interface ActiveContentDragPayload {
  contentIds: ContentId[];
  sourceLibraryId: LibraryId | null;
}

// Module-level mirror for dragover/drop interoperability across WKWebView,
// WebView2, and test DOM environments where DataTransfer.getData is restricted during dragover.
let activeDragPayload: ActiveContentDragPayload | null = null;

export function beginContentDrag(
  dataTransfer: DataTransfer | null | undefined,
  contentIds: ContentId[],
  sourceLibraryId: LibraryId | null,
): void {
  const uniqueIds = Array.from(new Set(contentIds));
  if (uniqueIds.length === 0) {
    activeDragPayload = null;
    return;
  }

  const payload: ActiveContentDragPayload = { contentIds: uniqueIds, sourceLibraryId };
  activeDragPayload = payload;

  if (dataTransfer) {
    dataTransfer.effectAllowed = "move";
    try {
      dataTransfer.setData(CONTENT_DRAG_MIME, JSON.stringify(payload));
      dataTransfer.setData("text/plain", uniqueIds.join(","));
    } catch {
      // Some environments disallow setting custom MIME types; module fallback handles it.
    }
  }
}

export function readContentDrag(dataTransfer: DataTransfer | null | undefined): ActiveContentDragPayload | null {
  if (activeDragPayload && activeDragPayload.contentIds.length > 0) {
    return activeDragPayload;
  }

  if (!dataTransfer) {
    return null;
  }

  try {
    const raw = dataTransfer.getData(CONTENT_DRAG_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveContentDragPayload>;
    if (!Array.isArray(parsed.contentIds) || parsed.contentIds.length === 0) {
      return null;
    }
    const contentIds = parsed.contentIds.filter((id): id is ContentId => typeof id === "number");
    if (contentIds.length === 0) return null;
    const sourceLibraryId = typeof parsed.sourceLibraryId === "number" ? (parsed.sourceLibraryId as LibraryId) : null;
    return { contentIds, sourceLibraryId };
  } catch {
    return null;
  }
}

export function endContentDrag(): void {
  activeDragPayload = null;
}
