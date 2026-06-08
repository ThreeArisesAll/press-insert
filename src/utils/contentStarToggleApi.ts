/**
 * Toggle the starred state of a content item.
 * Reads the current state first, then writes the inverse.
 */

import type { Content, ContentId } from "../types";
import { getContent } from "../api/contents";
import { invoke } from "@tauri-apps/api/core";

async function getRequiredContent(id: ContentId): Promise<Content> {
  const content = await getContent(id);
  if (!content) {
    throw new Error(`Content ${id} not found`);
  }
  return content;
}

export async function toggleContentStar(id: ContentId): Promise<Content> {
  const content = await getRequiredContent(id);
  return invoke<Content>("update_content_starred", { input: { id, is_starred: !content.is_starred } });
}
