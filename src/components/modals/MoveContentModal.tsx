import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useModalStore, useContentDataStore, useLibraryStore } from "../../store";
import { getContentRapidId } from "../../utils/contentRapidId";
import { playSound } from "../../utils/sound";
import { MoreContentIndicator, TopContentIndicator } from "../ScrollEdgeIndicators";
import { MODAL_FOOTER_BUTTON_CLASS } from "./common/modalStyles";
import ModalTemplate, { ModalActions, ModalButton, ModalSection, ModalFieldGroup } from "./common/ModalTemplate";
import ModalAlert from "./common/ModalAlert";
import { useI18n } from "../../i18n";
import { CONTENT_TYPE } from "../../constants/contentType";
import { ContentPreviewCard } from "./shared/ContentPreviewCard";
import type { ContentId } from "../../types";

export interface MoveContentModalProps {
  onMoveContent: (contentIds: number[], toLibraryId: number) => Promise<void>;
}

export const MoveContentModal: React.FC<MoveContentModalProps> = ({ onMoveContent }) => {
  const { t } = useI18n();
  const isMoveContentModalOpen = useModalStore((s) => s.isModalOpen("moveContent"));
  const closeModal = useModalStore((s) => s.closeModal);
  const closeMoveContentModal = useCallback(() => closeModal("moveContent"), [closeModal]);
  const params = useModalStore((s) => s.getModalParams("moveContent"));
  const movingContentId = (params?.contentId as ContentId | undefined) ?? null;
  const movingContentIds = (params?.contentIds as ContentId[] | undefined) ?? [];
  const contents = useContentDataStore((state) => state.contents);
  const libraries = useLibraryStore((state) => state.libraries);
  const [targetLibraryId, setTargetLibraryId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [targetLibrariesScrollContainer, setTargetLibrariesScrollContainer] = useState<HTMLDivElement | null>(null);

  const resolvedMovingContentIds = useMemo(() => {
    if (movingContentIds.length > 0) {
      return movingContentIds;
    }
    return movingContentId !== null ? [movingContentId] : [];
  }, [movingContentId, movingContentIds]);
  const movingContents = useMemo(() => {
    const contentById = new Map(contents.map((content) => [content.id, content] as const));
    return resolvedMovingContentIds
      .map((contentId) => contentById.get(contentId) ?? null)
      .filter((content): content is NonNullable<typeof content> => content !== null);
  }, [contents, resolvedMovingContentIds]);
  const primaryMovingContent = movingContents[0] ?? null;
  const availableTargetLibraries = useMemo(() => {
    if (movingContents.length === 0) {
      return [];
    }
    // Mixed-library search selections can target any library that would move
    // at least one selected item somewhere new.
    return libraries.filter((library) => movingContents.some((content) => content.library_id !== library.id));
  }, [libraries, movingContents]);
  const contentCountsByLibrary = useMemo(() => {
    const counts = new Map<number, number>();
    for (const content of contents) {
      counts.set(content.library_id, (counts.get(content.library_id) ?? 0) + 1);
    }
    return counts;
  }, [contents]);
  const targetLibrariesScrollContainerRef = useCallback((node: HTMLDivElement | null) => {
    setTargetLibrariesScrollContainer((previous) => (previous === node ? previous : node));
  }, []);
  const resolveActiveTargetLibrariesScrollContainer = useCallback(() => {
    return targetLibrariesScrollContainer?.isConnected ? targetLibrariesScrollContainer : null;
  }, [targetLibrariesScrollContainer]);

  useEffect(() => {
    if (!isMoveContentModalOpen) {
      setTargetLibraryId(null);
      setIsSubmitting(false);
      setErrorMessage(null);
      return;
    }

    setTargetLibraryId((currentTargetLibraryId) => {
      if (
        currentTargetLibraryId !== null &&
        availableTargetLibraries.some((library) => library.id === currentTargetLibraryId)
      ) {
        return currentTargetLibraryId;
      }
      return availableTargetLibraries[0]?.id ?? null;
    });
    setIsSubmitting(false);
    setErrorMessage(null);
  }, [availableTargetLibraries, isMoveContentModalOpen]);

  const handleClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    closeMoveContentModal();
  }, [closeMoveContentModal, isSubmitting]);

  const handleConfirmMove = useCallback(async () => {
    if (movingContents.length === 0 || targetLibraryId === null) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onMoveContent(
        movingContents.map((content) => content.id),
        targetLibraryId,
      );
      playSound("/sounds/success-3.mp3");
      closeMoveContentModal();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  }, [closeMoveContentModal, movingContents, onMoveContent, targetLibraryId]);

  const previewText =
    primaryMovingContent?.content_type === CONTENT_TYPE.TEXT ? (primaryMovingContent?.text_value ?? "")
    : primaryMovingContent?.content_type === CONTENT_TYPE.URL ? (primaryMovingContent?.url_value ?? "")
    : "";
  const previewRapidIds = movingContents.map((content) => getContentRapidId(content)).join(", ");
  const isBulkMove = movingContents.length > 1;
  const isMoveDisabled = isSubmitting || targetLibraryId === null || movingContents.length === 0;

  if (!primaryMovingContent) {
    return null;
  }

  return (
    <ModalTemplate
      isOpen={isMoveContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirmMove}
      isConfirmShortcutDisabled={isMoveDisabled}
      title={isBulkMove ? t("moveContent.titlePlural") : t("moveContent.titleSingular")}
      maxWidth="lg"
      footer={
        <ModalActions>
          <ModalButton
            variant="surface"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleClose}
            disabled={isSubmitting}
          >
            {t("moveContent.cancel")}
          </ModalButton>
          <ModalButton
            variant="secondary"
            className={MODAL_FOOTER_BUTTON_CLASS}
            onClick={handleConfirmMove}
            disabled={isMoveDisabled}
          >
            {t("moveContent.move")}
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="rounded-xl bg-surface p-4">
          {isBulkMove ?
            <>
              <p className="text-sm">{t("moveContent.count", { count: movingContents.length })}</p>
              <p className="mt-2 truncate text-sm text-foreground-variant" title={previewRapidIds}>
                {t("moveContent.rapidId")}: {previewRapidIds}
              </p>
            </>
          : <ContentPreviewCard
              content={primaryMovingContent}
              previewText={previewText}
              rapidIdLabel={t("moveContent.rapidId")}
            />
          }
        </div>

        <ModalFieldGroup className="!space-y-2">
          <label id="move-content-target-library-label" className="text-sm text-foreground">
            {t("moveContent.targetLibrary")}
          </label>
          {availableTargetLibraries.length > 0 ?
            <div className="relative overflow-hidden rounded-xl">
              <TopContentIndicator
                scrollContainer={resolveActiveTargetLibrariesScrollContainer()}
                isEmpty={false}
                height={80}
                backgroundColor="hsl(var(--surface))"
              />
              <div
                ref={targetLibrariesScrollContainerRef}
                role="radiogroup"
                aria-labelledby="move-content-target-library-label"
                className="max-h-60 overflow-y-auto rounded-xl scrollbar-hide"
              >
                {availableTargetLibraries.map((library) => {
                  const itemCount = contentCountsByLibrary.get(library.id) ?? 0;
                  return (
                    <button
                      key={library.id}
                      type="button"
                      role="radio"
                      aria-checked={targetLibraryId === library.id}
                      aria-label={library.name}
                      onClick={() => setTargetLibraryId(library.id)}
                      disabled={isSubmitting}
                      className={`
                        flex w-full items-center justify-between gap-2 p-3 text-left text-sm transition-colors duration-200 perfect-flat
                        ${
                          targetLibraryId === library.id ?
                            "bg-secondary font-bold text-foreground"
                          : "bg-surface text-foreground/70 hover:bg-primary"
                        }
                        ${isSubmitting ? "cursor-not-allowed opacity-40" : "cursor-pointer"}
                      `}
                    >
                      <span className="truncate text-foreground">
                        {library.library_type === "clipboard" ? t("libraryList.clipboardName") : library.name}
                      </span>
                      <span
                        aria-hidden="true"
                        className={
                          targetLibraryId === library.id ? "font-bold text-foreground" : "text-sm text-foreground/70"
                        }
                      >
                        ({itemCount})
                      </span>
                    </button>
                  );
                })}
              </div>
              <MoreContentIndicator
                scrollContainer={resolveActiveTargetLibrariesScrollContainer()}
                isEmpty={false}
                height={80}
                backgroundColor="hsl(var(--surface))"
              />
            </div>
          : <ModalAlert>{t("moveContent.noLibrary")}</ModalAlert>}
        </ModalFieldGroup>

        {errorMessage && <ModalAlert>{errorMessage}</ModalAlert>}
      </ModalSection>
    </ModalTemplate>
  );
};
