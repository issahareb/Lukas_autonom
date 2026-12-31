// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Test func spokenSessionLimits() {
    #expect(SpokenTurn.permitsBackground(consent: true, appLock: false, camera: false, elapsed: .seconds(299)))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: false, camera: false, elapsed: .seconds(300)))
    #expect(!SpokenTurn.permitsBackground(consent: false, appLock: false, camera: false, elapsed: .zero))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: true, camera: false, elapsed: .zero))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: false, camera: true, elapsed: .zero))
    #expect(SpokenTurn.isStop("  Stopp! "))
    #expect(SpokenTurn.isStop("End conversation."))
    #expect(!SpokenTurn.isStop("Wo ist die nächste Stoppuhr?"))
}

@Test func spokenAnswersBelongToOneTurn() {
    let q = Message(id: 5, conversationId: 7, role: .user, content: "Preis?", createdAt: .now)
    var a = Message(id: 6, conversationId: 7, role: .assistant, content: "Drei Euro.", createdAt: .now)
    #expect(SpokenTurn.answer([q,a], after: 4, question: "Preis?") == a.content)
    #expect(SpokenTurn.answer([q,a], after: 5, question: "Preis?") == nil)
    #expect(SpokenTurn.answer([q,a], after: 4, question: "Ort?") == nil)
    #expect(SpokenTurn.answer([q,q,a], after: 4, question: "Preis?") == nil)
    a.conversationId = 8
    #expect(SpokenTurn.answer([q,a], after: 4, question: "Preis?") == nil)
}
@Test func optInExtendedVoiceStillRespectsPrivacy() {
    #expect(SpokenTurn.permitsBackground(consent: true, appLock: false, camera: false, elapsed: .seconds(901), limit: nil))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: false, camera: false, elapsed: .seconds(900), limit: .seconds(900)))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: true, camera: false, elapsed: .seconds(301), limit: nil))
    #expect(!SpokenTurn.permitsBackground(consent: true, appLock: false, camera: true, elapsed: .zero, limit: nil))
    #expect(!SpokenTurn.permitsBackground(consent: false, appLock: false, camera: false, elapsed: .zero, limit: nil))
}
