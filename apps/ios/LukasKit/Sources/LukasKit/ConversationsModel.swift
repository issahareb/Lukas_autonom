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

    @ObservationIgnored private var currentLoad = UUID()
    public func load() async {
        let request = UUID()
        currentLoad = request
        do {
            let current = try await service.conversations()
            guard request == currentLoad else { return }
            if current != rows { rows = current; looks.removeAll() }
            isLoaded = true; failed = false
        } catch is CancellationError {} catch { if currentLoad == request { failed = true } }
    }

    /// The mark goes at once. The server is told by whoever shows the conversation.
    public func saw(_ id: Int) {
        if let place = rows.firstIndex(where: { $0.id == id }), rows[place].unread == true { rows[place].unread = false }
    }

    /// The last messages of a conversation, for a short look without opening it. Looking this way does not mark it as read.
    public func peek(_ row: Conversation, _ count: Int = 4) async -> [Message]? {
        let request = currentLoad
        if let known = looks[row.id], known.date == row.lastDate, !row.isRunning { return known.messages }
        guard let detail = try? await service.conversation(row.id), currentLoad == request else { return nil }
        let last = detail.messages.filter { $0.role != .system && !$0.content.isEmpty }.suffix(count).map { message in
            var message = message
            message.content = Self.end(of: message.content)
            return message
        }
        if looks.count > 20 { looks = [:] }
        looks[row.id] = (row.lastDate, last)
        return last
    }
    @ObservationIgnored private var looks: [Int: (date: Date, messages: [Message])] = [:]

    /// Only the end of a long text, from the beginning of a paragraph on.
    static func end(of text: String, _ most: Int = 2_000) -> String {
        guard text.count > most else { return text }
        let end = text.suffix(most)
        // Inside a block of code the first half would be missing, and the rest would look like text.
        guard let start = end.range(of: "\n\n")?.upperBound, end[start...].components(separatedBy: "```").count % 2 == 1 else { return "…" + end.replacingOccurrences(of: "```", with: "") }
        return String(end[start...])
    }

    public func hide(_ id: Int) {
        currentLoad = UUID()
        rows.removeAll { $0.id == id }
        looks[id] = nil
    }

    public func delete(_ id: Int) async -> Bool {
        do { try await service.deleteConversation(id) } catch { failed = true; return false }
        hide(id)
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
