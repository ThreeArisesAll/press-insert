import { multiTokenPerformInsertSequence, type MultiTokenInsertPart, type CopyPasteResult } from "../api";
import { getEffectiveMultiTokenSeparator, getEffectiveMultiTokenSentenceEnd } from "../store/useUiPreferencesStore";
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
  separator: string,
  sentenceEnd = "",
): void {
  if (pendingTextParts.length === 0) {
    return;
  }

  const text = joinMultiTokenTextParts(pendingTextParts, separator, sentenceEnd);
  pendingTextParts.length = 0;

  parts.push({ kind: "text", text });
  previewParts.push(text);
  templateTextParts.push(text);
}

export function buildOrderedContentInsertPayload(
  contents: Array<Content | null | undefined>,
  separator?: string,
  sentenceEnd?: string,
): OrderedContentInsertPayload {
  const effectiveSeparator = separator ?? getEffectiveMultiTokenSeparator();
  const effectiveSentenceEnd = sentenceEnd ?? getEffectiveMultiTokenSentenceEnd();
  const parts: MultiTokenInsertPart[] = [];
  const pendingTextParts: string[] = [];
  const previewParts: string[] = [];
  const templateTextParts: string[] = [];

  // ponytail: the sentence-end suffix belongs to the LAST text block in the
  // whole sequence. File-triggered flushes are never the last text block
  // (more content may follow); only the final flush can be — so we pass the
  // suffix only there. If the final flush is empty (sequence ends on a file),
  // the last text block was already flushed earlier without the suffix, which
  // is wrong for the "ends on file" case.
  //
  // To handle "ends on file" correctly, precompute whether any text follows
  // the current position; if not, the current pending text IS the last block.
  let textLikeRemaining = 0;
  for (const c of contents) {
    if (!c || isFileContent(c)) continue;
    const val = c.content_type === CONTENT_TYPE.URL ? c.url_value : c.text_value;
    if (val) textLikeRemaining++;
  }

  for (const content of contents) {
    if (!content) {
      continue;
    }

    if (isFileContent(content)) {
      // If no text follows this file, the pending text being flushed now is
      // the last text block — append the sentence-end suffix to it.
      flushPendingTextParts(
        pendingTextParts,
        parts,
        previewParts,
        templateTextParts,
        effectiveSeparator,
        textLikeRemaining === 0 ? effectiveSentenceEnd : "",
      );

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
      textLikeRemaining--;
    }
  }

  // Final flush — this is the last text block by definition.
  flushPendingTextParts(
    pendingTextParts,
    parts,
    previewParts,
    templateTextParts,
    effectiveSeparator,
    effectiveSentenceEnd,
  );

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
