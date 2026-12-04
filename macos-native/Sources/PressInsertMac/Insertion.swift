import AppKit
import Foundation
import PressInsertCore

public enum InsertOutcome: Equatable {
    case inserted
    case allSkipped
    case failed(String)
}

public enum NativeInserter {
    public static func insert(
        parts: [InsertPart],
        separator: String,
        sentenceEnd: String,
        target: ExternalApp?,
        direct: Bool,
        pauseMonitor: () -> Void,
        resumeMonitor: () -> Void
    ) -> InsertOutcome {
        let steps = InsertSequence.plan(parts, separator: separator, sentenceEnd: sentenceEnd)
        let pasteSteps = steps.filter {
            if case .paste = $0 { return true }
            return false
        }
        let skips = steps.filter {
            if case .skip = $0 { return true }
            return false
        }
        if pasteSteps.isEmpty && !skips.isEmpty {
            AppLog.warn(Limits.allPartsSkippedMessage)
            return .allSkipped
        }
        if pasteSteps.isEmpty { return .inserted }
        guard let target else {
            return .failed("Failed to insert content.")
        }
        let snapshot = ClipboardSnapshot.capture()
        pauseMonitor()
        defer { resumeMonitor() }
        var pasted = 0
        for (index, step) in steps.enumerated() {
            guard case .paste(let part, _) = step else { continue }
            if !waitForFocus(target, file: part.isFile) {
                if !direct {
                    return .failed("Failed to insert content.")
                }
                return .failed("focus")
            }
            switch part {
            case .text(let text):
                if text.isEmpty { continue }
                PasteboardWriter.writeText(text)
                if !waitUntil({ PasteboardWriter.textEquals(text) }, timeout: Limits.textClipboardReadyTimeoutMs, poll: Limits.textClipboardPollMs) {
                    return .failed("Failed to insert content.")
                }
            case .filePath(let path):
                PasteboardWriter.writeFile(path)
                if !waitUntil(PasteboardWriter.hasFileURL, timeout: Limits.fileClipboardReadyTimeoutMs, poll: Limits.fileClipboardPollMs) {
                    return .failed("Failed to insert content.")
                }
            }
            PasteEvents.paste(terminal: target.isTerminal)
            pasted += 1
            let more = steps.dropFirst(index + 1).contains {
                if case .paste = $0 { return true }
                return false
            }
            if more {
                let delay = part.isFile ? Limits.fileInterPartDelayMs : Limits.textInterPartDelayMs
                usleep(useconds_t(delay * 1000))
            }
        }
        if pasted == 0 && !skips.isEmpty {
            AppLog.warn(Limits.allPartsSkippedMessage)
            snapshot.restore()
            return .allSkipped
        }
        let restoreDelay = steps.contains { step in
            if case .paste(let part, _) = step { return part.isFile }
            return false
        } ? Limits.fileRestoreDelayMs : Limits.textRestoreDelayMs
        usleep(useconds_t(restoreDelay * 1000))
        snapshot.restore()
        return .inserted
    }

    private static func waitForFocus(_ target: ExternalApp, file: Bool) -> Bool {
        let timeout = file ? Limits.fileFocusTimeoutMs : Limits.textFocusTimeoutMs
        let poll = file ? Limits.fileFocusPollMs : Limits.textFocusPollMs
        let started = Date()
        var nudged = false
        ForegroundTracker.activate(target)
        while Date().timeIntervalSince(started) * 1000 < Double(timeout) {
            if ForegroundTracker.isFront(target) { return true }
            if !nudged && Date().timeIntervalSince(started) * 1000 > Double(timeout) / 2 {
                PasteEvents.commandTab()
                nudged = true
            }
            usleep(useconds_t(poll * 1000))
        }
        return ForegroundTracker.isFront(target)
    }

    private static func waitUntil(_ condition: () -> Bool, timeout: Int, poll: Int) -> Bool {
        if condition() { return true }
        let started = Date()
        while Date().timeIntervalSince(started) * 1000 < Double(timeout) {
            usleep(useconds_t(poll * 1000))
            if condition() { return true }
        }
        return condition()
    }
}

public final class ClipboardMonitor {
    public init() {}
    public var onCapture: ((ClipboardPayload) -> Void)?
    public private(set) var paused = false
    private var timer: Timer?
    private var lastChange = NSPasteboard.general.changeCount
    private var primed = false
    private var idleSteps = 0

    public func start() {
        timer?.invalidate()
        schedule(0.25)
    }

    public func pause() { paused = true }

    public func resume() {
        paused = false
        lastChange = NSPasteboard.general.changeCount
    }

    private func schedule(_ interval: TimeInterval) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: interval, repeats: false) { [weak self] _ in
            self?.tick()
        }
    }

    private func tick() {
        let change = NSPasteboard.general.changeCount
        if !primed {
            primed = true
            lastChange = change
            schedule(0.5)
            return
        }
        if paused || change == lastChange {
            idleSteps = min(idleSteps + 1, 3)
            schedule(0.5 + Double(idleSteps) * 0.25)
            return
        }
        lastChange = change
        idleSteps = 0
        if let payload = Self.read() {
            onCapture?(payload)
        }
        schedule(0.25)
    }

    public static func read() -> ClipboardPayload? {
        let pasteboard = NSPasteboard.general
        let options: [NSPasteboard.ReadingOptionKey: Any] = [.urlReadingFileURLsOnly: true]
        if let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: options) as? [URL], !urls.isEmpty {
            return .files(urls.map(\.path))
        }
        if let data = pasteboard.data(forType: .png) ?? pasteboard.data(forType: .tiff) {
            if data.count > Limits.maxClipboardImageRawBytes { return .imageTooLarge }
            return .image(data)
        }
        if let text = pasteboard.string(forType: .string), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") {
                return .url(text)
            }
            return .text(text)
        }
        return nil
    }
}

public enum ClipboardPayload {
    case text(String)
    case url(String)
    case files([String])
    case image(Data)
    case imageTooLarge
}
