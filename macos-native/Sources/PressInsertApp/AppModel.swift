import AppKit
import Foundation
import PressInsertCore
import PressInsertMac
import UniformTypeIdentifiers

@MainActor
final class AppModel: ObservableObject {
    let database: PressInsertDatabase
    let e2e: Bool
    let tracker = ForegroundTracker()
    let keyTap = KeyTap()
    let clipboard = ClipboardMonitor()
    let session = InsertSessionGuard()
    var pendingTemplates = PendingTemplateStore()
    private var directBridge: DirectInsertBridge?
    private var frontIsSelf = false

    @Published var libraries: [LibraryRecord] = []
    @Published var contents: [ContentRecord] = []
    @Published var selectedLibraryID: Int64?
    @Published var selection: [Int64] = []
    @Published var selectedID: Int64?
    @Published var focusID: Int64?
    @Published var preferences = UIPreferences()
    @Published var layoutMode: AppLayoutMode = .single
    @Published var contentViewportWidth: CGFloat = 800
    @Published var windowBehavior: WindowBehavior = .normal
    @Published var premium = false
    @Published var search = SearchFilters()
    @Published var quickBuffer = ""
    @Published var quickTokens: [String] = []
    @Published var quickError: String?
    @Published var quickActive = false
    @Published var dialog: Dialog?
    @Published var toast: String?
    @Published var swapIDs: [Int64] = []
    @Published var menuContentID: Int64?
    @Published var editingAliasContentID: Int64?
    @Published var inlineAliasDraft = ""
    @Published var createKind: ContentKind = .text
    @Published var draftName = ""
    @Published var draftText = ""
    @Published var draftURL = ""
    @Published var draftFile = ""
    @Published var draftAlias = ""
    @Published var draftNote = ""
    @Published var draftTags = ""
    @Published var draftRapidID = ""
    @Published var templateNames: [String] = []
    @Published var templateValues: [String: String] = [:]
    @Published var templateMemory: [String: String] = [:]
    @Published var aiText = ""
    @Published var aiRunning = false
    @Published var aiConfig = AIEngineConfig()
    @Published var showSettings = false
    @Published var showGuide = false
    @Published var showOnboarding = false
    @Published var showLicense = false
    @Published var settingsTab = 0
    @Published var separatorDraft = ""
    @Published var sentenceDraft = ""
    @Published var lostFiles: [LostFileMatch] = []
    @Published var editingID: Int64?
    var window: NSWindow?
    var statusItem: NSStatusItem?
    private var windowProxy = WindowProxy()
    private var pendingDirect: (tokens: [RapidToken], target: ExternalApp?, terminal: Bool)?
    var separator = " "
    var sentenceEnd = ""

    init() {
        let e2e = ProcessInfo.processInfo.environment["PRESSINSERT_DESKTOP_E2E"] == "1"
        self.e2e = e2e
        let directory = DataPaths.supportDirectory(e2e: e2e)
        database = try! PressInsertDatabase(dataDirectory: directory)
        AppLog.directory = DataPaths.logDirectory(e2e: e2e, dataDirectory: directory)
        loadPreferences()
        reload()
        try? database.maybeBackup()
        if preferences.locale.isEmpty { preferences.locale = "en" }
        if !e2e { startClipboard() }
        installKeys()
        if ProcessInfo.processInfo.environment["PRESSINSERT_SKIP_ACCESSIBILITY_PROMPT"] != "1" && !e2e && !AccessibilityPermission.isTrusted {
            showOnboarding = true
        }
        if !e2e && !preferences.hideUserGuide { showGuide = true }
    }

    func tr(_ key: String) -> String { L10n.text(key, locale: preferences.locale) }

    var displayedLibraries: [LibraryRecord] { displayLibraries(libraries) }

    var isSplitAllowed: Bool {
        Double(contentViewportWidth) > AppLayoutMode.narrowSplitLockThreshold
    }

    var isSplitSidebarActive: Bool {
        layoutMode.isSplitEffective(forWidth: Double(contentViewportWidth))
    }

    var selectedLibrary: LibraryRecord? {
        libraries.first { $0.id == selectedLibraryID }
    }

    var canRenameOrDeleteSelectedLibrary: Bool {
        selectedLibrary?.kind == .custom
    }

    func contentCount(in libraryID: Int64) -> Int {
        contents.reduce(0) { $0 + ($1.libraryID == libraryID ? 1 : 0) }
    }

    var selectedRecordsInOrder: [ContentRecord] {
        let byID = Dictionary(uniqueKeysWithValues: contents.map { ($0.id, $0) })
        return selection.compactMap { byID[$0] }
    }

    func selectionOrderIndex(of id: Int64) -> Int? {
        selection.firstIndex(of: id).map { $0 + 1 }
    }

    func setLayoutMode(_ mode: AppLayoutMode) {
        layoutMode = mode
        try? database.setLayoutMode(mode)
    }

    func toggleLayoutMode() {
        setLayoutMode(layoutMode == .single ? .split : .single)
    }

