// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct MemoryDraftTests {
    @Test func explicitSelectionInSourceOrder() throws {
        var draft = try MemoryDraft("## Projekte\r\n- Anna mag Tee.\r\n2. Ich baue ein Haus.\n• **ANNA mag Tee.**\nVorlieben:\n- English please.")
        #expect(draft.lines == ["Anna mag Tee.", "Ich baue ein Haus.", "English please."])
        #expect(draft.selection.isEmpty && draft.skipped == 3)
        draft.choose(2, true)
        draft.choose(0, true)
        draft.choose(19, true)
        #expect(draft.selection == ["Anna mag Tee.", "English please."])
        draft.chooseAll(true)
        draft.choose(1, false)
        #expect(draft.selection.count == 2)
        draft.chooseAll(false)
        #expect(draft.selection.isEmpty)
    }

    @Test func avoidSensitiveDataAndHiddenLinks() throws {
        let draft = try MemoryDraft("Ich mag [Tee](https://example.com).\nMein WLAN-Passwort: abc\nAPI key = xx\nsk-0123456789abcdefgh\n1234 1234 1234 1234\nPIN 4711\nIBAN DE00 1234 5678 9012\n" + String(repeating: "a", count: 301))
        #expect(draft.lines == ["Ich mag Tee."])
        #expect(draft.skipped == 7)
        #expect(try MemoryDraft("Lukas soll Token sparen.\nMein Projekt hat ein Kennwort-Feld.").lines.count == 2, "the word alone is no secret")
    }

    @Test func noPartialBatchOrCopiedQuestion() {
        for source in OtherAI.all {
            for german in [true, false] {
                #expect(throws: MemoryDraft.Problem.question) { try MemoryDraft(source.prompt(german: german)) }
            }
        }
        #expect(throws: MemoryDraft.Problem.noFacts) { try MemoryDraft("# Heading\n---\n") }
        #expect(throws: MemoryDraft.Problem.tooLarge) { try MemoryDraft(String(repeating: "ä", count: MemoryDraft.byteLimit / 2 + 1)) }
    }

    @Test func anExportInJSONGivesItsMemories() {
        let export = #"[{"account_uuid":"a-1","conversations_memory":"Anna baut ein Haus.\nAnna mag Tee.","project_memories":{"p-1":"Das Dach fehlt noch."},"settings":{"note":"nicht das hier"}}]"#
        #expect(MemoryDraft.text(in: Data(export.utf8)) == "Anna baut ein Haus.\nAnna mag Tee.\nDas Dach fehlt noch.")
        #expect(MemoryDraft.text(in: Data(#"["Anna mag Tee.","Anna baut."]"#.utf8)) == "Anna mag Tee.\nAnna baut.")
        #expect(MemoryDraft.text(in: Data([0x54, 0xE4])) == "Tä")
        #expect(MemoryDraft.text(in: Data([0xFF, 0xFE, 0x54, 0x00])) == "T")
    }

    /// Whoever used another AI for years brings thousands of entries and long texts about projects.
    @Test func yearsOfProjectsFit() throws {
        var draft = try MemoryDraft((1...2_050).map { "- Projekt \($0) läuft noch" }.joined(separator: "\n"))
        #expect(draft.lines.count == 2_050 && !draft.isCut && draft.parts.isEmpty)
        draft.chooseAll(true)
        #expect(draft.parts.map(\.count) == [400, 400, 400, 400, 400, 50])
        #expect(draft.parts.flatMap(\.self) == draft.lines)

        let full = try MemoryDraft((0...MemoryDraft.lineLimit).map { "Line \($0) of it" }.joined(separator: "\n"))
        #expect(full.lines.count == MemoryDraft.lineLimit && full.isCut)

        // A paragraph ends up in entries that begin and end with a sentence. Nothing of it is lost.
        let sentence = "Der Laden bekommt bis Mai eine neue Kasse und eine Theke aus Eiche."
        let paragraph = Array(repeating: sentence, count: 9).enumerated().map { "\($0.offset) \($0.element)" }.joined(separator: " ")
        let pieces = MemoryDraft.pieces(paragraph)
        #expect(pieces.count == 3 && pieces.allSatisfy { $0.utf16.count <= 300 && $0.hasSuffix(".") })
        #expect(pieces.joined(separator: " ") == paragraph)
        let endless = MemoryDraft.pieces(String(repeating: "Wort ", count: 200))
        #expect(endless.allSatisfy { $0.utf16.count <= 300 && $0.hasPrefix("Wort") && $0.hasSuffix("Wort") })

        // The name of the project comes along.
        #expect(try MemoryDraft("## Projekte\n### Gartenhaus\n- Dach fehlt noch\n- Gartenhaus hat Strom\n## Vorlieben\n- Mag Tee").lines
                == ["Gartenhaus: Dach fehlt noch", "Gartenhaus hat Strom", "Mag Tee"])
    }

    @Test func onlyMemoriesCountAsMemories() {
        let rules = """
        # Working rules
        You are a careful engineer.
        - Always answer in German.
        - Never push to main without asking.
        - Run the tests once at the end.
        - Keep changes small.
        """
        #expect(TextKind(rules) == .instructions)
        #expect(TextKind("- Immer auf Deutsch antworten.\n- Niemals ohne Erlaubnis pushen.\n- Prüfe erst, dann baue.\n- Der Text bleibt kurz.", name: "CLAUDE.md") == .instructions)
        #expect(TextKind(data: Data(#"[{"title":"Trip","mapping":{"a":{"message":"Where do we go?"}}}]"#.utf8)) == .chats)
        #expect(TextKind(data: Data(#"{"name":"app","version":"1.0.0"}"#.utf8)) == .code)
        #expect(TextKind("import Foundation\nlet a = 1;\nfunc go() {\nreturn\n}\n") == .code)
        #expect(TextKind(String(repeating: "The contract begins on the first day of the month and is renewed by one year unless one of the parties gives written notice three months before the end of the current term, as described in the section on termination below, including all annexes.\n", count: 10)) == .document)

        // Lists as the other apps write them, with a few wishes for the answers in between.
        #expect(TextKind("User lives in Essen.\nUser prefers short answers.\nIs learning Swift.\nAlways answer in German.") == .memories)
        #expect(TextKind("Wohnt in Essen.\nArbeitet als Tischler.\nMag Radfahren.\nZwei Kinder.") == .memories)
        #expect(TextKind("Tea without sugar\nA dog called Bo") == .memories)
        #expect(TextKind(data: Data(#"{"memories":["Lives in Essen now"]}"#.utf8)) == .memories)
    }
}
