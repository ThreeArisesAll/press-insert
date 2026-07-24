import React, { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
import { useIsPro } from "../../store/useLicenseStore";
import { useContentDataStore } from "../../store/useContentDataStore";
import { useNotificationStore } from "../../store";
import { getContentRapidId } from "../../utils/contentRapidId";
import { errorMessage } from "../../utils/errors";
import type { Content } from "../../types";

const MAX_RAPID_ID = 9007199254740991;

interface RapidIdInlineEditorProps {
  content: Content;
}

export const RapidIdInlineEditor: React.FC<RapidIdInlineEditorProps> = ({ content }) => {
  const { t } = useI18n();
  const isPro = useIsPro();
  const [isEditingRapidId, setIsEditingRapidId] = useState(false);
  const [rapidIdInput, setRapidIdInput] = useState("");
  const rapidIdInputRef = useRef<HTMLInputElement>(null);
  const currentRapidId = getContentRapidId(content);

  const handleRapidIdClick = useCallback(() => {
    if (!isPro) {
      useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdProFeature"), type: "info" });
      return;
    }
    setRapidIdInput(String(currentRapidId));
    setIsEditingRapidId(true);
  }, [isPro, currentRapidId, t]);

  const handleRapidIdSubmit = useCallback(async () => {
    const trimmed = rapidIdInput.trim();
    const parsed = parseInt(trimmed, 10);

    if (!trimmed || isNaN(parsed) || parsed <= 0 || parsed > MAX_RAPID_ID) {
      useNotificationStore.getState().enqueue({ message: t("editContent.rapidIdInvalid"), type: "error" });
      setRapidIdInput(String(currentRapidId));
      setIsEditingRapidId(false);
      return;
    }

    if (parsed === currentRapidId) {
      setIsEditingRapidId(false);
      return;
    }

    try {
      const updated = await invoke<Content>("update_content_rapid_id", { input: { id: content.id, rapid_id: parsed } });
      useContentDataStore
        .getState()
        .updateContent(content.id, { rapid_id: updated.rapid_id, updated_at: updated.updated_at });
      setIsEditingRapidId(false);
    } catch (error) {
      const message = errorMessage(error);
      useNotificationStore
        .getState()
        .enqueue({
          message: message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsed }) : message,
          type: "error",
        });
      setRapidIdInput(String(currentRapidId));
      setIsEditingRapidId(false);
    }
  }, [rapidIdInput, currentRapidId, content.id, t]);

  const handleRapidIdKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        handleRapidIdSubmit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsEditingRapidId(false);
      }
    },
    [handleRapidIdSubmit],
  );

  const handleRapidIdBlur = useCallback(() => {
    handleRapidIdSubmit();
  }, [handleRapidIdSubmit]);

  const handleRapidIdInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(/[^0-9]/g, "");
    if (!raw) {
      setRapidIdInput("");
      return;
    }
    if (raw.length > 16) return;
    const normalized = String(parseInt(raw, 10));
    if (Number(normalized) > MAX_RAPID_ID) return;
    setRapidIdInput(normalized);
  }, []);

  useEffect(() => {
    if (isEditingRapidId && rapidIdInputRef.current) {
      rapidIdInputRef.current.focus();
      rapidIdInputRef.current.select();
    }
  }, [isEditingRapidId]);

  if (isEditingRapidId) {
    return (
      <input
        ref={rapidIdInputRef}
        type="text"
        value={rapidIdInput}
        onChange={handleRapidIdInputChange}
        onKeyDown={handleRapidIdKeyDown}
        onBlur={handleRapidIdBlur}
        onFocus={(e) => e.target.select()}
        className="bg-background text-[10px] text-foreground font-mono text-center perfect-flat [field-sizing:content] min-w-[6ch]"
        size={Math.max(6, rapidIdInput.length || 1)}
        autoFocus
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      />
    );
  }

  return (
    <span
      className="cursor-pointer"
      onClick={(e) => {
        e.stopPropagation();
        handleRapidIdClick();
      }}
      title={t("contentItem.clickToEditRapidId")}
    >
      {currentRapidId}
    </span>
  );
};
