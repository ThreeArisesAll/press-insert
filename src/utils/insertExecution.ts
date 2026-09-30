import { multiTokenPerformInsertSequence, type CopyPasteResult } from "../api";
import { getEffectiveMultiTokenSeparator, getEffectiveMultiTokenSentenceEnd } from "../store/useUiPreferencesStore";
import type { Content } from "../types";
import { CONTENT_TYPE } from "../constants/contentType";
import { getContentPlaceholder, isFileContent } from "./contentType";
import { createInsertPlan, type InsertPlanPart } from "./insertPlan";
import { type TemplateValues, resolveTemplateValuesForTexts } from "./templateInsert";
import { playSound } from "./sound";

export interface PreparedContentInsert {
  text: string;
  /** Per-source-part texts; matches the backend's per-part template rendering. */
  templateVariableTexts: string[];
  sourceParts: InsertPlanPart[];
  separator: string;
  sentenceEnd: string;
}

export function prepareContentInsert(
  contents: Array<Content | null | undefined>,
  separator?: string,
  sentenceEnd?: string,
): PreparedContentInsert {
  const effectiveSeparator = separator ?? getEffectiveMultiTokenSeparator();
  const effectiveSentenceEnd = sentenceEnd ?? getEffectiveMultiTokenSentenceEnd();
  const sourceParts: InsertPlanPart[] = [];

  for (const content of contents) {
    if (!content) {
      continue;
    }

    if (isFileContent(content)) {
      const filePath = content.file_path?.trim();
      if (filePath) {
        sourceParts.push({ kind: "file", filePath });
      }
      continue;
    }

    const textLikeValue = content.content_type === CONTENT_TYPE.URL ? content.url_value : content.text_value;
    if (textLikeValue) {
      sourceParts.push({ kind: "text", text: textLikeValue });
    }
  }

  const plan = createInsertPlan(sourceParts, effectiveSeparator, effectiveSentenceEnd);
  const text = plan
    .map(({ part }) => (part.kind === "text" ? part.text : getContentPlaceholder(CONTENT_TYPE.FILE)))
    .join("");
  const templateVariableTexts = sourceParts
    .filter((part): part is { kind: "text"; text: string } => part.kind === "text")
    .map((part) => part.text);

  return {
    text,
    templateVariableTexts,
    sourceParts,
    separator: effectiveSeparator,
    sentenceEnd: effectiveSentenceEnd,
  };
}

export async function executePreparedContentInsert(
  prepared: PreparedContentInsert,
  templateValuesOverride?: TemplateValues,
): Promise<CopyPasteResult | null> {
  if (prepared.sourceParts.length === 0) {
    return null;
  }

  const templateValues =
    templateValuesOverride ?? (await resolveTemplateValuesForTexts(prepared.templateVariableTexts));

  if (templateValues === null) {
    return null;
  }

  return multiTokenPerformInsertSequence(
    prepared.sourceParts,
    prepared.separator,
    prepared.sentenceEnd,
    templateValues,
  );
}

export async function executeOrderedContentInsert(
  contents: Array<Content | null | undefined>,
): Promise<CopyPasteResult | null> {
  const orderedContents = contents.filter((content): content is Content => Boolean(content));
  if (orderedContents.length === 0) {
    return null;
  }

  const prepared = prepareContentInsert(orderedContents);
  const result = await executePreparedContentInsert(prepared);
  if (result?.success) {
    playSound("/sounds/success-2.mp3");
  }
  return result;
}

export function resolveOrderedSelectionMiddleClickInsert(
  clickedContentId: number,
  orderedSelectedContentIds: number[],
  lookupContentById: (contentId: number) => Content | null | undefined,
): Content[] {
  const shouldInsertOrderedSelection =
    orderedSelectedContentIds.length > 1 && orderedSelectedContentIds.includes(clickedContentId);

  if (!shouldInsertOrderedSelection) {
    return [];
  }

  return orderedSelectedContentIds
    .map((selectedId) => lookupContentById(selectedId))
    .filter((content): content is Content => Boolean(content));
}
