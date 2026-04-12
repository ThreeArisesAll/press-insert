import { copyAndPasteContent, type CopyPasteResult } from '../api/tauri';
import { useAppStore } from '../store/useAppStore';
import type { Content } from '../types';
import { resolveTemplateValuesForContent } from './templateInsert';

export interface ExecuteContentInsertOptions {
  content?: Content | null;
  cancelledResult?: CopyPasteResult | null;
}

/**
 * Resolve template variables and execute insertion for a single content item.
 */
export async function executeContentInsert(
  contentId: number,
  options: ExecuteContentInsertOptions = {}
): Promise<CopyPasteResult | null> {
  const content =
    options.content ??
    useAppStore
      .getState()
      .contents
      .find((item) => item.id === contentId) ??
    null;

  const templateValues = await resolveTemplateValuesForContent(content);
  if (templateValues === null) {
    return options.cancelledResult ?? null;
  }

  return copyAndPasteContent(contentId, templateValues);
}
