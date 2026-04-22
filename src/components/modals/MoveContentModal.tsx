import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useAppStore, useContentStore, useLibraryStore, useModalStore } from "../../store";
import { getContentRapidId } from "../../utils/contentRapidId";
import { MoreContentIndicator, TopContentIndicator } from "../ScrollEdgeIndicators";
import ModalTemplate, {
  ModalActions,
  ModalButton,
  ModalFieldGroup,
  ModalSection,
} from "./common/ModalTemplate";

export interface MoveContentModalProps {
  onMoveContent: (contentId: number, fromLibraryId: number, toLibraryId: number) => Promise<void>;
}

export const MoveContentModal: React.FC<MoveContentModalProps> = ({ onMoveContent }) => {
  const { isMoveContentModalOpen, closeMoveContentModal, movingContentId } = useModalStore();
  const contents = useContentStore((state) => state.contents);
  const appLibraries = useAppStore((state) => state.libraries);
  const libraryStoreLibraries = useLibraryStore((state) => state.libraries);
  const [targetLibraryId, setTargetLibraryId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [targetLibrariesScrollContainer, setTargetLibrariesScrollContainer] =
    useState<HTMLDivElement | null>(null);

  const libraries = appLibraries.length > 0 ? appLibraries : libraryStoreLibraries;
  const movingContent = useMemo(
    () => contents.find((content) => content.id === movingContentId),
    [contents, movingContentId]
  );
  const availableTargetLibraries = useMemo(() => {
    if (!movingContent) {
      return [];
    }
    return libraries.filter((library) => library.id !== movingContent.library_id);
  }, [libraries, movingContent]);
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
    if (!movingContent || targetLibraryId === null) {
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await onMoveContent(movingContent.id, movingContent.library_id, targetLibraryId);
      closeMoveContentModal();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setErrorMessage(message);
    } finally {
      setIsSubmitting(false);
    }
  }, [closeMoveContentModal, movingContent, onMoveContent, targetLibraryId]);

  if (!movingContent) {
    return null;
  }

  const previewText =
    movingContent.content_type === "text"
      ? movingContent.text_value ?? ""
      : movingContent.content_type === "video"
      ? "[Video]"
      : movingContent.content_type === "audio"
      ? "[Audio]"
      : "[Image]";
  const isMoveDisabled = isSubmitting || targetLibraryId === null;

  return (
    <ModalTemplate
      isOpen={isMoveContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirmMove}
      isConfirmShortcutDisabled={isMoveDisabled}
      title="Move Content"
      maxWidth="lg"
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose} disabled={isSubmitting}>
            Cancel
          </ModalButton>
          <ModalButton variant="secondary" onClick={handleConfirmMove} disabled={isMoveDisabled}>
            Move
          </ModalButton>
        </ModalActions>
      }
    >
      <ModalSection>
        <div className="p-4 bg-surface rounded-xl">
          <p className="text-sm truncate" title={previewText}>
            {previewText.slice(0, 100)}
            {previewText.length > 100 ? "..." : ""}
          </p>
          <p className="text-sm text-foreground-variant mt-2">
            Rapid ID: {getContentRapidId(movingContent)}
          </p>
        </div>

        <ModalFieldGroup className="!space-y-2">
          <label id="move-content-target-library-label" className="text-sm text-foreground">
            Target library
          </label>
          {availableTargetLibraries.length > 0 ? (
            <div className="relative rounded-xl overflow-hidden">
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
                className="max-h-60 overflow-y-auto scrollbar-hide rounded-xl"
              >
                {availableTargetLibraries.map((library) => {
                  const itemCount = contentCountsByLibrary.get(library.id) ?? 0;
                  return (
                    <label
                      key={library.id}
                      htmlFor={`move-content-target-library-${library.id}`}
                      className={`
                        w-full p-3 text-left text-sm transition-colors duration-200 perfect-flat
                        flex items-center justify-between gap-2
                        ${
                          targetLibraryId === library.id
                            ? "bg-secondary text-foreground font-bold"
                            : "text-foreground/70 bg-surface hover:bg-primary"
                        }
                        ${isSubmitting ? "cursor-not-allowed opacity-50" : "cursor-pointer"}
                      `}
                    >
                      <input
                        id={`move-content-target-library-${library.id}`}
                        type="radio"
                        name="move-content-target-library"
                        value={library.id}
                        checked={targetLibraryId === library.id}
                        onChange={() => setTargetLibraryId(library.id)}
                        disabled={isSubmitting}
                        className="sr-only"
                      />
                      <span className="truncate text-foreground">{library.name}</span>
                      <span
                        aria-hidden="true"
                        className={
                          targetLibraryId === library.id
                            ? "text-foreground font-bold"
                            : "text-foreground/70 text-sm"
                        }
                      >
                        ({itemCount})
                      </span>
                    </label>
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
          ) : (
            <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-sm font-semibold text-destructive">
              No other library available
            </div>
          )}
        </ModalFieldGroup>

        {errorMessage && (
          <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-sm font-semibold text-destructive">
            {errorMessage}
          </div>
        )}
      </ModalSection>
    </ModalTemplate>
  );
};
