import Foundation

public struct DetectedColorSwatch: Equatable, Sendable {
    public let rawText: String
    public let normalizedHex: String
    public let red: UInt8
    public let green: UInt8
    public let blue: UInt8
    public let alpha: UInt8

    public init(rawText: String, normalizedHex: String, red: UInt8, green: UInt8, blue: UInt8, alpha: UInt8) {
        self.rawText = rawText
        self.normalizedHex = normalizedHex
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }

    public var isTranslucent: Bool {
        alpha < 255
    }
}

/// Zero-dependency detector for pure CSS HEX (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`)
/// and `rgb(r, g, b)` / `rgba(r, g, b, a)` color snippets.
public enum ColorSwatchDetector {
    public static func detect(_ text: String?) -> DetectedColorSwatch? {
        guard let text else { return nil }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= 4, trimmed.count <= 48 else { return nil }
        if trimmed.contains("\n") || trimmed.contains("\r") { return nil }

        if trimmed.first == "#" {
            return parseHex(trimmed)
        }
        let lowerPrefix = trimmed.prefix(3).lowercased()
        if lowerPrefix == "rgb" {
            return parseRGB(trimmed)
        }
        return nil
    }

    private static func parseHex(_ raw: String) -> DetectedColorSwatch? {
        let digits = Array(raw.dropFirst())
        let r: UInt8
        let g: UInt8
        let b: UInt8
        var a: UInt8 = 255

        switch digits.count {
        case 3:
            guard let r3 = hexNibble(digits[0]),
                  let g3 = hexNibble(digits[1]),
                  let b3 = hexNibble(digits[2]) else { return nil }
            r = (r3 << 4) | r3
            g = (g3 << 4) | g3
            b = (b3 << 4) | b3
        case 4:
            guard let r4 = hexNibble(digits[0]),
                  let g4 = hexNibble(digits[1]),
                  let b4 = hexNibble(digits[2]),
                  let a4 = hexNibble(digits[3]) else { return nil }
            r = (r4 << 4) | r4
            g = (g4 << 4) | g4
            b = (b4 << 4) | b4
            a = (a4 << 4) | a4
        case 6:
            guard let r6 = hexByte(digits[0], digits[1]),
                  let g6 = hexByte(digits[2], digits[3]),
                  let b6 = hexByte(digits[4], digits[5]) else { return nil }
            r = r6
            g = g6
            b = b6
        case 8:
            guard let r8 = hexByte(digits[0], digits[1]),
                  let g8 = hexByte(digits[2], digits[3]),
                  let b8 = hexByte(digits[4], digits[5]),
                  let a8 = hexByte(digits[6], digits[7]) else { return nil }
            r = r8
            g = g8
            b = b8
            a = a8
        default:
            return nil
        }

        return DetectedColorSwatch(
            rawText: raw,
            normalizedHex: formatNormalizedHex(r: r, g: g, b: b, a: a),
            red: r,
            green: g,
            blue: b,
            alpha: a
        )
    }

    private static func parseRGB(_ raw: String) -> DetectedColorSwatch? {
        guard raw.last == ")", let openIndex = raw.firstIndex(of: "(") else { return nil }
        let fn = raw[..<openIndex].lowercased()
        let isRGBA: Bool
        if fn == "rgba" {
            isRGBA = true
        } else if fn == "rgb" {
            isRGBA = false
        } else {
            return nil
        }

        let innerStart = raw.index(after: openIndex)
        let innerEnd = raw.index(before: raw.endIndex)
        guard innerStart < innerEnd else { return nil }
        let body = String(raw[innerStart..<innerEnd])
        let parts = body.split(separator: ",", omittingEmptySubsequences: false).map {
            $0.trimmingCharacters(in: .whitespaces)
        }

        if isRGBA {
            guard parts.count == 4 else { return nil }
        } else {
            guard parts.count == 3 || parts.count == 4 else { return nil }
        }

        guard let r = parseChannelByte(parts[0]),
              let g = parseChannelByte(parts[1]),
              let b = parseChannelByte(parts[2]) else { return nil }

        var a: UInt8 = 255
        if parts.count == 4 {
            guard let parsedAlpha = parseAlphaByte(parts[3]) else { return nil }
            a = parsedAlpha
        }

        return DetectedColorSwatch(
            rawText: raw,
            normalizedHex: formatNormalizedHex(r: r, g: g, b: b, a: a),
            red: r,
            green: g,
            blue: b,
            alpha: a
        )
    }

    private static func parseChannelByte(_ text: String) -> UInt8? {
        guard !text.isEmpty, text.count <= 3 else { return nil }
        guard text.unicodeScalars.allSatisfy({ $0.value >= 48 && $0.value <= 57 }) else { return nil }
        guard let value = Int(text), value >= 0, value <= 255 else { return nil }
        return UInt8(value)
    }

    private static func parseAlphaByte(_ text: String) -> UInt8? {
        guard !text.isEmpty else { return nil }
        let isPercent = text.last == "%"
        let numberText = isPercent ? String(text.dropLast()) : text
        guard isValidUnsignedDecimal(numberText), let value = Double(numberText) else { return nil }
        if isPercent {
            guard value >= 0.0, value <= 100.0 else { return nil }
            return UInt8((value * 255.0 / 100.0).rounded())
        }
        guard value >= 0.0, value <= 1.0 else { return nil }
        return UInt8((value * 255.0).rounded())
    }

    private static func isValidUnsignedDecimal(_ text: String) -> Bool {
        guard !text.isEmpty else { return false }
        var seenDot = false
        var digitCount = 0
        var digitsAfterDot = 0
        for scalar in text.unicodeScalars {
            if scalar.value >= 48 && scalar.value <= 57 {
                digitCount += 1
                if seenDot { digitsAfterDot += 1 }
            } else if scalar.value == 46 { // '.'
                if seenDot { return false }
                seenDot = true
            } else {
                return false
            }
        }
        if digitCount == 0 { return false }
        if seenDot && digitsAfterDot == 0 { return false }
        return true
    }

    private static func hexNibble(_ ch: Character) -> UInt8? {
        guard let ascii = ch.asciiValue else { return nil }
        if ascii >= 48 && ascii <= 57 { return ascii - 48 }
        if ascii >= 65 && ascii <= 70 { return 10 + (ascii - 65) }
        if ascii >= 97 && ascii <= 102 { return 10 + (ascii - 97) }
        return nil
    }

    private static func hexByte(_ hi: Character, _ lo: Character) -> UInt8? {
        guard let h = hexNibble(hi), let l = hexNibble(lo) else { return nil }
        return (h << 4) | l
    }

    private static let hexDigits: [Character] = Array("0123456789ABCDEF")

    private static func formatByte(_ value: UInt8) -> String {
        let hi = hexDigits[Int(value >> 4)]
        let lo = hexDigits[Int(value & 0x0F)]
        return String([hi, lo])
    }

    private static func formatNormalizedHex(r: UInt8, g: UInt8, b: UInt8, a: UInt8) -> String {
        let rgb = "#\(formatByte(r))\(formatByte(g))\(formatByte(b))"
        return a == 255 ? rgb : "\(rgb)\(formatByte(a))"
    }
}
