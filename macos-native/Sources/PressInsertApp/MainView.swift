import AppKit
import AVKit
import PressInsertCore
import PressInsertMac
import SwiftUI

struct MainView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                libraryBar
                searchBar
                if model.preferences.quickSettings { quickBar }
                contentList
            }
            .background(Color(nsColor: .windowBackgroundColor))
            if model.quickActive { quickOverlay }
            if model.menuContentID != nil { contextMenu }
            if let toast = model.toast {
                Text(toast).padding(10).background(.thinMaterial).clipShape(RoundedRectangle(cornerRadius: 8)).padding(.bottom, 16)
            }
        }
        .environment(\.locale, Locale(identifier: model.preferences.locale))
        .preferredColorScheme(scheme)
        .background(WindowAccessor { model.attach(window: $0) })
        .sheet(item: dialogBinding) { dialog in
            dialogView(dialog)
        }
        .sheet(isPresented: $model.showSettings) { SettingsView(model: model) }
        .sheet(isPresented: $model.showGuide) { GuideView(model: model) }
        .sheet(isPresented: $model.showOnboarding) { OnboardingView(model: model) }
        .sheet(isPresented: $model.showLicense) { LicenseView(model: model) }
    }

    private var scheme: ColorScheme? {
        switch model.preferences.theme {
        case .light: return .light
        case .dark: return .dark
        case .system: return nil
        }
    }

    private var dialogBinding: Binding<Dialog?> {
        Binding(get: { model.dialog }, set: { model.dialog = $0 })
    }

    private var libraryBar: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(model.displayedLibraries) { library in
                    AXButton(title: library.name, identifier: "desktop-e2e-library-\(library.id)", prominent: library.id == model.selectedLibraryID) {
                        model.selectLibrary(library.id)
                    }
                    .frame(height: 28)
                    .contextMenu {
                        if library.kind == .custom {
                            Button(model.tr("edit")) { model.draftName = library.name; model.dialog = .renameLibrary(library.id) }
                            Button(model.tr("delete")) { model.dialog = .deleteLibrary(library.id) }
                        }
                        Button(model.tr("delete")) { model.dialog = .clearLibrary(library.id) }
                    }
                }
                AXButton(title: model.tr("createLibrary"), identifier: "desktop-e2e-create-library", prominent: true) {
                    model.draftName = ""
                    model.dialog = .createLibrary
                }
                .frame(width: 120, height: 28)
            }
            .padding(8)
        }
    }

    private var searchBar: some View {
        HStack {
            TextField(model.tr("search"), text: $model.search.query).textFieldStyle(.roundedBorder)
            Picker("", selection: Binding(get: { model.search.scopeIsGlobal }, set: { model.search.scopeIsGlobal = $0 })) {
                Text(model.tr("scopeCurrent")).tag(false)
                Text(model.tr("scopeGlobal")).tag(true)
            }.frame(width: 150)
            kindToggle(.text, model.tr("text"))
            kindToggle(.url, model.tr("url"))
            kindToggle(.file, model.tr("file"))
            Picker("", selection: Binding(get: { model.preferences.sortMode }, set: { model.preferences.sortMode = $0; model.savePreferences() })) {
                Text(model.tr("manual")).tag(SortMode.manual.rawValue)
                Text("Type").tag(SortMode.contentType.rawValue)
                Text("Note").tag(SortMode.note.rawValue)
                Text("Rapid ID").tag(SortMode.rapidID.rawValue)
                Text("Alias").tag(SortMode.rapidAlias.rawValue)
            }.frame(width: 120)
            if model.preferences.sortMode != SortMode.manual.rawValue {
                Button(model.preferences.sortDirection == "asc" ? "↑" : "↓") {
                    model.preferences.sortDirection = model.preferences.sortDirection == "asc" ? "desc" : "asc"
                    model.savePreferences()
                }
            }
            AXButton(title: model.tr("createContent"), identifier: "desktop-e2e-create-content") {
                model.editingID = nil
                model.createKind = .text
                model.draftText = ""
                model.draftAlias = ""
                model.draftNote = ""
                model.draftTags = ""
                model.draftURL = ""
                model.draftFile = ""
                model.dialog = .createContent
            }
            .frame(width: 120, height: 28)
        }
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
    }

    private func kindToggle(_ kind: ContentKind, _ title: String) -> some View {
        Toggle(title, isOn: Binding(get: { model.search.kinds.contains(kind) }, set: { on in
            if on { model.search.kinds.append(kind) } else { model.search.kinds.removeAll { $0 == kind } }
        })).toggleStyle(.checkbox)
    }

    private var quickBar: some View {
        HStack {
            Button(model.preferences.theme.rawValue) {
                let all = ThemeChoice.allCases
                let index = all.firstIndex(of: model.preferences.theme) ?? 0
                model.preferences.theme = all[(index + 1) % all.count]
                model.savePreferences()
            }
            Button(model.windowBehavior.macOSPresentation == .alwaysOnTop ? model.tr("top") : model.tr("normal")) { model.cycleWindow() }
            Button(model.preferences.soundEnabled ? model.tr("sound") : model.tr("sound")) { model.preferences.soundEnabled.toggle(); model.savePreferences() }
            Button(model.tr("separator")) { model.preferences.separatorGroup.toggle(); model.savePreferences() }
            Button(model.tr("findLost")) { model.findLost(directories: nil) }
            Spacer()
            Button(model.tr("settings")) { model.showSettings = true }
        }
        .padding(.horizontal, 8)
        .padding(.bottom, 6)
    }

    private var contentList: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(model.displayedContents) { content in
                    ContentCardView(
                        content: content,
                        selected: model.selection.contains(content.id),
                        focused: model.focusID == content.id,
                        swapping: model.swapIDs.contains(content.id),
                        onLeft: { model.click(content.id, flags: $0) },
                        onMiddle: { model.middleClick(content.id) },
                        onRight: { model.menuContentID = content.id },
                        onStar: { model.toggleStar(model.selection.contains(content.id) ? model.selection : [content.id]) },
                        onSwap: {
                            if model.selection.contains(content.id) { model.swapIDs = model.selection }
                            else { model.swapIDs = [content.id] }
                        }
                    )
                    .frame(height: 76)
                    .help(model.preferences.tooltips ? content.previewText : "")
                }
            }
        }
    }

    private var quickOverlay: some View {
        VStack(spacing: 6) {
            Text(model.quickError ?? ((model.quickTokens + [model.quickBuffer]).filter { !$0.isEmpty }.joined(separator: " + ")))
                .font(.system(.title3, design: .monospaced))
                .accessibilityIdentifier("desktop-e2e-quick-insert-preview")
            if model.quickError == nil {
                Text(previewText).lineLimit(3).foregroundStyle(.secondary)
            }
        }
        .padding(20)
        .frame(minWidth: 280)
        .background(.regularMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .shadow(radius: 12)
    }

    private var previewText: String {
        var rows: [ContentRecord] = []
        for token in model.quickTokens + (model.quickBuffer.isEmpty ? [] : [model.quickBuffer]) {
            let rapid: RapidToken = token.allSatisfy(\.isNumber) ? .id(Int64(token) ?? 0) : .alias(token.lowercased())
            if let row = model.contents.first(where: { content in
                switch rapid {
                case .id(let id): return content.rapidID == id
                case .alias(let alias): return content.rapidAlias?.lowercased() == alias
                }
            }) { rows.append(row) }
        }
        return rows.map(\.previewText).joined(separator: model.preferences.separatorGroup ? " " : "")
    }

    private var contextMenu: some View {
        VStack(alignment: .leading, spacing: 4) {
            FocusIdentifier(identifier: "desktop-e2e-content-menu-insert")
            AXButton(title: model.tr("insert"), identifier: "desktop-e2e-content-menu-insert") { model.menuInsert() }
            Button(model.tr("star")) { if let id = model.menuContentID { model.toggleStar([id]) }; model.menuContentID = nil }
            Button(model.tr("swap")) { if let id = model.menuContentID { model.swapIDs = model.selection.contains(id) ? model.selection : [id] }; model.menuContentID = nil }
            Button(model.tr("edit")) { editMenu(); model.menuContentID = nil }
            Button(model.tr("duplicate")) { model.duplicateSelection(); model.menuContentID = nil }
            Button(model.tr("delete")) { if let id = model.menuContentID { model.dialog = .deleteContent(model.selection.contains(id) ? model.selection : [id]) }; model.menuContentID = nil }
            if let id = model.menuContentID, model.contents.first(where: { $0.id == id })?.kind == .text {
                Menu(model.tr("ai")) {
                    ForEach(AIActionKind.allCases, id: \.rawValue) { kind in
                        Button(kind.rawValue) { model.runAI(contentID: id, action: kind.rawValue); model.menuContentID = nil }
                    }
                    ForEach(model.aiConfig.custom.filter(\.canRun), id: \.id) { action in
                        Button(action.name) { model.runAI(contentID: id, action: action.id); model.menuContentID = nil }
                    }
                }
            }
        }
        .padding(8)
        .background(.regularMaterial)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .frame(maxWidth: 220)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
    }

    private func editMenu() {
        guard let id = model.menuContentID, let content = model.contents.first(where: { $0.id == id }) else { return }
        model.editingID = id
        model.createKind = content.kind
        model.draftText = content.textValue ?? ""
        model.draftURL = content.urlValue ?? ""
        model.draftFile = content.filePath ?? ""
        model.draftAlias = content.rapidAlias ?? ""
        model.draftNote = content.noteText ?? ""
        model.draftTags = content.tags.joined(separator: ", ")
        model.draftRapidID = String(content.rapidID)
        model.dialog = .createContent
    }

    @ViewBuilder private func dialogView(_ dialog: Dialog) -> some View {
        switch dialog {
        case .createLibrary:
            nameDialog(title: model.tr("createLibrary"), submit: model.tr("save")) { model.createLibrary() }
        case .renameLibrary:
            nameDialog(title: model.tr("edit"), submit: model.tr("save")) { model.renameLibrary() }
        case .deleteLibrary(let id):
            confirm(model.tr("delete")) { model.deleteLibrary(id) }
        case .clearLibrary(let id):
            confirm(model.tr("delete")) { model.clearLibrary(id) }
        case .createContent:
            contentDialog
        case .deleteContent(let ids):
            confirm(model.tr("delete")) { model.confirmDelete(ids) }
        case .template:
            templateDialog
        case .ai:
            aiDialog
        case .preview(let id):
            PreviewPane(model: model, contentID: id)
        }
    }

    private func nameDialog(title: String, submit: String, action: @escaping () -> Void) -> some View {
        VStack(alignment: .leading) {
            Text(title).font(.headline)
            AXTextField(identifier: "library-name", placeholder: model.tr("name"), text: $model.draftName).frame(height: 24)
            HStack {
                Button(model.tr("cancel")) { model.dialog = nil }
                AXButton(title: submit, identifier: "desktop-e2e-create-library-submit", prominent: true, action: action).frame(width: 120, height: 28)
            }
        }
        .padding(20)
        .frame(width: 360)
    }

    private var contentDialog: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                AXButton(title: model.tr("text"), identifier: "desktop-e2e-create-content-tab-text", prominent: model.createKind == .text) { model.createKind = .text }
                AXButton(title: model.tr("url"), identifier: "desktop-e2e-create-content-tab-url", prominent: model.createKind == .url) { model.createKind = .url }
                AXButton(title: model.tr("file"), identifier: "desktop-e2e-create-content-tab-file", prominent: model.createKind == .file) { model.createKind = .file }
            }
            .frame(height: 28)
            if model.createKind == .text {
                AXTextField(identifier: "desktop-e2e-create-content-text", placeholder: model.tr("text"), text: $model.draftText).frame(height: 80)
            }
            if model.createKind == .url {
                AXTextField(identifier: "desktop-e2e-create-content-url", placeholder: "https://", text: $model.draftURL).frame(height: 24)
            }
            if model.createKind == .file {
                AXTextField(identifier: "desktop-e2e-create-content-file-path", placeholder: model.tr("file"), text: $model.draftFile).frame(height: 24)
                Button(model.tr("open")) {
                    let panel = NSOpenPanel()
                    panel.canChooseFiles = true
                    if panel.runModal() == .OK, let url = panel.url { model.draftFile = url.path }
                }
            }
            AXTextField(identifier: "desktop-e2e-create-content-rapid-alias", placeholder: model.tr("alias"), text: $model.draftAlias).frame(height: 24)
            TextField(model.tr("note"), text: $model.draftNote).textFieldStyle(.roundedBorder)
            TextField(model.tr("tags"), text: $model.draftTags).textFieldStyle(.roundedBorder)
            if model.editingID != nil {
                TextField("Rapid ID", text: $model.draftRapidID).textFieldStyle(.roundedBorder).disabled(!model.premium)
            }
            HStack {
                Button(model.tr("cancel")) { model.dialog = nil; model.editingID = nil }
                AXButton(title: model.tr("save"), identifier: "desktop-e2e-create-content-submit", prominent: true) { model.submitContent() }
                    .frame(width: 120, height: 28)
            }
        }
        .padding(20)
        .frame(width: 460)
    }

    private func confirm(_ title: String, action: @escaping () -> Void) -> some View {
        VStack {
            Text(title).font(.headline)
            HStack {
                Button(model.tr("cancel")) { model.dialog = nil }
                Button(title, action: action)
            }
        }
        .padding(20)
    }

    private var templateDialog: some View {
        VStack(alignment: .leading) {
            Text("Template").font(.headline)
            ForEach(model.templateNames, id: \.self) { name in
                TextField(name, text: Binding(get: { model.templateValues[name] ?? "" }, set: { model.templateValues[name] = $0 }))
                    .textFieldStyle(.roundedBorder)
            }
            HStack {
                Button(model.tr("cancel")) { model.cancelTemplates() }
                Button(model.tr("insert")) { model.submitTemplates() }
            }
        }
        .padding(20)
        .frame(width: 360)
    }

    private var aiDialog: some View {
        VStack(alignment: .leading) {
            Text(model.tr("ai")).font(.headline)
            ScrollView { Text(model.aiText).frame(maxWidth: .infinity, alignment: .leading) }.frame(minHeight: 160)
            if model.aiRunning { ProgressView() }
            HStack {
                Button(model.tr("apply")) { model.applyAI() }.disabled(model.aiText.isEmpty)
                Button(model.tr("copy")) { model.copyAI() }.disabled(model.aiText.isEmpty)
                Button(model.tr("cancel")) { model.dialog = nil }
            }
        }
        .padding(20)
        .frame(width: 480, height: 320)
    }
}

