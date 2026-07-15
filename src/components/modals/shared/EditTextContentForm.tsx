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
    <div>
      <TextareaWithExpandButton
        value={textContent}
        onChange={onTextContentChange}
        placeholder={textPlaceholder}
        source="edit"
        autoFocus
        className="rounded-t-xl"
        truncationWarning={textTruncationWarning}
      />
      <NoteInput value={noteText} onChange={onNoteTextChange} warning={noteTruncationWarning} />
    </div>
  );
}
