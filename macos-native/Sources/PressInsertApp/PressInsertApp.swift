import AppKit
import SwiftUI

@main
struct PressInsertApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate

    var body: some Scene {
        Window("PressInsert", id: "main") {
            MainView(model: delegate.model)
                .frame(minWidth: 640, minHeight: 880)
        }
        .defaultSize(width: 800, height: 960)
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandGroup(after: .appSettings) {
                Button(delegate.model.tr("settings")) { delegate.model.showSettings = true }
                    .keyboardShortcut(",", modifiers: .command)
            }
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    let model = AppModel()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let bundleID = Bundle.main.bundleIdentifier
        if let bundleID {
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
            if let existing = others.first {
                existing.activate(options: [.activateIgnoringOtherApps])
                NSApp.terminate(nil)
                return
            }
        }
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.title = "PI"
        item.button?.action = #selector(show)
        item.button?.target = self
        let menu = NSMenu()
        let showItem = NSMenuItem(title: model.tr("show"), action: #selector(show), keyEquivalent: "")
        showItem.target = self
        let quitItem = NSMenuItem(title: model.tr("quit"), action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(showItem)
        menu.addItem(quitItem)
        item.menu = menu
        model.statusItem = item
        model.updateStatusTooltip()
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self else { return event }
            return self.model.handleKey(event) ? nil : event
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    @objc func show() { model.showMain() }
    @objc func quit() { model.quit() }
}
