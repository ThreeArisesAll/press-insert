import AppKit
import PressInsertCore
import SwiftUI

struct AXButton: NSViewRepresentable {
    var title: String
    var identifier: String
    var prominent = false
    var action: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(action: action) }

    func makeNSView(context: Context) -> NSButton {
        let button = NSButton(title: title, target: context.coordinator, action: #selector(Coordinator.press))
        button.bezelStyle = prominent ? .rounded : .recessed
        button.setButtonType(.momentaryPushIn)
        button.setAccessibilityIdentifier(identifier)
        button.setAccessibilityElement(true)
        button.font = .systemFont(ofSize: 13, weight: prominent ? .semibold : .regular)
        return button
    }

    func updateNSView(_ button: NSButton, context: Context) {
        button.title = title
        button.setAccessibilityIdentifier(identifier)
        context.coordinator.action = action
    }

    final class Coordinator: NSObject {
        var action: () -> Void
        init(action: @escaping () -> Void) { self.action = action }
        @objc func press() { action() }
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
    var focused: Bool
    var swapping: Bool
    var onLeft: (NSEvent.ModifierFlags) -> Void
    var onMiddle: () -> Void
    var onRight: () -> Void
    var onStar: () -> Void
    var onSwap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeNSView(context: Context) -> CardContainer {
        let view = CardContainer()
        view.onLeft = onLeft
        view.onMiddle = onMiddle
        view.onRight = onRight
        let star = NSButton(title: "★", target: context.coordinator, action: #selector(Coordinator.star))
        let swap = NSButton(title: "⇅", target: context.coordinator, action: #selector(Coordinator.swap))
        star.bezelStyle = .recessed
        swap.bezelStyle = .recessed
        star.setAccessibilityLabel("Star")
        swap.setAccessibilityLabel("Swap position")
        view.starButton = star
        view.swapButton = swap
        view.addSubview(star)
        view.addSubview(swap)
        return view
    }

    func updateNSView(_ view: CardContainer, context: Context) {
        view.contentID = content.id
        view.selected = selected
        view.swapping = swapping
        view.titleText = "\(content.rapidID)" + (content.rapidAlias.map { "  \($0)" } ?? "")
        view.bodyText = String(content.previewText.prefix(240))
        view.starButton?.title = content.isStarred ? "★" : "☆"
        view.onLeft = onLeft
        view.onMiddle = onMiddle
        view.onRight = onRight
        context.coordinator.onStar = onStar
        context.coordinator.onSwap = onSwap
        view.setAccessibilityIdentifier("desktop-e2e-content-\(content.id)")
        view.setAccessibilityElement(true)
        view.needsDisplay = true
        if focused {
            DispatchQueue.main.async {
                view.window?.makeFirstResponder(view)
            }
        }
    }

    final class Coordinator: NSObject {
        var onStar: () -> Void = {}
        var onSwap: () -> Void = {}
        @objc func star() { onStar() }
        @objc func swap() { onSwap() }
    }
}

final class CardContainer: NSView {
    var contentID: Int64 = 0
    var selected = false
    var swapping = false
    var titleText = ""
    var bodyText = ""
    var onLeft: (NSEvent.ModifierFlags) -> Void = { _ in }
    var onMiddle: () -> Void = {}
    var onRight: () -> Void = {}
    weak var starButton: NSButton?
    weak var swapButton: NSButton?

    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        let local = convert(point, from: superview)
        for button in [starButton, swapButton].compactMap({ $0 }) where button.frame.contains(local) {
            return button
        }
        return bounds.contains(local) ? self : nil
    }

    override func mouseDown(with event: NSEvent) { onLeft(event.modifierFlags) }
    override func rightMouseDown(with event: NSEvent) { onRight() }
    override func otherMouseDown(with event: NSEvent) {
        if event.buttonNumber == 2 { onMiddle() } else { super.otherMouseDown(with: event) }
    }

    override func draw(_ dirtyRect: NSRect) {
        let fill: NSColor = selected ? NSColor(calibratedRed: 0.82, green: 0.40, blue: 0.28, alpha: 0.16) : NSColor.windowBackgroundColor
        fill.setFill()
        NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 3), xRadius: 10, yRadius: 10).fill()
        let border = swapping ? NSColor(calibratedRed: 0.82, green: 0.40, blue: 0.28, alpha: 1) : NSColor.separatorColor
        border.setStroke()
        NSBezierPath(roundedRect: bounds.insetBy(dx: 4, dy: 3), xRadius: 10, yRadius: 10).stroke()
        let title = NSAttributedString(string: titleText, attributes: [.font: NSFont.monospacedSystemFont(ofSize: 12, weight: .semibold), .foregroundColor: NSColor.labelColor])
        title.draw(at: NSPoint(x: 12, y: 10))
        let body = NSAttributedString(string: bodyText, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: NSColor.secondaryLabelColor])
        body.draw(in: NSRect(x: 12, y: 28, width: bounds.width - 90, height: 40))
    }

    override func layout() {
        super.layout()
        starButton?.frame = NSRect(x: bounds.width - 72, y: 22, width: 28, height: 24)
        swapButton?.frame = NSRect(x: bounds.width - 40, y: 22, width: 28, height: 24)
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
