import { invokeOrMock } from "./_invoke";
import type { PolishMode, StylePack, StylePackRuntimeDiagnostics } from "../lib/types";
import {
  cloneMockStylePacks,
  cloneStylePack,
  composeMockStylePackRuntimeDiagnostics,
  createBuiltinStylePacks,
  makeMockStylePack,
  mockDefaultStyleSystemPrompts,
  mockSettings,
  mockStylePacks,
  setMockSettings,
  setMockStylePacks,
  syncMockSettingsFromStylePacks,
} from "./_mocks";

export function setDefaultPolishMode(mode: PolishMode): Promise<void> {
  return invokeOrMock("set_default_polish_mode", { mode }, () => {
    const packId = `builtin.${mode}`;
    setMockStylePacks(
      mockStylePacks.map((pack) => ({
        ...pack,
        enabled: pack.id === packId ? true : pack.enabled,
        active: pack.id === packId,
      })),
    );
    setMockSettings({ ...mockSettings, activeStylePackId: packId });
    syncMockSettingsFromStylePacks();
    return undefined;
  });
}

export function setStyleEnabled(mode: PolishMode, enabled: boolean): Promise<void> {
  return invokeOrMock("set_style_enabled", { mode, enabled }, () => {
    const packId = `builtin.${mode}`;
    setMockStylePacks(mockStylePacks.map((pack) => (pack.id === packId ? { ...pack, enabled } : { ...pack })));
    syncMockSettingsFromStylePacks();
    return undefined;
  });
}

export function listStylePacks(): Promise<StylePack[]> {
  return invokeOrMock("list_style_packs", undefined, () => cloneMockStylePacks());
}

export function saveStylePack(stylePack: StylePack): Promise<StylePack> {
  return invokeOrMock("save_style_pack", { stylePack }, () => {
    setMockStylePacks(mockStylePacks.map((pack) => (pack.id === stylePack.id ? cloneStylePack(stylePack) : pack)));
    syncMockSettingsFromStylePacks();
    return cloneStylePack(mockStylePacks.find((pack) => pack.id === stylePack.id) ?? stylePack);
  });
}

export function createStylePackFromTemplate(template: StylePack): Promise<StylePack> {
  return invokeOrMock("create_style_pack_from_template", { template }, () => {
    const created: StylePack = {
      ...cloneStylePack(template),
      id: `custom-mock-${Date.now()}`,
      kind: "custom",
      active: false,
      enabled: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setMockStylePacks([...mockStylePacks, created]);
    return cloneStylePack(created);
  });
}

export function previewStylePackRuntime(stylePack: StylePack): Promise<StylePackRuntimeDiagnostics> {
  return invokeOrMock("preview_style_pack_runtime", { stylePack }, () =>
    composeMockStylePackRuntimeDiagnostics(stylePack),
  );
}

export function setActiveStylePack(id: string): Promise<StylePack> {
  return invokeOrMock("set_active_style_pack", { id }, () => {
    setMockStylePacks(
      mockStylePacks.map((pack) => ({
        ...pack,
        enabled: pack.id === id ? true : pack.enabled,
        active: pack.id === id,
      })),
    );
    setMockSettings({ ...mockSettings, activeStylePackId: id });
    syncMockSettingsFromStylePacks();
    return cloneStylePack(mockStylePacks.find((pack) => pack.id === id)!);
  });
}

export function setStylePackEnabled(id: string, enabled: boolean): Promise<StylePack[]> {
  return invokeOrMock("set_style_pack_enabled", { id, enabled }, () => {
    setMockStylePacks(mockStylePacks.map((pack) => (pack.id === id ? { ...pack, enabled } : { ...pack })));
    syncMockSettingsFromStylePacks();
    return cloneMockStylePacks();
  });
}

export function resetBuiltinStylePack(id: string): Promise<StylePack> {
  return invokeOrMock("reset_builtin_style_pack", { id }, () => {
    const builtinDefaults = createBuiltinStylePacks(mockDefaultStyleSystemPrompts);
    const current = mockStylePacks.find((pack) => pack.id === id);
    const reset = builtinDefaults.find((pack) => pack.id === id);
    if (!current || !reset) {
      throw new Error(`style pack not found: ${id}`);
    }
    setMockStylePacks(
      mockStylePacks.map((pack) =>
        pack.id === id ? { ...reset, enabled: current.enabled, active: current.active } : pack,
      ),
    );
    syncMockSettingsFromStylePacks();
    return cloneStylePack(mockStylePacks.find((pack) => pack.id === id)!);
  });
}

export function deleteStylePack(id: string): Promise<void> {
  return invokeOrMock("delete_style_pack", { id }, () => {
    setMockStylePacks(mockStylePacks.filter((pack) => pack.id !== id));
    syncMockSettingsFromStylePacks();
    return undefined;
  });
}

export function importStylePackFromZip(zipPath: string): Promise<StylePack> {
  return invokeOrMock("import_style_pack_from_zip", { zipPath }, () => {
    const seed = Date.now();
    const pack = {
      ...makeMockStylePack(
        `custom.mock-${seed}`,
        "custom",
        "light",
        "自定义风格包",
        `从 ${zipPath.split(/[\\\\/]/).pop() || "ZIP"} 导入的自定义风格包`,
        "你是一个负责把口述整理成清晰、利落、适合社区分享文本的编辑，请完整保留事实，不要补充原文没有的信息。",
        ["自定义", "ZIP"],
      ),
      author: "Custom ZIP",
    };
    setMockStylePacks([pack, ...mockStylePacks]);
    syncMockSettingsFromStylePacks();
    return cloneStylePack(pack);
  });
}

export function exportStylePackToZip(id: string, targetPath: string): Promise<string> {
  return invokeOrMock("export_style_pack_to_zip", { id, targetPath }, () => targetPath);
}
