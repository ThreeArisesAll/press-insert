import React from "react";

// ========================================================================
// Modal Registry — single source of truth for modal component definitions.
// Adding a new modal: (1) add its id to the ModalId union, (2) create the
// component file, (3) register it below with React.lazy.
// ========================================================================

export type ModalId =
  | "settingsCenter"
  | "userGuide"
  | "licenseManager"
  | "createContent"
  | "editContent"
  | "deleteContent"
  | "moveContent"
  | "createLibrary"
  | "renameLibrary"
  | "deleteLibrary"
  | "clearLibrary"
  | "importExportWizard"
  | "fullTextEditor"
  | "templateVariables";

export interface ModalDefinition {
  id: ModalId;
  component: React.LazyExoticComponent<React.ComponentType<any>>;
}

class ModalRegistryClass {
  private registry = new Map<ModalId, ModalDefinition>();

  register(def: ModalDefinition): void {
    this.registry.set(def.id, def);
  }

  get(id: ModalId): ModalDefinition | undefined {
    return this.registry.get(id);
  }

  has(id: ModalId): boolean {
    return this.registry.has(id);
  }

  getAll(): ModalDefinition[] {
    return Array.from(this.registry.values());
  }

  getAllIds(): ModalId[] {
    return Array.from(this.registry.keys());
  }
}

export const modalRegistry = new ModalRegistryClass();

// ─── Register all modals ───────────────────────────────────────────────

// Modals from the components/modals barrel
modalRegistry.register({
  id: "createLibrary",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.CreateLibraryModal })),
  ),
});
modalRegistry.register({
  id: "renameLibrary",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.RenameLibraryModal })),
  ),
});
modalRegistry.register({
  id: "deleteLibrary",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.DeleteLibraryModal })),
  ),
});
modalRegistry.register({
  id: "clearLibrary",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.ClearLibraryModal })),
  ),
});
modalRegistry.register({
  id: "importExportWizard",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.LibraryImportExportWizardModal })),
  ),
});
modalRegistry.register({
  id: "settingsCenter",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.SettingsCenterModal })),
  ),
});
modalRegistry.register({
  id: "createContent",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.CreateContentModal })),
  ),
});
modalRegistry.register({
  id: "editContent",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.EditContentModal })),
  ),
});
modalRegistry.register({
  id: "deleteContent",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.DeleteContentModal })),
  ),
});
modalRegistry.register({
  id: "moveContent",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.MoveContentModal })),
  ),
});
modalRegistry.register({
  id: "templateVariables",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.TemplateVariablesModal })),
  ),
});
modalRegistry.register({
  id: "fullTextEditor",
  component: React.lazy(() =>
    import("../components/modals").then((m) => ({ default: m.FullTextEditorModal })),
  ),
});

// UserGuideModal lives in its own file (not in the modals barrel)
modalRegistry.register({
  id: "userGuide",
  component: React.lazy(() =>
    import("../components/modals/UserGuideModal").then((m) => ({ default: m.UserGuideModal })),
  ),
});

// LicenseManager lives in src/components directly
modalRegistry.register({
  id: "licenseManager",
  component: React.lazy(() =>
    import("../components/LicenseManager").then((m) => ({ default: m.LicenseManager })),
  ),
});
