import React from "react";

export type ModalId =
  | "settingsCenter"
  | "userGuide"
  | "licenseManager"
  | "createContent"
  | "editContent"
  | "deleteContent"
  | "createLibrary"
  | "renameLibrary"
  | "deleteLibrary"
  | "clearLibrary"
  | "importExportWizard"
  | "fullTextEditor"
  | "templateVariables"
  | "findLostFiles";

export interface ModalDefinition {
  id: ModalId;
  component: React.LazyExoticComponent<React.ComponentType<any>>;
}

export const modalRegistry: ModalDefinition[] = [
  {
    id: "createLibrary",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.CreateLibraryModal }))),
  },
  {
    id: "renameLibrary",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.RenameLibraryModal }))),
  },
  {
    id: "deleteLibrary",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.DeleteLibraryModal }))),
  },
  {
    id: "clearLibrary",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.ClearLibraryModal }))),
  },
  {
    id: "importExportWizard",
    component: React.lazy(() =>
      import("../components/modals").then((m) => ({ default: m.LibraryImportExportWizardModal })),
    ),
  },
  {
    id: "settingsCenter",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.SettingsCenterModal }))),
  },
  {
    id: "createContent",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.CreateContentModal }))),
  },
  {
    id: "editContent",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.EditContentModal }))),
  },
  {
    id: "deleteContent",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.DeleteContentModal }))),
  },
  {
    id: "templateVariables",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.TemplateVariablesModal }))),
  },
  {
    id: "fullTextEditor",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.FullTextEditorModal }))),
  },
  {
    id: "findLostFiles",
    component: React.lazy(() => import("../components/modals").then((m) => ({ default: m.FindLostFilesModal }))),
  },

  {
    id: "userGuide",
    component: React.lazy(() =>
      import("../components/modals/UserGuideModal").then((m) => ({ default: m.UserGuideModal })),
    ),
  },

  {
    id: "licenseManager",
    component: React.lazy(() => import("../components/LicenseManager").then((m) => ({ default: m.LicenseManager }))),
  },
];
