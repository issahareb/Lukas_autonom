// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import XCTest
@testable import LukasKit

/// In-memory fixtures only. No account, OAuth, network or provider setup.
final class ChatPlanTurnTests: XCTestCase {
    @MainActor private func settle(_ chat: ChatModel) async throws {
        for _ in 0..<500 {
            if !chat.isBusy { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("The chat did not settle")
    }

    @MainActor func testSwitchPreservesTheCurrentConversationAndCapturesAtSend() async throws {
        let demo = DemoLukas(language: "de", pace: 0)
        let chat = ChatModel(service: demo, language: "de")
        chat.writing.flows = false
        chat.draft = "Eins"
        chat.send()
        try await settle(chat)
        let id = try XCTUnwrap(chat.conversationId)
        let original = chat.messages
        XCTAssertEqual(original.first?.content, "Eins")
        var observed: [Int] = []
        chat.selectPlanTurn = { message in
            ChatPlanTurn(run: { conversation, emit in
                observed.append(conversation)
                // Both payment routes share the same simulated storage.
                for try await event in demo.send(message, to: conversation) { emit(event) }
            }, stop: {})
        }
        chat.draft = "Zwei"
        chat.send()
        XCTAssertTrue(chat.isPlanTurn)
        chat.selectPlanTurn = nil
        chat.resume()
        XCTAssertTrue(chat.isPlanTurn)
        try await settle(chat)
        XCTAssertEqual(observed, [id])
        XCTAssertEqual(Array(chat.messages.prefix(original.count)), original)
        chat.draft = "Drei"
        chat.send()
        XCTAssertFalse(chat.isPlanTurn)
        try await settle(chat)
        XCTAssertEqual(chat.conversationId, id)
        XCTAssertEqual(chat.messages.filter { $0.role == .user }.map(\.content), ["Eins", "Zwei", "Drei"])
    }

    @MainActor func testPlanFailureDoesNotSendThroughLukasOrConsumeTheDraft() async throws {
        let demo = DemoLukas(language: "en", pace: 0)
        let conversation = try await demo.createConversation(title: "Keep me")
        let chat = ChatModel(service: demo, conversationId: conversation.id, language: "en")
        chat.selectPlanTurn = { _ in
            ChatPlanTurn(run: { _, emit in emit(.failure("Reconnect")) }, stop: {})
        }
        chat.draft = "One message"
        chat.send()
        try await settle(chat)
        let detail = try await demo.conversation(conversation.id)
        XCTAssertTrue(detail.messages.isEmpty)
        XCTAssertEqual(chat.draft, "One message")
        XCTAssertEqual(chat.problem, .failed("Reconnect"))
    }

    @MainActor func testStopCancelsDeviceTurnAndDoesNotJoinOrQueue() async throws {
        let device = DeviceConversation(history: [], title: "Lukas")
        let chat = ChatModel(service: device, conversationId: 1, language: "en")
        var starts = 0, stops = 0
        chat.selectPlanTurn = { message in
            ChatPlanTurn(run: { _, emit in
                let saved = await device.append(user: true, text: message.text)
                emit(.saved(messageId: saved))
                starts += 1
                try await Task.sleep(for: .seconds(60))
                XCTFail("The cancelled turn should never finish")
            }, stop: { stops += 1 })
        }
        chat.draft = "Start"
        chat.send()
        for _ in 0..<100 where starts == 0 { try await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(starts, 1)
        chat.draft = "Separate request"
        XCTAssertFalse(chat.canWait)
        chat.wait()
        chat.resume()
        chat.stop()
        chat.stop()
        try await settle(chat)
        XCTAssertEqual(stops, 1)
        XCTAssertEqual(chat.draft, "Separate request")
        XCTAssertEqual(chat.messages.map(\.content), ["Start"])
        XCTAssertTrue(chat.waiting.isEmpty)
    }
}