    var displayedContents: [ContentRecord] {
        if search.isActive {
            let names = Dictionary(uniqueKeysWithValues: libraries.map { ($0.id, $0.name) })
            var filters = search
            filters.libraryID = selectedLibraryID
            return ContentSearch.filter(contents, filters: filters, libraryNames: names)
        }
        let libraryContents = contents.filter { $0.libraryID == selectedLibraryID }
        let mode = SortMode(rawValue: preferences.sortMode) ?? .manual
        let direction = SortDirection(rawValue: preferences.sortDirection) ?? .asc
        return ContentOrdering.display(libraryContents, mode: mode, direction: direction)
    }

    func reload() {
        libraries = (try? database.libraries()) ?? []
        contents = (try? database.allContents()) ?? []
        premium = (try? database.isPremium()) ?? false
        if selectedLibraryID == nil || !libraries.contains(where: { $0.id == selectedLibraryID }) {
            selectedLibraryID = preferences.selectedLibraryID.flatMap { id in libraries.contains { $0.id == id } ? id : nil } ?? libraries.first?.id
        }
        if let behavior = (try? database.setting("window_behavior")).flatMap(WindowBehavior.parse) {
            windowBehavior = behavior
        }
        if let storedLayout = try? database.layoutMode() {
            layoutMode = storedLayout
        }
        if let pair = try? database.separatorPair() {
            separator = pair.separator
            sentenceEnd = pair.sentenceEnd
        }
        if let raw = try? database.setting(AIEngineConfig.storageKey) {
            aiConfig = AIEngineConfig.parse(raw)
            for index in aiConfig.providers.indices {
                aiConfig.providers[index].apiKey = KeychainStore.load(account: "provider:\(aiConfig.providers[index].id)") ?? ""
            }
        }
        applyWindowBehavior()
    }

    func selectLibrary(_ id: Int64) {
        if !swapIDs.isEmpty {
            let sources = contents.filter { swapIDs.contains($0.id) }
            if sources.allSatisfy({ $0.libraryID == id }) {
                notify(tr("swapManual"))
                return
            }
            try? database.transfer(idsInOrder: swapIDs, toLibraryID: id)
            swapIDs = []
            play("success-3")
            reload()
            return
        }
        selectedLibraryID = id
        preferences.selectedLibraryID = id
        editingAliasContentID = nil
        inlineAliasDraft = ""
        savePreferences()
        clearSelection()
    }

    func createLibrary() {
        draftName = AXFieldRegistry.value("library-name").isEmpty ? draftName : AXFieldRegistry.value("library-name")
        do {
            let library = try database.createLibrary(name: draftName)
            dialog = nil
            reload()
            selectLibrary(library.id)
            play("success-3")
        } catch {
            notify(error.localizedDescription)
        }
    }

    func renameLibrary() {
        guard case .renameLibrary(let id) = dialog else { return }
        let name = AXFieldRegistry.value("library-name").isEmpty ? draftName : AXFieldRegistry.value("library-name")
        try? database.renameLibrary(id: id, name: name)
        dialog = nil
        reload()
        play("success-3")
    }

    func deleteLibrary(_ id: Int64) {
        do {
            try database.deleteLibrary(id: id)
            if selectedLibraryID == id { selectedLibraryID = nil }
            dialog = nil
            reload()
        } catch {
            notify(tr("clipboardProtected"))
        }
    }

    func clearLibrary(_ id: Int64) {
        try? database.clearLibrary(id: id)
        dialog = nil
        reload()
    }

    func moveLibrary(_ id: Int64, direction: Int) {
        let custom = libraries.filter { $0.kind == .custom }.sorted { $0.position < $1.position }
        guard let index = custom.firstIndex(where: { $0.id == id }) else { return }
        let target = index + direction
        guard custom.indices.contains(target) else { return }
        var ordered = custom
        ordered.swapAt(index, target)
        try? database.reorderCustomLibraries(ordered.map(\.id))
        reload()
    }

    func submitContent() {
        guard let libraryID = selectedLibraryID else { return }
        let alias = AXFieldRegistry.value("desktop-e2e-create-content-rapid-alias")
        let text = AXFieldRegistry.value("desktop-e2e-create-content-text")
        let file = AXFieldRegistry.value("desktop-e2e-create-content-file-path")
        let resolvedAlias = alias.isEmpty ? draftAlias : alias
        do {
            let created: ContentRecord
            if let editingID {
                created = try database.updateContent(
                    id: editingID,
                    text: createKind == .text ? (text.isEmpty ? draftText : text) : nil,
                    url: createKind == .url ? draftURL : nil,
                    filePath: createKind == .file ? (file.isEmpty ? draftFile : file) : nil,
                    note: draftNote,
                    tags: Tags.parseInput(draftTags).tags,
                    alias: .some(resolvedAlias.isEmpty ? nil : resolvedAlias)
                )
                if premium, let rapid = Int64(draftRapidID) {
                    _ = try database.updateRapidID(id: editingID, rapidID: rapid)
                }
                _ = created
            } else {
                switch createKind {
                case .text:
                    created = try database.createText(libraryID: libraryID, text: text.isEmpty ? draftText : text, note: draftNote, tags: Tags.parseInput(draftTags).tags, alias: resolvedAlias)
                case .url:
                    created = try database.createURL(libraryID: libraryID, url: draftURL, note: draftNote, tags: Tags.parseInput(draftTags).tags, alias: resolvedAlias)
                case .file:
                    created = try database.createFile(libraryID: libraryID, path: file.isEmpty ? draftFile : file, note: draftNote, tags: Tags.parseInput(draftTags).tags, alias: resolvedAlias)
                }
                if created.kind == .file, let path = created.filePath, Limits.videoExtensions.contains(FileKinds.fileExtension(path)) {
                    let thumbs = database.dataDirectory.appendingPathComponent("video_thumbnails")
                    if let thumb = ThumbnailService.videoThumbnail(for: URL(fileURLWithPath: path), directory: thumbs) {
                        try? database.updateThumbnail(id: created.id, path: thumb.path)
                    }
                }
            }
            let createdID = editingID ?? created.id
            dialog = nil
            editingID = nil
            reload()
            selection = [createdID]
            selectedID = createdID
            focusID = createdID
            play("success-3")
        } catch {
            notify(String(describing: error))
        }
    }

