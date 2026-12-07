import AppKit
import SwiftUI
import PressInsertCore
import PressInsertMac

struct SettingsView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Picker("", selection: $model.settingsTab) {
                Text(model.tr("general")).tag(0)
                Text(model.tr("rapid")).tag(1)
                Text(model.tr("aiEngine")).tag(2)
            }
            .pickerStyle(.segmented)
            .padding()
            Group {
                if model.settingsTab == 0 { general }
                else if model.settingsTab == 1 { rapid }
                else { ai }
            }
            .padding(.horizontal)
            Divider()
            HStack {
                Button(model.tr("guide")) { model.showGuide = true }
                Button(model.premium ? "Pro" : model.tr("pro")) { model.showLicense = true }
                Link(model.tr("bug"), destination: URL(string: Limits.bugReportURL)!)
                Spacer()
                Text("0.2.29").foregroundStyle(.secondary)
                Button(model.tr("cancel")) { model.showSettings = false }
            }
            .padding()
        }
        .frame(width: 640, height: 560)
        .onAppear {
            model.separatorDraft = model.separatorDisplay
            model.sentenceDraft = model.sentenceEndDisplay
        }
    }

    private var general: some View {
        Form {
            Toggle(model.tr("launch"), isOn: Binding(get: { model.preferences.launchAtLogin }, set: { value in
                model.preferences.launchAtLogin = value
                try? LoginItem.setEnabled(value)
                model.savePreferences()
            }))
            Toggle(model.tr("minimized"), isOn: $model.preferences.startMinimized).disabled(!model.preferences.launchAtLogin)
            Toggle(model.tr("quickBar"), isOn: $model.preferences.quickSettings)
            Picker(model.tr("theme"), selection: $model.preferences.theme) {
                Text(model.tr("themeSystem")).tag(ThemeChoice.system)
                Text(model.tr("themeLight")).tag(ThemeChoice.light)
                Text(model.tr("themeDark")).tag(ThemeChoice.dark)
            }
            Picker(model.tr("layoutMode"), selection: Binding(get: { model.layoutMode }, set: { model.setLayoutMode($0) })) {
                Text(model.tr("layoutSingle")).tag(AppLayoutMode.single)
                Text(model.tr("layoutSplit")).tag(AppLayoutMode.split)
            }
            Picker(model.tr("language"), selection: $model.preferences.locale) {
                ForEach(L10n.locales, id: \.self) { Text($0).tag($0) }
            }
            Picker(model.tr("window"), selection: Binding(get: { model.windowBehavior.macOSPresentation }, set: { model.windowBehavior = $0; try? model.database.setSetting("window_behavior", $0.rawValue); model.applyWindowBehavior() })) {
                Text(model.tr("normal")).tag(WindowBehavior.normal)
                Text(model.tr("top")).tag(WindowBehavior.alwaysOnTop)
            }
            Toggle(model.tr("sound"), isOn: $model.preferences.soundEnabled)
            Toggle(model.tr("tooltips"), isOn: $model.preferences.tooltips)
            Text(model.tr("accessibility"))
            Button(model.tr("grant")) { AccessibilityPermission.prompt() }
                .disabled(AccessibilityPermission.isTrusted)
        }
        .onChange(of: model.preferences.soundEnabled) { _ in model.savePreferences() }
        .onChange(of: model.preferences.theme) { _ in model.savePreferences() }
        .onChange(of: model.preferences.locale) { _ in model.savePreferences() }
        .onChange(of: model.preferences.quickSettings) { _ in model.savePreferences() }
        .onChange(of: model.preferences.tooltips) { _ in model.savePreferences() }
        .onChange(of: model.preferences.startMinimized) { _ in model.savePreferences() }
    }

    private var rapid: some View {
        Form {
            Text("Libraries \(model.libraries.count) · Contents \(model.contents.count)")
            Toggle(model.tr("separator"), isOn: $model.preferences.separatorGroup)
            TextField("Separator", text: $model.separatorDraft)
            TextField("Sentence end", text: $model.sentenceDraft)
            HStack {
                Button(model.tr("import")) { model.importArchive(overwrite: false) }.disabled(!model.premium)
                Button(model.tr("export")) { model.exportArchive() }.disabled(!model.premium)
                Button(model.tr("findLost")) { model.findLost(directories: nil) }
            }
            if !model.lostFiles.isEmpty {
                Text("Relinked \(model.lostFiles.count)")
            }
            Button(model.tr("save")) {
                model.preferences.separatorGroup = model.preferences.separatorGroup
                model.saveSeparator(display: model.separatorDraft, sentence: model.sentenceDraft)
                model.savePreferences()
            }
        }
    }

    private var ai: some View {
        Form {
            ForEach(model.aiConfig.providers.indices, id: \.self) { index in
                TextField("Name", text: Binding(get: { model.aiConfig.providers[index].name }, set: { model.aiConfig.providers[index].name = $0 }))
                TextField("Model", text: Binding(get: { model.aiConfig.providers[index].model }, set: { model.aiConfig.providers[index].model = $0 }))
                TextField("Base URL", text: Binding(get: { model.aiConfig.providers[index].apiBaseURL }, set: { model.aiConfig.providers[index].apiBaseURL = $0 }))
                SecureField("API key", text: Binding(get: { model.aiConfig.providers[index].apiKey }, set: { model.aiConfig.providers[index].apiKey = $0 }))
            }
            Button("Add provider") {
                model.aiConfig.providers.append(AIProviderRecord(id: UUID().uuidString, name: "Provider", providerType: "openai", apiBaseURL: "https://api.openai.com/v1", model: "gpt-4o-mini"))
            }
            ForEach(AIActionKind.allCases, id: \.rawValue) { kind in
                Picker(kind.rawValue, selection: Binding(get: { model.aiConfig.bindings[kind] ?? nil }, set: { model.aiConfig.bindings[kind] = $0 })) {
                    Text("Unbound").tag(String?.none)
                    ForEach(model.aiConfig.providers, id: \.id) { provider in
                        Text(provider.name).tag(Optional(provider.id))
                    }
                }
            }
            TextField("Translation languages", text: Binding(get: { model.aiConfig.params.translationLanguages.joined(separator: ", ") }, set: { model.aiConfig.params.translationLanguages = $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } }))
            TextField("Writing tone", text: $model.aiConfig.params.writingTone)
            TextField("Writing prompt override", text: Binding(get: { model.aiConfig.params.writingOverride ?? "" }, set: { model.aiConfig.params.writingOverride = $0.isEmpty ? nil : $0 }))
            Button("Add custom action") {
                model.aiConfig.custom.append(CustomAIAction(id: UUID().uuidString, name: "Custom", description: "", enabled: true, providerID: model.aiConfig.providers.first?.id, systemPrompt: "Follow the user template.", userPrompt: "{{input}}", variableDefaults: [:]))
            }
            Button(model.tr("save")) { model.saveAI() }
        }
    }
}

extension AppModel {
    var separatorDisplay: String { separator == " " ? "" : separator }
    var sentenceEndDisplay: String { sentenceEnd }
    func saveSeparator(display: String, sentence: String) {
        let stored = display.isEmpty ? " " : String(display.prefix(24))
        let ending = String(sentence.prefix(24))
        try? database.setSetting("pi_multi_token_separator", stored)
        try? database.setSetting("pi_multi_token_sentence_end", ending)
        reload()
    }
}
