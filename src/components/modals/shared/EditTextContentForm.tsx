import React from "react";
import { TextareaWithExpandButton } from "./TextareaWithExpandButton";
import { NoteInput } from "./NoteInput";

type EditTextContentFormProps = {
  textContent: string;
  onTextContentChange: React.Dispatch<React.SetStateAction<string>>;
  noteText: string;
  onNoteTextChange: React.Dispatch<React.SetStateAction<string>>;
  showTextTruncationWarning: boolean;
  showNoteTruncationWarning: boolean;
  textPlaceholder: string;
  textTruncationWarning: string | null;
  noteTruncationWarning: string | null;
};

export function EditTextContentForm({
  textContent,
  onTextContentChange,
  noteText,
  onNoteTextChange,
  showTextTruncationWarning,
  showNoteTruncationWarning,
  textPlaceholder,
  textTruncationWarning,
  noteTruncationWarning,
}: EditTextContentFormProps): React.JSX.Element {
  return (
    <div className="space-y-2">
      <TextareaWithExpandButton
        value={textContent}
        onChange={onTextContentChange}
        placeholder={textPlaceholder}
        source="edit"
        autoFocus
      />
      {showTextTruncationWarning && textTruncationWarning && (
        <p className="text-xs text-destructive">{textTruncationWarning}</p>
      )}
      <NoteInput
        value={noteText}
        onChange={onNoteTextChange}
        warning={showNoteTruncationWarning ? noteTruncationWarning : null}
      />
    </div>
  );
}
