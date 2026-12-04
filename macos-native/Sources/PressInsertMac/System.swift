import AppKit
import ApplicationServices
import Foundation
import PressInsertCore

public enum AppLog {
    public static var directory: URL = DataPaths.logDirectory(e2e: false, dataDirectory: DataPaths.supportDirectory(e2e: false))

    public static func info(_ message: String) { write("INFO", message) }
    public static func warn(_ message: String) { write("WARN", message) }
    public static func error(_ message: String) { write("ERROR", message) }

    private static func write(_ level: String, _ message: String) {
        let line = "\(isoNow()) \(level) \(message)\n"
        fputs(line, stderr)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let url = directory.appendingPathComponent("pi.log")
            rotateIfNeeded(url)
            if !FileManager.default.fileExists(atPath: url.path) {
                FileManager.default.createFile(atPath: url.path, contents: nil)
            }
            let handle = try FileHandle(forWritingTo: url)
            defer { try? handle.close() }
            _ = try handle.seekToEnd()
            if let data = line.data(using: .utf8) { try handle.write(contentsOf: data) }
            prune()
        } catch {
            fputs("log write failed\n", stderr)
        }
    }

    private static func isoNow() -> String {
        let formatter = ISO8601DateFormatter()
        return formatter.string(from: Date())
    }

    private static func rotateIfNeeded(_ url: URL) {
        guard let values = try? url.resourceValues(forKeys: [.creationDateKey]),
              let created = values.creationDate else { return }
        let calendar = Calendar.current
        if calendar.isDate(created, inSameDayAs: Date()) { return }
        let day = created.formatted(.iso8601.year().month().day().dateSeparator(.dash))
        let rotated = url.deletingLastPathComponent().appendingPathComponent("pi.log.\(day)")
        if !FileManager.default.fileExists(atPath: rotated.path) {
            try? FileManager.default.moveItem(at: url, to: rotated)
        }
    }

    private static func prune() {
        guard let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let cutoff = Date().addingTimeInterval(-Double(Limits.maxLogRetentionDays) * 24 * 60 * 60)
        for file in files where file.lastPathComponent.hasPrefix("pi.log") {
            let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantFuture
            if modified < cutoff { try? FileManager.default.removeItem(at: file) }
        }
    }
}

public struct ClipboardSnapshot {
    struct Payload {
        var type: NSPasteboard.PasteboardType
        var data: Data
    }

    private var items: [[Payload]]

    public static func capture() -> ClipboardSnapshot {
        let pasteboard = NSPasteboard.general
        let items = (pasteboard.pasteboardItems ?? []).map { item in
            item.types.compactMap { type -> Payload? in
                guard let data = item.data(forType: type) else { return nil }
                return Payload(type: type, data: data)
            }
        }
        return ClipboardSnapshot(items: items)
    }

    public func restore() {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        for payloads in items {
            let item = NSPasteboardItem()
            for payload in payloads {
                item.setData(payload.data, forType: payload.type)
            }
            pasteboard.writeObjects([item])
        }
    }
}

public enum PasteboardWriter {
    public static func writeText(_ text: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.setString(text, forType: .string)
    }

    public static func writeFile(_ path: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        pasteboard.writeObjects([URL(fileURLWithPath: path) as NSURL])
    }

    public static func textEquals(_ text: String) -> Bool {
        NSPasteboard.general.string(forType: .string) == text
    }

    public static func hasFileURL() -> Bool {
        let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        let urls = NSPasteboard.general.readObjects(forClasses: [NSURL.self], options: options) as? [URL]
        return urls?.isEmpty == false
    }
}

public enum PasteEvents {
    public static func paste(terminal: Bool) {
        if terminal {
            postShortcut(key: 9, modifiers: [55, 56, 58], flags: [.maskCommand, .maskShift, .maskAlternate])
        } else {
            postShortcut(key: 9, modifiers: [55], flags: [.maskCommand])
        }
    }

    public static func backspace(count: Int) {
        for _ in 0..<count {
            postShortcut(key: 51, modifiers: [], flags: [])
            usleep(5_000)
        }
        usleep(10_000)
    }

