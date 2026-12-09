import React, { useMemo } from "react";
import { useI18n } from "../i18n";
import type { Content, ContentId } from "../types";
import type { SelectionScope } from "../store/useSelectionStore";
import { clearContentSelection, toggleCtrlSelectedContent } from "../store/stateActions";
import { getContentRapidId } from "../utils/contentRapidId";
import { executeOrderedContentInsert } from "../utils/insertExecution";

export interface MultiSelectionChordBarProps {
  selectedContentIds: ContentId[];
  selectionScope: SelectionScope;
  contentsById: ReadonlyMap<ContentId, Content>;
}

/**
 * On-demand ordered multi-selection combination bar (`#1 + #2 → Insert`).
 * Renders ONLY when 2 or more cards are selected in ordered multi-select mode.
 */
export const MultiSelectionChordBar: React.FC<MultiSelectionChordBarProps> = ({
  selectedContentIds,
  selectionScope,
  contentsById,
}) => {
  const { t } = useI18n();

  const orderedItems = useMemo(
    () => selectedContentIds.map((id) => contentsById.get(id)).filter((item): item is Content => Boolean(item)),
    [selectedContentIds, contentsById],
  );

  if (orderedItems.length < 2) {
    return null;
  }

  const handleInsertAll = async () => {
    try {
      await executeOrderedContentInsert(orderedItems);
    } catch (error) {
      console.error("[MultiSelectionChordBar] Ordered insert failed:", error);
    }
  };

  return (
    <div
      data-testid="multi-selection-chord-bar"
      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-surface border-b border-border/25"
    >
      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
        {orderedItems.map((item, idx) => {
          const tokenLabel = item.rapid_alias?.trim() ? `--${item.rapid_alias.trim()}` : `#${getContentRapidId(item)}`;
          return (
            <React.Fragment key={item.id}>
              {idx > 0 && <span className="text-xs font-mono font-bold text-foreground-variant select-none">+</span>}
              <span
                data-testid={`chord-chip-${item.id}`}
                className="inline-flex items-center gap-1 rounded-md border border-border/40 bg-background px-2 py-0.5 text-xs font-mono text-foreground"
              >
                <span className="font-bold text-primary">#{idx + 1}</span>
                <span className="max-w-[120px] truncate">{tokenLabel}</span>
                <button
                  type="button"
                  onClick={() => toggleCtrlSelectedContent(item.id, selectionScope)}
                  aria-label={t("contentItem.selectionChordRemove")}
                  title={t("contentItem.selectionChordRemove")}
                  className="ml-0.5 text-foreground-variant hover:text-destructive transition-colors perfect-flat cursor-pointer"
                >
                  ×
                </button>
              </span>
            </React.Fragment>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 flex-shrink-0">
        <button
          type="button"
          data-testid="chord-insert-button"
          onClick={() => void handleInsertAll()}
          className="inline-flex items-center gap-1 rounded-lg bg-primary text-primary-foreground px-3 py-1 text-xs font-semibold hover:opacity-90 transition-opacity perfect-flat cursor-pointer"
        >
          <span>→</span>
          <span>{t("contentItem.selectionChordInsert", { count: orderedItems.length })}</span>
        </button>
        <button
          type="button"
          data-testid="chord-clear-button"
          onClick={() => clearContentSelection()}
          className="rounded-lg border border-border/40 bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-variant transition-colors perfect-flat cursor-pointer"
        >
          {t("contentItem.selectionChordClear")}
        </button>
      </div>
    </div>
  );
};
