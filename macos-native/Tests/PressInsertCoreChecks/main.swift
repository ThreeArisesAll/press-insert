import Foundation
import PressInsertCore

private var failures: [String] = []

private func fail(_ message: String, file: StaticString = #file, line: UInt = #line) {
    failures.append("\(file):\(line): \(message)")
}

private func expectEqual<T: Equatable>(_ actual: T, _ expected: T, file: StaticString = #file, line: UInt = #line) {
    if actual != expected { fail("expected \(expected), got \(actual)", file: file, line: line) }
}

private func expectEqual<T: Equatable>(_ actual: T?, _ expected: T, file: StaticString = #file, line: UInt = #line) {
    if actual != expected { fail("expected \(expected), got \(String(describing: actual))", file: file, line: line) }
}

private func expectNotEqual<T: Equatable>(_ actual: T, _ expected: T, file: StaticString = #file, line: UInt = #line) {
    if actual == expected { fail("expected values to differ: \(actual)", file: file, line: line) }
}

private func expectNil<T>(_ actual: T?, file: StaticString = #file, line: UInt = #line) {
    if actual != nil { fail("expected nil, got \(String(describing: actual))", file: file, line: line) }
}

private func expectTrue(_ actual: Bool, file: StaticString = #file, line: UInt = #line) {
    if !actual { fail("expected true", file: file, line: line) }
}

private func expectFalse(_ actual: Bool, file: StaticString = #file, line: UInt = #line) {
    if actual { fail("expected false", file: file, line: line) }
}

private func expectLess<T: Comparable>(_ actual: T, _ expected: T, file: StaticString = #file, line: UInt = #line) {
    if actual >= expected { fail("expected \(actual) < \(expected)", file: file, line: line) }
}

private func expectLessOrEqual<T: Comparable>(_ actual: T, _ expected: T, file: StaticString = #file, line: UInt = #line) {
    if actual > expected { fail("expected \(actual) <= \(expected)", file: file, line: line) }
}

private func expectThrows<E: Error & Equatable>(_ expected: E, file: StaticString = #file, line: UInt = #line, _ body: () throws -> Void) {
    do {
        try body()
        fail("expected throw", file: file, line: line)
    } catch let error as E {
        if error != expected { fail("expected \(expected), got \(error)", file: file, line: line) }
    } catch {
        fail("unexpected error \(error)", file: file, line: line)
    }
}

