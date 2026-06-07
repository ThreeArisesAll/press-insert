// Shared fixtures for search-order tests. Keep defaults stable so individual
// tests only need to override the fields that participate in a sort decision.
export { createContent as createTestContent, createLibrary as createTestLibrary } from "./contentFactory";

// These helpers mirror the runtime maps passed into search sorting so tests can
// focus on the tie-breaker under review instead of repeating map setup.
import type { Library } from "../../types";

export function createLibraryNamesById(libraries: Array<Pick<Library, "id" | "name">>): Map<number, string> {
  return new Map(libraries.map((library) => [library.id, library.name]));
}

export function createLibraryOrderById(libraries: Array<Pick<Library, "id" | "position">>): Map<number, number> {
  return new Map(libraries.map((library) => [library.id, library.position]));
}
