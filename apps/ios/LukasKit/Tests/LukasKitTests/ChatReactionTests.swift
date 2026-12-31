// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
@testable import LukasKit
import Testing

struct ChatReactionTests {
    @Test func reactsOnlyToTheCurrentTurn() {
        #expect(ChatTurn(question: "Lukas, gut gemacht! 👏").reaction == .delighted)
        #expect(ChatTurn(question: "SEHR GUT!!!").reaction == .delighted)
        #expect(ChatTurn(question: "Danke, Lukas 😊").reaction == .happy)
        #expect(ChatTurn(question: "Bist du dumm?").reaction == .sad)
        #expect(ChatTurn(question: "KÜMMER DICH BITTE DARUM!!").reaction == .surprised)
        #expect(ChatTurn(question: "Das funktioniert nicht.").reaction == .curious)
        #expect(ChatTurn(question: "You're useless!").reaction == .sad)
        #expect(ChatTurn(question: "Well done!").reaction == .delighted)
        #expect(ChatTurn(question: "🥺").reaction == .sad)
        #expect(ChatTurn(question: "Wie spät ist es?").reaction == nil)
    }

    @Test func distinguishesShortDirectRemarksFromAnOrder() {
        #expect(ChatTurn(question: "Hey Lukas, das hast du richtig gut gemacht!").reaction == .delighted)
        #expect(ChatTurn(question: "Das hast du falsch gemacht.").reaction == .curious)
        #expect(ChatTurn(question: "WARUM HAST DU DAS GEMACHT?").reaction == .surprised)
        #expect(ChatTurn(question: "Danke, das hat geklappt 👍").reaction == .happy)
        #expect(ChatTurn(question: "Bist du eigentlich dumm?").reaction == .sad)
        #expect(ChatTurn(question: "Danke, aber das ist immer noch falsch").reaction == nil)
    }

    @Test func doesNotRespondToQuotedSpeechOrKeywords() {
        for question in ["„Du Idiot!“", "Er sagte: Du bist dumm.", "Das war nicht gut gemacht.",
                         "Übersetze: well done!", "Was bedeutet API?", "HTTP 404", "HTTP SERVER ERROR!!", "'Du Idiot!'", "‘well done’", "ÜBERSETZE: DU IDIOT!!", "DANKE\nFÜR NICHTS!!",
                         "https://example.org/danke", "Du bist nicht dumm", "Danke für nichts!",
                         "Wie berechne ich 4!!?", String(repeating: "A", count: 800) + "!!"] {
            #expect(ChatTurn(question: question).reaction == nil)
        }
    }
}
