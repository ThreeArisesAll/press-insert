import { comboPerformInsertSequence, copyAndPasteContent, type ComboInsertPart, type CopyPasteResult } from "../api";
import { useContentDataStore } from "../store/useContentDataStore";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getMediaPlaceholder, isMediaContent, MEDIA_PLACEHOLDERS } from "./contentType";
import { joinComboTextParts } from "./comboInsertText";
import {
  EMPTY_TEMPLATE_VALUES,
  type TemplateValues,
  resolveTemplateValuesForContent,
  resolveTemplateValuesForText,
} from "./templateInsert";

export interface ExecuteContentInsertOptions {
  content?: Content | null;
  cancelledResult?: CopyPasteResult | null;
}

export interface OrderedContentInsertPayload {
  text: string;
  templateText: string;
  contentIds: number[];
  parts: ComboInsertPart[];
}

export interface OrderedSelectionMiddleClickResolution {
  shouldInsertOrderedSelection: boolean;
  orderedContents: Content[];
}

/** Flush accumulated text parts into the parts/preview/template arrays, joining with auto-space rules. */
function flushPendingTextParts(
  pendingTextParts: string[],
  parts: ComboInsertPart[],
  previewParts: string[],
  templateTextParts: string[],
  autoAppendSpace: boolean,
): void {
  if (pendingTextParts.length === 0) {
    return;
  }

  const text = joinComboTextParts(pendingTextParts, { autoAppendSpace });
  pendingTextParts.length = 0;

  if (!text) {
    return;
  }

  parts.push({ kind: "text", text });
  previewParts.push(text);
  templateTextParts.push(text);
}

/**
 * Resolve template variables and execute insertion for a single content item.
 */
export async function executeContentInsert(
  contentId: number,
  options: ExecuteContentInsertOptions = {},
): Promise<CopyPasteResult | null> {
  const content =
    options.content ?? useContentDataStore.getState().contents.find((item) => item.id === contentId) ?? null;

  const templateValues = await resolveTemplateValuesForContent(content);
  if (templateValues === null) {
    return options.cancelledResult ?? null;
  }

  return copyAndPasteContent(contentId, templateValues);
}

/**
 * Build the ordered insert payload used by combo insert and Ctrl multi-select.
 */
export function buildOrderedContentInsertPayload(
  contents: Array<Content | null | undefined>,
  options: { autoAppendSpace?: boolean } = {},
): OrderedContentInsertPayload {
  const autoAppendSpace = options.autoAppendSpace ?? useUiPreferencesStore.getState().autoAppendComboSpace;
  const parts: ComboInsertPart[] = [];
  const pendingTextParts: string[] = [];
  const contentIds: number[] = [];
  const previewParts: string[] = [];
  const templateTextParts: string[] = [];

  for (const content of contents) {
    if (!content) {
      continue;
    }

    contentIds.push(content.rapid_id ?? content.id);

    if (isMediaContent(content)) {
      flushPendingTextParts(pendingTextParts, parts, previewParts, templateTextParts, autoAppendSpace);

      if (content.content_type === CONTENT_TYPE.IMAGE) {
        const imagePath = content.image_path?.trim();
        if (imagePath) {
          parts.push({ kind: "image", imagePath });
          previewParts.push(MEDIA_PLACEHOLDERS.IMAGE);
        }
      } else if (content.content_type === CONTENT_TYPE.VIDEO) {
        const videoPath = content.video_path?.trim();
        if (videoPath) {
          parts.push({ kind: "video", videoPath });
          previewParts.push(MEDIA_PLACEHOLDERS.VIDEO);
        }
      } else if (content.content_type === CONTENT_TYPE.AUDIO) {
        const audioPath = content.audio_path?.trim();
        if (audioPath) {
          parts.push({ kind: "audio", audioPath });
          previewParts.push(MEDIA_PLACEHOLDERS.AUDIO);
        }
      }

      continue;
    }

    if (content.text_value) {
      pendingTextParts.push(content.text_value);
    }
  }

  flushPendingTextParts(pendingTextParts, parts, previewParts, templateTextParts, autoAppendSpace);

  return { text: previewParts.join(""), templateText: templateTextParts.join("\n"), contentIds, parts };
}

/**
 * Execute an already-built ordered insert payload.
 */
export async function executeOrderedInsertPayload(
  payload: OrderedContentInsertPayload,
  options: Pick<ExecuteContentInsertOptions, "cancelledResult"> & { templateValues?: TemplateValues } = {},
): Promise<CopyPasteResult | null> {
  if (payload.parts.length === 0) {
    return null;
  }

  const templateValues =
    options.templateValues ??
    (payload.templateText.trim().length > 0 ?
      await resolveTemplateValuesForText(payload.templateText)
    : EMPTY_TEMPLATE_VALUES);

  if (templateValues === null) {
    return options.cancelledResult ?? null;
  }

  return comboPerformInsertSequence(payload.parts, templateValues);
}

/**
 * Execute one or more content items in the provided order.
 * A single content item keeps the dedicated single-item insert path.
 */
export async function executeOrderedContentInsert(
  contents: Array<Content | null | undefined>,
  options: Pick<ExecuteContentInsertOptions, "cancelledResult"> = {},
): Promise<CopyPasteResult | null> {
  const orderedContents = contents.filter((content): content is Content => Boolean(content));
  if (orderedContents.length === 0) {
    return null;
  }

  if (orderedContents.length === 1) {
    return executeContentInsert(orderedContents[0].id, {
      content: orderedContents[0],
      cancelledResult: options.cancelledResult ?? null,
    });
  }

  const payload = buildOrderedContentInsertPayload(orderedContents);
  return executeOrderedInsertPayload(payload, options);
}

/**
 * Resolve the semantic rule for middle-click on a list row:
 * if the clicked row belongs to the current multi-selection, insert every
 * selected item in the current selection order; otherwise fall back to
 * single-item insertion.
 */
export function resolveOrderedSelectionMiddleClickInsert(
  clickedContentId: number,
  orderedSelectedContentIds: number[],
  lookupContentById: (contentId: number) => Content | null | undefined,
): OrderedSelectionMiddleClickResolution {
  const shouldInsertOrderedSelection =
    orderedSelectedContentIds.length > 1 && orderedSelectedContentIds.includes(clickedContentId);

  return {
    shouldInsertOrderedSelection,
    orderedContents:
      shouldInsertOrderedSelection ?
        orderedSelectedContentIds
          .map((selectedId) => lookupContentById(selectedId))
          .filter((content): content is Content => Boolean(content))
      : [],
  };
}

/** Create a combo preview item with a display-friendly preview string for the given content. */
export function createComboPreviewItem(
  id: number,
  content: Content,
): { id: number; content: Content; isImage: boolean; preview: string } {
  return {
    id,
    content,
    isImage: isMediaContent(content),
    preview:
      content.content_type === CONTENT_TYPE.TEXT ? content.text_value || "" : getMediaPlaceholder(content.content_type),
  };
}