extension Dialog: Identifiable {
    var id: String {
        switch self {
        case .createLibrary: return "create-library"
        case .renameLibrary(let id): return "rename-\(id)"
        case .deleteLibrary(let id): return "delete-lib-\(id)"
        case .clearLibrary(let id): return "clear-\(id)"
        case .createContent: return "create-content"
        case .deleteContent(let ids): return "delete-\(ids.map(String.init).joined(separator: ","))"
        case .template: return "template"
        case .ai(let id): return "ai-\(id)"
        case .preview(let id): return "preview-\(id)"
        }
    }
}

struct FocusIdentifier: NSViewRepresentable {
    var identifier: String
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        DispatchQueue.main.async { focus(identifier, from: view) }
        return view
    }
    func updateNSView(_ nsView: NSView, context: Context) {
        DispatchQueue.main.async { focus(identifier, from: nsView) }
    }
    private func focus(_ identifier: String, from view: NSView) {
        guard let window = view.window, let match = find(window.contentView, identifier) else { return }
        window.makeFirstResponder(match)
    }
    private func find(_ view: NSView?, _ identifier: String) -> NSView? {
        guard let view else { return nil }
        if view.accessibilityIdentifier() == identifier { return view }
        for subview in view.subviews {
            if let found = find(subview, identifier) { return found }
        }
        return nil
    }
}

