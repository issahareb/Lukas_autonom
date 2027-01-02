// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct ModelHistoryTests {
    @Test func fallbackAndReplayPreserveChronology() {
        var turn = ChatTurn(question: "Test")
        let start = #"data: {"modelUse":{"index":1,"modell":"google:demo","eigenerServer":false,"purpose":"chat","status":"running"}}"#
        let failed = start.replacingOccurrences(of: "running", with: "failed")
        let next = #"data: {"modelUse":{"index":2,"modell":"openai:demo","eigenerServer":false,"purpose":"chat","reason":"fallback","tools":["computer_run"],"status":"returned"}}"#
        for line in [start, next, failed, start, #"data: {"neustart":true}"#] {
            for event in ChatEvent.parse(line: line) { turn.apply(event) }
        }
        #expect(turn.modelUses.map(\.status) == ["failed", "returned"])
        #expect(turn.modelUses.last?.tools == ["computer_run"])
        #expect(turn.modelUses.last?.reason == "fallback")
        #expect(turn.reply.isEmpty)
        #expect(turn.entries.isEmpty)
    }

    @Test func savedMessagesSupportEitherServerVersion() throws {
        let old = Data(#"{"modell":"local:demo","auto":true}"#.utf8)
        let updated = Data(#"{"modell":"local:demo","auto":true,"uses":[{"index":1,"modell":"local:demo","eigenerServer":true,"purpose":"helper","status":"returned"}]}"#.utf8)
        let legacy = try JSONDecoder().decode(Message.Model.self, from: old)
        let current = try JSONDecoder().decode(Message.Model.self, from: updated)
        #expect(legacy.uses == nil)
        #expect(current.uses?.first?.purpose == "helper")
        #expect(current.uses?.first?.eigenerServer == true)
    }
}
