import React from "react";
import { Plus, Clipboard, Folder } from "./Icon";
import { useI18n } from "../i18n";

export type EmptyStateType = "no-libraries" | "no-contents" | "no-clipboard-contents";

export interface EmptyStateProps {
  type: EmptyStateType;
  onCreateLibrary?: () => void;
  onCreateContent?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ type, onCreateLibrary, onCreateContent }) => {
  const { t } = useI18n();
  const renderNoLibraries = () => (
    <div className="flex flex-col items-center justify-center h-full w-full p-4 text-center">
      <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-4">
        <Folder className="w-12 h-12 text-foreground" />
      </div>
      <p className="text-xl font-semibold text-foreground mb-2">{t("emptyState.noLibrariesTitle")}</p>
      <p className="text-foreground-variant mb-4 max-w-sm">{t("emptyState.noLibrariesDesc")}</p>
      {onCreateLibrary && (
        <button
          onClick={onCreateLibrary}
          className="flex items-center gap-1 p-4 bg-secondary text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
        >
          <Plus className="w-4 h-4" />
          {t("emptyState.createLibrary")}
        </button>
      )}
    </div>
  );

  const renderNoContents = () => (
    <div className="flex flex-col items-center justify-center h-full w-full p-12 text-center">
      <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-4">
        <Clipboard className="w-12 h-12 text-foreground" />
      </div>
      <h3 className="text-xl font-semibold text-foreground mb-2">{t("emptyState.noContentsTitle")}</h3>
      <p className="text-foreground-variant mb-4 max-w-sm">{t("emptyState.noContentsDesc")}</p>
      {onCreateContent && (
        <button
          onClick={onCreateContent}
          className="flex items-center gap-1 p-4 bg-secondary text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
        >
          <Plus className="w-4 h-4" />
          {t("emptyState.createContent")}
        </button>
      )}
    </div>
  );

  const renderNoClipboardContents = () => (
    <div className="flex flex-col items-center justify-center h-full w-full p-12 text-center">
      <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-4">
        <Clipboard className="w-12 h-12 text-foreground" />
      </div>
      <h3 className="text-xl font-semibold text-foreground mb-2">{t("emptyState.noClipboardContentsTitle")}</h3>
      <p className="text-foreground-variant mb-4 max-w-sm">{t("emptyState.noClipboardContentsDesc")}</p>
      {onCreateContent && (
        <button
          onClick={onCreateContent}
          className="flex items-center gap-1 p-4 bg-secondary text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
        >
          <Plus className="w-4 h-4" />
          {t("emptyState.createContent")}
        </button>
      )}
    </div>
  );

  switch (type) {
    case "no-libraries":
      return renderNoLibraries();
    case "no-contents":
      return renderNoContents();
    case "no-clipboard-contents":
      return renderNoClipboardContents();
    default:
      return null;
  }
};