func testExtractTriggerParsesIDsAliasesAndTheRightmostPrefix() {
        expectEqual(RapidExpression.extract(from: "*-123")?.tokens, [.id(123)])
        expectEqual(RapidExpression.extract(from: "*-123")?.consumedCharacters, 5)
        expectEqual(RapidExpression.extract(from: "hello *-3+12+99")?.tokens, [.id(3), .id(12), .id(99)])
        expectEqual(RapidExpression.extract(from: "333*-56")?.consumedCharacters, 4)
        expectEqual(RapidExpression.extract(from: "keep*-12 and replace*-34+55")?.tokens, [.id(34), .id(55)])
        expectEqual(RapidExpression.extract(from: "--OUTRO_2")?.tokens, [.alias("outro_2")])
        expectEqual(RapidExpression.extract(from: "=-mixed-intro+9,OUTRO_2")?.tokens, [.alias("mixed-intro"), .id(9), .alias("outro_2")])
        expectNil(RapidExpression.extract(from: "*-3++4"))
        expectNil(RapidExpression.extract(from: "*-3+"))
        expectNil(RapidExpression.extract(from: "*-0"))
        expectNil(RapidExpression.extract(from: "*-___"))
        expectNil(RapidExpression.extract(from: "*-hello world"))
        expectEqual(RapidExpression.extract(from: "*-001")?.tokens, [.id(1)])
        expectEqual(RapidExpression.validateAlias("  MiXeD-Intro "), "MiXeD-Intro")
        expectNil(RapidExpression.validateAlias("123"))
        expectNil(RapidExpression.validateAlias("has space"))
    }

    func testTriggerBufferDropsUTF8FromTheFrontAndResetsWhenIdleOrForegroundChanges() {
        var buffer = ""
        let snowman = Character("☃")
        for _ in 0..<40 { RapidExpression.append(snowman, to: &buffer) }
        expectLessOrEqual(buffer.utf8.count, Limits.triggerBufferMaxBytes)
        expectEqual(buffer.utf8.count % 3, 0)

        var trigger = TriggerBuffer()
        let start = Date()
        trigger.prepare(now: start, foregroundPID: 10, selfPID: 1)
        trigger.append("a", now: start)
        trigger.prepare(now: start.addingTimeInterval(8), foregroundPID: 10, selfPID: 1)
        expectEqual(trigger.text, "a")
        trigger.prepare(now: start.addingTimeInterval(8.01), foregroundPID: 10, selfPID: 1)
        expectEqual(trigger.text, "")
        trigger.append("b", now: start.addingTimeInterval(8.01))
        trigger.prepare(now: start.addingTimeInterval(9), foregroundPID: 11, selfPID: 1)
        expectEqual(trigger.text, "")
        trigger.append("b", now: start.addingTimeInterval(9))
        trigger.prepare(now: start.addingTimeInterval(9), foregroundPID: 1, selfPID: 1)
        expectEqual(trigger.text, "")
    }

    func testTemplateKeepsWhitespaceAndRejectsInvalidNames() throws {
        expectEqual(TemplateEngine.extractVariables(from: "Hi {{ name }}, {{123}} {{bad-name}} {{name}}"), ["name"])
        expectEqual(try TemplateEngine.render("Hi {{name}}, [{{pad}}]", values: ["name": "  Alice  ", "pad": "   "]), "Hi   Alice  , [   ]")
        expectEqual(try TemplateEngine.render("{{123}} {{open", values: [:]), "{{123}} {{open")
        expectThrows(TemplateError.missingVariables(["a", "b"])) {
            _ = try TemplateEngine.render("{{a}} {{b}}", values: [:])
        }
        expectEqual(TemplateEngine.sanitize("a\nb\tc\rd", terminal: true), "a b cd")
        expectEqual(TemplateEngine.sanitize("a\nb\tc\rd", terminal: false), "a\nb\tcd")
        var store = PendingTemplateStore()
        let first = PendingTemplateJob(id: "one", tokens: [.id(1)], createdAt: Date())
        store.insert(first)
        store.insert(PendingTemplateJob(id: "two", tokens: [.id(2)], createdAt: Date()))
        expectEqual(store.peek()?.id, "two")
        let expired = PendingTemplateJob(id: "old", tokens: [.id(3)], createdAt: Date().addingTimeInterval(-301))
        store.insert(expired, now: Date())
        expectNil(store.peek())
    }

    func testInsertSequenceJoinsTextAndSkipsMissingFiles() {
        expectEqual(InsertSequence.join(["Alpha", "Beta"], separator: " ", sentenceEnd: ""), "Alpha Beta")
        expectEqual(InsertSequence.join(["Alpha", "Beta"], separator: "", sentenceEnd: ""), "AlphaBeta")
        expectEqual(InsertSequence.join(["hello", " "], separator: " ", sentenceEnd: ""), "hello  ")
        expectEqual(InsertSequence.join(["a", "", "b"], separator: "-", sentenceEnd: ""), "a--b")
        let exists: (String) -> Bool = { $0 == "/dev/null" }
        let mixed = InsertSequence.plan(
            [.text("A"), .filePath("/missing"), .text("B")],
            separator: " ",
            sentenceEnd: "。",
            fileExists: exists
        )
        expectEqual(mixed, [
            .paste(part: .text("A"), partIndex: 1),
            .skip(partIndex: 2),
            .paste(part: .text("B。"), partIndex: 3),
        ])
        let joined = InsertSequence.plan(
            [.text("first"), .text("second")],
            separator: " ",
            sentenceEnd: "",
            fileExists: exists
        )
        expectEqual(joined, [.paste(part: .text("first second"), partIndex: 1)])
        let aroundFile = InsertSequence.plan(
            [.text("first"), .filePath("/dev/null"), .text("second")],
            separator: " ",
            sentenceEnd: "",
            fileExists: exists
        )
        expectEqual(aroundFile, [
            .paste(part: .text("first"), partIndex: 1),
            .paste(part: .filePath("/dev/null"), partIndex: 2),
            .paste(part: .text("second"), partIndex: 3),
        ])
    }

    func testSelectionOrderFeedsTheInsertText() {
        let ordered = [Int64(2), Int64(1)]
        var selected: [Int64] = []
        func click(_ id: Int64, command: Bool) {
            if command {
                if let index = selected.firstIndex(of: id) { selected.remove(at: index) } else { selected.append(id) }
            } else if selected == [id] {
                selected = []
            } else {
                selected = [id]
            }
        }
        click(2, command: false)
        click(1, command: false)
        click(2, command: true)
        expectEqual(selected, [1, 2])
        expectEqual(selected.map { $0 == 1 ? "first" : "second" }.joined(separator: " "), "first second")

        let plan = SelectionModel.planKeyboard(direction: .next, shift: true, selectedID: 2, focusID: 2, orderedIDs: ordered)
        let range = SelectionModel.computeRange(orderedIDs: ordered, anchor: 2, target: ordered[plan!.targetIndex])
        expectEqual(range, [2, 1])
        expectEqual(range.map { $0 == 1 ? "first" : "second" }.joined(separator: " "), "second first")
    }

    func testDatabaseSchemaAllocationAliasLimitDedupAndEviction() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let database = try PressInsertDatabase(dataDirectory: directory)
        defer { database.close() }
        let libraries = try database.libraries()
        expectEqual(libraries.map(\.name), [Limits.clipboardLibraryName])
        expectEqual(libraries.first?.kind, .clipboard)

        let custom = try database.createLibrary(name: "  Notes  ")
        expectEqual(custom.name, "Notes")
        _ = try database.createLibrary(name: "Second")
        expectThrows(DatabaseError.freeLibraryLimit) {
            _ = try database.createLibrary(name: "Third")
        }
        try database.setPremiumActive(true)
        _ = try database.createLibrary(name: "Third")

        let first = try database.createText(libraryID: custom.id, text: " hello ", alias: "MiXeD-Intro")
        expectEqual(first.rapidID, 1)
        expectEqual(first.textValue, " hello ")
        expectThrows(DatabaseError.validation("Rapid Alias is already in use")) {
            _ = try database.createText(libraryID: custom.id, text: "other", alias: "mixed-intro")
        }
        let second = try database.createText(libraryID: custom.id, text: "second")
        expectEqual(second.rapidID, 2)
        let stored = try database.contents(in: custom.id)
        let storedFirst = stored.first { $0.id == first.id }
        let storedSecond = stored.first { $0.id == second.id }
        expectLess(storedSecond?.position ?? 0, storedFirst?.position ?? 0)

        let clipboard = try database.clipboardLibraryID()
        let saved = try database.replaceClipboardText(libraryID: clipboard, text: "same")
        let again = try database.replaceClipboardText(libraryID: clipboard, text: "same")
        expectEqual(saved.id, again.id)
        let distinct = try database.replaceClipboardText(libraryID: clipboard, text: " same ")
        expectNotEqual(saved.id, distinct.id)

        let fileURL = directory.appendingPathComponent("note.txt")
        try Data("payload".utf8).write(to: fileURL)
        let file = try database.createFile(libraryID: custom.id, path: fileURL.path, alias: "E2E-File")
        expectEqual(file.filePath, fileURL.resolvingSymlinksInPath().path)
        expectEqual(try database.contents(for: [.alias("e2e-file")])?.first?.id, file.id)

        var count = try database.contents(in: clipboard).count
        while count < Limits.maxLibraryContentItems {
            _ = try database.createText(libraryID: clipboard, text: "item-\(count)-\(UUID().uuidString)")
            count += 1
        }
        expectEqual(try database.contents(in: clipboard).count, Limits.maxLibraryContentItems)
        _ = try database.createText(libraryID: clipboard, text: "overflow-\(UUID().uuidString)")
        expectEqual(try database.contents(in: clipboard).count, Limits.maxLibraryContentItems)
        let pair = try database.separatorPair()
        expectEqual(pair.separator, " ")
        expectEqual(pair.sentenceEnd, "")
    }

    func testArchiveRoundTripKeepsClipboardAndSkipsDuplicateFingerprints() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let database = try PressInsertDatabase(dataDirectory: directory)
        defer { database.close() }
        try database.setPremiumActive(true)
        let clipboard = try database.clipboardLibraryID()
        _ = try database.createText(libraryID: clipboard, text: "clip-stays")
        let library = try database.createLibrary(name: "Snippets")
        _ = try database.createText(libraryID: library.id, text: "hello-v2", note: " n ", tags: ["#Tag", "tag"], alias: "Hello_1")
        let archive = directory.appendingPathComponent("pack.pressinsert.zip")
        let exported = try PressInsertArchive.exportCustomLibraries(database: database, to: archive, appVersion: "0.2.29")
        expectEqual(exported.libraries, 1)
        expectEqual(exported.contents, 1)
        let entries = try ZipInspect.entries(in: Data(contentsOf: archive))
        expectTrue(entries.contains { $0.name == "press-insert.json" })

        try database.deleteLibrary(id: library.id)
        let imported = try PressInsertArchive.importArchive(database: database, from: archive, mode: .overwrite)
        expectEqual(imported.contentsAdded, 1)
        let custom = try database.libraries().filter { $0.kind == .custom }
        expectEqual(custom.map(\.name), ["Snippets"])
        let restored = try database.contents(in: custom[0].id)
        expectEqual(restored.first?.textValue, "hello-v2")
        expectEqual(restored.first?.rapidAlias, "Hello_1")
        expectEqual(restored.first?.tags, ["tag"])
        expectEqual(try database.contents(in: clipboard).first?.textValue, "clip-stays")

        let second = try PressInsertArchive.importArchive(database: database, from: archive, mode: .incremental)
        expectEqual(second.contentsSkipped, 1)
        expectEqual(second.contentsAdded, 0)

        expectThrows(DatabaseError.validation("Only .zip files are supported")) {
            _ = try PressInsertArchive.importArchive(database: database, from: directory.appendingPathComponent("nope.json"), mode: .overwrite)
        }
    }

    func testAIPromptUsesOverrideOrTheBuiltinDefault() {
        var config = AIEngineConfig()
        expectTrue(config.systemPrompt(for: .translation).contains("en, zh-CN, ja"))
        config.params.writingOverride = "  custom writer  "
        expectEqual(config.systemPrompt(for: .writingImprove), "custom writer")
        let stored = try! config.jsonForStorage()
        expectFalse(stored.contains("\"api_key\":\"secret\""))
        let parsed = AIEngineConfig.parse(stored)
        expectEqual(parsed.systemPrompt(for: .writingImprove), "custom writer")
        expectFalse(CustomAIAction(id: "1", name: "n", description: "", enabled: true, providerID: "p", systemPrompt: "", userPrompt: "no placeholder", variableDefaults: [:]).canRun)
    }

@main
enum PressInsertCoreCheckRunner {
    static func main() {
        do {
            testExtractTriggerParsesIDsAliasesAndTheRightmostPrefix()
            testTriggerBufferDropsUTF8FromTheFrontAndResetsWhenIdleOrForegroundChanges()
            try testTemplateKeepsWhitespaceAndRejectsInvalidNames()
            testInsertSequenceJoinsTextAndSkipsMissingFiles()
            testSelectionOrderFeedsTheInsertText()
            try testDatabaseSchemaAllocationAliasLimitDedupAndEviction()
            try testArchiveRoundTripKeepsClipboardAndSkipsDuplicateFingerprints()
            testAIPromptUsesOverrideOrTheBuiltinDefault()
        } catch {
            failures.append("uncaught \(error)")
        }
        if failures.isEmpty {
            print("PressInsertCoreChecks passed")
            return
        }
        for failure in failures {
            fputs(failure + "\n", stderr)
        }
        fputs("PressInsertCoreChecks failed: \(failures.count)\n", stderr)
        exit(1)
    }
}
