// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct StartHintsTests {
    @Test func theServersHintsAreUnderstood() throws {
        let text = #"{"suggestions":[{"kind":"pulls","subject":"me/shop","detail":"New till","count":2},{"kind":"resume","subject":"Compare","conversationId":7}],"pending":true}"#
        let found = try JSONDecoder().decode(StartHints.self, from: Data(text.utf8))
        #expect(found.pending && found.suggestions.map(\.kind) == ["pulls", "resume"])
        #expect(found.suggestions[0].detail == "New till" && found.suggestions[1].conversationId == 7)
    }

    @Test func everyDayBeginsWithOtherIdeas() throws {
        let day = try #require(ISO8601DateFormatter().date(from: "2026-12-31T12:00:00Z")), ideas = Array(0..<7)
        let today = StartIdeas.pick(3, of: ideas, on: day), tomorrow = StartIdeas.pick(3, of: ideas, on: day.addingTimeInterval(86_400))
        #expect(Set(today).count == 3 && today != tomorrow && today == StartIdeas.pick(3, of: ideas, on: day.addingTimeInterval(60)))
        #expect(StartIdeas.pick(9, of: ideas).count == 7 && StartIdeas.pick(3, of: [Int]()).isEmpty)
    }
}
