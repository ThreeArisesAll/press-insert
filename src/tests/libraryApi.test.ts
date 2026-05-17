import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryApi } from "../api/library";
import type { Library } from "../types";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

function createLibrary(overrides: Partial<Library> = {}): Library {
  return {
    id: 1,
    name: "Test Library",
    library_type: "custom",
    position: 0,
    created_at: 1000,
    updated_at: 1000,
    ...overrides,
  };
}

describe("libraryApi", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==========================================================================
  // getAll
  // ==========================================================================
  describe("getAll", () => {
    it("returns all libraries", async () => {
      const libraries = [
        createLibrary({ id: 1, name: "Work" }),
        createLibrary({ id: 2, name: "Personal" }),
      ];
      mockInvoke.mockResolvedValueOnce(libraries);

      const result = await libraryApi.getAll();

      expect(result).toEqual(libraries);
      expect(mockInvoke).toHaveBeenCalledWith("get_libraries");
    });

    it("returns empty array when no libraries exist", async () => {
      mockInvoke.mockResolvedValueOnce([]);

      const result = await libraryApi.getAll();

      expect(result).toEqual([]);
      expect(mockInvoke).toHaveBeenCalledWith("get_libraries");
    });

    it("propagates backend errors", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("db connection failed"));

      await expect(libraryApi.getAll()).rejects.toThrow("db connection failed");
    });
  });

  // ==========================================================================
  // getById
  // ==========================================================================
  describe("getById", () => {
    it("returns a library by id", async () => {
      const library = createLibrary({ id: 42, name: "Found" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.getById(42);

      expect(result).toEqual(library);
      expect(mockInvoke).toHaveBeenCalledWith("get_library", { id: 42 });
    });

    it("propagates 'not found' error for non-existent id", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      await expect(libraryApi.getById(9999)).rejects.toThrow("Library not found");
    });

    it("handles id = 0 as a valid request", async () => {
      const library = createLibrary({ id: 0, name: "Root" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.getById(0);

      expect(result).toEqual(library);
      expect(mockInvoke).toHaveBeenCalledWith("get_library", { id: 0 });
    });

    it("handles negative id", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("invalid id"));

      await expect(libraryApi.getById(-1)).rejects.toThrow("invalid id");
    });
  });

  // ==========================================================================
  // create
  // ==========================================================================
  describe("create", () => {
    it("creates a library with default type 'custom'", async () => {
      const library = createLibrary({ id: 10, name: "New Lib", library_type: "custom" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.create({ name: "New Lib" });

      expect(result).toEqual(library);
      expect(mockInvoke).toHaveBeenCalledWith("create_library", {
        input: { name: "New Lib", library_type: "custom" },
      });
    });

    it("creates a library with explicit clipboard type", async () => {
      const library = createLibrary({
        id: 11,
        name: "Clipboard History",
        library_type: "clipboard",
      });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.create({
        name: "Clipboard History",
        library_type: "clipboard",
      });

      expect(result).toEqual(library);
      expect(mockInvoke).toHaveBeenCalledWith("create_library", {
        input: { name: "Clipboard History", library_type: "clipboard" },
      });
    });

    it("creates a library with explicit custom type", async () => {
      const library = createLibrary({ id: 12, name: "Custom", library_type: "custom" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.create({ name: "Custom", library_type: "custom" });

      expect(result).toEqual(library);
      expect(mockInvoke).toHaveBeenCalledWith("create_library", {
        input: { name: "Custom", library_type: "custom" },
      });
    });

    it("handles empty name string", async () => {
      const library = createLibrary({ id: 13, name: "" });
      mockInvoke.mockResolvedValueOnce(library);

      const result = await libraryApi.create({ name: "" });

      expect(result).toEqual(library);
    });

    it("propagates backend errors (e.g., duplicate name)", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library name already exists"));

      await expect(libraryApi.create({ name: "Duplicate" })).rejects.toThrow(
        "Library name already exists",
      );
    });
  });

  // ==========================================================================
  // update — the most complex function, with sequential dependent logic
  // ==========================================================================
  describe("update", () => {
    it("updates name only (no position change)", async () => {
      const original = createLibrary({ id: 5, name: "Old Name", position: 3 });
      const updated = createLibrary({ id: 5, name: "New Name", position: 3 });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library (initial fetch)
        .mockResolvedValueOnce(updated); // update_library (name)

      const result = await libraryApi.update({ id: 5, name: "New Name" });

      expect(result).toEqual(updated);
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_library", { id: 5 });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_library", {
        input: { id: 5, name: "New Name" },
      });
      // Should NOT call update_library_position
      expect(mockInvoke).not.toHaveBeenCalledWith("update_library_position", expect.anything());
    });

    it("updates position only (no name change)", async () => {
      const original = createLibrary({ id: 5, name: "Fixed Name", position: 0 });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library (initial fetch)
        .mockResolvedValueOnce(undefined) // update_library_position
        .mockResolvedValueOnce({ ...original, position: 5 }); // get_library (re-fetch)

      const result = await libraryApi.update({ id: 5, position: 5 });

      expect(result).toEqual({ ...original, position: 5 });
      expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_library", { id: 5 });
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_library_position", {
        input: { id: 5, position: 5 },
      });
      expect(mockInvoke).toHaveBeenNthCalledWith(3, "get_library", { id: 5 });
    });

    it("updates both name and position together", async () => {
      const original = createLibrary({ id: 5, name: "Old", position: 0 });
      const nameUpdated = createLibrary({ id: 5, name: "New", position: 0 });
      const finallyUpdated = createLibrary({ id: 5, name: "New", position: 10 });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library (initial)
        .mockResolvedValueOnce(nameUpdated) // update_library (name)
        .mockResolvedValueOnce(undefined) // update_library_position
        .mockResolvedValueOnce(finallyUpdated); // get_library (re-fetch)

      const result = await libraryApi.update({ id: 5, name: "New", position: 10 });

      expect(result).toEqual(finallyUpdated);
      // Name update
      expect(mockInvoke).toHaveBeenNthCalledWith(2, "update_library", {
        input: { id: 5, name: "New" },
      });
      // Position update
      expect(mockInvoke).toHaveBeenNthCalledWith(3, "update_library_position", {
        input: { id: 5, position: 10 },
      });
      // Final re-fetch
      expect(mockInvoke).toHaveBeenNthCalledWith(4, "get_library", { id: 5 });
    });

    it("returns the initial library when neither name nor position is provided", async () => {
      const original = createLibrary({ id: 5, name: "No Change" });
      mockInvoke.mockResolvedValueOnce(original);

      const result = await libraryApi.update({ id: 5 });

      expect(result).toEqual(original);
      // Only get_library is called, nothing else
      expect(mockInvoke).toHaveBeenCalledTimes(1);
      expect(mockInvoke).toHaveBeenCalledWith("get_library", { id: 5 });
    });

    it("handles name = '' as a valid name update to empty", async () => {
      const original = createLibrary({ id: 5, name: "Before" });
      const updated = createLibrary({ id: 5, name: "" });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library
        .mockResolvedValueOnce(updated); // update_library

      const result = await libraryApi.update({ id: 5, name: "" });

      expect(result.name).toBe("");
      expect(mockInvoke).toHaveBeenCalledWith("update_library", {
        input: { id: 5, name: "" },
      });
    });

    it("updates position to 0 (first position)", async () => {
      const original = createLibrary({ id: 5, name: "Lib", position: 3 });

      mockInvoke
        .mockResolvedValueOnce(original)
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ ...original, position: 0 });

      const result = await libraryApi.update({ id: 5, position: 0 });

      expect(result.position).toBe(0);
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 5, position: 0 },
      });
    });

    it("propagates error when name update fails (previous get_library succeeded)", async () => {
      const original = createLibrary({ id: 5, name: "Old" });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library succeeds
        .mockRejectedValueOnce(new Error("Name is too long")); // update_library fails

      await expect(libraryApi.update({ id: 5, name: "A".repeat(300) })).rejects.toThrow(
        "Name is too long",
      );
    });

    it("propagates error when position update fails (name update succeeded)", async () => {
      const original = createLibrary({ id: 5, name: "Old", position: 0 });
      const nameUpdated = createLibrary({ id: 5, name: "New", position: 0 });

      mockInvoke
        .mockResolvedValueOnce(original) // get_library succeeds
        .mockResolvedValueOnce(nameUpdated) // update_library succeeds
        .mockRejectedValueOnce(new Error("Position out of range")); // update_library_position fails

      await expect(libraryApi.update({ id: 5, name: "New", position: 9999 })).rejects.toThrow(
        "Position out of range",
      );
    });

    it("propagates error when initial get_library fails", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      await expect(libraryApi.update({ id: 999 })).rejects.toThrow("Library not found");
    });
  });

  // ==========================================================================
  // delete
  // ==========================================================================
  describe("delete", () => {
    it("deletes a library by id", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await libraryApi.delete(1);

      expect(mockInvoke).toHaveBeenCalledWith("delete_library", { id: 1 });
    });

    it("propagates error when deleting non-existent library", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("Library not found"));

      await expect(libraryApi.delete(9999)).rejects.toThrow("Library not found");
    });

    it("propagates error when id is invalid", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("invalid id"));

      await expect(libraryApi.delete(-1)).rejects.toThrow("invalid id");
    });
  });

  // ==========================================================================
  // reorder
  // ==========================================================================
  describe("reorder", () => {
    const libraries = [
      createLibrary({ id: 1, name: "A", position: 0 }),
      createLibrary({ id: 2, name: "B", position: 1 }),
      createLibrary({ id: 3, name: "C", position: 2 }),
    ];

    it("updates positions and returns reordered libraries", async () => {
      // update_library_position resolves for each library, then get_libraries returns
      mockInvoke
        .mockResolvedValueOnce(undefined) // lib 1 → pos 2
        .mockResolvedValueOnce(undefined) // lib 2 → pos 1
        .mockResolvedValueOnce(undefined) // lib 3 → pos 0
        .mockResolvedValueOnce(libraries); // get_libraries

      const result = await libraryApi.reorder([3, 2, 1]);

      expect(result).toEqual(libraries);
      // Called in parallel — order within Promise.all is deterministic by Array.map
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 3, position: 0 },
      });
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 2, position: 1 },
      });
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 1, position: 2 },
      });
      expect(mockInvoke).toHaveBeenLastCalledWith("get_libraries");
    });

    it("handles single-element array", async () => {
      mockInvoke
        .mockResolvedValueOnce(undefined) // position update
        .mockResolvedValueOnce([createLibrary({ id: 1 })]); // get_libraries

      const result = await libraryApi.reorder([1]);

      expect(result).toHaveLength(1);
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 1, position: 0 },
      });
    });

    it("handles empty array — no position updates, returns all libraries", async () => {
      mockInvoke.mockResolvedValueOnce([]);

      const result = await libraryApi.reorder([]);

      expect(result).toEqual([]);
      // Promise.all on empty array resolves immediately, then get_libraries is called
      expect(mockInvoke).toHaveBeenCalledWith("get_libraries");
    });

    it("handles duplicate IDs in the array", async () => {
      mockInvoke
        .mockResolvedValueOnce(undefined) // lib 1 → pos 0
        .mockResolvedValueOnce(undefined) // lib 1 again → pos 1
        .mockResolvedValueOnce(libraries); // get_libraries

      const result = await libraryApi.reorder([1, 1]);

      expect(result).toEqual(libraries);
      // Both entries are processed — backend receives duplicate positions
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 1, position: 0 },
      });
      expect(mockInvoke).toHaveBeenCalledWith("update_library_position", {
        input: { id: 1, position: 1 },
      });
    });

    it("propagates error when one position update fails", async () => {
      mockInvoke
        .mockResolvedValueOnce(undefined) // lib 1
        .mockRejectedValueOnce(new Error("Position conflict")); // lib 2 fails

      await expect(libraryApi.reorder([1, 2, 3])).rejects.toThrow("Position conflict");
    });

    it("propagates error when final get_libraries fails", async () => {
      mockInvoke
        .mockResolvedValueOnce(undefined) // all positions succeed
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("Failed to fetch libraries")); // get_libraries fails

      await expect(libraryApi.reorder([1, 2, 3])).rejects.toThrow("Failed to fetch libraries");
    });
  });
});
