// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct ReplySuggestionTests {
    private let text = "Gleiche die Hostingrechnung und den Bahnbeleg mit der Januarabrechnung ab."
    private func answer(_ id: Int = 6, chat: Int = 1) -> Message {
        Message(id: id, conversationId: chat, role: .assistant,
                content: "Die Hostingrechnung und der Bahnbeleg fehlen.", createdAt: Date())
    }

    @Test func previewIsSeparateFromAnswer() throws {
        var turn = ChatTurn(question: "Welche Belege fehlen?")
        turn.apply(.saved(messageId: 5))
        turn.apply(.answer(answer().content))
        let event = #"data: {"replyPreview":{"conversationID":1,"messageID":6,"text":"\#(text)"}}"#
        for part in ChatEvent.parse(line: event) { turn.apply(part) }
        turn.apply(.done)
        let preview = try #require(turn.replyPreview)
        #expect(turn.reply == answer().content)
        #expect(preview.text == text)
        #expect(preview.matches(answer()))
        #expect(!preview.matches(answer(7)))
        #expect(!preview.matches(answer(chat: 2)))
        #expect(!preview.matches(nil))
    }

    @Test func noPreviewForInterruptedOrLegacyTurn() {
        var turn = ChatTurn(question: "Welche Belege fehlen?")
        turn.apply(.saved(messageId: 5))
        turn.apply(.answer(answer().content))
        #expect(turn.replyPreview == nil)
        let proposal = ReplySuggestion(conversationID: 1, messageID: 6, text: text)
        turn.apply(.replyPreview(proposal))
        turn.apply(.restart(checking: true))
        #expect(turn.replyPreview == nil)
        turn.apply(.answer(answer().content))
        turn.apply(.replyPreview(proposal))
        turn.apply(.failure("offline"))
        #expect(turn.replyPreview == nil)
        #expect(ChatEvent.parse(line: #"data: {"replyPreview":{"conversationID":1,"messageID":6,"text":"/run command"}}"#).isEmpty)
    }

    @Test func spaceOnlyForCurrentEmptyField() {
        let preview = ReplySuggestion(conversationID: 1, messageID: 6, text: text)
        #expect(preview.replacingSpace(" ", draft: "", current: preview) == text)
        for edit in ["", "  ", "\n", "Hi", " my text", "Hi "] {
            #expect(preview.replacingSpace(edit, draft: "", current: preview) == edit)
        }
        #expect(preview.replacingSpace(" ", draft: "x", current: preview) == " ")
        #expect(preview.replacingSpace(" ", draft: "", current: nil) == " ")
        let other = ReplySuggestion(conversationID: 2, messageID: 6, text: text)
        #expect(preview.replacingSpace(" ", draft: "", current: other) == " ")
        let changed = ReplySuggestion(conversationID: 1, messageID: 7, text: text)
        #expect(preview.replacingSpace(" ", draft: "", current: changed) == " ")
    }
}
