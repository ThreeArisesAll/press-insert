import Carbon
import Foundation

func inputSourceIdentifier(_ source: TISInputSource) -> String? {
    guard let pointer = TISGetInputSourceProperty(source, kTISPropertyInputSourceID) else {
        return nil
    }
    return Unmanaged<CFString>.fromOpaque(pointer).takeUnretainedValue() as String
}

if CommandLine.arguments.count == 1 {
    let current = TISCopyCurrentKeyboardInputSource().takeRetainedValue()
    guard let identifier = inputSourceIdentifier(current) else {
        fputs("Unable to read the current keyboard input source\n", stderr)
        exit(1)
    }
    print(identifier)
    exit(0)
}

let requestedIdentifier = CommandLine.arguments[1]
let source: TISInputSource
if requestedIdentifier == "--ascii" {
    source = TISCopyCurrentASCIICapableKeyboardInputSource().takeRetainedValue()
} else {
    let installedSources = TISCreateInputSourceList(nil, true).takeRetainedValue() as NSArray
    guard let installedSource = installedSources.first(where: {
        let candidate = ($0 as! TISInputSource)
        return inputSourceIdentifier(candidate) == requestedIdentifier
    }) else {
        fputs("Keyboard input source not found: \(requestedIdentifier)\n", stderr)
        exit(1)
    }
    source = (installedSource as! TISInputSource)
}

let status = TISSelectInputSource(source)
guard status == noErr else {
    fputs("Unable to select keyboard input source \(requestedIdentifier): \(status)\n", stderr)
    exit(1)
}