    func click(_ id: Int64, flags: NSEvent.ModifierFlags) {
        if !swapIDs.isEmpty && !swapIDs.contains(id) {
            executeSwap(onto: id)
            return
        }
        let ordered = displayedContents.map(\.id)
        let command = flags.contains(.command) || flags.contains(.control)
        let shift = flags.contains(.shift)
        if shift && command, let anchor = selectedID {
            let range = SelectionModel.computeRange(orderedIDs: ordered, anchor: anchor, target: id)
            for rid in range where !selection.contains(rid) {
                selection.append(rid)
            }
        } else if shift, let anchor = selectedID {
            selection = SelectionModel.computeRange(orderedIDs: ordered, anchor: anchor, target: id)
        } else if command {
            if let index = selection.firstIndex(of: id) { selection.remove(at: index) } else { selection.append(id) }
            selectedID = selection.contains(id) ? id : selection.last
        } else if selection == [id] {
            clearSelection()
            return
        } else {
            selection = [id]
            selectedID = id
        }
        focusID = id
    }

    func middleClick(_ id: Int64) {
        let ids = selection.count > 1 && selection.contains(id) ? selection : [id]
        insert(ids: ids)
    }

    func menuInsert() {
        guard let id = menuContentID else { return }
        let ids = selection.contains(id) ? selection : [id]
        menuContentID = nil
        insert(ids: ids)
    }

    func insert(ids: [Int64]) {
        let rows = ids.compactMap { id in contents.first { $0.id == id } }
        beginInsert(rows, direct: false, backspaces: 0, target: resolvedTarget())
    }

    func moveSelectionItem(from index: Int, to destination: Int) {
        guard selection.indices.contains(index), selection.indices.contains(destination), index != destination else { return }
        let moved = selection.remove(at: index)
        selection.insert(moved, at: destination)
    }

    func removeSelectionItem(_ id: Int64) {
        selection.removeAll { $0 == id }
        if selectedID == id { selectedID = selection.last }
        if focusID == id { focusID = selection.last }
    }

    func clearActiveSelection() {
        clearSelection()
    }

    func copySelection() {
        let rows = selectedRecordsInOrder
        guard !rows.isEmpty else { return }
        let effective = preferences.separatorGroup ? separator : ""
        let ending = preferences.separatorGroup ? sentenceEnd : ""
        clipboard.pause()
        defer { clipboard.resume() }
        if rows.count == 1, rows[0].kind == .file, let path = rows[0].filePath, FileManager.default.fileExists(atPath: path) {
            PasteboardWriter.writeFile(path)
        } else {
            let joined = InsertSequence.join(rows.map(\.previewText), separator: effective, sentenceEnd: ending)
            PasteboardWriter.writeText(joined)
        }
        play("success-2")
        notify(tr("copied"))
    }

    func openEditDialog(for id: Int64) {
        guard let content = contents.first(where: { $0.id == id }) else { return }
        editingID = id
        createKind = content.kind
        draftText = content.textValue ?? ""
        draftURL = content.urlValue ?? ""
        draftFile = content.filePath ?? ""
        draftAlias = content.rapidAlias ?? ""
        draftNote = content.noteText ?? ""
        draftTags = content.tags.joined(separator: ", ")
        draftRapidID = String(content.rapidID)
        dialog = .createContent
    }

    func beginInlineAliasEdit(_ id: Int64) {
        guard let content = contents.first(where: { $0.id == id }) else { return }
        editingAliasContentID = id
        inlineAliasDraft = content.rapidAlias ?? ""
    }

    func cancelInlineAliasEdit() {
        let restoring = editingAliasContentID
        editingAliasContentID = nil
        inlineAliasDraft = ""
        if let restoring { focusID = restoring }
    }

