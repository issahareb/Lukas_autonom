// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What is left, what today cost and what is running now.
/// With an own API key the balance is the limit, without a subscription a day and a week, with one a month.
public struct UsageToday: Decodable, Equatable, Sendable {
    public struct Window: Decodable, Equatable, Sendable {
        public var leftPercent: Double
        public var resetsAt: Date
        public var seconds: Double
        /// How much of the time is left, 0 to 1. A bar behind this mark runs out early.
        public func timeLeft(at now: Date) -> Double { seconds > 0 ? min(1, max(0, resetsAt.timeIntervalSince(now) / seconds)) : 0 }
    }
    /// What is left of the month for demanding work.
    public struct Month: Decodable, Equatable, Sendable {
        public var leftPercent: Double
        public var resetsAt: Date
        public var seconds: Double
        /// Set when it runs out before the month is over, at the pace so far.
        public var lastsUntil: Date?
        public var window: Window { Window(leftPercent: leftPercent, resetsAt: resetsAt, seconds: seconds) }
    }
    public struct Searches: Decodable, Equatable, Sendable { public var left: Int; public var total: Int }
    public struct Plan: Decodable, Equatable, Sendable {
        public var name: String
        public var session: Window?
        public var week: Window?
        public var month: Month?
        public var searches: Searches?
        /// The month is used up. Short answers go on.
        public var saving: Bool?
    }
    public struct Credit: Decodable, Equatable, Identifiable, Sendable {
        public enum Basis: String, Decodable, Sendable { case provider, entered }
        public var id: String
        public var name: String
        /// nil: the provider does not tell it and nobody has entered it yet.
        public var leftUsd: Double?
        public var leftPercent: Double?
        public var totalUsd: Double?
        public var basis: Basis?
        public var asOf: Date?
    }
    public struct Spent: Decodable, Equatable, Sendable {
        public var usd: Double
        public var tokens: Int
        public var cachedPercent: Double?
        public var unpriced: Int
        public struct Breakdown: Decodable, Equatable, Sendable {
            public var tokenUsd: Double
            public var searchUsd: Double
            public var searches: Int
            public var otherUsd: Double
        }
        public var breakdown: Breakdown?
    }
    public struct Job: Decodable, Equatable, Identifiable, Sendable {
        public var id: String
        public var source: String
        public var startedAt: Date
        public var model: String?
        public var outputTokens: Int
        public var usd: Double
    }
    /// The clock of the server. A phone that is a minute off must not show a wrong duration.
    public var now: Date
    public var plan: Plan?
    public var credits: [Credit]
    public var today: Spent
    public var running: [Job]

    /// "12,50" and "12.50" mean the same. Everything unclear is nothing.
    public static func amount(_ text: String) -> Double? {
        let clean = text.trimmingCharacters(in: .whitespaces)
        guard clean.wholeMatch(of: /[0-9]{1,6}([.,][0-9]{1,2})?/) != nil else { return nil }
        return Double(clean.replacing(",", with: "."))
    }
    /// 0:54 or 1:02:05
    public static func clock(_ seconds: Double) -> String {
        let s = Int(max(0, seconds)), two = { (n: Int) in n < 10 ? "0\(n)" : "\(n)" }
        return s >= 3600 ? "\(s / 3600):\(two(s / 60 % 60)):\(two(s % 60))" : "\(s / 60):\(two(s % 60))"
    }
    /// 57min, 1h 57min or 2d 7h
    public static func rest(_ seconds: Double) -> String {
        let minutes = Int(max(0, seconds)) / 60, hours = minutes / 60
        return hours >= 24 ? "\(hours / 24)d \(hours % 24)h" : hours > 0 ? "\(hours)h \(minutes % 60)min" : "\(minutes)min"
    }
}
