import AppKit

let insertionTargetTitle = CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : "PressInsert E2E Insertion Target"
let rejectsFilePastes = CommandLine.arguments.contains("--reject-files")

final class FileAwareTextView: NSTextView {
    var rejectsFilePastes = false
    var onRejectedFilePaste: (() -> Void)?

    override func paste(_ sender: Any?) {
        let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        if let fileUrls = NSPasteboard.general.readObjects(
            forClasses: [NSURL.self],
            options: options
        ) as? [URL], !fileUrls.isEmpty {
            if rejectsFilePastes {
                onRejectedFilePaste?()
                return
            }
            let fileMarkers = fileUrls.map { "FILE:\($0.path)" }.joined(separator: "\n")
            insertText(fileMarkers, replacementRange: selectedRange())
            return
        }
        super.paste(sender)
    }
}

final class InsertionTargetDelegate: NSObject, NSApplicationDelegate {
    private var window: NSWindow?

    private func installEditMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        mainMenu.addItem(editMenuItem)

        let appMenu = NSMenu()
        appMenu.addItem(
            withTitle: "Quit",
            action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q"
        )
        appMenuItem.submenu = appMenu

        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installEditMenu()

        let frame = NSRect(x: 0, y: 0, width: 640, height: 320)
        let textView = FileAwareTextView(frame: frame)
        textView.rejectsFilePastes = rejectsFilePastes
        textView.isEditable = true
        textView.isSelectable = true
        textView.font = NSFont.systemFont(ofSize: 16)

        let scrollView = NSScrollView(frame: frame)
        scrollView.hasVerticalScroller = true
        scrollView.documentView = textView

        let window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = insertionTargetTitle
        textView.onRejectedFilePaste = { [weak window] in
            window?.title = "\(insertionTargetTitle) [file rejected]"
        }
        window.contentView = scrollView
        window.center()
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(textView)
        self.window = window

        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }
}

let application = NSApplication.shared
let delegate = InsertionTargetDelegate()
application.setActivationPolicy(.regular)
application.delegate = delegate
application.run()
