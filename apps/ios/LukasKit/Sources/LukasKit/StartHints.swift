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

/// One Home row. Counts are live values. A missing value is never a zero badge.
public enum HomeTile: Hashable, Sendable {
    case jobs(Int), decisions(Int), mail(Int), weather, inbox(Int), next, firstOrder

    public static func row(jobs: Int?, decisions: Int?, mail: Int?, weather: Bool,
                           inbox: Int, hasContext: Bool, firstOrder: Bool) -> [HomeTile] {
        var tiles = [HomeTile]()
        if let jobs, jobs > 0 { tiles.append(.jobs(jobs)) }
        if let decisions, decisions > 0 { tiles.append(.decisions(decisions)) }
        if let mail, mail > 0 { tiles.append(.mail(mail)) }
        if weather { tiles.append(.weather) }
        // The local inbox includes approvals. Never display them in two totals.
        if inbox > 0, decisions == 0 { tiles.append(.inbox(inbox)) }
        if hasContext { tiles.append(.next) }
        if tiles.isEmpty && firstOrder { tiles.append(.firstOrder) }
        return Array(tiles.prefix(2))
    }
}

/// Ideas that fit everybody. Every day begins with other ones, and none comes twice.
public enum StartIdeas {
    public static func offersPremiumIdeas(plan: String, signedIn: Bool, guest: Bool, invited: Bool,
                                          aiAllowed: Bool?, until: Date?, now: Date = .now) -> Bool {
        signedIn && !guest && !invited && aiAllowed != false &&
            ["pro", "max"].contains(plan.lowercased()) && (until.map { $0 > now } ?? true)
    }

    public static func pick<Idea>(_ count: Int, of ideas: [Idea], on date: Date = .now, calendar: Calendar = .current) -> [Idea] {
        guard !ideas.isEmpty else { return [] }
        let day = calendar.ordinality(of: .day, in: .era, for: date) ?? 0
        return (0..<min(count, ideas.count)).map { ideas[(day * count + $0) % ideas.count] }
    }
}
