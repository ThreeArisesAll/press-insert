import ApplicationServices
import Foundation

let keyCodes: [Character: CGKeyCode] = [
    "a": 0,
    "b": 11,
    "c": 8,
    "d": 2,
    "e": 14,
    "f": 3,
    "g": 5,
    "h": 4,
    "i": 34,
    "j": 38,
    "k": 40,
    "l": 37,
    "m": 46,
    "n": 45,
    "o": 31,
    "p": 35,
    "q": 12,
    "r": 15,
    "s": 1,
    "t": 17,
    "u": 32,
    "v": 9,
    "w": 13,
    "x": 7,
    "y": 16,
    "z": 6,
    "0": 29,
    "1": 18,
    "2": 19,
    "3": 20,
    "4": 21,
    "5": 23,
    "6": 22,
    "7": 26,
    "8": 28,
    "9": 25,
    ",": 43,
    "-": 27,
    "=": 24,
]

func postKey(_ keyCode: CGKeyCode, flags: CGEventFlags = []) {
    guard
        let keyDown = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: true),
        let keyUp = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: false)
    else {
        fputs("Unable to create keyboard event for key code \(keyCode)\n", stderr)
        exit(1)
    }

    keyDown.flags = flags
    keyUp.flags = flags
    keyDown.post(tap: .cghidEventTap)
    usleep(30_000)
    keyUp.post(tap: .cghidEventTap)
    usleep(30_000)
}

guard CommandLine.arguments.count >= 2 else {
    fputs("Usage: macos-key-sender <expression> [--enter] | --key <code> [--shift]\n", stderr)
    exit(1)
}

if CommandLine.arguments[1] == "--key" {
    guard
        CommandLine.arguments.count >= 3,
        let keyCode = CGKeyCode(CommandLine.arguments[2])
    else {
        fputs("Invalid key code\n", stderr)
        exit(1)
    }
    postKey(keyCode, flags: CommandLine.arguments.dropFirst(3).contains("--shift") ? .maskShift : [])
    exit(0)
}

for character in CommandLine.arguments[1] {
    let normalizedCharacter = Character(character.lowercased())
    switch character {
    case "+":
        postKey(24, flags: .maskShift)
    case "*":
        postKey(28, flags: .maskShift)
    case "_":
        postKey(27, flags: .maskShift)
    default:
        guard let keyCode = keyCodes[normalizedCharacter] else {
            fputs("Unsupported synthetic key: \(character)\n", stderr)
            exit(1)
        }
        postKey(keyCode, flags: character.isUppercase ? .maskShift : [])
    }
}

if CommandLine.arguments.dropFirst(2).contains("--enter") {
    postKey(36)
}
