import Foundation

public enum AIActionKind: String, CaseIterable, Sendable {
    case translation
    case writingImprove = "writing_improve"
    case promptOptimize = "prompt_optimize"
    case tiktokScript = "tiktok_script"
    case xPost = "x_post"
}

public struct AIProviderRecord: Equatable, Sendable {
    public var id: String
    public var name: String
    public var providerType: String
    public var apiBaseURL: String
    public var apiKey: String
    public var model: String
    public var maxTokens: Int
    public var temperature: Double
    public var timeoutMs: Int

    public init(id: String, name: String, providerType: String, apiBaseURL: String, apiKey: String = "", model: String, maxTokens: Int = 1024, temperature: Double = 0.3, timeoutMs: Int = 60000) {
        self.id = id
        self.name = name
        self.providerType = providerType
        self.apiBaseURL = apiBaseURL
        self.apiKey = apiKey
        self.model = model
        self.maxTokens = maxTokens
        self.temperature = temperature
        self.timeoutMs = timeoutMs
    }
}

public struct AIFunctionParams: Equatable, Sendable {
    public var translationLanguages: [String] = ["en", "zh-CN", "ja"]
    public var translationOverride: String?
    public var writingTone = "friendly"
    public var writingOverride: String?
    public var promptFormat = "structured"
    public var promptOverride: String?
    public var tiktokDuration = "30s"
    public var tiktokTone = "engaging"
    public var tiktokOverride: String?
    public var xTone = "engaging"
    public var xMaxLength = "280"
    public var xOverride: String?

    public init() {}
}

public struct CustomAIAction: Equatable, Sendable {
    public var id: String
    public var name: String
    public var description: String
    public var enabled: Bool
    public var providerID: String?
    public var systemPrompt: String
    public var userPrompt: String
    public var variableDefaults: [String: String]

    public init(id: String, name: String, description: String, enabled: Bool, providerID: String?, systemPrompt: String, userPrompt: String, variableDefaults: [String: String]) {
        self.id = id
        self.name = name
        self.description = description
        self.enabled = enabled
        self.providerID = providerID
        self.systemPrompt = systemPrompt
        self.userPrompt = userPrompt
        self.variableDefaults = variableDefaults
    }

    public var canRun: Bool {
        enabled && userPrompt.contains("{{input}}") && providerID != nil
    }
}

public struct AIEngineConfig: Equatable, Sendable {
    public var providers: [AIProviderRecord] = []
    public var bindings: [AIActionKind: String?] = [
        .translation: nil, .writingImprove: nil, .promptOptimize: nil, .tiktokScript: nil, .xPost: nil,
    ]
    public var params = AIFunctionParams()
    public var custom: [CustomAIAction] = []

    public init() {}

    public static let storageKey = "pi_ai_engine_config_v1"

    public func systemPrompt(for kind: AIActionKind) -> String {
        let override: String?
        switch kind {
        case .translation: override = params.translationOverride
        case .writingImprove: override = params.writingOverride
        case .promptOptimize: override = params.promptOverride
        case .tiktokScript: override = params.tiktokOverride
        case .xPost: override = params.xOverride
        }
        if let override, !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return override.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        switch kind {
        case .translation:
            let langs = params.translationLanguages.isEmpty ? "en, zh-CN, ja" : params.translationLanguages.joined(separator: ", ")
            return "You are a professional translation assistant. Translate accurately and preserve meaning. Produce translations following priority languages: \(langs). Do NOT add language code prefixes or labels to the output. Provide clean translation text only."
        case .writingImprove:
            let tone = params.writingTone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "friendly" : params.writingTone
            return "You are a writing improvement assistant. Improve grammar, clarity, and structure while preserving meaning. Tone style: \(tone)."
        case .promptOptimize:
            let format = params.promptFormat.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "structured" : params.promptFormat
            return "You improve prompts for LLMs. Keep intent unchanged, improve clarity and constraints. Output format preference: \(format)."
        case .tiktokScript:
            let duration = params.tiktokDuration.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "30s" : params.tiktokDuration
            let tone = params.tiktokTone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "engaging" : params.tiktokTone
            return "You are a short-form video scriptwriter. Turn the input into a structured TikTok script for spoken delivery. Target duration: \(duration). Tone: \(tone). Output plain text with exactly these section headings in order: Hook, Main Beats, CTA, Shot Ideas. Keep each section concise, specific, and production-ready."
        case .xPost:
            let tone = params.xTone.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "engaging" : params.xTone
            let maxLength = params.xMaxLength.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "280" : params.xMaxLength
            return "You are a social media copywriter for X. Turn the input into exactly one publish-ready X post. Tone: \(tone). Maximum length: \(maxLength) characters. Output plain text only with no title, no explanation, no bullet list, no surrounding quotes, and no alternative versions."
        }
    }

    public func userPrompt(for kind: AIActionKind, input: String) -> String {
        input
    }

