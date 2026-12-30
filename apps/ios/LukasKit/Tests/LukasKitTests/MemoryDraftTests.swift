// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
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
        let draft = try MemoryDraft("Ich mag [Tee](https://example.com).\nMein WLAN-Passwort: abc\nAPI key = xx\nsk-0123456789abcdefgh\n1234 1234 1234 1234\n" + String(repeating: "a", count: 301))
        #expect(draft.lines == ["Ich mag Tee."])
        #expect(draft.skipped == 5)
    }

    @Test func noPartialBatchOrCopiedQuestion() {
        for source in OtherAI.all {
            for german in [true, false] {
                #expect(throws: MemoryDraft.Problem.question) { try MemoryDraft(source.prompt(german: german)) }
            }
        }
        #expect(throws: MemoryDraft.Problem.noFacts) { try MemoryDraft("# Heading\n---\n") }
        #expect(throws: MemoryDraft.Problem.tooLarge) { try MemoryDraft(String(repeating: "ä", count: 60_001)) }
        #expect(throws: MemoryDraft.Problem.tooLarge) { try MemoryDraft((0...300).map { "Line \($0)" }.joined(separator: "\n")) }
    }
}

