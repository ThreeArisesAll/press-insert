use serde::Serialize;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[derive(Default)]
pub enum PolishMode {
    Raw,
    #[default]
    Light,
    Structured,
    Formal,
}

impl PolishMode {
    pub fn display_name(&self) -> &'static str {
        match self {
            PolishMode::Raw => "Raw",
            PolishMode::Light => "Light Polish",
            PolishMode::Structured => "Clear Structure",
            PolishMode::Formal => "Formal",
        }
    }
}

// ── Language variant definitions ──────────────────────────────────────────────

/// Static variant definitions: `(language_name, &[(variant_key, display_name, is_default)])`.
///
/// The key set of all variant keys here MUST be identical to the match arms in
/// [`variant_guidance`]. A unit test asserts this invariant.
#[allow(clippy::type_complexity)]
pub(crate) const SUPPORTED_LANGUAGE_VARIANTS: &[(&str, &[(&str, &str, bool)])] = &[
    (
        "English",
        &[
            ("en-US", "English (United States)", true),
            ("en-GB", "English (United Kingdom)", false),
            ("en-AU", "English (Australia)", false),
            ("en-CA", "English (Canada)", false),
        ],
    ),
    ("简体中文", &[("zh-Hans-CN", "简体中文（中国大陆）", true)]),
    (
        "繁体中文",
        &[
            ("zh-Hant-TW", "繁體中文（台灣）", true),
            ("zh-Hant-HK", "繁體中文（香港）", false),
        ],
    ),
    (
        "Español",
        &[
            ("es-ES", "Español (España)", true),
            ("es-MX", "Español (México)", false),
            ("es-US", "Español (Estados Unidos)", false),
        ],
    ),
    (
        "Français",
        &[
            ("fr-FR", "Français (France)", true),
            ("fr-CA", "Français (Canada)", false),
        ],
    ),
    (
        "Português",
        &[
            ("pt-PT", "Português (Portugal)", true),
            ("pt-BR", "Português (Brasil)", false),
        ],
    ),
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantOption {
    pub key: String,
    pub display_name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantLanguage {
    pub name: String,
    pub variants: Vec<VariantOption>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportedVariants {
    pub languages: Vec<VariantLanguage>,
}

impl SupportedVariants {
    pub fn from_static() -> Self {
        let languages = SUPPORTED_LANGUAGE_VARIANTS
            .iter()
            .map(|(name, variants)| VariantLanguage {
                name: (*name).to_string(),
                variants: variants
                    .iter()
                    .map(|(key, display, is_default)| VariantOption {
                        key: (*key).to_string(),
                        display_name: (*display).to_string(),
                        is_default: *is_default,
                    })
                    .collect(),
            })
            .collect();
        Self { languages }
    }
}

/// Returns the prompt guidance text for a given variant key, or `None` if the key
/// is not a recognised language variant.
///
/// The guidance text is prompt-only data — it is NOT included in [`SupportedVariants`]
/// returned to the frontend. It is used exclusively by `context_premise` when
/// assembling the system prompt.
pub(crate) fn variant_guidance(variant_key: &str) -> Option<&'static str> {
    match variant_key {
        "en-US" => Some("English：use American English spelling and vocabulary (e.g., color, organize, elevator)."),
        "en-GB" => Some("English：use British English spelling and vocabulary (e.g., colour, organise, lift)."),
        "en-AU" => Some("English：use Australian English spelling and vocabulary (e.g., colour, organise, program)."),
        "en-CA" => Some("English：use Canadian English spelling and vocabulary (combines British spelling with American vocabulary)."),
        "zh-Hans-CN" => Some("简体中文：使用简体中文（中国大陆规范字形）。若最终输出包含中文，请统一使用简体字形。"),
        "zh-Hant-TW" => Some("繁体中文：使用繁體中文（台灣規範用字）。若最終輸出包含中文，請統一使用繁體字。"),
        "zh-Hant-HK" => Some("繁体中文：使用繁體中文（香港規範用字）。若最終輸出包含中文，請統一使用繁體字（香港慣用語）。"),
        "es-ES" => Some("Español：use Spanish (Spain) conventions (e.g., vosotros, ordenador)."),
        "es-MX" => Some("Español：use Spanish (Mexico) conventions (e.g., ustedes, computadora)."),
        "es-US" => Some("Español：use Spanish (US) conventions (e.g., ustedes, computadora, anglicisms)."),
        "fr-FR" => Some("Français：use French (France) conventions (e.g., week-end, courriel)."),
        "fr-CA" => Some("Français：use French (Canada) conventions (e.g., fin de semaine, courriel)."),
        "pt-PT" => Some("Português：use Portuguese (Portugal) conventions (e.g., ecrã, utilizador)."),
        "pt-BR" => Some("Português：use Portuguese (Brazil) conventions (e.g., tela, usuário)."),
        _ => None,
    }
}

use serde::Deserialize;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supported_variants_contains_six_languages_and_fourteen_variants() {
        let sv = SupportedVariants::from_static();
        assert_eq!(sv.languages.len(), 6, "expected 6 languages");
        let total: usize = sv.languages.iter().map(|l| l.variants.len()).sum();
        assert_eq!(total, 14, "expected 14 variants total");
    }

    #[test]
    fn each_language_has_exactly_one_default() {
        let sv = SupportedVariants::from_static();
        for lang in &sv.languages {
            let defaults = lang.variants.iter().filter(|v| v.is_default).count();
            assert_eq!(
                defaults, 1,
                "language {:?} should have exactly 1 default, got {}",
                lang.name, defaults
            );
        }
    }

    #[test]
    fn variant_guidance_returns_some_for_all_defined_variants() {
        // Every variant key in SUPPORTED_LANGUAGE_VARIANTS must have a guidance text.
        for &(_, variants) in SUPPORTED_LANGUAGE_VARIANTS {
            for &(key, _, _) in variants {
                assert!(
                    variant_guidance(key).is_some(),
                    "variant_guidance returned None for key {:?} — constant and function are out of sync",
                    key
                );
            }
        }
    }

    #[test]
    fn variant_guidance_returns_none_for_unknown_key() {
        assert!(variant_guidance("xx-XX").is_none());
        assert!(variant_guidance("").is_none());
    }

    #[test]
    fn variant_guidance_text_starts_with_language_name() {
        // Sanity: each guidance text starts with "{language_name}：" so context_premise
        // can use it directly as a sub-clause.
        assert!(variant_guidance("en-US").unwrap().starts_with("English："));
        assert!(variant_guidance("zh-Hans-CN")
            .unwrap()
            .starts_with("简体中文："));
        assert!(variant_guidance("zh-Hant-TW")
            .unwrap()
            .starts_with("繁体中文："));
    }

    #[test]
    fn supported_variants_from_static_has_expected_language_names() {
        let sv = SupportedVariants::from_static();
        let names: Vec<&str> = sv.languages.iter().map(|l| l.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "English",
                "简体中文",
                "繁体中文",
                "Español",
                "Français",
                "Português"
            ]
        );
    }

    #[test]
    fn supported_variants_serializes_to_camel_case_keys() {
        // The frontend TypeScript type expects camelCase field names.
        let sv = SupportedVariants::from_static();
        let value = serde_json::to_value(&sv).expect("SupportedVariants serializes to JSON");
        let first_lang = value["languages"].as_array().unwrap().first().unwrap();
        let first_variant = first_lang["variants"].as_array().unwrap().first().unwrap();
        assert!(
            first_variant.get("displayName").is_some(),
            "displayName key missing"
        );
        assert!(
            first_variant.get("isDefault").is_some(),
            "isDefault key missing"
        );
        assert!(
            first_variant.get("display_name").is_none(),
            "unexpected snake_case display_name"
        );
        assert!(
            first_variant.get("is_default").is_none(),
            "unexpected snake_case is_default"
        );
    }
}
