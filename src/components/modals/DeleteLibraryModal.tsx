import React, { useState, useEffect } from 'react';
import ModalTemplate, { ModalActions, ModalButton, ModalSection, ModalFieldGroup } from './ModalTemplate';

export interface DeleteLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDeleteLibrary: (libraryId: string) => void;
  libraryId: string;
  libraryName: string;
  isClipboardHistory?: boolean;
  contentCount?: number;
}

export const DeleteLibraryModal: React.FC<DeleteLibraryModalProps> = ({
  isOpen,
  onClose,
  onDeleteLibrary,
  libraryId,
  libraryName,
  isClipboardHistory = false,
  contentCount = 0,
}) => {
  const [confirmName, setConfirmName] = useState('');

  useEffect(() => {
    setConfirmName('');
  }, [isOpen]);

  const handleDelete = () => {
    if (isClipboardHistory) {
      onClose();
      return;
    }

    if (confirmName === libraryName) {
      onDeleteLibrary(libraryId);
      onClose();
    }
  };

  const canDelete = confirmName === libraryName && !isClipboardHistory;

  // For clipboard history: show warning dialog instead
  if (isClipboardHistory) {
    return (
      <ModalTemplate
        isOpen={isOpen}
        onClose={onClose}
        onConfirmShortcut={onClose}
        title="Cannot Delete"
        footer={
          <ModalActions>
            <ModalButton variant="secondary" onClick={onClose}>
              OK
            </ModalButton>
          </ModalActions>
        }
      >
        <p className="text-sm text-foreground-variant">
          The Clipboard History library is built-in library and cannot be deleted.
        </p>
      </ModalTemplate>
    );
  }

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      onConfirmShortcut={handleDelete}
      isConfirmShortcutDisabled={!canDelete}
      title={<span className="text-destructive">Delete Library</span>}
      footer={
        <ModalActions>
          <ModalButton variant="surface" onClick={onClose}>
            Cancel
          </ModalButton>
          <ModalButton
            variant="destructive"
            onClick={handleDelete}
            disabled={!canDelete}
          >
            Confirm Delete
          </ModalButton>
        </ModalActions>
      }
    >
      {/* Description */}
      <p className="text-sm text-foreground-variant">
        You are about to delete the library <span className="text-foreground">"{libraryName}"</span>
        {contentCount > 0 && (
          <span> and its {contentCount} content {contentCount === 1 ? 'item' : 'items'}</span>
        )}. This action cannot be undone!
      </p>

      <ModalSection>
        {/* Input field */}
        <ModalFieldGroup>
          <label
            htmlFor="confirm-name"
            className="block text-sm font-semibold text-foreground"
          >
            Please enter the library name to confirm deletion:
          </label>
          <input
            id="confirm-name"
            type="text"
            value={confirmName}
            onChange={(e) => setConfirmName(e.target.value)}
            placeholder={`Enter "${libraryName}"`}
            className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            autoFocus
          />
        </ModalFieldGroup>

        {/* Warning box */}
        <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20">
          <p className="text-sm font-semibold text-destructive">
            Warning: All content in the library will be permanently lost after deletion.
          </p>
        </div>
      </ModalSection>
    </ModalTemplate>
  );
};