    func commitInlineAliasEdit(contentID: Int64, rawAlias: String) {
        let trimmed = rawAlias.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            _ = try database.updateRapidAlias(id: contentID, alias: trimmed.isEmpty ? nil : trimmed)
            editingAliasContentID = nil
            inlineAliasDraft = ""
            reload()
            focusID = contentID
            play("success-3")
            notify(trimmed.isEmpty ? tr("aliasCleared") : tr("aliasSaved"))
        } catch {
            play("cancel-1")
            notify(String(describing: error))
        }
    }

    func handleCardDrop(sourceIDs: [Int64], targetID: Int64) {
        guard !sourceIDs.isEmpty, !sourceIDs.contains(targetID) else { return }
        guard let target = contents.first(where: { $0.id == targetID }) else { return }
        let sources = sourceIDs.compactMap { sid in contents.first { $0.id == sid } }
        guard !sources.isEmpty else { return }
        let sameLibrary = sources.allSatisfy { $0.libraryID == target.libraryID }
        let sameStarGroup = sources.allSatisfy { $0.isStarred == target.isStarred }
        let manual = (SortMode(rawValue: preferences.sortMode) ?? .manual) == .manual
        if sameLibrary && sameStarGroup && !manual {
            play("cancel-1")
            notify(tr("swapManual"))
            return
        }
        do {
            try database.moveByDrag(sourceIDs: sourceIDs, toTargetID: targetID)
            reload()
            play("success-3")
            notify(sameLibrary ? tr("dragMoved") : tr("movedToLibrary"))
        } catch {
            play("cancel-1")
            notify(String(describing: error))
        }
    }

    func handleLibraryDrop(sourceIDs: [Int64], targetLibraryID: Int64) {
        let movable = sourceIDs.filter { sid in
            guard let row = contents.first(where: { $0.id == sid }) else { return false }
            return row.libraryID != targetLibraryID
        }
        guard !movable.isEmpty else { return }
        do {
            try database.transfer(idsInOrder: movable, toLibraryID: targetLibraryID)
            if movable.contains(where: { selection.contains($0) }) {
                clearSelection()
            }
            reload()
            play("success-3")
            notify(tr("movedToLibrary"))
        } catch {
            play("cancel-1")
            notify(String(describing: error))
        }
    }

    func toggleStar(_ ids: [Int64]) {
        let visible = displayedContents.map(\.id)
        let ordered = visible.filter { ids.contains($0) }
        try? database.applyStarToggles(idsInVisibleOrder: ordered.isEmpty ? ids : ordered)
        reload()
    }

    func duplicateSelection() {
        let ids = selection.isEmpty ? [selectedID].compactMap { $0 } : selection
        _ = try? database.duplicate(ids: ids)
        reload()
        play("success-3")
    }

    func deleteSelection() {
        let ids = selection.isEmpty ? [selectedID].compactMap { $0 } : selection
        guard !ids.isEmpty else { return }
        dialog = .deleteContent(ids)
    }

    func confirmDelete(_ ids: [Int64]) {
        try? database.deleteContents(ids: ids)
        clearSelection()
        dialog = nil
        reload()
    }

    func activateSwap() {
        guard !selection.isEmpty else { return }
        swapIDs = selection
    }

    func cancelSwap() { swapIDs = [] }

    func executeSwap(onto id: Int64) {
        guard let target = contents.first(where: { $0.id == id }) else { return }
        let sources = swapIDs.compactMap { source in contents.first { $0.id == source } }
        if sources.contains(where: { $0.isStarred != target.isStarred }) {
            play("cancel-1")
            notify(tr("swapBlocked"))
            return
        }
        let manual = (SortMode(rawValue: preferences.sortMode) ?? .manual) == .manual
        if !manual && sources.allSatisfy({ $0.libraryID == target.libraryID }) {
            play("cancel-1")
            notify(tr("swapManual"))
            return
        }
        if sources.count == 1, let source = sources.first {
            try? database.swapPositions(sourceID: source.id, targetID: id)
        } else {
            try? database.moveGroup(sourceIDs: sources.map(\.id), below: id)
        }
        swapIDs = []
        reload()
        play("success-3")
    }

    func handleKey(_ event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        let command = flags.contains(.command)
        let key = event.keyCode
        let characters = event.characters ?? ""
        let fieldEditor = event.window?.firstResponder is NSTextView
        if key == 53 {
            if editingAliasContentID != nil { cancelInlineAliasEdit(); return true }
            if quickActive { cancelQuick(); return true }
            if !swapIDs.isEmpty { cancelSwap(); play("cancel-2"); return true }
            if dialog != nil || showSettings || showGuide || menuContentID != nil {
                dialog = nil
                showSettings = false
                showGuide = false
                menuContentID = nil
                return true
            }
            clearSelection()
            return true
        }
        if editingAliasContentID != nil { return false }
        if fieldEditor && !(command && key == 0) { return false }
        if dialog != nil || showSettings { return false }
        if command && characters == "\\" {
            toggleLayoutMode()
            return true
        }
        if command && flags.contains(.shift) && characters.lowercased() == "n" {
            draftName = ""
            dialog = .createLibrary
            return true
        }
        if command && characters.lowercased() == "n" {
            editingID = nil
            createKind = .text
            draftText = ""
            draftAlias = ""
            dialog = .createContent
            return true
        }
        if command && characters.lowercased() == "a" && !fieldEditor {
            let ids = displayedContents.map(\.id)
            if Set(selection) == Set(ids) && selection.count == ids.count { clearSelection() }
            else { selection = ids; selectedID = ids.first; focusID = ids.first }
            return true
        }
        if command && characters.lowercased() == "s" { activateSwap(); return true }
        if command && characters.lowercased() == "m" { toggleStar(selection.isEmpty ? [selectedID].compactMap { $0 } : selection); return true }
        if command && characters.lowercased() == "d" { duplicateSelection(); return true }
        if command && characters.lowercased() == "w" { cycleWindow(); return true }
        if command && characters.lowercased() == "b" { preferences.separatorGroup.toggle(); savePreferences(); return true }
        if command && key == 123 { if let id = selectedLibraryID { moveLibrary(id, direction: -1) }; return true }
        if command && key == 124 { if let id = selectedLibraryID { moveLibrary(id, direction: 1) }; return true }
        if key == 51 && command { deleteSelection(); return true }
        if key == 117 || (key == 51 && command) { deleteSelection(); return true }
        if !command && (key == 123 || key == 124) {
            moveLibrarySelection(key == 124 ? 1 : -1)
            return true
        }
        if quickActive && (key == 125 || key == 126 || key == 123 || key == 124) { return true }
        if !command && [115, 119, 116, 121, 125, 126].contains(Int(key)) {
            navigate(key: key, shift: flags.contains(.shift))
            return true
        }
        if key == 36 || key == 76 {
            if quickActive { commitQuick(); return true }
            if selectedID != nil { insert(ids: selection.isEmpty ? [selectedID].compactMap { $0 } : selection); return true }
        }
        if command || flags.contains(.option) || flags.contains(.control) { return false }
        if characters == "+" || characters == "," {
            confirmQuickToken()
            return quickActive
        }
        if let character = characters.first, String(character).range(of: "^[A-Za-z0-9_-]$", options: .regularExpression) != nil {
            if !quickActive { quickActive = true; quickTokens = []; quickBuffer = ""; quickError = nil }
            if quickError != nil { quickBuffer = "" ; quickError = nil }
            if quickBuffer.count < 64 { quickBuffer.append(character) }
            return true
        }
        if key == 51 && quickActive {
            if !quickBuffer.isEmpty { quickBuffer.removeLast() }
            else if let last = quickTokens.popLast() { quickBuffer = last }
            if quickBuffer.isEmpty && quickTokens.isEmpty { quickActive = false }
            return true
        }
        return false
    }

    func showMain() {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
        applyWindowBehavior()
    }

    func attach(window: NSWindow) {
        if self.window === window { return }
        self.window = window
        window.title = "PressInsert"
        window.minSize = NSSize(width: 640, height: 880)
        windowProxy.onClose = { [weak self] in
            guard let self else { return true }
            if self.quitting { return true }
            self.persistGeometry()
            window.orderOut(nil)
            return false
        }
        window.delegate = windowProxy
        if let raw = try? database.setting("window_geometry"),
           let data = raw.data(using: .utf8),
           let geometry = try? JSONDecoder().decode(PersistedWindowGeometry.self, from: data),
           GeometryMath.fits(geometry, monitors: WindowGeometryBridge.monitors()) {
            WindowGeometryBridge.apply(geometry, to: window)
        }
        applyWindowBehavior()
        let autostart = CommandLine.arguments.contains("--autostart")
        let forceShow = ProcessInfo.processInfo.environment["PRESSINSERT_SHOW_MAIN_ON_START"] == "1"
        if preferences.startMinimized && autostart && !forceShow {
            window.orderOut(nil)
        } else {
            showMain()
        }
    }

    var quitting = false

    func quit() {
        quitting = true
        persistGeometry()
        NSApp.terminate(nil)
    }

    func persistGeometry() {
        guard let window else { return }
        let geometry = WindowGeometryBridge.current(window)
        if let data = try? JSONEncoder().encode(geometry), let text = String(data: data, encoding: .utf8) {
            try? database.setSetting("window_geometry", text)
        }
    }

    func cycleWindow() {
        let next: WindowBehavior = windowBehavior.macOSPresentation == .alwaysOnTop ? .normal : .alwaysOnTop
        windowBehavior = next
        try? database.setSetting("window_behavior", next.rawValue)
        applyWindowBehavior()
        updateStatusTooltip()
    }

    func applyWindowBehavior() {
        let top = windowBehavior.macOSPresentation == .alwaysOnTop
        window?.level = top ? .floating : .normal
        window?.collectionBehavior = top ? [.canJoinAllSpaces, .fullScreenAuxiliary] : [.managed]
        updateStatusTooltip()
    }

    func updateStatusTooltip() {
        let mode = windowBehavior.macOSPresentation == .alwaysOnTop ? "Always on Top" : "Normal"
        statusItem?.button?.toolTip = "PressInsert · \(mode)"
    }

    func saveAI() {
        for provider in aiConfig.providers where !provider.apiKey.isEmpty {
            KeychainStore.save(account: "provider:\(provider.id)", secret: provider.apiKey)
        }
        if let json = try? aiConfig.jsonForStorage() {
            try? database.setSetting(AIEngineConfig.storageKey, json)
        }
        play("success-3")
    }

    func runAI(contentID: Int64, action: String) {
        guard let content = contents.first(where: { $0.id == contentID }) else { return }
        let input = content.textValue ?? ""
        let kind = AIActionKind(rawValue: action)
        let system: String
        let user: String
        let providerID: String?
        if let kind {
            system = aiConfig.systemPrompt(for: kind)
            user = input
            providerID = aiConfig.bindings[kind] ?? nil
        } else if let custom = aiConfig.custom.first(where: { $0.id == action }) {
            guard custom.canRun else { notify(tr("ai")); return }
            system = custom.systemPrompt
            user = custom.userPrompt.replacingOccurrences(of: "{{input}}", with: input)
            providerID = custom.providerID
        } else { return }
        guard let providerID, let provider = aiConfig.providers.first(where: { $0.id == providerID }) else {
            notify("Bind a provider in AI engine settings")
            return
        }
        aiText = ""
        aiRunning = true
        dialog = .ai(contentID)
        let request = AIClient.Request(
            providerType: provider.providerType,
            baseURL: provider.apiBaseURL,
            apiKey: provider.apiKey,
            model: provider.model,
            system: system,
            user: user,
            temperature: provider.temperature,
            maxTokens: provider.maxTokens,
            timeout: TimeInterval(provider.timeoutMs) / 1000
        )
        Task { @MainActor [weak self] in
            do {
                let result = try await AIClient.stream(request) { [weak self] text in
                    Task { @MainActor in self?.aiText = text }
                }
                self?.aiText = result
            } catch {
                self?.notify(String(describing: error))
            }
            self?.aiRunning = false
        }
    }

    func applyAI() {
        guard case .ai(let id) = dialog else { return }
        _ = try? database.updateContent(id: id, text: aiText)
        dialog = nil
        reload()
    }

    func copyAI() {
        PasteboardWriter.writeText(aiText)
    }

    func exportArchive() {
        guard premium else { notify(tr("proRequired")); return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.zip]
        panel.nameFieldStringValue = "press-insert-\(timestamp()).zip"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            _ = try PressInsertArchive.exportCustomLibraries(database: database, to: url, appVersion: "0.2.29")
            play("success-3")
        } catch {
            notify(String(describing: error))
        }
    }

    func importArchive(overwrite: Bool) {
        guard premium else { notify(tr("proRequired")); return }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.zip]
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            _ = try PressInsertArchive.importArchive(database: database, from: url, mode: overwrite ? .overwrite : .incremental)
            reload()
            play("success-3")
        } catch {
            notify(String(describing: error))
        }
    }

    func findLost(directories: [URL]?) {
        lostFiles = (try? FindLostFiles.relink(database: database, directories: directories)) ?? []
        reload()
    }

    func purchase() {
        Task { @MainActor in
            do {
                if try await StoreLicense.purchase() {
                    try? database.setPremiumActive(true)
                    reload()
                }
            } catch {
                notify(String(describing: error))
            }
        }
    }

    func restorePurchases() {
        Task { @MainActor in
            if await StoreLicense.restore() {
                try? database.setPremiumActive(true)
                reload()
            }
        }
    }

    func cancelTemplates() {
        dialog = nil
        pendingDirect = nil
    }

    func submitTemplates() {
        var values: [String: String] = [:]
        for name in templateNames {
            let entered = templateValues[name] ?? ""
            values[name] = entered
            templateMemory[name] = entered
        }
        dialog = nil
        if let pending = pendingDirect {
            let rows = lookup(pending.tokens) ?? []
            pendingDirect = nil
            beginInsert(rows, direct: true, backspaces: 0, target: pending.target, values: values, terminal: pending.terminal)
        } else {
            let rows = selection.compactMap { id in contents.first { $0.id == id } }
            beginInsert(rows, direct: false, backspaces: 0, target: resolvedTarget(), values: values)
        }
    }

    private func startClipboard() {
        clipboard.onCapture = { [weak self] payload in
            Task { @MainActor in self?.capture(payload) }
        }
        clipboard.start()
    }

    private func capture(_ payload: ClipboardPayload) {
        guard let library = try? database.clipboardLibraryID() else { return }
        switch payload {
        case .text(let text):
            _ = try? database.replaceClipboardText(libraryID: library, text: text)
        case .url(let url):
            _ = try? database.replaceClipboardURL(libraryID: library, url: url)
        case .files(let paths):
            for path in paths {
                _ = try? database.replaceClipboardFile(libraryID: library, path: path, fingerprint: nil)
            }
        case .image(let data):
            guard let image = NSImage(data: data),
                  image.size.width * image.size.height <= CGFloat(Limits.maxClipboardImagePixels),
                  data.count <= Limits.maxClipboardImageRawBytes,
                  let tiff = image.tiffRepresentation,
                  let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else {
                notify(tr("imageTooLarge"))
                return
            }
            let digest = Fingerprint.sha256Hex(png)
            let folder = database.dataDirectory.appendingPathComponent("clipboard_media_files", isDirectory: true)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appendingPathComponent("\(digest).png")
            if !FileManager.default.fileExists(atPath: url.path) { try? png.write(to: url) }
            _ = try? database.replaceClipboardFile(libraryID: library, path: url.path, fingerprint: digest)
        case .imageTooLarge:
            notify(tr("imageTooLarge"))
        }
        reload()
    }

    private func installKeys() {
        let enableTap = !e2e || ProcessInfo.processInfo.environment["PRESSINSERT_E2E_ENABLE_DIRECT_INSERT"] == "1"
        guard enableTap else { return }
        let bridge = DirectInsertBridge()
        directBridge = bridge
        bridge.onShortcut = { [weak self] in
            DispatchQueue.main.async {
                self?.tracker.note(NSWorkspace.shared.frontmostApplication)
                self?.showMain()
            }
        }
        bridge.onTrigger = { [weak self] tokens, count in
            DispatchQueue.main.async {
                let target = self?.tracker.lastExternal
                self?.directInsert(tokens: tokens, backspaces: count, target: target)
            }
        }
        keyTap.onKeyDown = { [weak bridge] key, flags, text in
            bridge?.handle(key: key, flags: flags, text: text) ?? false
        }
        if !keyTap.start() {
            AppLog.warn("Global keyboard tap did not start")
        }
    }

    private func directInsert(tokens: [RapidToken], backspaces: Int, target: ExternalApp?) {
        guard let rows = lookup(tokens) else {
            PasteEvents.backspace(count: backspaces)
            return
        }
        let names = rows.flatMap { row in
            TemplateEngine.extractVariables(from: row.kind == .url ? (row.urlValue ?? "") : (row.textValue ?? ""))
        }
        PasteEvents.backspace(count: backspaces)
        if !names.isEmpty {
            pendingDirect = (tokens, target, target?.isTerminal ?? false)
            presentTemplates(names, detached: true)
            return
        }
        beginInsert(rows, direct: true, backspaces: 0, target: target)
    }

    private func beginInsert(_ rows: [ContentRecord], direct: Bool, backspaces: Int, target: ExternalApp?, values: [String: String] = [:], terminal: Bool? = nil) {
        let names = rows.flatMap { row in
            TemplateEngine.extractVariables(from: row.kind == .url ? (row.urlValue ?? "") : (row.textValue ?? ""))
        }
        if values.isEmpty && !names.isEmpty && !direct {
            presentTemplates(names, detached: false)
            selection = rows.map(\.id)
            return
        }
        guard session.tryBegin(direct ? "direct" : "main") else { return }
        let effective = preferences.separatorGroup ? separator : ""
        let ending = preferences.separatorGroup ? sentenceEnd : ""
        let resolved = target ?? resolvedTarget()
        let isTerminal = terminal ?? resolved?.isTerminal ?? false
        let mergedValues = values.isEmpty ? templateMemory : values
        do {
            let parts = try InsertSequence.parts(for: rows, terminal: isTerminal, values: mergedValues)
            let outcome = NativeInserter.insert(
                parts: parts,
                separator: effective,
                sentenceEnd: ending,
                target: resolved,
                direct: direct,
                pauseMonitor: { [weak self] in self?.clipboard.pause() },
                resumeMonitor: { [weak self] in self?.clipboard.resume() }
            )
            switch outcome {
            case .inserted:
                play("success-2")
                quickActive = false
                quickBuffer = ""
                quickTokens = []
            case .allSkipped:
                break
            case .failed(let message) where message != "focus":
                notify(tr("failedInsert"))
            case .failed:
                break
            }
        } catch {
            notify(String(describing: error))
        }
        session.end(direct ? "direct" : "main")
    }

    private var templatePanel: NSPanel?
    private var templateFields: [String: NSTextField] = [:]
    private var templateAction: ActionTarget?

    private func presentTemplates(_ names: [String], detached: Bool) {
        var unique: [String] = []
        for name in names where !unique.contains(name) { unique.append(name) }
        templateNames = unique
        var values: [String: String] = [:]
        for name in unique {
            values[name] = templateMemory[name] ?? TemplateEngine.smartDefault(for: name) ?? ""
        }
        templateValues = values
        if detached {
            openDetachedTemplatePanel()
        } else {
            dialog = .template
        }
    }

    private func openDetachedTemplatePanel() {
        templatePanel?.close()
        let panel = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 360, height: CGFloat(80 + templateNames.count * 32)),
            styleMask: [.titled, .closable, .utilityWindow],
            backing: .buffered,
            defer: false
        )
        panel.title = "Template"
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        panel.isReleasedWhenClosed = false
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.edgeInsets = NSEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
        templateFields = [:]
        for name in templateNames {
            let field = NSTextField(string: templateValues[name] ?? "")
            field.placeholderString = name
            templateFields[name] = field
            stack.addArrangedSubview(field)
        }
        let action = ActionTarget { [weak self] in self?.submitDetachedTemplates() }
        templateAction = action
        let button = NSButton(title: tr("insert"), target: action, action: #selector(ActionTarget.fire))
        button.bezelStyle = .rounded
        stack.addArrangedSubview(button)
        panel.contentView = stack
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        templatePanel = panel
    }

    private func submitDetachedTemplates() {
        for (name, field) in templateFields {
            templateValues[name] = field.stringValue
        }
        templatePanel?.close()
        templatePanel = nil
        submitTemplates()
    }

    private func resolvedTarget() -> ExternalApp? {
        if e2e, let path = ProcessInfo.processInfo.environment["PRESSINSERT_E2E_TARGET_STATE_FILE"],
           let text = try? String(contentsOfFile: path, encoding: .utf8) {
            let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "|", maxSplits: 1).map(String.init)
            if parts.count == 2, let pid = pid_t(parts[0]) {
                return ExternalApp(pid: pid, bundleID: parts[1], name: nil)
            }
        }
        return tracker.lastExternal
    }

    private func commitQuick() {
        var tokens = quickTokens
        if !quickBuffer.isEmpty { tokens.append(quickBuffer) }
        guard !tokens.isEmpty else { cancelQuick(); return }
        var rows: [ContentRecord] = []
        for token in tokens {
            let rapid: RapidToken = token.allSatisfy(\.isNumber) ? .id(Int64(token) ?? 0) : .alias(token.lowercased())
            guard let row = lookup([rapid])?.first else {
                quickError = token.contains(where: \.isLetter) ? String(format: tr("notFoundAlias"), token) : String(format: tr("notFoundID"), token)
                play("cancel-1")
                return
            }
            rows.append(row)
        }
        insert(ids: rows.map(\.id))
    }

    private func confirmQuickToken() {
        guard quickActive || !quickBuffer.isEmpty else { return }
        if quickBuffer.isEmpty { return }
        let token = quickBuffer
        let rapid: RapidToken = token.allSatisfy(\.isNumber) ? .id(Int64(token) ?? 0) : .alias(token.lowercased())
        guard lookup([rapid])?.first != nil else {
            quickError = token.contains(where: \.isLetter) ? String(format: tr("notFoundAlias"), token) : String(format: tr("notFoundID"), token)
            return
        }
        quickTokens.append(token)
        quickBuffer = ""
        quickError = nil
    }

    private func cancelQuick() {
        quickActive = false
        quickBuffer = ""
        quickTokens = []
        quickError = nil
        play("cancel-2")
    }

    private func navigate(key: UInt16, shift: Bool) {
        let ordered = displayedContents.map(\.id)
        let direction: NavigationDirection
        switch key {
        case 115: direction = .first
        case 119: direction = .last
        case 116: direction = .prevPage
        case 121: direction = .nextPage
        case 126: direction = .prev
        default: direction = .next
        }
        guard let plan = SelectionModel.planKeyboard(direction: direction, shift: shift, selectedID: selectedID, focusID: focusID, orderedIDs: ordered) else { return }
        let target = ordered[plan.targetIndex]
        if plan.range, let anchor = selectedID {
            selection = SelectionModel.computeRange(orderedIDs: ordered, anchor: anchor, target: target)
        } else {
            selection = [target]
            selectedID = target
        }
        focusID = target
    }

    private func moveLibrarySelection(_ direction: Int) {
        let ordered = displayedLibraries
        guard !ordered.isEmpty else { return }
        let index = ordered.firstIndex { $0.id == selectedLibraryID } ?? 0
        let next = (index + direction + ordered.count) % ordered.count
        selectLibrary(ordered[next].id)
    }

    private func clearSelection() {
        selection = []
        selectedID = nil
        focusID = nil
    }

    private func notify(_ message: String) {
        toast = message
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
            if self?.toast == message { self?.toast = nil }
        }
    }

    private func play(_ name: String) {
        guard preferences.soundEnabled else { return }
        SoundPlayer.play(name)
    }

    func loadPreferences() {
        let url = database.dataDirectory.appendingPathComponent("ui-preferences.json")
        guard let data = try? Data(contentsOf: url), let decoded = try? JSONDecoder().decode(UIPreferences.self, from: data) else { return }
        preferences = decoded
    }

    func savePreferences() {
        let url = database.dataDirectory.appendingPathComponent("ui-preferences.json")
        if let data = try? JSONEncoder().encode(preferences) {
            try? data.write(to: url)
        }
    }

    private func lookup(_ tokens: [RapidToken]) -> [ContentRecord]? {
        (try? database.contents(for: tokens)) ?? nil
    }

    private func timestamp() -> String {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        return formatter.string(from: Date())
    }
}

