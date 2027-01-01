// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct ReplySuggestionTests {
    private func turn(_ answer: String, question: String = "Bitte erklär mir das.", id: Int = 1) -> [Message] {
        let now = Date()
        return [
            Message(id: 5, conversationId: id, role: .user, content: question, createdAt: now),
            Message(id: 6, conversationId: id, role: .assistant, content: answer, createdAt: now)
        ]
    }

    @Test func localContext() throws {
        let answer = "Die Kosten für den Cache liegen laut Schätzung bei 2 € pro Tag."
        let thread = turn(answer, question: "Was spart PR #42? Ziel 0,50 € am Tag.")
        let preview = try #require(ReplySuggestion(messages: thread, conversationID: 1, language: "de"))
        #expect(preview.text.contains("PR #42"))
        #expect(preview.text.contains("0,50 € am Tag"))
        #expect(!preview.text.contains("2 €"))
    }

    @Test func spaceOnlyForCurrentEmptyField() throws {
        let answer = "Would you like me to give you an example?"
        let preview = try #require(ReplySuggestion(messages: turn(answer), conversationID: 1, language: "en"))
        #expect(preview.text.contains("example"))
        #expect(preview.replacingSpace(" ", draft: "", current: preview) == preview.text)
        for edit in ["", "  ", "\n", "Hi", " my text", "Hi "] {
            #expect(preview.replacingSpace(edit, draft: "", current: preview) == edit)
        }
        #expect(preview.replacingSpace(" ", draft: "x", current: preview) == " ")
        #expect(preview.replacingSpace(" ", draft: "", current: nil) == " ")
        let other = ReplySuggestion(messages: turn(answer, id: 2), conversationID: 2, language: "en")
        #expect(preview.replacingSpace(" ", draft: "", current: other) == " ")
        var later = turn(answer)
        later[1].id += 1
        let changed = ReplySuggestion(messages: later, conversationID: 1, language: "en")
        #expect(preview.replacingSpace(" ", draft: "", current: changed) == " ")
    }

    @Test func noGuessingOrConsent() {
        for answer in ["Ok.", "Bitte bestätige zuerst die Freigabe der Kosten.", "Für welchen Monat soll ich die Kosten berechnen?"] {
            #expect(ReplySuggestion(messages: turn(answer), conversationID: 1, language: "de") == nil)
        }
        let thread = turn("Soll ich dir die Varianten als Tabelle zeigen?")
        #expect(ReplySuggestion(messages: thread, conversationID: 1, language: "de")?.text.contains("Tabelle") == true)
        #expect(ReplySuggestion(messages: thread, conversationID: 2, language: "de") == nil)
        #expect(ReplySuggestion(messages: [thread[0]], conversationID: 1, language: "de") == nil)
    }
}
