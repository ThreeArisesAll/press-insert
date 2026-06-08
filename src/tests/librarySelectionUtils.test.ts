import { asContentId, asLibraryId } from "../types";
import { describe, it, expect } from "vitest";
import { getValidSelectedLibraryId } from "../store/librarySelectionUtils";
import { LIBRARY_TYPE_CLIPBOARD } from "../constants/library";
import { createLibrary } from "./helpers/contentFactory";

describe("librarySelectionUtils", () => {
  describe("getValidSelectedLibraryId", () => {
    it("should return null when no libraries exist", () => {
      const result = getValidSelectedLibraryId([], null);
      expect(result).toBeNull();
    });

    it("should return the selected library ID if it exists", () => {
      const libraries = [createLibrary({ id: asLibraryId(1) }), createLibrary({ id: asLibraryId(2) }), createLibrary({ id: asLibraryId(3) })];
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = getValidSelectedLibraryId(libraries, 2);
      expect(result).toBe(2);
    });

    it("should fall back to clipboard library if selected ID doesn't exist", () => {
      const libraries = [
        createLibrary({ id: asLibraryId(1) }),
        createLibrary({ id: asLibraryId(2), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(3) }),
      ];
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = getValidSelectedLibraryId(libraries, 999);
      expect(result).toBe(2);
    });

    it("should fall back to clipboard library when selected ID is null", () => {
      const libraries = [
        createLibrary({ id: asLibraryId(1) }),
        createLibrary({ id: asLibraryId(2), library_type: LIBRARY_TYPE_CLIPBOARD }),
        createLibrary({ id: asLibraryId(3) }),
      ];
      const result = getValidSelectedLibraryId(libraries, null);
      expect(result).toBe(2);
    });

    it("should return first library when neither selected ID or clipboard library exist", () => {
      const libraries = [createLibrary({ id: asLibraryId(1) }), createLibrary({ id: asLibraryId(2) }), createLibrary({ id: asLibraryId(3) })];
      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = getValidSelectedLibraryId(libraries, 999);
      expect(result).toBe(1);
    });

    it("should return first library when selected ID is null and no clipboard library exists", () => {
      const libraries = [createLibrary({ id: asLibraryId(1) }), createLibrary({ id: asLibraryId(2) }), createLibrary({ id: asLibraryId(3) })];
      const result = getValidSelectedLibraryId(libraries, null);
      expect(result).toBe(1);
    });

    it("should correctly handle single library case", () => {
      const libraries = [createLibrary({ id: asLibraryId(42) })];
      const result = getValidSelectedLibraryId(libraries, null);
      expect(result).toBe(42);
    });

    it("should correctly handle single clipboard library case", () => {
      const libraries = [createLibrary({ id: asLibraryId(42), library_type: LIBRARY_TYPE_CLIPBOARD })];
      const result = getValidSelectedLibraryId(libraries, null);
      expect(result).toBe(42);
    });
  });
});
