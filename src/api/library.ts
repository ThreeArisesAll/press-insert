import { invoke } from "@tauri-apps/api/core";
import { Library } from "../types";

// ============================================================================
// Types
// ============================================================================

export interface CreateLibraryParams {
  name: string;
  library_type?: "clipboard" | "custom";
}

export interface UpdateLibraryParams {
  id: number;
  name?: string;
  position?: number;
}

// ============================================================================
// API
// ============================================================================

export const libraryApi = {
  async getAll(): Promise<Library[]> {
    return invoke<Library[]>("get_libraries");
  },

  async getById(id: number): Promise<Library> {
    return invoke<Library>("get_library", { id });
  },

  async create(params: CreateLibraryParams): Promise<Library> {
    return invoke<Library>("create_library", {
      input: {
        name: params.name,
        library_type: params.library_type ?? "custom",
      },
    });
  },

  async update(params: UpdateLibraryParams): Promise<Library> {
    let latest = await invoke<Library>("get_library", { id: params.id });

    if (params.name !== undefined) {
      latest = await invoke<Library>("update_library", {
        input: {
          id: params.id,
          name: params.name,
        },
      });
    }

    if (params.position !== undefined) {
      await invoke<void>("update_library_position", {
        input: {
          id: params.id,
          position: params.position,
        },
      });
      latest = await invoke<Library>("get_library", { id: params.id });
    }

    return latest;
  },

  async delete(id: number): Promise<void> {
    await invoke<void>("delete_library", { id });
  },

  async reorder(libraryIds: number[]): Promise<Library[]> {
    await Promise.all(
      libraryIds.map((id, index) =>
        invoke<void>("update_library_position", {
          input: {
            id,
            position: index,
          },
        }),
      ),
    );

    return invoke<Library[]>("get_libraries");
  },
};
