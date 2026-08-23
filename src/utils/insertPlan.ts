export type InsertPlanPart = { kind: "text"; text: string } | { kind: "file"; filePath: string };

export interface InsertPlanEntry {
  part: InsertPlanPart;
  sourceIndex: number;
}

/** Build the ordered text/file plan shared by preview and native execution. */
export function createInsertPlan(parts: InsertPlanPart[], separator: string, sentenceEnd: string): InsertPlanEntry[] {
  const plan: InsertPlanEntry[] = [];
  const pendingText: string[] = [];
  let pendingTextStartIndex = 0;
  let textRemaining = parts.filter((part) => part.kind === "text" && part.text.length > 0).length;

  const flushText = (appendSentenceEnd: boolean) => {
    if (pendingText.length === 0) {
      return;
    }

    plan.push({
      part: { kind: "text", text: pendingText.join(separator) + (appendSentenceEnd ? sentenceEnd : "") },
      sourceIndex: pendingTextStartIndex,
    });
    pendingText.length = 0;
    pendingTextStartIndex = 0;
  };

  parts.forEach((part, index) => {
    const sourceIndex = index + 1;

    if (part.kind === "text") {
      if (part.text.length === 0) {
        return;
      }
      if (pendingText.length === 0) {
        pendingTextStartIndex = sourceIndex;
      }
      pendingText.push(part.text);
      textRemaining--;
      return;
    }

    flushText(textRemaining === 0);
    plan.push({ part: { ...part }, sourceIndex });
  });

  flushText(true);
  return plan;
}
