import AppKit
import AVKit
import PressInsertCore
import PressInsertMac
import SwiftUI

struct MainView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        GeometryReader { geo in
            let windowWidth = geo.size.width
            let isSplitActive = model.layoutMode.isSplitEffective(forWidth: Double(windowWidth))

            ZStack(alignment: .bottom) {
                VStack(spacing: 0) {
                    topHeaderBar(windowWidth: windowWidth)

                    if isSplitActive {
                        HStack(spacing: 0) {
                            splitLibrarySidebar
                                .frame(width: CGFloat(AppLayoutMode.sidebarWidth))
                            workspaceColumn(availableWidth: max(320, windowWidth - CGFloat(AppLayoutMode.sidebarWidth)), showHorizontalLibraries: false)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    } else {
                        workspaceColumn(availableWidth: windowWidth, showHorizontalLibraries: true)
                    }
                }
                .background(NativeTheme.appBackground)

                if model.quickActive {
                    quickOverlay
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
                }

                if model.menuContentID != nil {
                    contextMenu
                }

                if let toast = model.toast {
                    Text(toast)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(NativeTheme.oledForeground)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .background(NativeTheme.oledBackground)
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(NativeTheme.oledBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .shadow(color: Color.black.opacity(0.22), radius: 10, y: 4)
                        .padding(.bottom, toastBottomPadding)
                }
            }
            .onAppear {
                if abs(model.contentViewportWidth - windowWidth) > 1 {
                    DispatchQueue.main.async { model.contentViewportWidth = windowWidth }
                }
            }
            .onChange(of: windowWidth) { newWidth in
                if abs(model.contentViewportWidth - newWidth) > 1 {
                    DispatchQueue.main.async { model.contentViewportWidth = newWidth }
                }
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

    private var toastBottomPadding: CGFloat {
        (!model.swapIDs.isEmpty || (!model.selection.isEmpty && !model.quickActive)) ? 74 : 16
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

    // MARK: - Full-Width Top Header Bar (Brand + Quick Settings + Original | Split Switch)

    private func topHeaderBar(windowWidth: CGFloat) -> some View {
        HStack(spacing: 8) {
            HStack(spacing: 6) {
                Text("PI")
                    .font(.system(size: 10.5, weight: .heavy, design: .monospaced))
                    .foregroundStyle(NativeTheme.appBackground)
                    .frame(width: 24, height: 24)
                    .background(NativeTheme.inkPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                if windowWidth >= 720 {
                    Text("PressInsert")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(NativeTheme.inkPrimary)
                }
            }

            if model.preferences.quickSettings {
                HStack(spacing: 5) {
                    quickPill(title: themeDisplayLabel, active: false, identifier: "desktop-e2e-theme-toggle") {
                        let all = ThemeChoice.allCases
                        let index = all.firstIndex(of: model.preferences.theme) ?? 0
                        model.preferences.theme = all[(index + 1) % all.count]
                        model.savePreferences()
                    }
                    quickPill(
                        title: model.windowBehavior.macOSPresentation == .alwaysOnTop ? model.tr("top") : model.tr("normal"),
                        active: model.windowBehavior.macOSPresentation == .alwaysOnTop
                    ) {
                        model.cycleWindow()
                    }
                    quickPill(title: model.tr("sound"), active: model.preferences.soundEnabled) {
                        model.preferences.soundEnabled.toggle()
                        model.savePreferences()
                    }
                    quickPill(title: model.tr("separator"), active: model.preferences.separatorGroup) {
                        model.preferences.separatorGroup.toggle()
                        model.savePreferences()
                    }
                    if windowWidth >= 860 {
                        quickPill(title: model.tr("findLost"), active: false) {
                            model.findLost(directories: nil)
                        }
                    }
                }
            }

            Spacer(minLength: 4)

            layoutModeToggle

            quickPill(title: model.tr("settings"), active: false, identifier: "desktop-e2e-settings-button") {
                model.showSettings = true
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(NativeTheme.chromeSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(NativeTheme.borderSubtle).frame(height: 1)
        }
    }

    private var layoutModeToggle: some View {
        HStack(spacing: 2) {
            layoutSegmentButton(
                mode: .single,
                title: model.tr("layoutSingle"),
                symbol: "rectangle.grid.1x2",
                identifier: "desktop-e2e-layout-single",
                showLock: false
            )
            layoutSegmentButton(
                mode: .split,
                title: model.tr("layoutSplit"),
                symbol: "sidebar.left",
                identifier: "desktop-e2e-layout-split",
                showLock: model.layoutMode == .split && !model.isSplitAllowed
            )
        }
        .padding(2)
        .background(NativeTheme.surfaceVariant)
        .overlay(RoundedRectangle(cornerRadius: 7).stroke(NativeTheme.borderSubtle, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 7))
        .help(model.isSplitAllowed ? "\(model.tr("layoutSingle")) / \(model.tr("layoutSplit")) (⌘\\)" : model.tr("layoutNarrowLocked"))
    }

    private func layoutSegmentButton(
        mode: AppLayoutMode,
        title: String,
        symbol: String,
        identifier: String,
        showLock: Bool
    ) -> some View {
        let isActive = model.layoutMode == mode
        let isDimmed = mode == .split && !model.isSplitAllowed
        return Button {
            model.setLayoutMode(mode)
        } label: {
            HStack(spacing: 4) {
                Image(systemName: symbol)
                    .font(.system(size: 10.5, weight: .semibold))
                Text(title)
                    .font(.system(size: 11.5, weight: isActive ? .semibold : .regular))
                    .lineLimit(1)
                if showLock {
                    Image(systemName: "lock.fill")
                        .font(.system(size: 9))
                }
            }
            .foregroundStyle(isActive ? NativeTheme.accentText : NativeTheme.inkMuted)
            .opacity(isDimmed ? 0.55 : 1.0)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .background(isActive ? NativeTheme.cardBackground : Color.clear)
            .overlay(
                RoundedRectangle(cornerRadius: 5)
                    .stroke(isActive ? NativeTheme.accentBorder : Color.clear, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 5))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    // MARK: - Master-Detail Two-Pane Left Library Sidebar (214pt, matches Windows TwoPaneSplit)

    private var splitLibrarySidebar: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 6) {
                Text(model.tr("sidebarLibraries"))
                    .font(.system(size: 10.5, weight: .bold, design: .monospaced))
                    .foregroundStyle(NativeTheme.inkMuted)
                Text("\(model.displayedLibraries.count)")
                    .font(.system(size: 10, weight: .semibold, design: .monospaced))
                    .foregroundStyle(NativeTheme.inkMuted)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1)
                    .background(NativeTheme.surfaceVariant)
                    .clipShape(RoundedRectangle(cornerRadius: 4))
                Spacer()
            }
            .padding(.horizontal, 12)
            .padding(.top, 11)
            .padding(.bottom, 6)

            ScrollView(.vertical, showsIndicators: true) {
                LazyVStack(spacing: 2) {
                    ForEach(model.displayedLibraries) { library in
                        SidebarLibraryRowView(
                            title: library.name,
                            count: model.contentCount(in: library.id),
                            identifier: "desktop-e2e-library-\(library.id)",
                            selected: library.id == model.selectedLibraryID,
                            swapActive: !model.swapIDs.isEmpty,
                            onSelect: { model.selectLibrary(library.id) },
                            onDropIDs: { ids in model.handleLibraryDrop(sourceIDs: ids, targetLibraryID: library.id) }
                        )
                        .frame(height: 34)
                        .contextMenu {
                            libraryContextMenuItems(for: library)
                        }
                    }
                }
                .padding(.bottom, 8)
            }

            Rectangle()
                .fill(NativeTheme.borderSubtle)
                .frame(height: 1)

            libraryCrudBar(compact: true)
                .padding(.horizontal, 8)
                .padding(.vertical, 8)
        }
        .frame(maxHeight: .infinity)
        .background(NativeTheme.chromeSurface)
        .overlay(alignment: .trailing) {
            Rectangle().fill(NativeTheme.borderSubtle).frame(width: 1)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("desktop-e2e-split-sidebar")
    }

    // MARK: - Right Workspace (Single-Column Cards + Flush-Top Search in Split / Horizontal Libraries in Original)

    private func workspaceColumn(availableWidth: CGFloat, showHorizontalLibraries: Bool) -> some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                if showHorizontalLibraries {
                    horizontalLibraryBar
                }
                searchBar(availableWidth: availableWidth)
                contentList
            }

            if !model.swapIDs.isEmpty {
                swapBanner
                    .padding(.horizontal, 14)
                    .padding(.bottom, 14)
            } else if !model.selection.isEmpty && !model.quickActive {
                comboDock
                    .padding(.horizontal, 14)
                    .padding(.bottom, 14)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(NativeTheme.appBackground)
    }

    private var horizontalLibraryBar: some View {
        HStack(spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(model.displayedLibraries) { library in
                        let isSelected = library.id == model.selectedLibraryID
                        AXButton(
                            title: library.name,
                            identifier: "desktop-e2e-library-\(library.id)",
                            prominent: isSelected,
                            accentTint: isSelected,
                            onDropIDs: { ids in model.handleLibraryDrop(sourceIDs: ids, targetLibraryID: library.id) }
                        ) {
                            model.selectLibrary(library.id)
                        }
                        .fixedSize(horizontal: true, vertical: false)
                        .frame(height: 28)
                        .contextMenu {
                            libraryContextMenuItems(for: library)
                        }
                    }
                }
                .padding(.vertical, 7)
                .padding(.leading, 12)
            }

            libraryCrudBar(compact: false)
                .padding(.trailing, 12)
        }
        .background(NativeTheme.chromeSurface)
        .overlay(alignment: .bottom) {
            Rectangle().fill(NativeTheme.borderSubtle).frame(height: 1)
        }
    }

    private func libraryCrudBar(compact: Bool) -> some View {
        HStack(spacing: 4) {
            AXButton(
                title: compact ? "+" : model.tr("createLibrary"),
                identifier: "desktop-e2e-create-library",
                prominent: false
            ) {
                model.draftName = ""
                model.dialog = .createLibrary
            }
            .fixedSize(horizontal: true, vertical: false)
            .frame(height: compact ? 24 : 28)
            .help(model.tr("createLibrary"))

            sidebarActionButton(
                title: model.tr("rename"),
                enabled: model.canRenameOrDeleteSelectedLibrary
            ) {
                if let lib = model.selectedLibrary {
                    model.draftName = lib.name
                    model.dialog = .renameLibrary(lib.id)
                }
            }

            sidebarActionButton(
                title: model.tr("clear"),
                enabled: model.selectedLibraryID != nil
            ) {
                if let id = model.selectedLibraryID {
                    model.dialog = .clearLibrary(id)
                }
            }

            sidebarActionButton(
                title: model.tr("delete"),
                enabled: model.canRenameOrDeleteSelectedLibrary,
                destructive: true
            ) {
                if let id = model.selectedLibraryID {
                    model.dialog = .deleteLibrary(id)
                }
            }
        }
    }

    private func sidebarActionButton(
        title: String,
        enabled: Bool,
        destructive: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 10.5, weight: .medium))
                .foregroundStyle(destructive ? NativeTheme.accentText : NativeTheme.inkSecondary)
                .lineLimit(1)
                .padding(.horizontal, 6)
                .padding(.vertical, 4)
                .background(NativeTheme.cardBackground.opacity(enabled ? 1 : 0.45))
                .overlay(RoundedRectangle(cornerRadius: 5).stroke(NativeTheme.borderSubtle, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 5))
                .opacity(enabled ? 1.0 : 0.45)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }

    @ViewBuilder
    private func libraryContextMenuItems(for library: LibraryRecord) -> some View {
        if library.kind == .custom {
            Button(model.tr("rename")) { model.draftName = library.name; model.dialog = .renameLibrary(library.id) }
            Button(model.tr("delete")) { model.dialog = .deleteLibrary(library.id) }
        }
        Button(model.tr("clearLibrary")) { model.dialog = .clearLibrary(library.id) }
    }

    // MARK: - Search & Filter Bar

    private func searchBar(availableWidth: CGFloat) -> some View {
        let stacked = availableWidth < 680
        return VStack(spacing: 6) {
            if stacked {
                HStack(spacing: 6) {
                    searchInputBox
                    createContentButton
                }
                HStack(spacing: 6) {
                    filterControls
                    Spacer(minLength: 0)
                }
            } else {
                HStack(spacing: 6) {
                    searchInputBox
                    filterControls
                    createContentButton
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(NativeTheme.appBackground)
        .overlay(alignment: .bottom) {
            Rectangle().fill(NativeTheme.borderSubtle).frame(height: 1)
        }
    }

    private var searchInputBox: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 12))
                .foregroundStyle(NativeTheme.inkMuted)
            TextField(model.tr("searchPlaceholder"), text: $model.search.query)
                .textFieldStyle(.plain)
                .font(.system(size: 12.5))
                .accessibilityIdentifier("desktop-e2e-search-input")
            if !model.search.query.isEmpty {
                Button {
                    model.search.query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(NativeTheme.inkMuted)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 8)
        .frame(height: 28)
        .background(NativeTheme.cardBackground)
        .overlay(RoundedRectangle(cornerRadius: 7).stroke(NativeTheme.borderSubtle, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 7))
    }

    @ViewBuilder
    private var filterControls: some View {
        Picker("", selection: Binding(get: { model.search.scopeIsGlobal }, set: { model.search.scopeIsGlobal = $0 })) {
            Text(model.tr("scopeCurrent")).tag(false)
            Text(model.tr("scopeGlobal")).tag(true)
        }
        .labelsHidden()
        .frame(width: 108)

        HStack(spacing: 3) {
            kindPill(.text, model.tr("text"))
            kindPill(.url, model.tr("url"))
            kindPill(.file, model.tr("file"))
        }

        Picker("", selection: Binding(get: { model.preferences.sortMode }, set: { model.preferences.sortMode = $0; model.savePreferences() })) {
            Text(model.tr("manual")).tag(SortMode.manual.rawValue)
            Text(model.tr("sortType")).tag(SortMode.contentType.rawValue)
            Text(model.tr("sortNote")).tag(SortMode.note.rawValue)
            Text(model.tr("sortRapidID")).tag(SortMode.rapidID.rawValue)
            Text(model.tr("sortAlias")).tag(SortMode.rapidAlias.rawValue)
        }
        .labelsHidden()
        .frame(width: 92)

        if model.preferences.sortMode != SortMode.manual.rawValue {
            Button(model.preferences.sortDirection == "asc" ? "↑" : "↓") {
                model.preferences.sortDirection = model.preferences.sortDirection == "asc" ? "desc" : "asc"
                model.savePreferences()
            }
            .frame(width: 24, height: 26)
        }
    }

    private var createContentButton: some View {
        AXButton(
            title: model.tr("createContent"),
            identifier: "desktop-e2e-create-content",
            prominent: true,
            accentTint: true
        ) {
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
        .fixedSize(horizontal: true, vertical: false)
        .frame(height: 28)
    }

    private func kindPill(_ kind: ContentKind, _ title: String) -> some View {
        let active = model.search.kinds.contains(kind)
        return Button {
            if active {
                model.search.kinds.removeAll { $0 == kind }
            } else {
                model.search.kinds.append(kind)
            }
        } label: {
            Text(title)
                .font(.system(size: 11, weight: active ? .semibold : .regular))
                .foregroundStyle(active ? NativeTheme.accentText : NativeTheme.inkMuted)
                .padding(.horizontal, 7)
                .padding(.vertical, 4)
                .background(active ? NativeTheme.accentSoft : NativeTheme.surfaceVariant)
                .overlay(
                    RoundedRectangle(cornerRadius: 6)
                        .stroke(active ? NativeTheme.accentBorder : NativeTheme.borderSubtle, lineWidth: 1)
                )
                .clipShape(RoundedRectangle(cornerRadius: 6))
        }
        .buttonStyle(.plain)
    }

    private var themeDisplayLabel: String {
        switch model.preferences.theme {
        case .system: return model.tr("themeSystem")
        case .light: return model.tr("themeLight")
        case .dark: return model.tr("themeDark")
        }
    }

    private func quickPill(title: String, active: Bool, identifier: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                if active {
                    Circle()
                        .fill(NativeTheme.accentFocal)
                        .frame(width: 5, height: 5)
                }
                Text(title)
                    .font(.system(size: 11, weight: active ? .medium : .regular))
                    .foregroundStyle(active ? NativeTheme.inkPrimary : NativeTheme.inkMuted)
                    .lineLimit(1)
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 3.5)
            .background(active ? NativeTheme.cardBackground : Color.clear)
            .overlay(
                RoundedRectangle(cornerRadius: 5)
                    .stroke(active ? NativeTheme.borderStrong : NativeTheme.borderSubtle, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 5))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier ?? "")
    }

    // MARK: - Single-Column Full-Width Card Stream (Always Full Width in Both Original & Split Modes)

    private var contentList: some View {
        let items = model.displayedContents
        let starred = items.filter(\.isStarred)
        let regular = items.filter { !$0.isStarred }
        let showSections = !starred.isEmpty && !regular.isEmpty
        let bottomInset: CGFloat = (!model.swapIDs.isEmpty || (!model.selection.isEmpty && !model.quickActive)) ? 88 : 18

        return ScrollView {
            if items.isEmpty {
                VStack(spacing: 8) {
                    Text(model.search.isActive ? model.tr("emptySearch") : model.tr("emptyLibrary"))
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(NativeTheme.inkMuted)
                }
                .frame(maxWidth: .infinity)
                .padding(.top, 80)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    if showSections {
                        sectionHeader(title: model.tr("starredSection"), count: starred.count, starred: true)
                        cardStack(items: starred)

                        Rectangle()
                            .fill(NativeTheme.borderSubtle)
                            .frame(height: 1)
                            .padding(.vertical, 2)

                        sectionHeader(title: model.tr("allItemsSection"), count: regular.count, starred: false)
                        cardStack(items: regular)
                    } else {
                        cardStack(items: items)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 10)
                .padding(.bottom, bottomInset)
            }
        }
    }

    private func sectionHeader(title: String, count: Int, starred: Bool) -> some View {
        HStack(spacing: 5) {
            if starred {
                Image(systemName: "star.fill")
                    .font(.system(size: 10))
                    .foregroundStyle(NativeTheme.starActive)
            }
            Text(title)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(NativeTheme.inkMuted)
            Text("\(count)")
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(NativeTheme.inkMuted)
                .padding(.horizontal, 5)
                .padding(.vertical, 1)
                .background(NativeTheme.surfaceVariant)
                .clipShape(RoundedRectangle(cornerRadius: 4))
            Spacer()
        }
        .padding(.horizontal, 4)
    }

    private func cardStack(items: [ContentRecord]) -> some View {
        LazyVStack(spacing: 8) {
            ForEach(items) { content in
                contentCard(content)
                    .frame(height: 92)
            }
        }
    }

    private func contentCard(_ content: ContentRecord) -> some View {
        let allowAutoFocus = model.menuContentID == nil && model.dialog == nil && !model.showSettings && !model.showGuide && !model.showOnboarding && !model.showLicense
        return ContentCardView(
            content: content,
            selected: model.selection.contains(content.id),
            selectionCount: model.selection.count,
            orderNumber: model.selectionOrderIndex(of: content.id),
            focused: model.focusID == content.id,
            allowAutoFocus: allowAutoFocus,
            swapping: model.swapIDs.contains(content.id),
            isEditingAlias: model.editingAliasContentID == content.id,
            addAliasTitle: model.tr("addAlias"),
            aliasPlaceholder: model.tr("aliasPlaceholder"),
            dragIDsProvider: {
                model.selection.contains(content.id) ? model.selection : [content.id]
            },
            onLeft: { model.click(content.id, flags: $0) },
            onMiddle: { model.middleClick(content.id) },
            onRight: { model.menuContentID = content.id },
            onInsert: { model.insert(ids: model.selection.contains(content.id) ? model.selection : [content.id]) },
            onEdit: { model.openEditDialog(for: content.id) },
            onStar: { model.toggleStar(model.selection.contains(content.id) ? model.selection : [content.id]) },
            onSwap: {
                if model.selection.contains(content.id) { model.swapIDs = model.selection }
                else { model.swapIDs = [content.id] }
            },
            onBeginEditAlias: { model.beginInlineAliasEdit(content.id) },
            onCommitAlias: { raw in model.commitInlineAliasEdit(contentID: content.id, rawAlias: raw) },
            onCancelAlias: { model.cancelInlineAliasEdit() },
            onDropIDs: { ids in model.handleCardDrop(sourceIDs: ids, targetID: content.id) }
        )
        .help(model.preferences.tooltips ? content.previewText : "")
    }

    // MARK: - On-Demand Ordered Multi-Select Combo Dock & Overlays

    private var comboDock: some View {
        let ordered = model.selectedRecordsInOrder
        return HStack(spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(ordered.enumerated()), id: \.element.id) { index, item in
                        HStack(spacing: 4) {
                            Text("#\(index + 1)")
                                .font(.system(size: 10, weight: .bold, design: .monospaced))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .background(NativeTheme.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 4))

                            Text(item.rapidAlias.map { "--\($0)" } ?? "#\(item.rapidID)")
                                .font(.system(size: 11.5, weight: .medium, design: .monospaced))
                                .foregroundStyle(NativeTheme.oledForeground)
                                .lineLimit(1)

                            if ordered.count > 1 {
                                Button {
                                    model.moveSelectionItem(from: index, to: index - 1)
                                } label: {
                                    Image(systemName: "chevron.left")
                                        .font(.system(size: 9, weight: .semibold))
                                        .foregroundStyle(index > 0 ? NativeTheme.oledMuted : NativeTheme.oledMuted.opacity(0.3))
                                }
                                .buttonStyle(.plain)
                                .disabled(index == 0)

                                Button {
                                    model.moveSelectionItem(from: index, to: index + 1)
                                } label: {
                                    Image(systemName: "chevron.right")
                                        .font(.system(size: 9, weight: .semibold))
                                        .foregroundStyle(index + 1 < ordered.count ? NativeTheme.oledMuted : NativeTheme.oledMuted.opacity(0.3))
                                }
                                .buttonStyle(.plain)
                                .disabled(index + 1 >= ordered.count)
                            }

                            Button {
                                model.removeSelectionItem(item.id)
                            } label: {
                                Image(systemName: "xmark")
                                    .font(.system(size: 9, weight: .semibold))
                                    .foregroundStyle(NativeTheme.oledMuted)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 7)
                        .padding(.vertical, 4)
                        .background(Color.white.opacity(0.08))
                        .overlay(RoundedRectangle(cornerRadius: 6).stroke(NativeTheme.oledBorder, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 6))

                        if index + 1 < ordered.count {
                            Text("+")
                                .font(.system(size: 11, weight: .bold, design: .monospaced))
                                .foregroundStyle(NativeTheme.oledMuted)
                        }
                    }
                }
            }
            .frame(maxHeight: 30)

