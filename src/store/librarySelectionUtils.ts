/**
 * Library selection utilities
 *
 * Provides functions to safely determine which library should be selected
 * based on the current state of libraries and user selection.
 */

import type { Library, LibraryId } from "../types";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";

/**
 * Get a valid library ID from the given libraries and selection.
 *
 * Selection priority:
 * 1. Current selected ID (if it exists in libraries)
 * 2. Clipboard library (if available)
 * 3. First library in the list
 * 4. null (if no libraries exist)
 *
 * @param libraries - All available libraries
 * @param selectedLibraryId - Currently selected library ID
 * @returns A valid library ID or null if no libraries exist
 */
export function getValidSelectedLibraryId(libraries: Library[], selectedLibraryId: LibraryId | null): LibraryId | null {
  if (libraries.length === 0) return null;

  let clipboardLibraryId: LibraryId | null = null;

  // Single-pass traversal to find both the selected library and clipboard library
  for (const library of libraries) {
    if (selectedLibraryId !== null && library.id === selectedLibraryId) {
      return selectedLibraryId;
    }
    if (library.library_type === LIBRARY_TYPE_CLIPBOARD) {
      clipboardLibraryId = library.id;
    }
  }

  // Fallback: clipboard library, then first library
  return clipboardLibraryId ?? libraries[0].id;
}
