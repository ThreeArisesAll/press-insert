import { invokeOrMock } from "./_invoke";
import type { StyleSystemPrompts, UserPreferences } from "../lib/types";
import {
  mockDefaultStyleSystemPrompts,
  mockSettings,
  mockStylePacks,
  setMockSettings,
  setMockStylePacks,
  syncMockSettingsFromStylePacks,
} from "./_mocks";

export function getSettings(): Promise<UserPreferences> {
  return invokeOrMock("get_settings", undefined, () => ({ ...mockSettings }));
}

export function getDefaultStyleSystemPrompts(): Promise<StyleSystemPrompts> {
  return invokeOrMock("get_default_style_system_prompts", undefined, () => ({ ...mockDefaultStyleSystemPrompts }));
}

export function setSettings(prefs: UserPreferences): Promise<void> {
  return invokeOrMock("set_settings", { prefs }, () => {
    setMockSettings({ ...prefs });
    setMockStylePacks(
      mockStylePacks.map((pack) => {
        if (pack.kind === "builtin") {
          return {
            ...pack,
            enabled: prefs.enabledModes.includes(pack.baseMode),
            prompt: prefs.styleSystemPrompts[pack.baseMode],
          };
        }
        return { ...pack };
      }),
    );
    syncMockSettingsFromStylePacks();
    return undefined;
  });
}
