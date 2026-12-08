import Foundation
import PressInsertCore
import SQLite3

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

    func testLayoutModeSettingParsingFallbackAndSchemaInvariant() throws {
        expectEqual(AppLayoutMode.parseSetting(nil), .single)
        expectEqual(AppLayoutMode.parseSetting(""), .single)
        expectEqual(AppLayoutMode.parseSetting("single"), .single)
        expectEqual(AppLayoutMode.parseSetting("split"), .split)
        expectEqual(AppLayoutMode.parseSetting("TWO-PANE"), .split)
        expectEqual(AppLayoutMode.parseSetting("two_pane"), .split)
        expectEqual(AppLayoutMode.parseSetting("twopane"), .split)
        expectEqual(AppLayoutMode.parseSetting("\"split\""), .split)
        expectEqual(AppLayoutMode.parseSetting("unexpected"), .single)

        expectEqual(AppLayoutMode.sidebarWidth, 214.0)
        expectFalse(AppLayoutMode.split.isSplitEffective(forWidth: 759))
        expectFalse(AppLayoutMode.split.isSplitEffective(forWidth: 760))
        expectTrue(AppLayoutMode.split.isSplitEffective(forWidth: 761))
        expectTrue(AppLayoutMode.split.isSplitEffective(forWidth: 1120))
        expectFalse(AppLayoutMode.single.isSplitEffective(forWidth: 1120))

        expectEqual(AppLayoutMode.split.effectiveSidebarWidth(forWidth: 759), 0.0)
        expectEqual(AppLayoutMode.split.effectiveSidebarWidth(forWidth: 760), 0.0)
        expectEqual(AppLayoutMode.split.effectiveSidebarWidth(forWidth: 761), 214.0)
        expectEqual(AppLayoutMode.split.effectiveSidebarWidth(forWidth: 980), 214.0)
        expectEqual(AppLayoutMode.single.effectiveSidebarWidth(forWidth: 1120), 0.0)

        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let database = try PressInsertDatabase(dataDirectory: directory)
        defer { database.close() }

        expectEqual(try database.layoutMode(), .single)
        try database.setLayoutMode(.split)
        expectEqual(try database.setting(AppLayoutMode.settingKey), "split")
        expectEqual(try database.layoutMode(), .split)
        try database.setLayoutMode(.single)
        expectEqual(try database.setting(AppLayoutMode.settingKey), "single")
        expectEqual(try database.layoutMode(), .single)

        // Verify pi.db retains the exact canonical 4 tables and 4 explicit indexes
        var db: OpaquePointer?
        expectEqual(sqlite3_open_v2(database.path, &db, SQLITE_OPEN_READONLY, nil), SQLITE_OK)
        defer { if let db { sqlite3_close(db) } }

        func queryNames(_ sql: String) -> [String] {
            var stmt: OpaquePointer?
            var names: [String] = []
            if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK {
                while sqlite3_step(stmt) == SQLITE_ROW {
                    if let cstr = sqlite3_column_text(stmt, 0) {
                        names.append(String(cString: cstr))
                    }
                }
                sqlite3_finalize(stmt)
            }
            return names.sorted()
        }

        let tables = queryNames("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        expectEqual(tables, ["contents", "libraries", "license", "settings"])
        let indexes = queryNames("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL")
        expectEqual(indexes, [
            "idx_contents_library_fingerprint",
            "idx_contents_library_position",
            "idx_contents_rapid_alias_lower",
            "idx_contents_rapid_id",
        ])
    }

    func testColorSwatchDetectorHexAndRgb() {
        let shortHex = ColorSwatchDetector.detect("#f60")
        expectEqual(shortHex?.normalizedHex, "#FF6600")
        expectEqual(shortHex?.red, 255)
        expectEqual(shortHex?.green, 102)
        expectEqual(shortHex?.blue, 0)
        expectEqual(shortHex?.alpha, 255)
        expectEqual(shortHex?.isTranslucent, false)

        let shortHexAlpha = ColorSwatchDetector.detect("#0f8c")
        expectEqual(shortHexAlpha?.normalizedHex, "#00FF88CC")
        expectEqual(shortHexAlpha?.alpha, 204)
        expectEqual(shortHexAlpha?.isTranslucent, true)

        let fullHex = ColorSwatchDetector.detect("  #c23b22  ")
        expectEqual(fullHex?.normalizedHex, "#C23B22")
        expectEqual(fullHex?.rawText, "#c23b22")

        let hexAlpha = ColorSwatchDetector.detect("#11223380")
        expectEqual(hexAlpha?.normalizedHex, "#11223380")
        expectEqual(hexAlpha?.alpha, 128)

        let rgb = ColorSwatchDetector.detect("RGB( 194 , 59 , 34 )")
        expectEqual(rgb?.normalizedHex, "#C23B22")
        expectEqual(rgb?.alpha, 255)

        let rgbaDecimal = ColorSwatchDetector.detect("rgba(194, 59, 34, 0.5)")
        expectEqual(rgbaDecimal?.normalizedHex, "#C23B2280")
        expectEqual(rgbaDecimal?.alpha, 128)

        let rgbaPercent = ColorSwatchDetector.detect("rgba(0, 128, 255, 50%)")
        expectEqual(rgbaPercent?.normalizedHex, "#0080FF80")
        expectEqual(rgbaPercent?.alpha, 128)

        expectNil(ColorSwatchDetector.detect(nil))
        expectNil(ColorSwatchDetector.detect(""))
        expectNil(ColorSwatchDetector.detect("#12"))
        expectNil(ColorSwatchDetector.detect("#12345"))
        expectNil(ColorSwatchDetector.detect("#GGGGGG"))
        expectNil(ColorSwatchDetector.detect("rgb(256, 0, 0)"))
        expectNil(ColorSwatchDetector.detect("rgba(1, 2, 3)"))
        expectNil(ColorSwatchDetector.detect("rgba(1, 2, 3, 1.5)"))
        expectNil(ColorSwatchDetector.detect("rgba(1, 2, 3, 120%)"))
        expectNil(ColorSwatchDetector.detect("color: #C23B22"))
        expectNil(ColorSwatchDetector.detect("#C23B22\n#000000"))
    }

    func testPinyinMatcherHanziPolyphonesAndSearchIntegration() {
        expectTrue(PinyinMatcher.indexedHanziCount >= 3700)
        expectEqual(PinyinMatcher.initials(of: "发布开场白"), "fbkcb")
        expectTrue(PinyinMatcher.matches("发布开场白", query: "fb"))
        expectTrue(PinyinMatcher.matches("发布开场白", query: "FBK"))
        expectTrue(PinyinMatcher.matches("发布开场白", query: "kcb"))
        expectTrue(PinyinMatcher.matches("重新发布", query: "cx"))
        expectTrue(PinyinMatcher.matches("重新发布", query: "zx"))
        expectTrue(PinyinMatcher.matches("银行卡号", query: "yh"))
        expectTrue(PinyinMatcher.matches("银行卡号", query: "yx"))
        expectTrue(PinyinMatcher.matches("调整参数", query: "tz"))
        expectTrue(PinyinMatcher.matches("调整参数", query: "dz"))
        expectTrue(PinyinMatcher.matches("V4发布说明", query: "v4fb"))
        expectTrue(PinyinMatcher.matches("V4发布说明", query: "fb-sm"))
        expectFalse(PinyinMatcher.matches("发布开场白", query: "xyz"))
        expectFalse(PinyinMatcher.matches("发布开场白", query: "fb!"))

        let rows = [
            ContentRecord(id: 1, rapidID: 1, libraryID: 10, kind: .text, textValue: "发布开场白模板", noteText: "直播用语", tags: ["运营"], position: 0, createdAt: 1, updatedAt: 1),
            ContentRecord(id: 2, rapidID: 2, libraryID: 10, kind: .text, textValue: "Hello World", noteText: "英文问候", tags: ["greeting"], position: 1, createdAt: 2, updatedAt: 2),
        ]
        var filters = SearchFilters()
        filters.libraryID = 10
        filters.query = "fbkcb"
        let matchedText = ContentSearch.filter(rows, filters: filters, libraryNames: [10: "Snippets"])
        expectEqual(matchedText.map(\.id), [1])

        filters.query = "ywwh"
        let matchedNote = ContentSearch.filter(rows, filters: filters, libraryNames: [10: "Snippets"])
        expectEqual(matchedNote.map(\.id), [2])
    }

    func testInlineAliasUpdateValidationAndClear() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let database = try PressInsertDatabase(dataDirectory: directory)
        defer { database.close() }

        let lib = try database.createLibrary(name: "InlineAlias")
        let a = try database.createText(libraryID: lib.id, text: "Alpha")
        let b = try database.createText(libraryID: lib.id, text: "Beta")

        let updatedA = try database.updateRapidAlias(id: a.id, alias: "  Intro_A  ")
        expectEqual(updatedA.rapidAlias, "Intro_A")

        expectThrows(DatabaseError.validation("Rapid Alias is already in use")) {
            _ = try database.updateRapidAlias(id: b.id, alias: "intro_a")
        }

        // Updating casing on the same record must succeed
        let recasedA = try database.updateRapidAlias(id: a.id, alias: "intro_a")
        expectEqual(recasedA.rapidAlias, "intro_a")

        expectThrows(DatabaseError.validation("Rapid Alias must contain a letter and only use letters, numbers, _ and -")) {
            _ = try database.updateRapidAlias(id: b.id, alias: "12345")
        }

        let clearedA = try database.updateRapidAlias(id: a.id, alias: "   ")
        expectNil(clearedA.rapidAlias)
    }

    func testMoveByDragReorderCrossStarGroupAndCrossLibrary() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let database = try PressInsertDatabase(dataDirectory: directory)
        defer { database.close() }

        let lib1 = try database.createLibrary(name: "Primary")
        let lib2 = try database.createLibrary(name: "Archive")

        // createText inserts at top of unstarred group, so create in reverse order to get u1, u2, u3
        let u3 = try database.createText(libraryID: lib1.id, text: "u3")
        let u2 = try database.createText(libraryID: lib1.id, text: "u2")
        let u1 = try database.createText(libraryID: lib1.id, text: "u1")
        let s1 = try database.createText(libraryID: lib1.id, text: "s1")
        _ = try database.setStarred(id: s1.id, starred: true)

        func orderedIDs(in libID: Int64) throws -> [Int64] {
            let rows = try database.contents(in: libID)
            return ContentOrdering.display(rows, mode: .manual, direction: .asc).map(\.id)
        }

        expectEqual(try orderedIDs(in: lib1.id), [s1.id, u1.id, u2.id, u3.id])

        // Drag u1 down onto u3 -> [s1, u2, u3, u1]
        try database.moveByDrag(sourceIDs: [u1.id], toTargetID: u3.id)
        expectEqual(try orderedIDs(in: lib1.id), [s1.id, u2.id, u3.id, u1.id])

        // Drag u1 up onto u2 -> [s1, u1, u2, u3]
        try database.moveByDrag(sourceIDs: [u1.id], toTargetID: u2.id)
        expectEqual(try orderedIDs(in: lib1.id), [s1.id, u1.id, u2.id, u3.id])

        // Drag multi-select [u1, u2] down onto u3 -> [s1, u3, u1, u2]
        try database.moveByDrag(sourceIDs: [u1.id, u2.id], toTargetID: u3.id)
        expectEqual(try orderedIDs(in: lib1.id), [s1.id, u3.id, u1.id, u2.id])

        // Cross-star-group drag: drag unstarred u3 onto starred s1 -> u3 becomes starred!
        try database.moveByDrag(sourceIDs: [u3.id], toTargetID: s1.id)
        let afterStarDrag = try database.contents(in: lib1.id)
        expectEqual(afterStarDrag.first(where: { $0.id == u3.id })?.isStarred, true)
        expectEqual(try orderedIDs(in: lib1.id), [u3.id, s1.id, u1.id, u2.id])
        expectEqual(afterStarDrag.map(\.position).sorted(), [0, 1, 2, 3])

        // Cross-star-group unstar drag: drag starred u3 onto unstarred u1 -> u3 becomes unstarred
        try database.moveByDrag(sourceIDs: [u3.id], toTargetID: u1.id)
        expectEqual(try database.content(id: u3.id).isStarred, false)

        // Cross-library drag onto an item in lib2
        let targetInLib2 = try database.createText(libraryID: lib2.id, text: "other")
        try database.moveByDrag(sourceIDs: [u3.id], toTargetID: targetInLib2.id)
        expectEqual(try database.contents(in: lib1.id).count, 3)
        expectEqual(try database.contents(in: lib2.id).count, 2)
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
            try testLayoutModeSettingParsingFallbackAndSchemaInvariant()
            testColorSwatchDetectorHexAndRgb()
            testPinyinMatcherHanziPolyphonesAndSearchIntegration()
            try testInlineAliasUpdateValidationAndClear()
            try testMoveByDragReorderCrossStarGroupAndCrossLibrary()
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
