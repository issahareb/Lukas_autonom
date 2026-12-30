// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// Every conversation: where Lukas works right now, and where an answer waits for somebody to read it.
@MainActor @Observable
public final class ConversationsModel {
    public enum Period: Hashable, Sendable { case today, yesterday, week, month, older }
    public struct Group: Identifiable, Sendable {
        public let period: Period
        public let rows: [Conversation]
        public var id: Period { period }
    }

    public private(set) var rows: [Conversation] = []
    public private(set) var isLoaded = false
    public private(set) var failed = false
    public let service: any LukasService
    public init(service: any LukasService) { self.service = service }

    public var isWorking: Bool { rows.contains(where: \.isRunning) }
    public var news: Int { rows.count(where: \.isUnread) }

    public func load() async {
        do {
            let current = try await service.conversations()
            if current != rows { rows = current }
            isLoaded = true; failed = false
        } catch is CancellationError {} catch { failed = true }
    }

    /// The mark goes at once. The server is told by whoever shows the conversation.
    public func saw(_ id: Int) {
        if let place = rows.firstIndex(where: { $0.id == id }), rows[place].unread == true { rows[place].unread = false }
    }

    public func delete(_ id: Int) async -> Bool {
        do { try await service.deleteConversation(id) } catch { failed = true; return false }
        rows.removeAll { $0.id == id }
        return true
    }

    /// The found ones by age, newest first. A search looks at the titles.
    public func groups(search: String = "", now: Date = .now, calendar: Calendar = .current) -> [Group] {
        let text = search.trimmingCharacters(in: .whitespaces)
        let found = text.isEmpty ? rows : rows.filter { $0.title.localizedCaseInsensitiveContains(text) }
        let sorted = found.sorted { ($0.lastDate, $0.id) > ($1.lastDate, $1.id) }
        var groups: [Group] = []
        for period in [Period.today, .yesterday, .week, .month, .older] {
            let rows = sorted.filter { Self.period(of: $0.lastDate, now: now, calendar: calendar) == period }
            if !rows.isEmpty { groups.append(Group(period: period, rows: rows)) }
        }
        return groups
    }

    static func period(of date: Date, now: Date, calendar: Calendar) -> Period {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
        return days <= 0 ? .today : days == 1 ? .yesterday : days < 7 ? .week : days < 30 ? .month : .older
    }
}
