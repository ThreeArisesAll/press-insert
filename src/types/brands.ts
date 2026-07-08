export type LibraryId = number & { readonly __brand: "LibraryId" };
export type ContentId = number & { readonly __brand: "ContentId" };

export const asLibraryId = (id: number): LibraryId => id as LibraryId;
export const asContentId = (id: number): ContentId => id as ContentId;
