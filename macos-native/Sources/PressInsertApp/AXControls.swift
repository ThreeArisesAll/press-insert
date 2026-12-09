import AppKit
import PressInsertCore
import SwiftUI

let contentDragPasteboardType = NSPasteboard.PasteboardType("com.press-insert.content-ids")

func parseDraggedContentIDs(from pasteboard: NSPasteboard) -> [Int64] {
    guard let raw = pasteboard.string(forType: contentDragPasteboardType) else { return [] }
    return raw.split(separator: ",").compactMap { Int64($0.trimmingCharacters(in: .whitespaces)) }
}

final class DropCapableNSButton: NSButton {
    var onDropIDs: (([Int64]) -> Void)? {
        didSet {
            if onDropIDs != nil {
                registerForDraggedTypes([contentDragPasteboardType])
            } else {
                unregisterDraggedTypes()
            }
        }
    }

    private var isDropHighlighted = false {
        didSet { updateDropAppearance() }
    }

    private func updateDropAppearance() {
        wantsLayer = true
        layer?.cornerRadius = 6
        if isDropHighlighted {
            layer?.borderWidth = 2
            layer?.borderColor = NativeTheme.accentPrimaryNS.cgColor
        } else {
            layer?.borderWidth = 0
            layer?.borderColor = nil
        }
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard onDropIDs != nil, !parseDraggedContentIDs(from: sender.draggingPasteboard).isEmpty else { return [] }
        isDropHighlighted = true
        return .move
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard onDropIDs != nil, !parseDraggedContentIDs(from: sender.draggingPasteboard).isEmpty else { return [] }
        return .move
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        isDropHighlighted = false
    }

    override func draggingEnded(_ sender: NSDraggingInfo) {
        isDropHighlighted = false
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        isDropHighlighted = false
        guard let onDropIDs else { return false }
        let ids = parseDraggedContentIDs(from: sender.draggingPasteboard)
        guard !ids.isEmpty else { return false }
        onDropIDs(ids)
        return true
    }
}

struct AXButton: NSViewRepresentable {
    var title: String
    var identifier: String
    var prominent = false
    var accentTint = false
    var onDropIDs: (([Int64]) -> Void)? = nil
    var action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    func makeNSView(context: Context) -> DropCapableNSButton {
        let button = DropCapableNSButton(title: title, target: context.coordinator, action: #selector(Coordinator.press))
        button.setButtonType(.momentaryPushIn)
        button.setAccessibilityIdentifier(identifier)
        button.setAccessibilityElement(true)
        applyStyle(to: button)
        button.onDropIDs = onDropIDs
        return button
    }

    func updateNSView(_ button: DropCapableNSButton, context: Context) {
        button.title = title
        button.setAccessibilityIdentifier(identifier)
        applyStyle(to: button)
        button.onDropIDs = onDropIDs
        context.coordinator.action = action
    }

    private func applyStyle(to button: DropCapableNSButton) {
        button.bezelStyle = prominent ? .rounded : .recessed
        button.font = .systemFont(ofSize: 12.5, weight: prominent ? .semibold : .regular)
        button.bezelColor = (prominent && accentTint) ? NativeTheme.accentPrimaryNS : nil
    }

    final class Coordinator: NSObject {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
        @objc func press() { action() }
    }
}

struct SidebarLibraryRowView: NSViewRepresentable {
    var title: String
    var count: Int
    var identifier: String
    var selected: Bool
    var swapActive: Bool
    var onSelect: () -> Void
    var onDropIDs: ([Int64]) -> Void

    func makeNSView(context: Context) -> SidebarLibraryRowNSView {
        let view = SidebarLibraryRowNSView()
        apply(to: view)
        return view
    }

    func updateNSView(_ view: SidebarLibraryRowNSView, context: Context) {
        apply(to: view)
    }

    private func apply(to view: SidebarLibraryRowNSView) {
        view.title = title
        view.count = count
        view.selected = selected
        view.swapActive = swapActive
        view.onSelect = onSelect
        view.onDropIDs = onDropIDs
        view.setAccessibilityIdentifier(identifier)
        view.setAccessibilityElement(true)
        view.setAccessibilityRole(.button)
        view.setAccessibilityTitle(title)
        view.needsDisplay = true
    }
}

final class SidebarLibraryRowNSView: NSView {
    var title: String = ""
    var count: Int = 0
    var selected: Bool = false
    var swapActive: Bool = false
    var onSelect: () -> Void = {}
    var onDropIDs: ([Int64]) -> Void = { _ in }

    private var hoverTrackingArea: NSTrackingArea?
    private var isHovered = false
    private var isDropTarget = false

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([contentDragPasteboardType])
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        registerForDraggedTypes([contentDragPasteboardType])
    }

    override var isFlipped: Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = hoverTrackingArea {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        hoverTrackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        needsDisplay = true
    }

    override func mouseDown(with event: NSEvent) {
        onSelect()
    }

    override func accessibilityPerformPress() -> Bool {
        onSelect()
        return true
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard !parseDraggedContentIDs(from: sender.draggingPasteboard).isEmpty else { return [] }
        isDropTarget = true
        needsDisplay = true
        return .move
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard !parseDraggedContentIDs(from: sender.draggingPasteboard).isEmpty else { return [] }
        return .move
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        isDropTarget = false
        needsDisplay = true
    }

