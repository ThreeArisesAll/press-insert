import React, { useState, useEffect } from 'react';
import ModalTemplate, { ModalActions, ModalButton, ModalSection, ModalFieldGroup } from './ModalTemplate';

export interface RenameLibraryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRenameLibrary: (libraryId: string, newName: string) => void;
  libraryId: string;
  libraryName: string;
}

export const RenameLibraryModal: React.FC<RenameLibraryModalProps> = ({
  isOpen,
  onClose,
  onRenameLibrary,
  libraryId,
  libraryName,
}) => {
  const [newName, setNewName] = useState(libraryName);

  useEffect(() => {
    setNewName(libraryName);
  }, [libraryName, isOpen]);

  const isSaveDisabled = !newName.trim() || newName === libraryName;

  const handleConfirm = () => {
    if (isSaveDisabled) {
      return;
    }

    onRenameLibrary(libraryId, newName.trim());
    onClose();
  };

  return (
    <ModalTemplate
      isOpen={isOpen}
      onClose={onClose}
      onConfirmShortcut={handleConfirm}
      isConfirmShortcutDisabled={isSaveDisabled}
      title="Rename Library"
      maxWidth="lg"
    >
      <ModalSection>
        <ModalFieldGroup>
          <input
            id="library-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Enter new name..."
            className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
            maxLength={50}
            autoFocus
          />
          <p className="text-xs text-foreground-variant text-right">
            {newName.length}/50
          </p>
        </ModalFieldGroup>
      </ModalSection>

      <ModalActions className="mt-4">
        <ModalButton variant="surface" onClick={onClose} type="button">
          Cancel
        </ModalButton>
        <ModalButton
          variant="secondary"
          type="button"
          onClick={handleConfirm}
          disabled={isSaveDisabled}
        >
          Save
        </ModalButton>
      </ModalActions>
    </ModalTemplate>
  );
};