            HStack(spacing: 6) {
                Button {
                    model.copySelection()
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 12))
                        .foregroundStyle(NativeTheme.oledForeground)
                        .frame(width: 28, height: 28)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .help(model.tr("copy"))

                Button {
                    model.toggleStar(model.selection)
                } label: {
                    Image(systemName: "star")
                        .font(.system(size: 12))
                        .foregroundStyle(NativeTheme.starActive)
                        .frame(width: 28, height: 28)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .help(model.tr("star"))

                Button {
                    model.activateSwap()
                } label: {
                    Image(systemName: "arrow.up.arrow.down")
                        .font(.system(size: 12))
                        .foregroundStyle(NativeTheme.oledForeground)
                        .frame(width: 28, height: 28)
                        .background(Color.white.opacity(0.08))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .help(model.tr("swap"))

                Button {
                    model.insert(ids: model.selection)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "bolt.fill")
                            .font(.system(size: 11))
                        Text("\(model.tr("insertOrder")) (\(ordered.count))")
                            .font(.system(size: 12, weight: .semibold))
                            .lineLimit(1)
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .frame(height: 28)
                    .background(NativeTheme.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("desktop-e2e-combo-insert")

                Button {
                    model.clearActiveSelection()
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(NativeTheme.oledMuted)
                        .frame(width: 24, height: 28)
                }
                .buttonStyle(.plain)
                .help(model.tr("clearSelection"))
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(NativeTheme.oledBackground)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(NativeTheme.oledBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .shadow(color: Color.black.opacity(0.28), radius: 14, y: 6)
        .accessibilityIdentifier("desktop-e2e-combo-dock")
    }

    private var swapBanner: some View {
        HStack(spacing: 10) {
            Image(systemName: "arrow.up.arrow.down.circle.fill")
                .foregroundStyle(NativeTheme.accentFocal)
            Text(model.tr("swapHint"))
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(NativeTheme.inkPrimary)
            Spacer()
            Button(model.tr("cancel")) {
                model.cancelSwap()
            }
            .buttonStyle(.bordered)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(NativeTheme.accentSoft)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(NativeTheme.accentBorder, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
    }

    private var quickOverlay: some View {
        VStack(spacing: 10) {
            Text(model.quickError ?? ((model.quickTokens + [model.quickBuffer]).filter { !$0.isEmpty }.joined(separator: " + ")))
                .font(.system(size: 20, weight: .semibold, design: .monospaced))
                .foregroundStyle(model.quickError == nil ? NativeTheme.inkPrimary : NativeTheme.accentText)
                .accessibilityIdentifier("desktop-e2e-quick-insert-preview")
            if model.quickError == nil && !previewText.isEmpty {
                Text(previewText)
                    .font(.system(size: 12.5))
                    .lineLimit(3)
                    .foregroundStyle(NativeTheme.inkMuted)
                    .multilineTextAlignment(.center)
            }
            HStack(spacing: 8) {
                keycapHint("Enter", model.tr("insert"))
                keycapHint("+ / ,", "Chain")
                keycapHint("Esc", model.tr("cancel"))
            }
        }
        .padding(20)
        .frame(minWidth: 320, maxWidth: 460)
        .background(NativeTheme.cardBackground)
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(NativeTheme.accentBorder, lineWidth: 1.5))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .shadow(color: Color.black.opacity(0.24), radius: 18, y: 8)
    }

    private func keycapHint(_ key: String, _ label: String) -> some View {
        HStack(spacing: 4) {
            Text(key)
                .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                .foregroundStyle(NativeTheme.inkSecondary)
                .padding(.horizontal, 5)
                .padding(.vertical, 2)
                .background(NativeTheme.surfaceVariant)
                .overlay(RoundedRectangle(cornerRadius: 4).stroke(NativeTheme.borderStrong, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 4))
            Text(label)
                .font(.system(size: 10.5))
                .foregroundStyle(NativeTheme.inkMuted)
        }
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
            AXButton(title: model.tr("insert"), identifier: "desktop-e2e-content-menu-insert", prominent: true, accentTint: true) {
                model.menuInsert()
            }
            .frame(height: 26)
            Button(model.tr("star")) { if let id = model.menuContentID { model.toggleStar([id]) }; model.menuContentID = nil }
            Button(model.tr("swap")) { if let id = model.menuContentID { model.swapIDs = model.selection.contains(id) ? model.selection : [id] }; model.menuContentID = nil }
            Button(model.tr("edit")) { editMenu(); model.menuContentID = nil }
            Button(model.tr("alias")) { if let id = model.menuContentID { model.beginInlineAliasEdit(id) }; model.menuContentID = nil }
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
        .padding(10)
        .background(.regularMaterial)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(NativeTheme.borderSubtle, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .shadow(color: Color.black.opacity(0.2), radius: 12, y: 4)
        .frame(maxWidth: 220)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
    }

    private func editMenu() {
        guard let id = model.menuContentID else { return }
        model.openEditDialog(for: id)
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
            confirm(model.tr("clearLibrary")) { model.clearLibrary(id) }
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
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            AXTextField(identifier: "library-name", placeholder: model.tr("name"), text: $model.draftName).frame(height: 24)
            HStack {
                Button(model.tr("cancel")) { model.dialog = nil }
                Spacer()
                AXButton(title: submit, identifier: "desktop-e2e-create-library-submit", prominent: true, accentTint: true, action: action)
                    .frame(width: 120, height: 28)
            }
        }
        .padding(20)
        .frame(width: 360)
    }

    private var contentDialog: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                AXButton(title: model.tr("text"), identifier: "desktop-e2e-create-content-tab-text", prominent: model.createKind == .text, accentTint: model.createKind == .text) { model.createKind = .text }
                AXButton(title: model.tr("url"), identifier: "desktop-e2e-create-content-tab-url", prominent: model.createKind == .url, accentTint: model.createKind == .url) { model.createKind = .url }
                AXButton(title: model.tr("file"), identifier: "desktop-e2e-create-content-tab-file", prominent: model.createKind == .file, accentTint: model.createKind == .file) { model.createKind = .file }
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
                Spacer()
                AXButton(title: model.tr("save"), identifier: "desktop-e2e-create-content-submit", prominent: true, accentTint: true) { model.submitContent() }
                    .frame(width: 120, height: 28)
            }
        }
        .padding(20)
        .frame(width: 460)
    }

    private func confirm(_ title: String, action: @escaping () -> Void) -> some View {
        VStack(spacing: 12) {
            Text(title).font(.headline)
            HStack {
                Button(model.tr("cancel")) { model.dialog = nil }
                Button(title, action: action)
            }
        }
        .padding(20)
    }

    private var templateDialog: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Template").font(.headline)
            ForEach(model.templateNames, id: \.self) { name in
                TextField(name, text: Binding(get: { model.templateValues[name] ?? "" }, set: { model.templateValues[name] = $0 }))
                    .textFieldStyle(.roundedBorder)
            }
            HStack {
                Button(model.tr("cancel")) { model.cancelTemplates() }
                Spacer()
                Button(model.tr("insert")) { model.submitTemplates() }
            }
        }
        .padding(20)
        .frame(width: 360)
    }

    private var aiDialog: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(model.tr("ai")).font(.headline)
            ScrollView { Text(model.aiText).frame(maxWidth: .infinity, alignment: .leading) }.frame(minHeight: 160)
            if model.aiRunning { ProgressView() }
            HStack {
                Button(model.tr("apply")) { model.applyAI() }.disabled(model.aiText.isEmpty)
                Button(model.tr("copy")) { model.copyAI() }.disabled(model.aiText.isEmpty)
                Spacer()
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
        VStack(spacing: 12) {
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
            } else if let swatch = ColorSwatchDetector.detect(content?.textValue) {
                HStack(spacing: 16) {
                    Rectangle()
                        .fill(Color(nsColor: NativeTheme.swatchColor(swatch)))
                        .frame(width: 64, height: 64)
                        .overlay(Rectangle().stroke(NativeTheme.borderStrong, lineWidth: 1))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(swatch.normalizedHex)
                            .font(.system(size: 18, weight: .semibold, design: .monospaced))
                        Text(swatch.rawText)
                            .font(.system(size: 13, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                    Spacer()
                }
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
            Text("⌘N new content, ⌘⇧N new library, ⌘A select all, ⌘S swap, ⌘M star, ⌘\\ layout, Enter insert.")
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