    public static func commandTab() {
        postShortcut(key: 48, modifiers: [55], flags: [.maskCommand])
    }

    private static func postShortcut(key: CGKeyCode, modifiers: [CGKeyCode], flags: CGEventFlags) {
        let source = CGEventSource(stateID: .hidSystemState)
        for modifier in modifiers {
            post(source, modifier, true, flags)
            usleep(5_000)
        }
        post(source, key, true, flags)
        usleep(5_000)
        post(source, key, false, flags)
        usleep(5_000)
        for modifier in modifiers.reversed() {
            post(source, modifier, false, [])
            usleep(5_000)
        }
    }

    private static func post(_ source: CGEventSource?, _ key: CGKeyCode, _ down: Bool, _ flags: CGEventFlags) {
        guard let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down) else { return }
        event.flags = flags
        event.post(tap: .cghidEventTap)
    }
}

public struct ExternalApp: Equatable {
    public var pid: pid_t
    public var bundleID: String?
    public var name: String?

    public init(pid: pid_t, bundleID: String?, name: String?) {
        self.pid = pid
        self.bundleID = bundleID
        self.name = name
    }

    public var isTerminal: Bool {
        guard let bundleID else { return false }
        return Limits.terminalBundleIDs.contains(bundleID)
    }
}

public final class ForegroundTracker {
    public private(set) var lastExternal: ExternalApp?
    private let selfPID = ProcessInfo.processInfo.processIdentifier

    public init() {
        note(NSWorkspace.shared.frontmostApplication)
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { [weak self] note in
            self?.note(note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)
        }
    }

    public func note(_ application: NSRunningApplication?) {
        guard let application, application.processIdentifier != selfPID else { return }
        lastExternal = ExternalApp(pid: application.processIdentifier, bundleID: application.bundleIdentifier, name: application.localizedName)
    }

    public static func activate(_ target: ExternalApp) {
        let application = NSRunningApplication(processIdentifier: target.pid)
            ?? target.bundleID.flatMap { NSRunningApplication.runningApplications(withBundleIdentifier: $0).first }
        application?.activate(options: [.activateIgnoringOtherApps])
    }

    public static func isFront(_ target: ExternalApp) -> Bool {
        NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid
    }
}

public final class KeyTap {
    public init() {}
    public var onKeyDown: ((CGKeyCode, CGEventFlags, String) -> Bool)?
    private var port: CFMachPort?
    private var thread: Thread?

    public func start() -> Bool {
        let mask = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.flagsChanged.rawValue)
        let userInfo = Unmanaged.passUnretained(self).toOpaque()
        guard let port = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .defaultTap,
            eventsOfInterest: CGEventMask(mask),
            callback: { _, type, event, user in
                guard let user else { return Unmanaged.passUnretained(event) }
                let tap = Unmanaged<KeyTap>.fromOpaque(user).takeUnretainedValue()
                if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
                    if let port = tap.port { CGEvent.tapEnable(tap: port, enable: true) }
                    return Unmanaged.passUnretained(event)
                }
                let key = CGKeyCode(event.getIntegerValueField(.keyboardEventKeycode))
                var length = 0
                var units = [UniChar](repeating: 0, count: 8)
                event.keyboardGetUnicodeString(maxStringLength: 8, actualStringLength: &length, unicodeString: &units)
                let text = length > 0 ? String(utf16CodeUnits: units, count: length) : ""
                if tap.onKeyDown?(key, event.flags, text) == true {
                    return nil
                }
                return Unmanaged.passUnretained(event)
            },
            userInfo: userInfo
        ) else {
            return false
        }
        self.port = port
        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, port, 0)
        thread = Thread {
            CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
            CGEvent.tapEnable(tap: port, enable: true)
            CFRunLoopRun()
        }
        thread?.name = "PressInsert Key Tap"
        thread?.start()
        return true
    }
}

public enum AccessibilityPermission {
    public static var isTrusted: Bool {
        AXIsProcessTrusted()
    }

    public static func prompt() {
        let key = "AXTrustedCheckOptionPrompt" as CFString
        let options = [key: true] as CFDictionary
        _ = AXIsProcessTrustedWithOptions(options)
    }
}
