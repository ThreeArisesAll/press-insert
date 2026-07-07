import type { Library, LibraryId } from "../types";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";

/**
 * Resolve a valid selected library ID: keep the current selection if it still
 * exists, else fall back to the clipboard library, then the first library.
 */
export function getValidSelectedLibraryId(libraries: Library[], selectedLibraryId: LibraryId | null): LibraryId | null {
  if (libraries.length === 0) return null;
  if (selectedLibraryId !== null && libraries.some((l) => l.id === selectedLibraryId)) return selectedLibraryId;
  return libraries.find((l) => l.library_type === LIBRARY_TYPE_CLIPBOARD)?.id ?? libraries[0].id;
}
