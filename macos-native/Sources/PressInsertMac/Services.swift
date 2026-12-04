import AppKit
import AVFoundation
import Foundation
import PressInsertCore
import Security
import ServiceManagement
import StoreKit

public enum KeychainStore {
    public static func save(account: String, secret: String) {
        let data = Data(secret.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Limits.aiKeychainService,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
        var add = query
        add[kSecValueData as String] = data
        SecItemAdd(add as CFDictionary, nil)
    }

    public static func load(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Limits.aiKeychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

public enum SoundPlayer {
    public static func play(_ name: String) {
        let url = Bundle.main.url(forResource: name, withExtension: "mp3", subdirectory: "sounds")
            ?? Bundle.main.url(forResource: name, withExtension: "mp3")
            ?? repoSound(name)
        guard let url, let sound = NSSound(contentsOf: url, byReference: true) else { return }
        sound.play()
    }

    private static func repoSound(_ name: String) -> URL? {
        let candidates = [
            URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("public/sounds/\(name).mp3"),
            URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("public/sounds/\(name).mp3"),
        ]
        return candidates.first { FileManager.default.fileExists(atPath: $0.path) }
    }
}

public enum LoginItem {
    public static func isEnabled() -> Bool {
        SMAppService.mainApp.status == .enabled
    }

    public static func setEnabled(_ enabled: Bool) throws {
        if enabled {
            try SMAppService.mainApp.register()
        } else {
            try SMAppService.mainApp.unregister()
        }
    }
}

public enum ThumbnailService {
    public static func jpeg(from image: NSImage, maxWidth: CGFloat = 640, maxHeight: CGFloat = 400) -> Data? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }
        if size.width * size.height > CGFloat(Limits.maxClipboardImagePixels) { return nil }
        let scale = min(CGFloat(maxWidth) / size.width, CGFloat(maxHeight) / size.height, 1)
        let target = NSSize(width: size.width * scale, height: size.height * scale)
        let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(target.width), pixelsHigh: Int(target.height), bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
        guard let rep else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        image.draw(in: NSRect(origin: .zero, size: target))
        NSGraphicsContext.restoreGraphicsState()
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    }

    public static func videoThumbnail(for video: URL, directory: URL) -> URL? {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/qlmanage")
        process.arguments = ["-t", "-s", "640", "-o", directory.path, video.path]
        process.standardOutput = Pipe()
        process.standardError = Pipe()
        try? process.run()
        let deadline = Date().addingTimeInterval(30)
        while process.isRunning && Date() < deadline {
            Thread.sleep(forTimeInterval: 0.1)
        }
        if process.isRunning {
            process.terminate()
            return nil
        }
        let png = directory.appendingPathComponent(video.deletingPathExtension().lastPathComponent + ".png")
        guard let data = try? Data(contentsOf: png), let image = NSImage(data: data), let jpeg = jpeg(from: image) else {
            return nil
        }
        try? FileManager.default.removeItem(at: png)
        let destination = directory.appendingPathComponent("video_\(Int(Date().timeIntervalSince1970))_\(UUID().uuidString.prefix(8)).jpg")
        try? jpeg.write(to: destination)
        return destination
    }
}

public struct VideoAdvisory: Equatable {
    public var messages: [String]
}

public enum VideoProbe {
    public static func advise(path: String) -> VideoAdvisory {
        let ext = FileKinds.fileExtension(path)
        var messages: [String] = []
        if !Limits.playableVideoExtensions.contains(ext) {
            messages.append("Could not identify this video's codec. Playback may fail; if so, open it with the system player.")
            return VideoAdvisory(messages: messages)
        }
        if let data = try? Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe) {
            let sample = data.prefix(2_000_000)
            if sample.range(of: Data("av01".utf8)) != nil {
                messages.append("This video uses AV1. Older macOS and Windows builds lack hardware AV1 decoding; playback may stutter or fail.")
            }
            if let mdat = sample.range(of: Data("mdat".utf8)), let moov = sample.range(of: Data("moov".utf8)), mdat.lowerBound < moov.lowerBound {
                messages.append("This video's metadata is at the end of the file. Initial playback may be slow for large files.")
            }
        }
        return VideoAdvisory(messages: messages)
    }
}

public enum AIClient {
    public struct Request {
        public init(providerType: String, baseURL: String, apiKey: String, model: String, system: String, user: String, temperature: Double, maxTokens: Int, timeout: TimeInterval) {
            self.providerType = providerType
            self.baseURL = baseURL
            self.apiKey = apiKey
            self.model = model
            self.system = system
            self.user = user
            self.temperature = temperature
            self.maxTokens = maxTokens
            self.timeout = timeout
        }
        public var providerType: String
        public var baseURL: String
        public var apiKey: String
        public var model: String
        public var system: String
        public var user: String
        public var temperature: Double
        public var maxTokens: Int
        public var timeout: TimeInterval
    }

