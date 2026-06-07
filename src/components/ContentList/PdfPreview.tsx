import React from "react";
import type { Content } from "../../types";

interface PdfPreviewProps {
  content: Content;
  isSelected: boolean;
}

/**
 * Preview component for PDF content.
 *
 * Demonstrates the ContentType Registry pattern: adding a new content type
 * only requires this component + registration in contentTypeRegistry +
 * a database migration — no switch/case changes needed anywhere else.
 */
export const PdfPreview: React.FC<PdfPreviewProps> = ({ content, isSelected }) => {
  const displayValue = content.file_path || "[PDF]";

  return (
    <div className={`flex items-center justify-between gap-2 min-w-0 p-2 ${isSelected ? "text-background" : ""}`}>
      <div className="flex items-center gap-2 min-w-0">
        {/* PDF icon */}
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5 shrink-0"
        >
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="16" y2="17" />
          <line x1="8" y1="9" x2="10" y2="9" />
        </svg>

        <span className={`text-xs font-medium truncate ${isSelected ? "text-background" : "text-secondary"}`}>
          {displayValue || content.file_path || "PDF Document"}
        </span>
      </div>

      {content.note_text && (
        <span className={`text-xs shrink-0 ${isSelected ? "text-foreground" : "text-secondary"}`}>
          {content.note_text}
        </span>
      )}
    </div>
  );
};