struct PreviewPane: View {
    @ObservedObject var model: AppModel
    var contentID: Int64
    var body: some View {
        let content = model.contents.first { $0.id == contentID }
        VStack {
            if let path = content?.filePath {
                let category = FileKinds.previewCategory(path: path)
                if category == .image, let image = NSImage(contentsOfFile: path) {
                    Image(nsImage: image).resizable().scaledToFit().frame(maxHeight: 360)
                } else if category == .video, Limits.playableVideoExtensions.contains(FileKinds.fileExtension(path)) {
                    VideoPlayer(player: AVPlayer(url: URL(fileURLWithPath: path))).frame(height: 280)
                    ForEach(VideoProbe.advise(path: path).messages, id: \.self) { Text($0).font(.caption) }
                } else if category == .audio {
                    Button(model.tr("open")) { NSWorkspace.shared.open(URL(fileURLWithPath: path)) }
                } else {
                    Text(VideoProbe.advise(path: path).messages.first ?? path)
                    Button(model.tr("open")) { NSWorkspace.shared.open(URL(fileURLWithPath: path)) }
                }
            } else if let url = content?.urlValue, let link = URL(string: url) {
                if let thumb = content?.thumbnailPath, let image = NSImage(contentsOfFile: thumb) {
                    Image(nsImage: image).resizable().scaledToFit().frame(maxHeight: 200)
                }
                Link(url, destination: link)
            } else {
                Text(content?.textValue ?? "").frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(model.tr("cancel")) { model.dialog = nil }
        }
        .padding(20)
        .frame(width: 520)
    }
}

struct GuideView: View {
    @ObservedObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(model.tr("guide")).font(.title2)
            Text("Libraries hold text, URL, and file contents. Clipboard History is built in.")
            Text("Quick Insert: type a Rapid ID or Alias in this window, then press Enter.")
            Text("Direct Insert: type *-, --, or =- plus the expression in another app, then press Enter.")
            Text("Rapid expressions combine tokens with + or , . Aliases ignore case.")
            Text("⌘N new content, ⌘⇧N new library, ⌘A select all, ⌘S swap, ⌘M star, Enter insert.")
            Toggle("Hide on startup", isOn: $model.preferences.hideUserGuide)
            Button(model.tr("save")) {
                model.savePreferences()
                model.showGuide = false
            }
        }
        .padding(20)
        .frame(width: 460)
    }
}

struct OnboardingView: View {
    @ObservedObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("PressInsert").font(.title2)
            Text(model.tr("accessibility"))
            Button(model.tr("grant")) { AccessibilityPermission.prompt() }
            Button(model.tr("later")) { model.showOnboarding = false }
        }
        .padding(20)
        .frame(width: 420)
        .onAppear { poll() }
    }
    private func poll() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            if AccessibilityPermission.isTrusted { model.showOnboarding = false }
            else if model.showOnboarding { poll() }
        }
    }
}

struct LicenseView: View {
    @ObservedObject var model: AppModel
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(model.premium ? "PressInsert Pro" : model.tr("pro")).font(.title2)
            Text("A single-device lifetime unlock. Purchase and restore use the App Store product \(Limits.storeProductID).")
            if !model.premium {
                Button(model.tr("purchase")) { model.purchase() }
                Button(model.tr("restore")) { model.restorePurchases() }
            }
            Button(model.tr("cancel")) { model.showLicense = false }
        }
        .padding(20)
        .frame(width: 420)
    }
}