final class ActionTarget: NSObject {
    let body: () -> Void
    init(_ body: @escaping () -> Void) { self.body = body }
    @objc func fire() { body() }
}

final class DirectInsertBridge {
    var buffer = TriggerBuffer()
    let selfPID = ProcessInfo.processInfo.processIdentifier
    var onShortcut: (() -> Void)?
    var onTrigger: (([RapidToken], Int) -> Void)?

    func handle(key: CGKeyCode, flags: CGEventFlags, text: String) -> Bool {
        let command = flags.contains(.maskCommand)
        let control = flags.contains(.maskControl)
        let option = flags.contains(.maskAlternate)
        let shift = flags.contains(.maskShift)
        if key == 114 || (key == 34 && (command || control) && option && !shift) {
            onShortcut?()
            return true
        }
        let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
        buffer.prepare(now: Date(), foregroundPID: front, selfPID: selfPID)
        if front == selfPID { return false }
        if key == 36 || key == 76 {
            if let match = buffer.takeEnter(now: Date()) {
                onTrigger?(match.tokens, match.consumedCharacters)
                return true
            }
            return false
        }
        if key == 51 {
            buffer.backspace(now: Date())
            return false
        }
        if command || option || control { return false }
        guard text.count == 1, let character = text.first, !character.isNewline else { return false }
        if character.unicodeScalars.contains(where: { (0xE000...0xF8FF).contains($0.value) }) { return false }
        buffer.append(character, now: Date())
        return false
    }
}

enum Dialog: Equatable {
    case createLibrary
    case renameLibrary(Int64)
    case deleteLibrary(Int64)
    case clearLibrary(Int64)
    case createContent
    case deleteContent([Int64])
    case template
    case ai(Int64)
    case preview(Int64)
}
