// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What there is to go on: stopped work, open pull requests, calls, connections, goals. The server only names it,
/// the app writes the sentences. No model is asked for this.
public struct StartHint: Decodable, Equatable, Sendable {
    public var kind: String
    public var subject: String
    /// The newest of several, or what it is about.
    public var detail: String?
    public var count: Int?
    public var conversationId: Int?
    public var purpose: String?
}

public struct StartHints: Decodable, Equatable, Sendable {
    public var suggestions: [StartHint]
    /// GitHub has not answered yet. It is worth asking once more in a moment.
    public var pending: Bool
    public static let none = StartHints(suggestions: [], pending: false)
}

/// Ideas that fit everybody. Every day begins with other ones, and none comes twice.
public enum StartIdeas {
    public static func pick<Idea>(_ count: Int, of ideas: [Idea], on date: Date = .now, calendar: Calendar = .current) -> [Idea] {
        guard !ideas.isEmpty else { return [] }
        let day = calendar.ordinality(of: .day, in: .era, for: date) ?? 0
        return (0..<min(count, ideas.count)).map { ideas[(day * count + $0) % ideas.count] }
    }
}
