// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor @Suite struct ConversationMarks {
    @Test func anAnswerIsNewUntilSomebodyLooks() async {
        let service = DemoLukas(language: "en", pace: 0), list = ConversationsModel(service: service)
        await list.load()
        #expect(list.isLoaded && list.news == 1 && !list.isWorking)
        guard let new = list.rows.first(where: \.isUnread) else { return }

        // Loading alone is not looking.
        let chat = ChatModel(service: service, conversationId: new.id, language: "en")
        chat.onSeen = { list.saw($0) }
        await chat.load()
        await list.load()
        #expect(list.news == 1)
        chat.isInView = true
        #expect(list.news == 0, "the mark goes at once")
        for _ in 0..<200 { await list.load(); if list.news == 0 { break }; try? await Task.sleep(for: .milliseconds(5)) }
        #expect(list.news == 0, "and the server knows")
    }

    @Test func aFinishedAnswerInAClosedChatIsMarked() async {
        let service = DemoLukas(language: "en", pace: 0), list = ConversationsModel(service: service)
        await list.load()
        let before = list.news
        let chat = ChatModel(service: service, language: "en")
        chat.draft = "How much revenue did we have in November?"
        chat.send()
        for _ in 0..<2000 where chat.isBusy { try? await Task.sleep(for: .milliseconds(5)) }
        await list.load()
        #expect(list.news == before + 1)
        #expect(list.rows.first?.id == chat.conversationId, "the newest message comes first")
    }

    @Test func aShortLookShowsTheEndAndMarksNothing() async {
        let service = DemoLukas(language: "en", pace: 0), list = ConversationsModel(service: service)
        await list.load()
        guard let new = list.rows.first(where: \.isUnread) else { Issue.record("the demo has a new answer"); return }
        let last = await list.peek(new, 2), whole = try? await service.conversation(new.id)
        #expect(last?.isEmpty == false && last?.last?.id == whole?.messages.last?.id && (last?.count ?? 9) <= 2)
        await list.load()
        #expect(list.news == 1, "a look is not reading")
        var gone = new
        gone.id = -1
        #expect(await list.peek(gone) == nil)
        // The end of a long text begins with a paragraph, and never in the middle of code.
        let long = String(repeating: "word ", count: 500)
        #expect(ConversationsModel.end(of: "short") == "short")
        #expect(ConversationsModel.end(of: long + "\n\nThe end.") == "The end.")
        #expect(ConversationsModel.end(of: "```\n" + long + "\n\nlet a = 1\n```").hasPrefix("…"))
    }

    @Test func groupsByAge() async {
        let now = Date(timeIntervalSince1970: 1_798_632_000)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Berlin")!
        func at(_ days: Int) -> Date { calendar.date(byAdding: .day, value: -days, to: now)! }
        let expected: [(Int, ConversationsModel.Period)] = [(0, .today), (1, .yesterday), (2, .week), (6, .week), (7, .month), (29, .month), (30, .older), (400, .older), (-1, .today)]
        for (days, period) in expected { #expect(ConversationsModel.period(of: at(days), now: now, calendar: calendar) == period, "\(days)") }

        let list = ConversationsModel(service: DemoLukas(language: "en", pace: 0))
        await list.load()
        #expect(list.groups().flatMap(\.rows).count == list.rows.count)
        #expect(list.groups(search: "  REVENUE ").flatMap(\.rows).count == 1)
        #expect(list.groups(search: "nothing like it").isEmpty)
        guard let first = list.rows.first else { return }
        #expect(await list.delete(first.id))
        #expect(!list.rows.contains { $0.id == first.id })
    }

    @Test func anOlderServerSaysLess() throws {
        let row = try ServerLine.decoded(Conversation.self, Data(#"{"id":4,"title":"Old","createdAt":"2026-12-01T10:00:00.000Z"}"#.utf8))
        #expect(!row.isRunning && !row.isUnread && row.lastDate == row.createdAt)
        let working = try ServerLine.decoded(Conversation.self, Data(#"{"id":4,"title":"New","createdAt":"2026-12-01T10:00:00.000Z","updatedAt":"2026-12-02T10:00:00.000Z","running":true,"unread":true}"#.utf8))
        #expect(working.isRunning && !working.isUnread && working.lastDate > working.createdAt)
    }
}
