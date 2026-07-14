import { multiTokenPerformInsertSequence, type MultiTokenInsertPart, type CopyPasteResult } from "../api";
import { useUiPreferencesStore } from "../store/useUiPreferencesStore";
import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContentPlaceholder, isFileContent } from "./contentType";
import { joinMultiTokenTextParts } from "./multiTokenInsertText";
import { EMPTY_TEMPLATE_VALUES, type TemplateValues, resolveTemplateValuesForText } from "./templateInsert";

export interface OrderedContentInsertPayload {
  text: string;
  templateText: string;
  parts: MultiTokenInsertPart[];
}

export interface OrderedSelectionMiddleClickResolution {
  shouldInsertOrderedSelection: boolean;
  orderedContents: Content[];
}

function flushPendingTextParts(
  pendingTextParts: string[],
  parts: MultiTokenInsertPart[],
  previewParts: string[],
  templateTextParts: string[],
  autoAppendSpace: boolean,
): void {
  if (pendingTextParts.length === 0) {
    return;
  }

  const text = joinMultiTokenTextParts(pendingTextParts, autoAppendSpace);
  pendingTextParts.length = 0;

  if (!text) {
    return;
  }

  parts.push({ kind: "text", text });
  previewParts.push(text);
  templateTextParts.push(text);
}

export function buildOrderedContentInsertPayload(
  contents: Array<Content | null | undefined>,
  autoAppendSpace?: boolean,
): OrderedContentInsertPayload {
  const autoAppendSpaceValue = autoAppendSpace ?? useUiPreferencesStore.getState().autoAppendMultiTokenSpace;
  const parts: MultiTokenInsertPart[] = [];
  const pendingTextParts: string[] = [];
  const previewParts: string[] = [];
  const templateTextParts: string[] = [];

  for (const content of contents) {
    if (!content) {
      continue;
    }

    if (isFileContent(content)) {
      flushPendingTextParts(pendingTextParts, parts, previewParts, templateTextParts, autoAppendSpaceValue);

      const filePath = content.file_path?.trim();
      if (filePath) {
        parts.push({ kind: "file", filePath });
        previewParts.push(getContentPlaceholder(CONTENT_TYPE.FILE));
      }

      continue;
    }

    const textLikeValue = content.content_type === CONTENT_TYPE.URL ? content.url_value : content.text_value;
    if (textLikeValue) {
      pendingTextParts.push(textLikeValue);
    }
  }

  flushPendingTextParts(pendingTextParts, parts, previewParts, templateTextParts, autoAppendSpaceValue);

  return { text: previewParts.join(""), templateText: templateTextParts.join("\n"), parts };
}

export async function executeOrderedInsertPayload(
  payload: OrderedContentInsertPayload,
  templateValuesOverride?: TemplateValues,
): Promise<CopyPasteResult | null> {
  if (payload.parts.length === 0) {
    return null;
  }

  const templateValues =
    templateValuesOverride ??
    (payload.templateText.trim().length > 0 ?
      await resolveTemplateValuesForText(payload.templateText)
    : EMPTY_TEMPLATE_VALUES);

  if (templateValues === null) {
    return null;
  }

  return multiTokenPerformInsertSequence(payload.parts, templateValues);
}

export async function executeOrderedContentInsert(
  contents: Array<Content | null | undefined>,
): Promise<CopyPasteResult | null> {
  const orderedContents = contents.filter((content): content is Content => Boolean(content));
  if (orderedContents.length === 0) {
    return null;
  }

  const payload = buildOrderedContentInsertPayload(orderedContents);
  return executeOrderedInsertPayload(payload);
}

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
