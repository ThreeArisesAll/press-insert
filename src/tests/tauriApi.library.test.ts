import { asContentId, asLibraryId } from "../types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLibraries, getLibrary, createLibrary, updateLibrary, deleteLibrary, reorderLibraries } from "../api";
import { createTestLibrary } from "./helpers/searchTestData";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

describe("tauri API library operations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getLibraries", () => {
    it("returns all libraries", async () => {
      const libraries = [createTestLibrary({ id: asLibraryId(1), name: "Work" }), createTestLibrary({ id: asLibraryId(2), name: "Personal" })];
      mockInvoke.mockResolvedValueOnce(libraries);

      const result = await getLibraries();

      expect(mockInvoke).toHaveBeenCalledWith("get_libraries");
      expect(result).toEqual(libraries);
      expect(result).toHaveLength(2);
    });

    it("throws when get_libraries fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Database connection failed"));

      await expect(getLibraries()).rejects.toThrow("Database connection failed");
    });
  });

  describe("getLibrary", () => {
    it("returns a library by ID", async () => {
      const library = createTestLibrary({ id: asLibraryId(5), name: "Favorites" });
      mockInvoke.mockResolvedValueOnce(library);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await getLibrary(5);

      expect(mockInvoke).toHaveBeenCalledWith("get_library", { id: asContentId(5) });
      expect(result).toEqual(library);
    });

    it("returns null when library is not found", async () => {
      mockInvoke.mockResolvedValueOnce(null);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await getLibrary(999);

      expect(result).toBeNull();
    });

    it("throws when get_library fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Invalid ID"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(getLibrary(-1)).rejects.toThrow("Invalid ID");
    });
  });

  describe("createLibrary", () => {
    it("creates a custom library", async () => {
      const library = createTestLibrary({ id: asLibraryId(10), name: "New Lib", library_type: "custom" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await createLibrary("New Lib", "custom");

      expect(mockInvoke).toHaveBeenCalledWith("create_library", { input: { name: "New Lib", library_type: "custom" } });
      expect(result.library_type).toBe("custom");
    });

    it("creates a clipboard library", async () => {
      const library = createTestLibrary({ id: asLibraryId(11), name: "Clipboard", library_type: "clipboard" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await createLibrary("Clipboard", "clipboard");

      expect(mockInvoke).toHaveBeenCalledWith("create_library", {
        input: { name: "Clipboard", library_type: "clipboard" },
      });
      expect(result.library_type).toBe("clipboard");
    });

    it("throws when creation fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Duplicate name"));

      await expect(createLibrary("Existing", "custom")).rejects.toThrow("Duplicate name");
    });
  });

  describe("updateLibrary", () => {
    it("updates library name", async () => {
      const updated = createTestLibrary({ id: asLibraryId(1), name: "Renamed" });
      mockInvoke.mockResolvedValueOnce(updated);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      const result = await updateLibrary(1, "Renamed");

      expect(mockInvoke).toHaveBeenCalledWith("update_library", { input: { id: asContentId(1), name: "Renamed" } });
      expect(result.name).toBe("Renamed");
    });

    it("throws when update fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(updateLibrary(999, "Nope")).rejects.toThrow("Library not found");
    });
  });

  describe("deleteLibrary", () => {
    it("deletes a library", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await deleteLibrary(asLibraryId(3));

      expect(mockInvoke).toHaveBeenCalledWith("delete_library", { id: asContentId(3) });
    });

    it("throws when delete fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not empty"));

      await expect(deleteLibrary(asLibraryId(1))).rejects.toThrow("Library not empty");
    });
  });

  describe("reorderLibraries", () => {
    it("updates positions for all library IDs in order", async () => {
      mockInvoke.mockResolvedValue(undefined);

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await reorderLibraries([10, 20, 30]);

      expect(mockInvoke).toHaveBeenCalledTimes(3);
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "update_library_position", { input: { id: asContentId(10), position: 0 } });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_library_position", { input: { id: asContentId(20), position: 1 } });
      expect(mockInvoke).toHaveBeenNthCalledWith(3, "update_library_position", { input: { id: asContentId(30), position: 2 } });
    });

    it("handles empty ID list without invoking backend", async () => {
      await reorderLibraries([]);

      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("propagates error when one position update fails (all calls already dispatched)", async () => {
      mockInvoke.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Position update failed"));

      // @ts-expect-error strictNullChecks — branded type mismatch in test
      await expect(reorderLibraries([1, 2, 3])).rejects.toThrow("Position update failed");
      // Promise.all dispatches all calls simultaneously, so all 3 fire
      expect(mockInvoke).toHaveBeenCalledTimes(3);
    });
  });
});