    override func draggingEnded(_ sender: NSDraggingInfo) {
        isDropTarget = false
        needsDisplay = true
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        isDropTarget = false
        needsDisplay = true
        let ids = parseDraggedContentIDs(from: sender.draggingPasteboard)
        guard !ids.isEmpty else { return false }
        onDropIDs(ids)
        return true
    }

    override func draw(_ dirtyRect: NSRect) {
        let rowRect = bounds.insetBy(dx: 8, dy: 2)
        let rowPath = NSBezierPath(roundedRect: rowRect, xRadius: 7, yRadius: 7)

        if isDropTarget {
            NativeTheme.accentSoftNS.setFill()
            rowPath.fill()
            NativeTheme.accentPrimaryNS.setStroke()
            rowPath.lineWidth = 2.0
            rowPath.stroke()
        } else if swapActive && isHovered {
            NativeTheme.accentSoftNS.setFill()
            rowPath.fill()
            NativeTheme.accentPrimaryNS.setStroke()
            rowPath.lineWidth = 1.5
            rowPath.stroke()
        } else if selected {
            NativeTheme.cardBackgroundNS.setFill()
            rowPath.fill()
            NativeTheme.borderSubtleNS.setStroke()
            rowPath.lineWidth = 1.0
            rowPath.stroke()
        } else if isHovered {
            NativeTheme.surfaceVariantNS.setFill()
            rowPath.fill()
        }

        // 3pt left signal terracotta vertical rail (matches Windows VerticalSidebarLibraryTabTemplate)
        if selected {
            let railRect = NSRect(
                x: rowRect.minX + 1,
                y: rowRect.minY + 6,
                width: 3,
                height: max(10, rowRect.height - 12)
            )
            let railPath = NSBezierPath(roundedRect: railRect, xRadius: 1.5, yRadius: 1.5)
            NativeTheme.accentFocalNS.setFill()
            railPath.fill()
        }

        // Right-aligned tabular monospace count badge
        let countText = "\(count)"
        let countFont = NSFont.monospacedDigitSystemFont(ofSize: 10.5, weight: .bold)
        let countSize = (countText as NSString).size(withAttributes: [.font: countFont])
        let badgeW = max(22, ceil(countSize.width) + 10)
        let badgeH: CGFloat = 18
        let badgeRect = NSRect(
            x: rowRect.maxX - badgeW - 8,
            y: rowRect.minY + floor((rowRect.height - badgeH) / 2),
            width: badgeW,
            height: badgeH
        )
        let badgePath = NSBezierPath(roundedRect: badgeRect, xRadius: 4, yRadius: 4)
        let badgeFill: NSColor
        let badgeFg: NSColor
        if isDropTarget {
            badgeFill = NativeTheme.accentPrimaryNS
            badgeFg = .white
        } else if selected {
            badgeFill = NativeTheme.accentSoftNS
            badgeFg = NativeTheme.accentTextNS
        } else {
            badgeFill = NativeTheme.surfaceVariantNS
            badgeFg = NativeTheme.inkMutedNS
        }
        badgeFill.setFill()
        badgePath.fill()

        let countAttrs: [NSAttributedString.Key: Any] = [
            .font: countFont,
            .foregroundColor: badgeFg,
        ]
        let countX = badgeRect.minX + floor((badgeRect.width - countSize.width) / 2)
        let countY = badgeRect.minY + floor((badgeRect.height - countSize.height) / 2)
        NSAttributedString(string: countText, attributes: countAttrs).draw(at: NSPoint(x: countX, y: countY))

        // Left-aligned library title
        let titleFont = NSFont.systemFont(ofSize: 12, weight: selected ? .semibold : .medium)
        let titleColor: NSColor
        if isDropTarget {
            titleColor = NativeTheme.accentTextNS
        } else if selected || isHovered {
            titleColor = NativeTheme.inkPrimaryNS
        } else {
            titleColor = NativeTheme.inkSecondaryNS
        }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        let titleAttrs: [NSAttributedString.Key: Any] = [
            .font: titleFont,
            .foregroundColor: titleColor,
            .paragraphStyle: paragraph,
        ]
        let titleHeight = ceil(titleFont.ascender - titleFont.descender)
        let titleX = rowRect.minX + 12
        let titleW = max(24, badgeRect.minX - titleX - 8)
        let titleY = rowRect.minY + floor((rowRect.height - titleHeight) / 2)
        NSAttributedString(string: title, attributes: titleAttrs)
            .draw(in: NSRect(x: titleX, y: titleY, width: titleW, height: titleHeight + 1))
    }
}

struct AXTextField: NSViewRepresentable {
    var identifier: String
    var placeholder: String
    @Binding var text: String

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    func makeNSView(context: Context) -> NSTextField {
        let field = NSTextField(string: text)
        field.placeholderString = placeholder
        field.delegate = context.coordinator
        field.setAccessibilityIdentifier(identifier)
        field.setAccessibilityElement(true)
        field.isBezeled = true
        field.bezelStyle = .roundedBezel
        field.font = .systemFont(ofSize: 13)
        AXFieldRegistry.fields[identifier] = field
        return field
    }

    func updateNSView(_ field: NSTextField, context: Context) {
        if field.stringValue != text && field.currentEditor() == nil {
            field.stringValue = text
        }
        field.placeholderString = placeholder
        field.setAccessibilityIdentifier(identifier)
        AXFieldRegistry.fields[identifier] = field
        context.coordinator.text = $text
    }

