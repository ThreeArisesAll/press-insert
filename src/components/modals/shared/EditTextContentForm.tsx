import React from "react";
import { TextareaWithExpandButton } from "./TextareaWithExpandButton";
import { NoteInput } from "./NoteInput";

type EditTextContentFormProps = {
  textContent: string;
  onTextContentChange: React.Dispatch<React.SetStateAction<string>>;
  noteText: string;
  onNoteTextChange: React.Dispatch<React.SetStateAction<string>>;
  textPlaceholder: string;
  textTruncationWarning: string | null;
  noteTruncationWarning: string | null;
};

export function EditTextContentForm({
  textContent,
  onTextContentChange,
  noteText,
  onNoteTextChange,
  textPlaceholder,
  textTruncationWarning,
  noteTruncationWarning,
}: EditTextContentFormProps): React.JSX.Element {
  return (
    <div className="space-y-4">
      <TextareaWithExpandButton
        value={textContent}
        onChange={onTextContentChange}
        placeholder={textPlaceholder}
        source="edit"
        autoFocus
        className={textTruncationWarning ? "rounded-t-xl" : undefined}
      />
      {textTruncationWarning && (
        <p className="-mt-4 text-xs text-destructive bg-destructive/20 rounded-b-xl p-4">{textTruncationWarning}</p>
      )}
      <NoteInput value={noteText} onChange={onNoteTextChange} warning={noteTruncationWarning} />
    </div>
  );
}
