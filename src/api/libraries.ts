/**
 * Library Management API
 */

import { invoke } from "@tauri-apps/api/core";
import type { Library } from "../types";

export async function getLibraries(): Promise<Library[]> {
  return invoke<Library[]>("get_libraries");
}

export async function getLibrary(id: number): Promise<Library | null> {
  return invoke<Library | null>("get_library", { id });
}

export async function createLibrary(name: string, libraryType: "clipboard" | "custom"): Promise<Library> {
  return invoke<Library>("create_library", { input: { name, library_type: libraryType } });
}

export async function updateLibrary(id: number, name: string): Promise<Library> {
  return invoke<Library>("update_library", { input: { id, name } });
}

export async function deleteLibrary(id: number): Promise<void> {
  return invoke<void>("delete_library", { id });
}

export async function reorderLibraries(libraryIds: number[]): Promise<void> {
  await Promise.all(
    libraryIds.map((id, index) => invoke<void>("update_library_position", { input: { id, position: index } })),
  );
}
