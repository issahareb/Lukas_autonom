// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

private func step(_ tool: String, _ result: String, input: String = "{}", ok: Bool = true) throws -> WorkStep {
    let raw: [String: Any] = ["tool": tool, "input": input, "ok": ok, "result": result, "ms": 1]
    return try LukasCoding.decoder.decode(WorkStep.self, from: JSONSerialization.data(withJSONObject: raw))
}

@Suite struct BrowserReading {
    private let card = #"{"surface":"lukas-browser","id":"a","conversationId":7,"sitzung":"shop","grund":"Melde dich an.","art":"anmeldung","seite":"https://www.shop.example/login"}"#

    @Test func onlyTheRightToolInThisConversationHandsOver() throws {
        let handover = try #require(Handover(step: step("browser_uebergabe", card), conversation: 7))
        #expect(handover.session == "shop" && handover.reason == "Melde dich an." && handover.kind == .anmeldung && handover.page == "https://www.shop.example/login")
        #expect(try Handover(step: step("browser_uebergabe", card), conversation: 8) == nil)
        #expect(try Handover(step: step("browser_uebergabe", card), conversation: nil) == nil)
        #expect(try Handover(step: step("web_search", card), conversation: 7) == nil)
        #expect(try Handover(step: step("browser_uebergabe", card, ok: false), conversation: 7) == nil)
        #expect(try Handover(step: step("browser_uebergabe", "no JSON"), conversation: 7) == nil)
        let odd = card.replacingOccurrences(of: "https://www.shop.example/login", with: "javascript:alert(1)").replacingOccurrences(of: "anmeldung", with: "neu")
        let careful = try #require(Handover(step: step("browser_uebergabe", odd), conversation: 7))
        #expect(careful.page == nil && careful.kind == .angaben)
    }

    @Test func theSessionStandsInACutOffInput() throws {
        #expect(try step("browser_do", "", input: #"{"sitzung":"mein \"shop\"","schritte":[{"art":"kli"#).browserSession == "mein \"shop\"")
        #expect(try step("browser_do", "", input: #"{"schritte":[]}"#).browserSession == nil)
        #expect(try step("web_search", "", input: #"{"sitzung":"shop"}"#).browserSession == nil)
    }

    @Test func anAddressBecomesAName() {
        #expect(BrowserView.site(of: "https://www.instagram.com/accounts/login") == "instagram.com")
        #expect(BrowserView.site(of: "about:blank").isEmpty && BrowserView.site(of: "").isEmpty)
    }

    @Test func scrollingIsCollectedAndNothingElse() {
        var queue: [BrowserInput] = []
        for input in [BrowserInput.scroll(x: 0.1, y: 0.1, dx: 0, dy: 10), .scroll(x: 0.2, y: 0.2, dx: 0, dy: 15), .text("a"), .text("b"), .scroll(x: 0, y: 0, dx: 0, dy: 1)] {
            queue = BrowserInput.add(input, to: queue)
        }
        #expect(queue == [.scroll(x: 0.2, y: 0.2, dx: 0, dy: 25), .text("a"), .text("b"), .scroll(x: 0, y: 0, dx: 0, dy: 1)])
        #expect(BrowserInput.tap(x: 1.4, y: -1).body["x"] as? Double == 1)
    }

    @Test func aQuestionIsReadWithBothKindsOfAnswers() throws {
        let text = #"{"surface":"lukas-rueckfrage","id":"q","conversationId":7,"fragen":[{"frage":"Farbe?","optionen":["Blau",{"text":"Rot","erklaerung":"warm"}],"empfohlen":2,"mehrfach":true},{"frage":"Name?"}]}"#
        let question = try #require(Clarification(step: step("frage_betreiber", text), conversation: 7))
        #expect(question.questions[0] == .init(text: "Farbe?", options: [.init(text: "Blau"), .init(text: "Rot", note: "warm")], recommended: 2, allowsMany: true))
        #expect(question.questions[1] == .init(text: "Name?", options: [], recommended: nil, allowsMany: false))
        #expect(try Clarification(step: step("frage_betreiber", text), conversation: 1) == nil)
        #expect(try Clarification(step: step("browse_page", text), conversation: 7) == nil)
        #expect(try Clarification(step: step("frage_betreiber", text.replacingOccurrences(of: "Name?", with: String(repeating: "x", count: 501))), conversation: 7) == nil)
        #expect(Clarification.reply(["Blau", "Issa"], language: "en") == "Answer to your follow-up question\n1. Blau\n2. Issa")
        for language in ["de", "en"] { #expect(Clarification.answers(in: Clarification.reply(["Blau", "Zeile\nzwei"], language: language)) == ["Blau", "Zeile\nzwei"]) }
        #expect(Clarification.answers(in: "1. Blau") == nil)
    }
}
