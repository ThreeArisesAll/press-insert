/**
 * Content Management API
 */

import { invoke } from "./_invoke";
import type { Content, SetContentTagsResult, ContentId, LibraryId } from "../types";
import type { ContentPositionUpdateItem } from "./types";

export async function getContents(libraryId: LibraryId): Promise<Content[]> {
  return invoke<Content[]>("get_contents", { libraryId });
}

export async function getContentsBulk(libraryIds: LibraryId[]): Promise<Content[]> {
  if (libraryIds.length === 0) {
    return [];
  }
  return invoke<Content[]>("get_contents_bulk", { input: { library_ids: libraryIds } });
}

export async function createContent(
  libraryId: LibraryId,
  contentType: Content["content_type"],
  textValue: string | null,
  filePath: string | null,
  noteText: string | null = null,
  urlValue: string | null = null,
  thumbnailPath: string | null = null,
  rapidAlias: string | null = null,
): Promise<Content> {
  return invoke<Content>("create_content", {
    input: {
      library_id: libraryId,
      content_type: contentType,
      text_value: textValue,
      file_path: filePath,
      note_text: noteText,
      url_value: urlValue,
      thumbnail_path: thumbnailPath,
      rapid_alias: rapidAlias,
    },
  });
}

export interface EditContentInput extends Required<UpdateContentInput> {
  tags: string[];
  rapid_alias: string | null;
}

export async function editContent(input: EditContentInput): Promise<SetContentTagsResult> {
  return invoke<SetContentTagsResult>("edit_content", { input });
}

export async function setContentTags(id: ContentId, tags: string[]): Promise<SetContentTagsResult> {
  return invoke<SetContentTagsResult>("set_content_tags", { input: { id, tags } });
}

export async function deleteContent(id: ContentId): Promise<void> {
  return invoke<void>("delete_content", { id });
}

export async function clearLibraryContents(libraryId: LibraryId): Promise<void> {
  return invoke<void>("clear_library_contents", { libraryId });
}

export interface LibraryContentsSnapshot {
  library_id: LibraryId;
  contents: Content[];
}

export interface TransferContentsResult {
  moved_content_ids: ContentId[];
  affected_libraries: LibraryContentsSnapshot[];
  content_id_watermark: number;
}

export async function transferContentsToLibrary(
  contentIds: ContentId[],
  newLibraryId: LibraryId,
): Promise<TransferContentsResult> {
  return invoke<TransferContentsResult>("transfer_contents_to_library", {
    input: { content_ids: contentIds, new_library_id: newLibraryId },
  });
}

export async function updateContentsPositions(
  libraryId: LibraryId,
  positions: ContentPositionUpdateItem[],
): Promise<void> {
  return invoke<void>("update_contents_positions", { input: { library_id: libraryId, positions } });
}

export async function setContentStarred(id: ContentId, isStarred: boolean): Promise<Content> {
  return invoke<Content>("update_content_starred", { input: { id, is_starred: isStarred } });
}

export async function savePageThumbnailFromPath(filePath: string): Promise<string> {
  return invoke<string>("save_page_thumbnail_from_path", { input: { file_path: filePath } });
}

export async function updateContentThumbnail(id: ContentId, thumbnailPath: string | null): Promise<Content> {
  return invoke<Content>("update_content_thumbnail", { input: { id, thumbnail_path: thumbnailPath } });
}

export interface FindLostFilesResult {
  lost_count: number;
  found_count: number;
  scanned_directories: string[];
}

// ponytail: scan_directories null = use platform defaults (Downloads/Desktop/Documents/Pictures)
export async function findLostFiles(scanDirectories: string[] | null): Promise<FindLostFilesResult> {
  return invoke<FindLostFilesResult>("find_lost_files", { input: { scan_directories: scanDirectories } });
}

// ── Content mutation wrappers (absorbed from scattered direct invokes) ──

/** Mirrors Rust `UpdateContentInput` (`database/models.rs`). All fields except `id` optional. */
export interface UpdateContentInput {
  id: ContentId;
  text_value?: string | null;
  file_path?: string | null;
  note_text?: string | null;
  url_value?: string | null;
  thumbnail_path?: string | null;
}

export async function updateContent(input: UpdateContentInput): Promise<Content> {
  return invoke<Content>("update_content", { input });
}

export async function updateContentRapidId(id: ContentId, rapidId: number): Promise<Content> {
  return invoke<Content>("update_content_rapid_id", { input: { id, rapid_id: rapidId } });
}

/** Persist a file path into app storage and return the stored path. */
export async function saveContentFilePath(filePath: string): Promise<string> {
  return invoke<string>("save_content_file_path", { input: { file_path: filePath } });
}

export async function checkFileExists(filePath: string): Promise<boolean> {
  return invoke<boolean>("check_file_exists", { input: { file_path: filePath } });
}

export interface FileInfo {
  size: number;
}

export async function getFileInfo(filePath: string): Promise<FileInfo> {
  return invoke<FileInfo>("get_file_info", { input: { file_path: filePath } });
}

export async function readContentFileDataUrl(filePath: string): Promise<string> {
  return invoke<string>("read_content_file_data_url", { input: { file_path: filePath } });
}

/** Capture a URL page thumbnail and return the saved thumbnail path. */
export async function captureAndSaveUrlThumbnail(url: string): Promise<string> {
  return invoke<string>("capture_and_save_url_thumbnail", { input: { url } });
}
