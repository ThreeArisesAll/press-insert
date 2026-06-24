import { describe, it, expect } from "vitest";
import { deriveDefaultLanguageVariants, type SupportedVariants } from "../lib/types";

describe("deriveDefaultLanguageVariants", () => {
  const mockSupportedVariants: SupportedVariants = {
    languages: [
      {
        name: "English",
        variants: [
          { key: "en-US", displayName: "English (United States)", isDefault: true },
          { key: "en-GB", displayName: "English (United Kingdom)", isDefault: false },
          { key: "en-AU", displayName: "English (Australia)", isDefault: false },
          { key: "en-CA", displayName: "English (Canada)", isDefault: false },
        ],
      },
      { name: "简体中文", variants: [{ key: "zh-Hans-CN", displayName: "简体中文（中国大陆）", isDefault: true }] },
      {
        name: "繁体中文",
        variants: [
          { key: "zh-Hant-TW", displayName: "繁體中文（台灣）", isDefault: true },
          { key: "zh-Hant-HK", displayName: "繁體中文（香港）", isDefault: false },
        ],
      },
      {
        name: "Español",
        variants: [
          { key: "es-ES", displayName: "Español (España)", isDefault: true },
          { key: "es-MX", displayName: "Español (México)", isDefault: false },
          { key: "es-US", displayName: "Español (Estados Unidos)", isDefault: false },
        ],
      },
      {
        name: "Français",
        variants: [
          { key: "fr-FR", displayName: "Français (France)", isDefault: true },
          { key: "fr-CA", displayName: "Français (Canada)", isDefault: false },
        ],
      },
      {
        name: "Português",
        variants: [
          { key: "pt-PT", displayName: "Português (Portugal)", isDefault: true },
          { key: "pt-BR", displayName: "Português (Brasil)", isDefault: false },
        ],
      },
    ],
  };

  it("derives defaults from is_default=true variants for all 6 languages", () => {
    const result = deriveDefaultLanguageVariants(mockSupportedVariants);
    expect(result).toEqual({
      English: "en-US",
      简体中文: "zh-Hans-CN",
      繁体中文: "zh-Hant-TW",
      Español: "es-ES",
      Français: "fr-FR",
      Português: "pt-PT",
    });
  });

  it("returns empty object for empty supported variants", () => {
    const result = deriveDefaultLanguageVariants({ languages: [] });
    expect(result).toEqual({});
  });

  it("skips languages with no default variant", () => {
    const noDefault: SupportedVariants = {
      languages: [
        {
          name: "TestLang",
          variants: [
            { key: "tl-01", displayName: "Test 01", isDefault: false },
            { key: "tl-02", displayName: "Test 02", isDefault: false },
          ],
        },
      ],
    };
    const result = deriveDefaultLanguageVariants(noDefault);
    expect(result).toEqual({});
  });
});
