use std::sync::OnceLock;

use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderPreset {
    id: String,
    base_url: String,
    model: String,
    #[serde(default)]
    resource_id: String,
}

#[derive(Debug, Deserialize)]
struct ProviderPresets {
    asr: Vec<ProviderPreset>,
    llm: Vec<ProviderPreset>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct EffectiveProviderConfig {
    pub endpoint: String,
    pub model: String,
}

fn presets() -> &'static ProviderPresets {
    static PRESETS: OnceLock<ProviderPresets> = OnceLock::new();
    PRESETS.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/providerPresets.json"))
            .expect("provider presets JSON must be valid")
    })
}

fn preset(kind: &str, id: &str) -> Option<&'static ProviderPreset> {
    let entries = match kind {
        "asr" => &presets().asr,
        "llm" => &presets().llm,
        _ => return None,
    };
    entries.iter().find(|preset| preset.id == id)
}

fn override_or_default(value: Option<String>, default: &str) -> Option<String> {
    value
        .filter(|value| !value.trim().is_empty())
        .or_else(|| (!default.is_empty()).then(|| default.to_string()))
}

fn effective_config(
    kind: &str,
    id: &str,
    endpoint: Option<String>,
    model: Option<String>,
) -> Option<EffectiveProviderConfig> {
    let preset = preset(kind, id);
    let endpoint = override_or_default(endpoint, preset.map_or("", |preset| &preset.base_url))?;
    let model = override_or_default(model, preset.map_or("", |preset| &preset.model))?;
    Some(EffectiveProviderConfig { endpoint, model })
}

pub(crate) fn asr_config(
    id: &str,
    endpoint: Option<String>,
    model: Option<String>,
) -> Option<EffectiveProviderConfig> {
    effective_config("asr", id, endpoint, model)
}

pub(crate) fn llm_config(
    id: &str,
    endpoint: Option<String>,
    model: Option<String>,
) -> Option<EffectiveProviderConfig> {
    effective_config("llm", id, endpoint, model)
}

fn same_endpoint(a: &str, b: &str) -> bool {
    fn normalize(value: &str) -> &str {
        value
            .trim()
            .trim_end_matches('/')
            .trim_end_matches("/chat/completions")
            .trim_end_matches('/')
    }
    normalize(a).eq_ignore_ascii_case(normalize(b))
}

fn requires_api_key(kind: &str, id: &str, endpoint: Option<&str>) -> bool {
    let Some(default) = preset(kind, id)
        .map(|preset| preset.base_url.as_str())
        .filter(|default| !default.is_empty())
    else {
        return false;
    };
    endpoint
        .filter(|endpoint| !endpoint.trim().is_empty())
        .is_none_or(|endpoint| same_endpoint(endpoint, default))
}

pub(crate) fn asr_requires_api_key(id: &str, endpoint: Option<&str>) -> bool {
    if matches!(
        id,
        crate::asr::bailian::PROVIDER_ID | crate::asr::mimo::PROVIDER_ID
    ) {
        return true;
    }
    let Some(default) = preset("asr", id)
        .map(|preset| preset.base_url.as_str())
        .filter(|default| !default.is_empty())
    else {
        return false;
    };
    let Some(endpoint) = endpoint.filter(|endpoint| !endpoint.trim().is_empty()) else {
        return true;
    };
    // The setting accepts a base URL, /audio, or the full transcriptions URL.
    // Compare the resulting request targets so spelling the preset differently
    // cannot turn its required API Key into an optional field.
    match (
        crate::asr::whisper::transcription_url(endpoint),
        crate::asr::whisper::transcription_url(default),
    ) {
        (Ok(endpoint), Ok(default)) => {
            let endpoint = reqwest::Url::parse(&endpoint).expect("normalized ASR URL");
            let default = reqwest::Url::parse(&default).expect("normalized preset URL");
            endpoint.scheme() == default.scheme()
                && endpoint.host_str() == default.host_str()
                && endpoint.port_or_known_default() == default.port_or_known_default()
                && endpoint.path() == default.path()
        }
        _ => true,
    }
}

pub(crate) fn llm_requires_api_key(id: &str, endpoint: Option<&str>) -> bool {
    requires_api_key("llm", id, endpoint)
}

pub(crate) fn volcengine_resource_id(value: Option<String>) -> String {
    override_or_default(value, volcengine_default_resource_id()).unwrap_or_default()
}

pub(crate) fn volcengine_default_resource_id() -> &'static str {
    preset("asr", "volcengine")
        .map(|preset| preset.resource_id.as_str())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_defaults_and_user_overrides_resolve_consistently() {
        assert_eq!(
            asr_config("groq", None, None),
            Some(EffectiveProviderConfig {
                endpoint: "https://api.groq.com/openai/v1".into(),
                model: "whisper-large-v3-turbo".into(),
            })
        );
        assert_eq!(
            llm_config("deepseek", None, None),
            Some(EffectiveProviderConfig {
                endpoint: "https://api.deepseek.com/v1".into(),
                model: "deepseek-v4-flash".into(),
            })
        );
        assert_eq!(
            llm_config(
                "deepseek",
                Some("https://proxy.example/v1".into()),
                Some("custom-model".into())
            ),
            Some(EffectiveProviderConfig {
                endpoint: "https://proxy.example/v1".into(),
                model: "custom-model".into(),
            })
        );
        assert_eq!(
            llm_config("deepseek", Some(" ".into()), Some(String::new())),
            llm_config("deepseek", None, None)
        );
    }

    #[test]
    fn protocol_defaults_match_shared_presets() {
        let bailian = asr_config(crate::asr::bailian::PROVIDER_ID, None, None).unwrap();
        assert_eq!(bailian.endpoint, crate::asr::bailian::DEFAULT_ENDPOINT);
        assert_eq!(bailian.model, crate::asr::bailian::DEFAULT_MODEL);

        let mimo = asr_config(crate::asr::mimo::PROVIDER_ID, None, None).unwrap();
        assert_eq!(mimo.endpoint, "https://api.xiaomimimo.com/v1");
        assert_eq!(mimo.model, crate::asr::mimo::DEFAULT_MODEL);
        assert_eq!(volcengine_resource_id(None), "volc.bigasr.sauc.duration");
        assert_eq!(
            preset("llm", crate::polish::CODEX_OAUTH_PROVIDER_ID)
                .unwrap()
                .model,
            crate::polish::CODEX_DEFAULT_MODEL
        );
    }

    #[test]
    fn asr_key_policy_compares_the_actual_transcription_target() {
        assert!(asr_requires_api_key("whisper", None));
        assert!(asr_requires_api_key(
            "whisper",
            Some("https://api.openai.com/v1/audio/transcriptions")
        ));
        assert!(asr_requires_api_key(
            "whisper",
            Some("https://api.openai.com/v1/audio/")
        ));
        assert!(asr_requires_api_key(
            "whisper",
            Some("https://api.openai.com/v1/chat/completions")
        ));
        assert!(asr_requires_api_key(
            "whisper",
            Some("HTTPS://API.OPENAI.COM:443/v1/audio/transcriptions#ignored")
        ));
        assert!(asr_requires_api_key(
            "whisper",
            Some("https://api.openai.com/v1/audio/transcriptions?api-version=2024-12-01")
        ));
        assert!(asr_requires_api_key(
            "groq",
            Some("https://api.groq.com/openai/v1/audio/transcriptions")
        ));
        assert!(!asr_requires_api_key(
            "whisper",
            Some("http://localhost:8080/v1/audio/transcriptions")
        ));
        assert!(!asr_requires_api_key(
            "groq",
            Some("https://private.example/v1")
        ));
    }
}
