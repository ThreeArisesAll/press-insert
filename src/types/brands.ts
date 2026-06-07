/**
 * Brand types for domain-specific IDs.
 *
 * These opaque types prevent mixing up LibraryId and ContentId at compile time
 * while remaining transparent at runtime (they are still numbers).
 */

export type LibraryId = number & { readonly __brand: "LibraryId" };
export type ContentId = number & { readonly __brand: "ContentId" };

export const asLibraryId = (id: number): LibraryId => id as LibraryId;
export const asContentId = (id: number): ContentId => id as ContentId;