    final class Coordinator: NSObject, NSTextFieldDelegate {
        var text: Binding<String>
        init(text: Binding<String>) { self.text = text }
        func controlTextDidChange(_ notification: Notification) {
            guard let field = notification.object as? NSTextField else { return }
            text.wrappedValue = field.stringValue
        }
    }
}

enum AXFieldRegistry {
    static var fields: [String: NSTextField] = [:]
    static func value(_ identifier: String) -> String {
        fields[identifier]?.stringValue ?? ""
    }
}

struct ContentCardView: NSViewRepresentable {
    var content: ContentRecord
    var selected: Bool
    var selectionCount: Int
    var orderNumber: Int?
    var focused: Bool
    var allowAutoFocus: Bool
    var swapping: Bool
    var isEditingAlias: Bool
    var addAliasTitle: String
    var aliasPlaceholder: String
    var dragIDsProvider: () -> [Int64]
    var onLeft: (NSEvent.ModifierFlags) -> Void
    var onMiddle: () -> Void
    var onRight: () -> Void
    var onInsert: () -> Void
    var onEdit: () -> Void
    var onStar: () -> Void
    var onSwap: () -> Void
    var onBeginEditAlias: () -> Void
    var onCommitAlias: (String) -> Void
    var onCancelAlias: () -> Void
    var onDropIDs: ([Int64]) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> CardContainer {
        let view = CardContainer()

        let insertBtn = makeActionButton(symbol: "bolt.fill", fallback: "⚡", label: "Insert", target: context.coordinator, action: #selector(Coordinator.insert))
        let editBtn = makeActionButton(symbol: "pencil", fallback: "✎", label: "Edit", target: context.coordinator, action: #selector(Coordinator.edit))
        let starBtn = makeActionButton(symbol: "star", fallback: "☆", label: "Star", target: context.coordinator, action: #selector(Coordinator.star))
        let swapBtn = makeActionButton(symbol: "arrow.up.arrow.down", fallback: "⇅", label: "Swap position", target: context.coordinator, action: #selector(Coordinator.swap))

        view.insertButton = insertBtn
        view.editButton = editBtn
        view.starButton = starBtn
        view.swapButton = swapBtn

        view.addSubview(insertBtn)
        view.addSubview(editBtn)
        view.addSubview(starBtn)
        view.addSubview(swapBtn)

        let aliasField = NSTextField(string: "")
        aliasField.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
        aliasField.bezelStyle = .roundedBezel
        aliasField.isBezeled = true
        aliasField.focusRingType = .default
        aliasField.isHidden = true
        aliasField.delegate = view
        aliasField.setAccessibilityIdentifier("inline-alias-field")
        view.inlineAliasField = aliasField
        view.addSubview(aliasField)

        return view
    }

    private func makeActionButton(symbol: String, fallback: String, label: String, target: AnyObject, action: Selector) -> NSButton {
        let button: NSButton
        if let image = NSImage(systemSymbolName: symbol, accessibilityDescription: label) {
            let config = NSImage.SymbolConfiguration(pointSize: 11.5, weight: .medium)
            let configured = image.withSymbolConfiguration(config) ?? image
            configured.isTemplate = true
            button = NSButton(image: configured, target: target, action: action)
            button.imagePosition = .imageOnly
        } else {
            button = NSButton(title: fallback, target: target, action: action)
            button.font = .systemFont(ofSize: 12, weight: .medium)
        }
        button.bezelStyle = .recessed
        button.isBordered = false
        button.setAccessibilityLabel(label)
        button.toolTip = label
        return button
    }

    func updateNSView(_ view: CardContainer, context: Context) {
        let wasEditingAlias = view.isEditingAlias

        view.contentID = content.id
        view.rapidID = content.rapidID
        view.kind = content.kind
        view.aliasText = content.rapidAlias
        view.isStarred = content.isStarred
        view.selected = selected
        view.selectionCount = selectionCount
        view.orderNumber = orderNumber
        view.isCardFocused = focused
        view.swapping = swapping
        view.isEditingAlias = isEditingAlias
        view.addAliasTitle = addAliasTitle
        view.aliasPlaceholder = aliasPlaceholder
        view.noteText = content.noteText
        view.tags = content.tags
        view.bodyText = String(content.previewText.prefix(280))
        view.colorSwatch = content.kind == .text ? ColorSwatchDetector.detect(content.textValue) : nil
        view.typeBadge = Self.resolveTypeBadge(for: content)
        view.hasTemplateVariables = !TemplateEngine.extractVariables(
            from: content.kind == .url ? (content.urlValue ?? "") : (content.textValue ?? "")
        ).isEmpty
        view.thumbnailPath = Self.resolveThumbnailPath(for: content)

        if let starSymbol = NSImage(systemSymbolName: content.isStarred ? "star.fill" : "star", accessibilityDescription: "Star") {
            let config = NSImage.SymbolConfiguration(pointSize: 11.5, weight: .medium)
            let configured = starSymbol.withSymbolConfiguration(config) ?? starSymbol
            configured.isTemplate = true
            view.starButton?.image = configured
        } else {
            view.starButton?.title = content.isStarred ? "★" : "☆"
        }
        view.starButton?.contentTintColor = content.isStarred ? NativeTheme.starActiveNS : NativeTheme.inkMutedNS
        view.insertButton?.contentTintColor = NativeTheme.accentFocalNS
        view.editButton?.contentTintColor = NativeTheme.inkMutedNS
        view.swapButton?.contentTintColor = swapping ? NativeTheme.accentFocalNS : NativeTheme.inkMutedNS

        view.dragIDsProvider = dragIDsProvider
        view.onLeft = onLeft
        view.onMiddle = onMiddle
        view.onRight = onRight
        view.onBeginEditAlias = onBeginEditAlias
        view.onCommitAlias = onCommitAlias
        view.onCancelAlias = onCancelAlias
        view.onDropIDs = onDropIDs

        context.coordinator.onInsert = onInsert
        context.coordinator.onEdit = onEdit
        context.coordinator.onStar = onStar
        context.coordinator.onSwap = onSwap

        view.setAccessibilityIdentifier("desktop-e2e-content-\(content.id)")
        view.setAccessibilityElement(true)

        if isEditingAlias && !wasEditingAlias {
            view.activateInlineAliasField()
        } else if !isEditingAlias && wasEditingAlias {
            view.deactivateInlineAliasField()
        }

        view.updateChromeVisibility()
        view.needsLayout = true
        view.needsDisplay = true

        if focused && allowAutoFocus && !isEditingAlias {
            DispatchQueue.main.async {
                guard let window = view.window else { return }
                if !(window.firstResponder is NSTextView) {
                    window.makeFirstResponder(view)
                }
            }
        }
    }

    private static func resolveTypeBadge(for content: ContentRecord) -> String? {
        switch content.kind {
        case .text:
            return nil
        case .url:
            return "URL"
        case .file:
            switch FileKinds.previewCategory(path: content.filePath ?? "") {
            case .image: return "IMG"
            case .video: return "VID"
            case .audio: return "AUD"
            case .generic: return "FILE"
            }
        }
    }

    private static func resolveThumbnailPath(for content: ContentRecord) -> String? {
        if let thumb = content.thumbnailPath, !thumb.isEmpty {
            return thumb
        }
        if content.kind == .file, let path = content.filePath, FileKinds.previewCategory(path: path) == .image {
            return path
        }
        return nil
    }

    final class Coordinator: NSObject {
        var onInsert: () -> Void = {}
        var onEdit: () -> Void = {}
        var onStar: () -> Void = {}
        var onSwap: () -> Void = {}
        @objc func insert() { onInsert() }
        @objc func edit() { onEdit() }
        @objc func star() { onStar() }
        @objc func swap() { onSwap() }
    }
}

final class CardContainer: NSView, NSDraggingSource, NSTextFieldDelegate {
    var contentID: Int64 = 0
    var rapidID: Int64 = 0
    var kind: ContentKind = .text
    var aliasText: String?
    var isStarred = false
    var selected = false
    var selectionCount = 0
    var orderNumber: Int?
    var isCardFocused = false
    var swapping = false
    var isEditingAlias = false
    var addAliasTitle = "+ Alias"
    var aliasPlaceholder = "alias_name"
    var bodyText = ""
    var noteText: String?
    var tags: [String] = []
    var colorSwatch: DetectedColorSwatch?
    var typeBadge: String?
    var hasTemplateVariables = false
    var thumbnailPath: String?

    var dragIDsProvider: () -> [Int64] = { [] }
    var onLeft: (NSEvent.ModifierFlags) -> Void = { _ in }
    var onMiddle: () -> Void = {}
    var onRight: () -> Void = {}
    var onBeginEditAlias: () -> Void = {}
    var onCommitAlias: (String) -> Void = { _ in }
    var onCancelAlias: () -> Void = {}
    var onDropIDs: ([Int64]) -> Void = { _ in }

    weak var insertButton: NSButton?
    weak var editButton: NSButton?
    weak var starButton: NSButton?
    weak var swapButton: NSButton?
    weak var inlineAliasField: NSTextField?

    private var hoverTrackingArea: NSTrackingArea?
    private var isHovered = false
    private var isDropTarget = false
    private var aliasPillRect: NSRect = .zero
    private var ignoreNextAliasEndEditing = false

    private var dragOrigin: NSPoint?
    private var dragDownEvent: NSEvent?
    private var didStartDrag = false
    private var pendingSoleDeselectFlags: NSEvent.ModifierFlags?

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([contentDragPasteboardType])
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        registerForDraggedTypes([contentDragPasteboardType])
    }

    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = hoverTrackingArea {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: .zero,
            options: [.mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        hoverTrackingArea = area
    }

    override func mouseEntered(with event: NSEvent) {
        isHovered = true
        updateChromeVisibility()
        needsLayout = true
        needsDisplay = true
    }

    override func mouseExited(with event: NSEvent) {
        isHovered = false
        updateChromeVisibility()
        needsLayout = true
        needsDisplay = true
    }

    func updateChromeVisibility() {
        let revealActions = isHovered || isCardFocused || selected || swapping
        insertButton?.alphaValue = revealActions ? 1.0 : 0.0
        swapButton?.alphaValue = revealActions ? 1.0 : 0.0
        editButton?.alphaValue = revealActions ? 1.0 : 0.0
        starButton?.alphaValue = (revealActions || isStarred) ? 1.0 : 0.0
    }

    func activateInlineAliasField() {
        guard let field = inlineAliasField else { return }
        ignoreNextAliasEndEditing = false
        field.stringValue = aliasText ?? ""
        field.placeholderString = aliasPlaceholder
        field.isHidden = false
        layout()
        DispatchQueue.main.async { [weak self, weak field] in
            guard let self, let field, self.isEditingAlias else { return }
            self.window?.makeFirstResponder(field)
            field.currentEditor()?.selectAll(nil)
        }
    }

    func deactivateInlineAliasField() {
        ignoreNextAliasEndEditing = true
        inlineAliasField?.isHidden = true
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let local = convert(point, from: superview)
        if isEditingAlias, let field = inlineAliasField, !field.isHidden, field.frame.contains(local) {
            return field.hitTest(local) ?? field
        }
        for button in [insertButton, editButton, starButton, swapButton].compactMap({ $0 }) {
            if !button.isHidden && button.alphaValue > 0.05 && button.frame.contains(local) {
                return button
            }
        }
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) {
        let local = convert(event.locationInWindow, from: nil)
        if !isEditingAlias && !swapping && !aliasPillRect.isEmpty && aliasPillRect.contains(local) {
            onBeginEditAlias()
            return
        }
        if window?.firstResponder is NSTextView {
            window?.makeFirstResponder(self)
        }

        dragOrigin = local
        dragDownEvent = event
        didStartDrag = false
        pendingSoleDeselectFlags = nil

        let flags = event.modifierFlags
        let hasModifier = flags.contains(.command) || flags.contains(.control) || flags.contains(.shift)
        if selected && selectionCount == 1 && !hasModifier && !swapping {
            pendingSoleDeselectFlags = flags
        } else {
            onLeft(flags)
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard !didStartDrag, !isEditingAlias, !swapping,
              let origin = dragOrigin, let downEvent = dragDownEvent else { return }
        let local = convert(event.locationInWindow, from: nil)
        guard hypot(local.x - origin.x, local.y - origin.y) >= 6 else { return }

        didStartDrag = true
        pendingSoleDeselectFlags = nil

        let ids = dragIDsProvider()
        guard !ids.isEmpty else { return }

        let pbItem = NSPasteboardItem()
        pbItem.setString(ids.map(String.init).joined(separator: ","), forType: contentDragPasteboardType)

        let dragItem = NSDraggingItem(pasteboardWriter: pbItem)
        let snapshot = NSImage(size: bounds.size)
        if let rep = bitmapImageRepForCachingDisplay(in: bounds) {
            cacheDisplay(in: bounds, to: rep)
            snapshot.addRepresentation(rep)
        }
        dragItem.setDraggingFrame(bounds, contents: snapshot)
        beginDraggingSession(with: [dragItem], event: downEvent, source: self)
    }

    override func mouseUp(with event: NSEvent) {
        if !didStartDrag, let flags = pendingSoleDeselectFlags {
            onLeft(flags)
        }
        dragOrigin = nil
        dragDownEvent = nil
        didStartDrag = false
        pendingSoleDeselectFlags = nil
    }

    override func rightMouseDown(with event: NSEvent) {
        onRight()
    }

    override func otherMouseDown(with event: NSEvent) {
        if event.buttonNumber == 2 {
            onMiddle()
        } else {
            super.otherMouseDown(with: event)
        }
    }

    // MARK: - NSDraggingSource

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        context == .withinApplication ? .move : []
    }

    // MARK: - NSDraggingDestination

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        let ids = parseDraggedContentIDs(from: sender.draggingPasteboard)
        guard !ids.isEmpty, !ids.contains(contentID) else { return [] }
        isDropTarget = true
        needsDisplay = true
        return .move
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        let ids = parseDraggedContentIDs(from: sender.draggingPasteboard)
        guard !ids.isEmpty, !ids.contains(contentID) else { return [] }
        return .move
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        isDropTarget = false
        needsDisplay = true
    }

    override func draggingEnded(_ sender: NSDraggingInfo) {
        isDropTarget = false
        needsDisplay = true
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        isDropTarget = false
        needsDisplay = true
        let ids = parseDraggedContentIDs(from: sender.draggingPasteboard)
        guard !ids.isEmpty, !ids.contains(contentID) else { return false }
        onDropIDs(ids)
        return true
    }

    // MARK: - NSTextFieldDelegate (Inline Alias)

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)) {
            ignoreNextAliasEndEditing = true
            onCommitAlias(inlineAliasField?.stringValue ?? "")
            return true
        }
        if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
            ignoreNextAliasEndEditing = true
            onCancelAlias()
            return true
        }
        return false
    }

    func controlTextDidEndEditing(_ obj: Notification) {
        if ignoreNextAliasEndEditing {
            ignoreNextAliasEndEditing = false
            return
        }
        guard isEditingAlias else { return }
        let entered = (inlineAliasField?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let original = (aliasText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if entered != original {
            onCommitAlias(entered)
        } else {
            onCancelAlias()
        }
    }

    // MARK: - Layout & Drawing

    override func layout() {
        super.layout()
        let rightEdge = bounds.width - 10
        let btnY: CGFloat = 7
        let btnW: CGFloat = 24
        let btnH: CGFloat = 22
        let gap: CGFloat = 2

        swapButton?.frame = NSRect(x: rightEdge - btnW, y: btnY, width: btnW, height: btnH)
        starButton?.frame = NSRect(x: rightEdge - (btnW * 2 + gap), y: btnY, width: btnW, height: btnH)
        editButton?.frame = NSRect(x: rightEdge - (btnW * 3 + gap * 2), y: btnY, width: btnW, height: btnH)
        insertButton?.frame = NSRect(x: rightEdge - (btnW * 4 + gap * 3), y: btnY, width: btnW, height: btnH)

        let aliasX = computeAliasStartX()
        let buttonMinX = insertButton?.frame.minX ?? 0
        let actionLeft = (buttonMinX > 0 ? buttonMinX : (bounds.width - 112)) - 8
        let maxAliasW = max(60, min(180, actionLeft - aliasX))
        if isEditingAlias {
            inlineAliasField?.frame = NSRect(x: aliasX, y: 6, width: maxAliasW, height: 22)
        }
        updateAliasPillRect(startX: aliasX, maxWidth: maxAliasW)
    }

    private func computeAliasStartX() -> CGFloat {
        var x: CGFloat = 14
        if let orderNumber {
            let label = "#\(orderNumber)"
            let w = measureChipWidth(label, font: .monospacedSystemFont(ofSize: 10.5, weight: .bold), padH: 6)
            x += w + 6
        }
        let rapidLabel = "#\(rapidID)"
        x += measureChipWidth(rapidLabel, font: .monospacedSystemFont(ofSize: 11, weight: .semibold), padH: 6) + 6

        if let typeBadge {
            x += measureChipWidth(typeBadge, font: .systemFont(ofSize: 10, weight: .semibold), padH: 5) + 6
        }
        if hasTemplateVariables {
            x += measureChipWidth("{{var}}", font: .monospacedSystemFont(ofSize: 10, weight: .semibold), padH: 5) + 6
        }
        return x
    }

    private func updateAliasPillRect(startX: CGFloat, maxWidth: CGFloat) {
        let revealAdd = isHovered || isCardFocused || selected
        if let alias = aliasText, !alias.isEmpty {
            let text = "--\(alias)"
            let w = min(maxWidth, measureChipWidth(text, font: .monospacedSystemFont(ofSize: 11, weight: .medium), padH: 7))
            aliasPillRect = NSRect(x: startX, y: 8, width: w, height: 19)
        } else if revealAdd && maxWidth >= 54 {
            let w = min(maxWidth, measureChipWidth(addAliasTitle, font: .systemFont(ofSize: 10.5, weight: .medium), padH: 6))
            aliasPillRect = NSRect(x: startX, y: 8, width: w, height: 19)
        } else {
            aliasPillRect = .zero
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        let cardRect = bounds.insetBy(dx: 2, dy: 2)
        let cardPath = NSBezierPath(roundedRect: cardRect, xRadius: 10, yRadius: 10)

        // Card Surface
        let fill: NSColor
        if selected {
            fill = NativeTheme.cardSelectedNS
        } else if isHovered {
            fill = NativeTheme.cardHoverNS
        } else {
            fill = NativeTheme.cardBackgroundNS
        }
        fill.setFill()
        cardPath.fill()

        // Optical Focus Plane Border
        let borderColor: NSColor
        let borderWidth: CGFloat
        if isDropTarget || swapping {
            borderColor = NativeTheme.accentPrimaryNS
            borderWidth = 2.0
        } else if isCardFocused {
            borderColor = NativeTheme.accentFocalNS
            borderWidth = 1.5
        } else if selected {
            borderColor = NativeTheme.accentBorderNS
            borderWidth = 1.0
        } else if isHovered {
            borderColor = NativeTheme.borderStrongNS
            borderWidth = 1.0
        } else {
            borderColor = NativeTheme.borderSubtleNS
            borderWidth = 1.0
        }
        borderColor.setStroke()
        cardPath.lineWidth = borderWidth
        cardPath.stroke()

        // Left Optical Focus Rail
        if isCardFocused || selected {
            let railRect = NSRect(x: cardRect.minX + 1.5, y: cardRect.minY + 10, width: 3, height: max(12, cardRect.height - 20))
            let railPath = NSBezierPath(roundedRect: railRect, xRadius: 1.5, yRadius: 1.5)
            (isCardFocused ? NativeTheme.accentFocalNS : NativeTheme.accentBorderNS).setFill()
            railPath.fill()
        }

        // Drop Insertion Indicator Line
        if isDropTarget {
            let lineRect = NSRect(x: cardRect.minX + 10, y: cardRect.minY + 1, width: cardRect.width - 20, height: 2.5)
            NativeTheme.accentPrimaryNS.setFill()
            NSBezierPath(roundedRect: lineRect, xRadius: 1.25, yRadius: 1.25).fill()
        }

        // Header Chips Row (y = 8..27)
        var x: CGFloat = 14
        let chipY: CGFloat = 8
        let chipH: CGFloat = 19

        if let orderNumber {
            let label = "#\(orderNumber)"
            let w = drawChip(
                text: label,
                at: NSPoint(x: x, y: chipY),
                height: chipH,
                font: .monospacedSystemFont(ofSize: 10.5, weight: .bold),
                textColor: .white,
                fillColor: NativeTheme.accentPrimaryNS,
                borderColor: nil,
                padH: 6
            )
            x += w + 6
        }

        let rapidLabel = "#\(rapidID)"
        let rapidW = drawChip(
            text: rapidLabel,
            at: NSPoint(x: x, y: chipY),
            height: chipH,
            font: .monospacedSystemFont(ofSize: 11, weight: .semibold),
            textColor: NativeTheme.inkSecondaryNS,
            fillColor: NativeTheme.surfaceVariantNS,
            borderColor: NativeTheme.borderSubtleNS,
            padH: 6
        )
        x += rapidW + 6

        if let typeBadge {
            let isURL = kind == .url
            let badgeW = drawChip(
                text: typeBadge,
                at: NSPoint(x: x, y: chipY),
                height: chipH,
                font: .systemFont(ofSize: 10, weight: .semibold),
                textColor: isURL ? NativeTheme.urlTextNS : NativeTheme.mediaFgNS,
                fillColor: isURL ? NativeTheme.urlSoftNS : NativeTheme.mediaBgNS,
                borderColor: isURL ? NativeTheme.urlBorderNS : NativeTheme.borderSubtleNS,
                padH: 5
            )
            x += badgeW + 6
        }

        if hasTemplateVariables {
            let varW = drawChip(
                text: "{{var}}",
                at: NSPoint(x: x, y: chipY),
                height: chipH,
                font: .monospacedSystemFont(ofSize: 10, weight: .semibold),
                textColor: NativeTheme.accentTextNS,
                fillColor: NativeTheme.accentSoftNS,
                borderColor: NativeTheme.accentBorderNS,
                padH: 5
            )
            x += varW + 6
        }

        let buttonMinX = insertButton?.frame.minX ?? 0
        let actionLeft = (buttonMinX > 0 ? buttonMinX : (bounds.width - 112)) - 8
        let maxAliasW = max(0, min(180, actionLeft - x))
        updateAliasPillRect(startX: x, maxWidth: maxAliasW)

        if !isEditingAlias && !aliasPillRect.isEmpty {
            if let alias = aliasText, !alias.isEmpty {
                _ = drawChip(
                    text: "--\(alias)",
                    at: aliasPillRect.origin,
                    height: aliasPillRect.height,
                    maxWidth: aliasPillRect.width,
                    font: .monospacedSystemFont(ofSize: 11, weight: .medium),
                    textColor: NativeTheme.accentTextNS,
                    fillColor: NativeTheme.accentSoftNS,
                    borderColor: NativeTheme.accentBorderNS,
                    padH: 7
                )
            } else {
                drawDashedAliasButton(text: addAliasTitle, rect: aliasPillRect)
            }
        }

        // Body Row (generous vertical spacing for 92pt card height so RGBA 2-line swatch clears footer cleanly)
        let hasFooter = (noteText?.isEmpty == false) || !tags.isEmpty
        let bodyY: CGFloat = 32
        let footerReserve: CGFloat = hasFooter ? 22 : 8
        let bodyHeight = max(20, cardRect.maxY - bodyY - footerReserve)
        var bodyX: CGFloat = 14

        if let swatch = colorSwatch {
            let swatchSize: CGFloat = 28
            let swatchRect = NSRect(x: bodyX, y: bodyY + 1, width: swatchSize, height: swatchSize)
            drawPhysicalColorSwatch(swatch, in: swatchRect)
            bodyX += swatchSize + 10

            let hexAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.monospacedSystemFont(ofSize: 13, weight: .semibold),
                .foregroundColor: NativeTheme.inkPrimaryNS,
            ]
            NSAttributedString(string: swatch.normalizedHex, attributes: hexAttrs)
                .draw(at: NSPoint(x: bodyX, y: bodyY + 1))

            if swatch.rawText.lowercased() != swatch.normalizedHex.lowercased() {
                let rawAttrs: [NSAttributedString.Key: Any] = [
                    .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
                    .foregroundColor: NativeTheme.inkMutedNS,
                ]
                NSAttributedString(string: swatch.rawText, attributes: rawAttrs)
                    .draw(in: NSRect(x: bodyX, y: bodyY + 17, width: max(40, cardRect.maxX - bodyX - 12), height: 15))
            }
        } else {
            if let thumbPath = thumbnailPath, let thumbImage = ThumbnailImageCache.shared.image(forPath: thumbPath) {
                let thumbRect = NSRect(x: bodyX, y: bodyY, width: 42, height: 32)
                drawThumbnail(thumbImage, in: thumbRect)
                bodyX += 50
            }

            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byTruncatingTail
            paragraph.lineSpacing = 1.5
            let bodyColor = (kind == .url) ? NativeTheme.urlTextNS : NativeTheme.inkPrimaryNS
            let displayBody = bodyText.replacingOccurrences(of: "\n", with: " ↵ ")
            let attrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 12.5, weight: .regular),
                .foregroundColor: bodyColor,
                .paragraphStyle: paragraph,
            ]
            let bodyWidth = max(40, cardRect.maxX - bodyX - 14)
            NSAttributedString(string: displayBody, attributes: attrs)
                .draw(in: NSRect(x: bodyX, y: bodyY, width: bodyWidth, height: bodyHeight))
        }

        // Footer Row (Note + Tags)
        if hasFooter {
            var footerParts: [String] = []
            if let note = noteText, !note.isEmpty {
                footerParts.append(note)
            }
            if !tags.isEmpty {
                footerParts.append(tags.prefix(4).map { "#\($0)" }.joined(separator: " "))
            }
            let footerLine = footerParts.joined(separator: "  ·  ")
            let footerParagraph = NSMutableParagraphStyle()
            footerParagraph.lineBreakMode = .byTruncatingTail
            let footerAttrs: [NSAttributedString.Key: Any] = [
                .font: NSFont.systemFont(ofSize: 10.5, weight: .regular),
                .foregroundColor: NativeTheme.inkMutedNS,
                .paragraphStyle: footerParagraph,
            ]
            NSAttributedString(string: footerLine, attributes: footerAttrs)
                .draw(in: NSRect(x: 14, y: cardRect.maxY - 17, width: max(40, cardRect.width - 28), height: 14))
        }
    }

    private func drawPhysicalColorSwatch(_ swatch: DetectedColorSwatch, in rect: NSRect) {
        // Strict 0px-radius physical square swatch
        if swatch.isTranslucent {
            let cell: CGFloat = 4.5
            let rows = Int(ceil(rect.height / cell))
            let cols = Int(ceil(rect.width / cell))
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(rect: rect).addClip()
            for row in 0..<rows {
                for col in 0..<cols {
                    let tile = NSRect(x: rect.minX + CGFloat(col) * cell, y: rect.minY + CGFloat(row) * cell, width: cell, height: cell)
                    let lightTile = (row + col) % 2 == 0
                    (lightTile ? NSColor(white: 0.92, alpha: 1) : NSColor(white: 0.72, alpha: 1)).setFill()
                    tile.fill()
                }
            }
            NSGraphicsContext.restoreGraphicsState()
        }
        NativeTheme.swatchColor(swatch).setFill()
        rect.fill()

        NativeTheme.borderStrongNS.setStroke()
        let outline = NSBezierPath(rect: rect.insetBy(dx: 0.5, dy: 0.5))
        outline.lineWidth = 1.0
        outline.stroke()
    }

    private func drawThumbnail(_ image: NSImage, in rect: NSRect) {
        NSGraphicsContext.saveGraphicsState()
        let clip = NSBezierPath(roundedRect: rect, xRadius: 4, yRadius: 4)
        clip.addClip()
        let imgSize = image.size
        var sourceRect = NSRect(origin: .zero, size: imgSize)
        if imgSize.width > 0 && imgSize.height > 0 && rect.width > 0 && rect.height > 0 {
            let targetRatio = rect.width / rect.height
            let imageRatio = imgSize.width / imgSize.height
            if imageRatio > targetRatio {
                let croppedW = imgSize.height * targetRatio
                sourceRect = NSRect(x: (imgSize.width - croppedW) / 2, y: 0, width: croppedW, height: imgSize.height)
            } else {
                let croppedH = imgSize.width / targetRatio
                sourceRect = NSRect(x: 0, y: (imgSize.height - croppedH) / 2, width: imgSize.width, height: croppedH)
            }
        }
        image.draw(in: rect, from: sourceRect, operation: .sourceOver, fraction: 1.0, respectFlipped: true, hints: nil)
        NSGraphicsContext.restoreGraphicsState()

        NativeTheme.borderSubtleNS.setStroke()
        clip.lineWidth = 1
        clip.stroke()
    }

    private func measureChipWidth(_ text: String, font: NSFont, padH: CGFloat) -> CGFloat {
        let size = (text as NSString).size(withAttributes: [.font: font])
        return ceil(size.width) + padH * 2
    }

    @discardableResult
    private func drawChip(
        text: String,
        at origin: NSPoint,
        height: CGFloat,
        maxWidth: CGFloat? = nil,
        font: NSFont,
        textColor: NSColor,
        fillColor: NSColor,
        borderColor: NSColor?,
        padH: CGFloat
    ) -> CGFloat {
        let measured = measureChipWidth(text, font: font, padH: padH)
        let width = maxWidth.map { min($0, measured) } ?? measured
        let rect = NSRect(x: origin.x, y: origin.y, width: width, height: height)
        let path = NSBezierPath(roundedRect: rect, xRadius: 5, yRadius: 5)
        fillColor.setFill()
        path.fill()
        if let borderColor {
            borderColor.setStroke()
            path.lineWidth = 1
            path.stroke()
        }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: textColor,
            .paragraphStyle: paragraph,
        ]
        let textHeight = ceil(font.ascender - font.descender)
        let textY = origin.y + floor((height - textHeight) / 2)
        NSAttributedString(string: text, attributes: attrs)
            .draw(in: NSRect(x: origin.x + padH, y: textY, width: max(4, width - padH * 2), height: textHeight + 1))
        return width
    }

    private func drawDashedAliasButton(text: String, rect: NSRect) {
        let path = NSBezierPath(roundedRect: rect, xRadius: 5, yRadius: 5)
        NativeTheme.borderStrongNS.setStroke()
        path.lineWidth = 1
        var dash: [CGFloat] = [3, 2]
        path.setLineDash(&dash, count: 2, phase: 0)
        path.stroke()

        let font = NSFont.systemFont(ofSize: 10.5, weight: .medium)
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: NativeTheme.inkMutedNS,
        ]
        let textSize = (text as NSString).size(withAttributes: attrs)
        let textX = rect.minX + floor((rect.width - textSize.width) / 2)
        let textY = rect.minY + floor((rect.height - textSize.height) / 2)
        NSAttributedString(string: text, attributes: attrs).draw(at: NSPoint(x: textX, y: textY))
    }
}

final class WindowProxy: NSObject, NSWindowDelegate {
    var onClose: () -> Bool = { false }
    func windowShouldClose(_ sender: NSWindow) -> Bool { onClose() }
}

struct WindowAccessor: NSViewRepresentable {
    var onWindow: (NSWindow) -> Void
    func makeNSView(context: Context) -> NSView {
        let view = NSView()
        DispatchQueue.main.async { if let window = view.window { onWindow(window) } }
        return view
    }
    func updateNSView(_ nsView: NSView, context: Context) {
        DispatchQueue.main.async { if let window = nsView.window { onWindow(window) } }
    }
}