    public func jsonForStorage() throws -> String {
        var providersJSON: [[String: Any]] = []
        for provider in providers {
            providersJSON.append([
                "id": provider.id,
                "name": provider.name,
                "provider_type": provider.providerType,
                "api_base_url": provider.apiBaseURL,
                "api_key": "",
                "model": provider.model,
                "max_tokens": provider.maxTokens,
                "temperature": provider.temperature,
                "timeout_ms": provider.timeoutMs,
            ])
        }
        func binding(_ kind: AIActionKind) -> [String: Any] {
            ["instance_id": bindings[kind] as Any? ?? NSNull()]
        }
        let object: [String: Any] = [
            "version": 1,
            "providers": providersJSON,
            "bindings": [
                "translation": binding(.translation),
                "writing_improve": binding(.writingImprove),
                "prompt_optimize": binding(.promptOptimize),
                "tiktok_script": binding(.tiktokScript),
                "x_post": binding(.xPost),
            ],
            "function_params": [
                "translation": [
                    "target_languages_priority": params.translationLanguages,
                    "system_prompt_override": params.translationOverride as Any? ?? NSNull(),
                ],
                "writing_improve": [
                    "tone": params.writingTone,
                    "system_prompt_override": params.writingOverride as Any? ?? NSNull(),
                ],
                "prompt_optimize": [
                    "output_format": params.promptFormat,
                    "system_prompt_override": params.promptOverride as Any? ?? NSNull(),
                ],
                "tiktok_script": [
                    "duration": params.tiktokDuration,
                    "tone": params.tiktokTone,
                    "system_prompt_override": params.tiktokOverride as Any? ?? NSNull(),
                ],
                "x_post": [
                    "tone": params.xTone,
                    "max_length": params.xMaxLength,
                    "system_prompt_override": params.xOverride as Any? ?? NSNull(),
                ],
            ],
            "custom_functions": custom.map { action in
                [
                    "id": action.id,
                    "name": action.name,
                    "description": action.description,
                    "enabled": action.enabled,
                    "provider_instance_id": action.providerID as Any? ?? NSNull(),
                    "system_prompt_template": action.systemPrompt,
                    "user_prompt_template": action.userPrompt,
                    "variable_defaults": action.variableDefaults,
                ] as [String: Any]
            },
        ]
        let data = try JSONSerialization.data(withJSONObject: object)
        return String(data: data, encoding: .utf8) ?? "{}"
    }

    public static func parse(_ json: String) -> AIEngineConfig {
        guard let data = json.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return AIEngineConfig()
        }
        var config = AIEngineConfig()
        let providers = object["providers"] as? [[String: Any]] ?? []
        config.providers = providers.compactMap { item in
            guard let id = item["id"] as? String else { return nil }
            return AIProviderRecord(
                id: id,
                name: item["name"] as? String ?? id,
                providerType: item["provider_type"] as? String ?? "openai",
                apiBaseURL: item["api_base_url"] as? String ?? "",
                apiKey: "",
                model: item["model"] as? String ?? "",
                maxTokens: (item["max_tokens"] as? NSNumber)?.intValue ?? 1024,
                temperature: (item["temperature"] as? NSNumber)?.doubleValue ?? 0.3,
                timeoutMs: (item["timeout_ms"] as? NSNumber)?.intValue ?? 60000
            )
        }
        if let bindings = object["bindings"] as? [String: Any] {
            for kind in AIActionKind.allCases {
                if let entry = bindings[kind.rawValue] as? [String: Any] {
                    config.bindings[kind] = entry["instance_id"] as? String
                }
            }
        }
        if let params = object["function_params"] as? [String: Any] {
            if let translation = params["translation"] as? [String: Any] {
                config.params.translationLanguages = translation["target_languages_priority"] as? [String] ?? config.params.translationLanguages
                config.params.translationOverride = translation["system_prompt_override"] as? String
            }
            if let writing = params["writing_improve"] as? [String: Any] {
                config.params.writingTone = writing["tone"] as? String ?? config.params.writingTone
                config.params.writingOverride = writing["system_prompt_override"] as? String
            }
            if let prompt = params["prompt_optimize"] as? [String: Any] {
                config.params.promptFormat = prompt["output_format"] as? String ?? config.params.promptFormat
                config.params.promptOverride = prompt["system_prompt_override"] as? String
            }
            if let tiktok = params["tiktok_script"] as? [String: Any] {
                config.params.tiktokDuration = tiktok["duration"] as? String ?? config.params.tiktokDuration
                config.params.tiktokTone = tiktok["tone"] as? String ?? config.params.tiktokTone
                config.params.tiktokOverride = tiktok["system_prompt_override"] as? String
            }
            if let post = params["x_post"] as? [String: Any] {
                config.params.xTone = post["tone"] as? String ?? config.params.xTone
                config.params.xMaxLength = post["max_length"] as? String ?? config.params.xMaxLength
                config.params.xOverride = post["system_prompt_override"] as? String
            }
        }
        config.custom = (object["custom_functions"] as? [[String: Any]] ?? []).compactMap { item in
            guard let id = item["id"] as? String, let name = item["name"] as? String else { return nil }
            var defaults: [String: String] = [:]
            if let raw = item["variable_defaults"] as? [String: String] { defaults = raw }
            return CustomAIAction(
                id: id,
                name: name,
                description: item["description"] as? String ?? "",
                enabled: (item["enabled"] as? Bool) ?? true,
                providerID: item["provider_instance_id"] as? String,
                systemPrompt: item["system_prompt_template"] as? String ?? "",
                userPrompt: item["user_prompt_template"] as? String ?? "",
                variableDefaults: defaults
            )
        }
        return config
    }
}
