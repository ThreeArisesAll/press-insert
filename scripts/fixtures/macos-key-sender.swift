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

func postKeyEvent(_ keyCode: CGKeyCode, keyDown: Bool, flags: CGEventFlags = []) {
    guard
        let event = CGEvent(keyboardEventSource: nil, virtualKey: keyCode, keyDown: keyDown)
    else {
        fputs("Unable to create keyboard event for key code \(keyCode)\n", stderr)
        exit(1)
    }

    event.flags = flags
    event.post(tap: .cghidEventTap)
    usleep(30_000)
}

func postKey(_ keyCode: CGKeyCode, flags: CGEventFlags = []) {
    postKeyEvent(keyCode, keyDown: true, flags: flags)
    postKeyEvent(keyCode, keyDown: false, flags: flags)
}

func postKeyWithHeldModifiers(_ keyCode: CGKeyCode, command: Bool, option: Bool) {
    var flags: CGEventFlags = []
    if command {
        flags.insert(.maskCommand)
        postKeyEvent(55, keyDown: true, flags: flags)
    }
    if option {
        flags.insert(.maskAlternate)
        postKeyEvent(58, keyDown: true, flags: flags)
    }

    postKey(keyCode, flags: flags)

    if option {
        postKeyEvent(58, keyDown: false, flags: flags)
        flags.remove(.maskAlternate)
    }
    if command {
        postKeyEvent(55, keyDown: false, flags: flags)
    }
}

func postMouseClick(
    x: Double,
    y: Double,
    middleButton: Bool = false,
    rightButton: Bool = false,
    flags: CGEventFlags = []
) {
    let location = CGPoint(x: x, y: y)
    let button: CGMouseButton = middleButton ? .center : (rightButton ? .right : .left)
    let downType: CGEventType = middleButton ? .otherMouseDown : (rightButton ? .rightMouseDown : .leftMouseDown)
    let upType: CGEventType = middleButton ? .otherMouseUp : (rightButton ? .rightMouseUp : .leftMouseUp)

    guard
        let move = CGEvent(
            mouseEventSource: nil,
            mouseType: .mouseMoved,
            mouseCursorPosition: location,
            mouseButton: button
        ),
        let mouseDown = CGEvent(
            mouseEventSource: nil,
            mouseType: downType,
            mouseCursorPosition: location,
            mouseButton: button
        ),
        let mouseUp = CGEvent(
            mouseEventSource: nil,
            mouseType: upType,
            mouseCursorPosition: location,
            mouseButton: button
        )
    else {
        fputs("Unable to create mouse event\n", stderr)
        exit(1)
    }

    mouseDown.flags = flags
    mouseUp.flags = flags
    mouseDown.setIntegerValueField(.mouseEventClickState, value: 1)
    mouseUp.setIntegerValueField(.mouseEventClickState, value: 1)
    move.post(tap: .cghidEventTap)
    usleep(30_000)
    mouseDown.post(tap: .cghidEventTap)
    usleep(30_000)
    mouseUp.post(tap: .cghidEventTap)
    usleep(30_000)
}

guard CommandLine.arguments.count >= 2 else {
    fputs(
        "Usage: macos-key-sender <expression> [--enter] | --key <code> [--shift|--command|--option] | --click <x> <y> [--command] [--middle] [--right]\n",
        stderr
    )
    exit(1)
}

if CommandLine.arguments[1] == "--click" {
    guard
        CommandLine.arguments.count >= 4,
        let x = Double(CommandLine.arguments[2]),
        let y = Double(CommandLine.arguments[3])
    else {
        fputs("Invalid mouse coordinates\n", stderr)
        exit(1)
    }
    let options = CommandLine.arguments.dropFirst(4)
    postMouseClick(
        x: x,
        y: y,
        middleButton: options.contains("--middle"),
        rightButton: options.contains("--right"),
        flags: options.contains("--command") ? .maskCommand : []
    )
    exit(0)
}

if CommandLine.arguments[1] == "--key" {
    guard
        CommandLine.arguments.count >= 3,
        let keyCode = CGKeyCode(CommandLine.arguments[2])
    else {
        fputs("Invalid key code\n", stderr)
        exit(1)
    }
    let options = CommandLine.arguments.dropFirst(3)
    if options.contains("--command") || options.contains("--option") {
        postKeyWithHeldModifiers(
            keyCode,
            command: options.contains("--command"),
            option: options.contains("--option")
        )
    } else {
        postKey(keyCode, flags: options.contains("--shift") ? .maskShift : [])
    }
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
