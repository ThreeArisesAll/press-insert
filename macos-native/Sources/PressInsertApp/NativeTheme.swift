import AppKit
import PressInsertCore
import SwiftUI

enum NativeTheme {
    private static func dynamic(light: NSColor, dark: NSColor) -> NSColor {
        NSColor(name: nil) { appearance in
            let match = appearance.bestMatch(from: [.darkAqua, .aqua])
            return match == .darkAqua ? dark : light
        }
    }

    static func srgb(_ hex: UInt32, alpha: CGFloat = 1.0) -> NSColor {
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        return NSColor(srgbRed: r, green: g, blue: b, alpha: alpha)
    }

    static func swatchColor(_ swatch: DetectedColorSwatch) -> NSColor {
        NSColor(
            srgbRed: CGFloat(swatch.red) / 255.0,
            green: CGFloat(swatch.green) / 255.0,
            blue: CGFloat(swatch.blue) / 255.0,
            alpha: CGFloat(swatch.alpha) / 255.0
        )
    }

    // Surfaces (Juice-1 Light "Warm Editorial Paper" / Dark "Obsidian Precision")
    static let appBackgroundNS = dynamic(light: srgb(0xFAFAFA), dark: srgb(0x0E1013))
    static let chromeSurfaceNS = dynamic(light: srgb(0xF5F4F0), dark: srgb(0x13161B))
    static let surfaceVariantNS = dynamic(light: srgb(0xEFECE6), dark: srgb(0x1B1F27))
    static let cardBackgroundNS = dynamic(light: srgb(0xFFFFFF), dark: srgb(0x14181E))
    static let cardHoverNS = dynamic(light: srgb(0xFDFCFA), dark: srgb(0x191E26))
    static let cardSelectedNS = dynamic(light: srgb(0xFEF6F4), dark: srgb(0x221817))

    // Borders
    static let borderSubtleNS = dynamic(light: srgb(0xE5E7EB), dark: srgb(0x262B34))
    static let borderStrongNS = dynamic(light: srgb(0xCBD5E1), dark: srgb(0x39414F))

    // Terracotta Brand Accent
    static let accentPrimaryNS = dynamic(light: srgb(0xC23B22), dark: srgb(0xC23B22))
    static let accentFocalNS = dynamic(light: srgb(0xC23B22), dark: srgb(0xEC775E))
    static let accentTextNS = dynamic(light: srgb(0xA32E19), dark: srgb(0xF28A72))
    static let accentSoftNS = dynamic(light: srgb(0xFDEEEB), dark: srgb(0x2B1B18))
    static let accentBorderNS = dynamic(light: srgb(0xE9B5AA), dark: srgb(0x7D372A))

    // Semantic & Type Tints
    static let urlTextNS = dynamic(light: srgb(0x005BB5), dark: srgb(0x6CB4FF))
    static let urlSoftNS = dynamic(light: srgb(0xEBF3FE), dark: srgb(0x142030))
    static let urlBorderNS = dynamic(light: srgb(0xBFD7FA), dark: srgb(0x274266))
    static let mediaBgNS = dynamic(light: srgb(0xF5F4F0), dark: srgb(0x1C212A))
    static let mediaFgNS = dynamic(light: srgb(0x525B6B), dark: srgb(0x9CA3AF))
    static let starActiveNS = dynamic(light: srgb(0xC97A0C), dark: srgb(0xF5B942))

    // Ink Hierarchy
    static let inkPrimaryNS = dynamic(light: srgb(0x111827), dark: srgb(0xF3F4F6))
    static let inkSecondaryNS = dynamic(light: srgb(0x374151), dark: srgb(0xD1D5DB))
    static let inkMutedNS = dynamic(light: srgb(0x525B6B), dark: srgb(0x9CA3AF))

    // Hardware OLED Floating Bar / Toast
    static let oledBackgroundNS = dynamic(light: srgb(0x111318), dark: srgb(0x15181F))
    static let oledBorderNS = dynamic(light: srgb(0x262A33), dark: srgb(0x313846))
    static let oledForegroundNS = dynamic(light: srgb(0xEDF0F5), dark: srgb(0xF3F4F6))
    static let oledMutedNS = dynamic(light: srgb(0x939AA8), dark: srgb(0x9CA3AF))

    // SwiftUI Bridged Colors
    static var appBackground: Color { Color(nsColor: appBackgroundNS) }
    static var chromeSurface: Color { Color(nsColor: chromeSurfaceNS) }
    static var surfaceVariant: Color { Color(nsColor: surfaceVariantNS) }
    static var cardBackground: Color { Color(nsColor: cardBackgroundNS) }
    static var borderSubtle: Color { Color(nsColor: borderSubtleNS) }
    static var borderStrong: Color { Color(nsColor: borderStrongNS) }
    static var accentPrimary: Color { Color(nsColor: accentPrimaryNS) }
    static var accentFocal: Color { Color(nsColor: accentFocalNS) }
    static var accentText: Color { Color(nsColor: accentTextNS) }
    static var accentSoft: Color { Color(nsColor: accentSoftNS) }
    static var accentBorder: Color { Color(nsColor: accentBorderNS) }
    static var inkPrimary: Color { Color(nsColor: inkPrimaryNS) }
    static var inkSecondary: Color { Color(nsColor: inkSecondaryNS) }
    static var inkMuted: Color { Color(nsColor: inkMutedNS) }
    static var oledBackground: Color { Color(nsColor: oledBackgroundNS) }
    static var oledBorder: Color { Color(nsColor: oledBorderNS) }
    static var oledForeground: Color { Color(nsColor: oledForegroundNS) }
    static var oledMuted: Color { Color(nsColor: oledMutedNS) }
    static var starActive: Color { Color(nsColor: starActiveNS) }
}

@MainActor
final class ThumbnailImageCache {
    static let shared = ThumbnailImageCache()
    private let cache = NSCache<NSString, NSImage>()
    private var missingPaths = Set<String>()

    private init() {
        cache.countLimit = 160
    }

    func image(forPath path: String) -> NSImage? {
        let key = path as NSString
        if let cached = cache.object(forKey: key) {
            return cached
        }
        if missingPaths.contains(path) {
            return nil
        }
        guard FileManager.default.fileExists(atPath: path),
              let loaded = NSImage(contentsOfFile: path) else {
            missingPaths.insert(path)
            return nil
        }
        cache.setObject(loaded, forKey: key)
        return loaded
    }

    func invalidate(_ path: String) {
        missingPaths.remove(path)
        cache.removeObject(forKey: path as NSString)
    }
}
