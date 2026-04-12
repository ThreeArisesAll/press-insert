import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppStore, useContentStore, useLibraryStore, useModalStore } from '../../store';
import { getContentDisplayId } from '../../utils/contentDisplayId';
import CustomSelect from '../CustomSelect';
import ModalTemplate, { ModalActions, ModalButton, ModalFieldGroup, ModalSection } from './ModalTemplate';

export interface MoveContentModalProps {
  onMoveContent: (
    contentId: number,
    fromLibraryId: number,
    toLibraryId: number
  ) => Promise<void>;
}

export const MoveContentModal: React.FC<MoveContentModalProps> = ({ onMoveContent }) => {
  const {
    isMoveContentModalOpen,
    closeMoveContentModal,
    movingContentId,
  } = useModalStore();
  const contents = useContentStore((state) => state.contents);
  const appLibraries = useAppStore((state) => state.libraries);
  const libraryStoreLibraries = useLibraryStore((state) => state.libraries);
  const [targetLibraryId, setTargetLibraryId] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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

  const previewText = movingContent.content_type === 'text'
    ? (movingContent.text_value ?? '')
    : movingContent.content_type === 'video'
      ? '[Video]'
      : movingContent.content_type === 'audio'
        ? '[Audio]'
        : '[Image]';
  const isMoveDisabled = isSubmitting || targetLibraryId === null;

  return (
    <ModalTemplate
      isOpen={isMoveContentModalOpen}
      onClose={handleClose}
      onConfirmShortcut={handleConfirmMove}
      isConfirmShortcutDisabled={isMoveDisabled}
      title="Move Content"
      maxWidth="lg"
      footer={(
        <ModalActions>
          <ModalButton variant="surface" onClick={handleClose} disabled={isSubmitting}>
            Cancel
          </ModalButton>
          <ModalButton
            variant="secondary"
            onClick={handleConfirmMove}
            disabled={isMoveDisabled}
          >
            Move
          </ModalButton>
        </ModalActions>
      )}
    >
      <ModalSection>
        <div className="p-4 bg-surface rounded-xl">
          <p className="text-sm truncate" title={previewText}>
            {previewText.slice(0, 100)}
            {previewText.length > 100 ? '...' : ''}
          </p>
          <p className="text-sm text-foreground-variant mt-2">
            ID: {getContentDisplayId(movingContent)}
          </p>
        </div>

        <ModalFieldGroup className="!space-y-2">
          <label htmlFor="move-content-target-library" className="text-sm text-foreground">
            Target library
          </label>
          <CustomSelect
            id="move-content-target-library"
            value={targetLibraryId}
            onChange={(selectedValue) => setTargetLibraryId(Number(selectedValue))}
            options={availableTargetLibraries.map((library) => ({
              value: library.id,
              label: library.name,
            }))}
            emptyLabel="No other library available"
            searchable
            searchPlaceholder="Search libraries..."
            noResultsLabel="No matching library."
            disabled={isSubmitting || availableTargetLibraries.length === 0}
          />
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
