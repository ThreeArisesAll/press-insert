import React, { useCallback, useEffect, useRef, useState } from "react";
import { updateContentRapidAlias } from "../../api";
import { MAX_RAPID_ALIAS_LENGTH } from "../../constants/limits";
import { useI18n } from "../../i18n";
import { useNotificationStore } from "../../store";
import { useContentDataStore } from "../../store/useContentDataStore";
import type { Content } from "../../types";
import { errorMessage } from "../../utils/errors";
import { validateRapidAlias } from "../../utils/rapidAliasValidation";

interface RapidAliasInlineEditorProps {
  content: Content;
  isSelected: boolean;
}

export const RapidAliasInlineEditor: React.FC<RapidAliasInlineEditorProps> = ({ content, isSelected }) => {
  const { t } = useI18n();
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelNextBlurRef = useRef(false);
  const isSavingRef = useRef(false);

  const currentAlias = content.rapid_alias?.trim() || "";

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const startEdit = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (isSavingRef.current) return;
      cancelNextBlurRef.current = false;
      setDraft(currentAlias);
      setIsEditing(true);
    },
    [currentAlias],
  );

  const commitEdit = useCallback(async () => {
    if (isSavingRef.current) {
      return;
    }
    if (cancelNextBlurRef.current) {
      cancelNextBlurRef.current = false;
      return;
    }

    const trimmed = draft.trim();
    if (trimmed === currentAlias) {
      setIsEditing(false);
      return;
    }

    const validation = validateRapidAlias(trimmed);
    if (!validation.isValid) {
      const msg =
        validation.error === "tooLong" ? t("contentItem.rapidAliasTooLong", { max: MAX_RAPID_ALIAS_LENGTH })
        : validation.error === "noLetter" ? t("contentItem.rapidAliasNoLetter")
        : t("contentItem.rapidAliasInvalidChars");
      useNotificationStore.getState().enqueue({ message: msg, type: "error" });
      setDraft(currentAlias);
      setIsEditing(false);
      return;
    }

    isSavingRef.current = true;
    cancelNextBlurRef.current = true;
    setIsSaving(true);
    try {
      const nextAlias = trimmed.length > 0 ? trimmed : null;
      const updated = await updateContentRapidAlias(content.id, nextAlias);
      useContentDataStore
        .getState()
        .updateContent(content.id, { rapid_alias: updated.rapid_alias, updated_at: updated.updated_at });
      setIsEditing(false);
    } catch (error) {
      const message = errorMessage(error);
      useNotificationStore.getState().enqueue({ message, type: "error" });
      setDraft(currentAlias);
      setIsEditing(false);
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  }, [content.id, currentAlias, draft, t]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      e.stopPropagation();
      if (isSavingRef.current) {
        e.preventDefault();
        return;
      }
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        void commitEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelNextBlurRef.current = true;
        setDraft(currentAlias);
        setIsEditing(false);
      }
    },
    [commitEdit, currentAlias],
  );

  if (isEditing) {
    return (
      <span
        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 bg-background border border-primary/70 text-[11px] font-mono text-foreground"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <span className="text-primary font-semibold select-none">--</span>
        <input
          ref={inputRef}
          type="text"
          value={draft}
          disabled={isSaving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => void commitEdit()}
          data-testid="inline-alias-input"
          aria-label={t("contentItem.clickToEditRapidAlias")}
          maxLength={MAX_RAPID_ALIAS_LENGTH}
          className="bg-transparent text-[11px] font-mono text-foreground w-24 outline-none perfect-flat disabled:opacity-60"
        />
      </span>
    );
  }

  if (currentAlias) {
    return (
      <button
        type="button"
        data-testid="inline-alias-pill"
        onClick={startEdit}
        onMouseDown={(e) => e.stopPropagation()}
        title={t("contentItem.clickToEditRapidAlias")}
        className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] leading-tight transition-colors duration-150 perfect-flat cursor-pointer max-w-full truncate ${
          isSelected ?
            "bg-background/90 text-foreground hover:bg-background"
          : "bg-primary/10 text-primary border border-primary/25 hover:bg-primary/20"
        }`}
      >
        --{currentAlias}
      </button>
    );
  }

  return (
    <button
      type="button"
      data-testid="inline-alias-add"
      onClick={startEdit}
      onMouseDown={(e) => e.stopPropagation()}
      title={t("contentItem.clickToEditRapidAlias")}
      className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] leading-tight transition-opacity duration-150 perfect-flat cursor-pointer ${
        isSelected ?
          "bg-background/80 text-foreground/85 hover:bg-background opacity-100"
        : "border border-dashed border-border/50 text-foreground-variant hover:text-primary hover:border-primary/60 opacity-0 group-hover/card:opacity-100 focus:opacity-100"
      }`}
    >
      {t("contentItem.addRapidAlias")}
    </button>
  );
};