    public static func stream(_ request: Request, onDelta: @escaping (String) -> Void) async throws -> String {
        var urlText = request.baseURL.trimmingCharacters(in: .whitespacesAndNewlines)
        if urlText.isEmpty { urlText = defaultBase(request.providerType) }
        while urlText.hasSuffix("/") { urlText.removeLast() }
        let anthropic = request.providerType == "anthropic"
        let endpoint = anthropic ? urlText + "/v1/messages" : urlText + "/chat/completions"
        guard let url = URL(string: endpoint) else { throw DatabaseError.validation("Provider URL is invalid") }
        var urlRequest = URLRequest(url: url)
        urlRequest.httpMethod = "POST"
        urlRequest.timeoutInterval = request.timeout
        urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if anthropic {
            urlRequest.setValue(request.apiKey, forHTTPHeaderField: "x-api-key")
            urlRequest.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
            urlRequest.httpBody = try JSONSerialization.data(withJSONObject: [
                "model": request.model,
                "max_tokens": request.maxTokens,
                "temperature": request.temperature,
                "stream": true,
                "system": request.system,
                "messages": [["role": "user", "content": request.user]],
            ])
        } else {
            if !request.apiKey.isEmpty {
                urlRequest.setValue("Bearer \(request.apiKey)", forHTTPHeaderField: "Authorization")
            }
            urlRequest.httpBody = try JSONSerialization.data(withJSONObject: [
                "model": request.model,
                "temperature": request.temperature,
                "max_tokens": request.maxTokens,
                "stream": true,
                "messages": [
                    ["role": "system", "content": request.system],
                    ["role": "user", "content": request.user],
                ],
            ])
        }
        let (bytes, response) = try await URLSession.shared.bytes(for: urlRequest)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw DatabaseError.validation("Provider returned HTTP \(http.statusCode)")
        }
        var accumulated = ""
        for try await line in bytes.lines {
            guard line.hasPrefix("data:") else { continue }
            let payload = line.dropFirst(5).trimmingCharacters(in: .whitespaces)
            if payload == "[DONE]" || payload.isEmpty { continue }
            guard let data = payload.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            let delta = anthropic ? anthropicDelta(object) : openAIDelta(object)
            if !delta.isEmpty {
                accumulated += delta
                onDelta(accumulated)
            }
        }
        return accumulated
    }

    private static func openAIDelta(_ object: [String: Any]) -> String {
        let choices = object["choices"] as? [[String: Any]]
        let delta = choices?.first?["delta"] as? [String: Any]
        return delta?["content"] as? String ?? ""
    }

    private static func anthropicDelta(_ object: [String: Any]) -> String {
        let delta = object["delta"] as? [String: Any]
        return delta?["text"] as? String ?? ""
    }

    private static func defaultBase(_ type: String) -> String {
        switch type {
        case "anthropic": return "https://api.anthropic.com"
        case "openrouter": return "https://openrouter.ai/api/v1"
        case "ollama": return "http://127.0.0.1:11434/v1"
        default: return "https://api.openai.com/v1"
        }
    }
}

public enum StoreLicense {
    public static func purchase() async throws -> Bool {
        if #available(macOS 13.0, *) {
            return try await purchaseModern()
        }
        return false
    }

    public static func restore() async -> Bool {
        if #available(macOS 13.0, *) {
            return await restoreModern()
        }
        return false
    }

    @available(macOS 13.0, *)
    private static func purchaseModern() async throws -> Bool {
        let products = try await StoreKit.Product.products(for: [Limits.storeProductID])
        guard let product = products.first else {
            throw DatabaseError.validation("Pro product is unavailable in this build")
        }
        let result = try await product.purchase()
        switch result {
        case .success(let verification):
            switch verification {
            case .verified: return true
            case .unverified: return false
            }
        default:
            return false
        }
    }

    @available(macOS 13.0, *)
    private static func restoreModern() async -> Bool {
        for await result in StoreKit.Transaction.currentEntitlements {
            if case .verified(let transaction) = result, transaction.productID == Limits.storeProductID {
                return true
            }
        }
        return false
    }
}

public enum WindowGeometryBridge {
    public static func current(_ window: NSWindow) -> PersistedWindowGeometry {
        let frame = window.frame
        let scale = window.backingScaleFactor
        let primary = NSScreen.screens.first?.frame ?? .zero
        let y = (primary.height - frame.maxY) * scale
        return PersistedWindowGeometry(
            x: Int32((frame.origin.x * scale).rounded()),
            y: Int32(y.rounded()),
            width: UInt32((frame.width * scale).rounded()),
            height: UInt32((frame.height * scale).rounded())
        )
    }

    public static func monitors() -> [MonitorBounds] {
        NSScreen.screens.map { screen in
            let frame = screen.visibleFrame
            let scale = screen.backingScaleFactor
            let primary = NSScreen.screens.first?.frame ?? .zero
            let y = (primary.height - frame.maxY) * scale
            return MonitorBounds(
                x: Int32((frame.origin.x * scale).rounded()),
                y: Int32(y.rounded()),
                width: UInt32((frame.width * scale).rounded()),
                height: UInt32((frame.height * scale).rounded())
            )
        }
    }

    public static func apply(_ geometry: PersistedWindowGeometry, to window: NSWindow) {
        let scale = max(window.backingScaleFactor, 1)
        let width = CGFloat(geometry.width) / scale
        let height = CGFloat(geometry.height) / scale
        let x = CGFloat(geometry.x) / scale
        let primary = NSScreen.screens.first?.frame ?? .zero
        let maxY = primary.height - CGFloat(geometry.y) / scale
        let originY = maxY - height
        window.setFrame(NSRect(x: x, y: originY, width: width, height: height), display: true)
    }
}
