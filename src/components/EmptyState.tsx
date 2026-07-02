import React from "react";
import { Plus, Clipboard, Folder, Doc } from "./Icon";
import { useI18n } from "../i18n";

export type EmptyStateType = "no-libraries" | "no-contents" | "no-clipboard-contents";

export interface EmptyStateProps {
  type: EmptyStateType;
  onCreateLibrary?: () => void;
}

interface EmptyStateLayoutProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}

const EmptyStateLayout: React.FC<EmptyStateLayoutProps> = ({ icon, title, description, action }) => (
  <div className="flex flex-col items-center justify-center h-full w-full p-4 text-center">
    <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center mb-4">{icon}</div>
    <p className="text-xl font-semibold text-foreground mb-2">{title}</p>
    <p className="text-foreground-variant mb-4 max-w-sm">{description}</p>
    {action}
  </div>
);

export const EmptyState: React.FC<EmptyStateProps> = ({ type, onCreateLibrary }) => {
  const { t } = useI18n();

  switch (type) {
    case "no-libraries":
      return (
        <EmptyStateLayout
          icon={<Folder className="w-12 h-12 text-foreground" />}
          title={t("emptyState.noLibrariesTitle")}
          description={t("emptyState.noLibrariesDesc")}
          action={
            onCreateLibrary && (
              <button
                onClick={onCreateLibrary}
                className="flex items-center gap-1.5 p-4 bg-secondary text-lg uppercase text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
              >
                <Plus className="w-4 h-4" />
                {t("emptyState.createLibrary")}
              </button>
            )
          }
        />
      );
    case "no-contents":
      return (
        <EmptyStateLayout
          icon={<Doc className="w-12 h-12 text-foreground" />}
          title={t("emptyState.noContentsTitle")}
          description={t("emptyState.noContentsDesc")}
        />
      );
    case "no-clipboard-contents":
      return (
        <EmptyStateLayout
          icon={<Clipboard className="w-12 h-12 text-foreground" />}
          title={t("emptyState.noClipboardContentsTitle")}
          description={t("emptyState.noClipboardContentsDesc")}
        />
      );
    default:
      return null;
  }
};
