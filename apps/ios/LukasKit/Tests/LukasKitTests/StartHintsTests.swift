// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct StartHintsTests {
    @Test func homeUsesTheLocalInboxAndReplacesItWhenAWidgetBecomesAvailable() {
        func row(pending: Int = 0, mail: Int? = nil, weather: Bool = false,
                 inbox: Int = 3, context: Bool = true) -> [HomeTile] {
            HomeTile.row(jobs: 8, decisions: pending, mail: mail, weather: weather,
                         inbox: inbox, hasContext: context, firstOrder: false)
        }
        #expect(row() == [.jobs(8), .inbox(3)])
        #expect(row(weather: true) == [.jobs(8), .weather])
        #expect(row(mail: 2, weather: true) == [.jobs(8), .mail(2)])
        #expect(row(pending: 1, mail: 2, weather: true) == [.jobs(8), .decisions(1)])
        #expect(row(mail: 0, inbox: 0) == [.jobs(8), .next])
        #expect(row(inbox: 0, context: false) == [.jobs(8)])
    }

    @Test func homeNeverCountsApprovalsTwiceOrInventsWork() {
        func row(_ pending: Int?, mail: Int? = nil, weather: Bool = false,
                 inbox: Int = 0, context: Bool = false, first: Bool = false) -> [HomeTile] {
            HomeTile.row(jobs: 0, decisions: pending, mail: mail, weather: weather,
                         inbox: inbox, hasContext: context, firstOrder: first)
        }
        #expect(row(2, inbox: 2) == [.decisions(2)])
        #expect(row(2, inbox: 3, context: true) == [.decisions(2), .next])
        #expect(row(nil, inbox: 3).isEmpty)
        #expect(row(0, mail: 0).isEmpty)
        #expect(row(0, mail: 4, weather: true) == [.mail(4), .weather])
        #expect(row(0, weather: true, context: true) == [.weather, .next])
        #expect(row(0, context: true, first: true) == [.next])
        #expect(row(0, first: true) == [.firstOrder])
        #expect(row(0, inbox: 1, first: true) == [.inbox(1)])
        #expect(HomeTile.row(jobs: nil, decisions: nil, mail: nil, weather: false, inbox: 0,
                             hasContext: false, firstOrder: false).isEmpty)
    }

    @Test func premiumIdeasFollowTheActiveAccountAndExpireOnTime() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        func eligible(_ plan: String, signedIn: Bool = true, guest: Bool = false,
                      invited: Bool = false, allowed: Bool? = true, until: Date? = nil) -> Bool {
            StartIdeas.offersPremiumIdeas(plan: plan, signedIn: signedIn, guest: guest, invited: invited,
                                          aiAllowed: allowed, until: until, now: now)
        }
        #expect(eligible("pro", until: now.addingTimeInterval(1)))
        #expect(eligible("Max"))
        #expect(!eligible("free"))
        #expect(!eligible("pro", signedIn: false))
        #expect(!eligible("max", guest: true))
        #expect(!eligible("max", invited: true))
        #expect(!eligible("pro", allowed: false))
        #expect(!eligible("max", until: now))
        #expect(!eligible("max", until: now.addingTimeInterval(-1)))
    }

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
