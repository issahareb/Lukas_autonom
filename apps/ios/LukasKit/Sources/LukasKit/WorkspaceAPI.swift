// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Shares only requests that overlap on one authenticated client. No result cache.
/// A cancelled waiter cannot cancel a different view's request.
actor ConcurrentRead<Value: Sendable> {
    private var running: (id: UUID, task: Task<Value, Error>)?
    private var revision = UUID()

    func invalidate() {
        revision = UUID()
        running = nil
    }

    func read(_ fetch: @escaping @Sendable () async throws -> Value) async throws -> Value {
        try Task.checkCancellation()
        let started = revision
        if running == nil {
            running = (UUID(), Task { try await fetch() })
        }
        guard let request = running else { throw CancellationError() }
        defer {
            if running?.id == request.id { running = nil }
        }
        let value = try await request.task.value
        try Task.checkCancellation()
        guard started == revision else { throw CancellationError() }
        return value
    }
}

public struct WorkspaceAPI: Sendable {
    private let overview = ConcurrentRead<DeskStart>()
    init(line: ServerLine) { self.line = line }
    let line: ServerLine
    static let path = "/cloud/workspace"
    public func read() async throws -> DeskState { try await line.get(Self.path) }
    public func start() async throws -> DeskStart {
        try await overview.read { [line] in try await line.get(Self.path + "/start") }
    }

    private func post(_ suffix: String, _ fields: [String: Any]) async throws -> Data {
        await overview.invalidate()
        do {
            let data = try await line.call("POST", Self.path + suffix, body: fields)
            await overview.invalidate()
            return data
        } catch {
            await overview.invalidate()
            throw error
        }
    }
    public func photo(_ id: UUID) async throws -> Data {
        try await line.call("GET", Self.path + "/photo/" + id.uuidString, limit: 3_000_000)
    }
    public enum Group: String, Sendable { case project, market, library, options }
    public func update(_ group: Group, payload: Data) async throws {
        guard let fields = try JSONSerialization.jsonObject(with: payload) as? [String: Any] else { throw LukasError.notLukas }
        _ = try await post("/" + group.rawValue, fields)
    }
    public func record(_ trial: String, _ event: String) async throws -> Bool {
        struct Reply: Decodable { let logged: Bool }
        let data = try await post("/event", ["trial":trial,"event":event])
        return try ServerLine.decoded(Reply.self, data).logged
    }
    public func priceQuote(_ cents: Int) async throws -> SkillPriceQuote {
        try await line.get(Self.path + "/quote/" + String(cents))
    }
    public func receipt(_ signed: String) async throws {
        _ = try await post("/market", ["action":"receipt","signed":signed])
    }
}
public struct SkillPriceQuote: Decodable, Sendable {
    public let target: Int, regularFrom: String?, live: Bool, webConfigured: Bool, webEnabled: Bool
    public let current: Tier, regular: Tier
    public struct Tier: Decodable, Sendable {
        public let bps: Int, web: Web, apple: Apple
    }
    public struct Web: Decodable, Sendable {
        public let gross: Int, creator: Int, processor: Int, platform: Int
    }
    public struct Apple: Decodable, Sendable {
        public let gross: Int, creator: Int, platform: Int, appleBps: Int, vatBps: Int
    }
}
public struct DeskTrial: Decodable, Sendable {
    public let trial: String, arm: String, success: Bool, hinted: Bool
}
public struct DeskOptions: Decodable, Sendable {
    public let focus: String, nickname: String, topics: String
    public let research: Bool, upkeep: Bool, background: Bool
}
public struct DeskStart: Decodable, Sendable {
    public let trial: DeskTrial?, settings: DeskOptions, answers: Int, verified: Int, waiting: Int
}
public struct DeskState: Decodable, Sendable {
    public let settings: DeskOptions, days: [Date], mode: String, trial: DeskTrial?, metrics: [Metric]
    public let salesOpen: Bool?, marketStart: String?, regularFrom: String?, webEarnings: [WebEarning]?
    public struct WebEarning: Decodable, Sendable { public let sales: Int, gross: String, commission: String }
    public let projects: [Project], links: [Link], feed: [Story], archive: [Fact], offers: [Offer], flows: [Flow], proceeds: [Earning]
    public struct Metric: Decodable, Sendable {
        public let trial: String, arm: String, assigned: Int, views: Int, checkouts: Int, eligible7: Int, day7: Int
        public let eligible30: Int, buyers: Int, nonrenewing: Int, meanUSD: Double?
    }
    public struct Project: Decodable, Sendable, Identifiable {
        public let id: UUID, title: String, notes: String, owner: Bool, target: Int, version: Int
        public let invite: UUID?, members: [UUID], tasks: [Entry]
        public struct Entry: Decodable, Sendable, Identifiable { public let id: UUID, text: String, done: Bool }
    }
    public struct Link: Decodable, Sendable, Identifiable { public let id: UUID, title: String, expires: Date }
    public struct Story: Decodable, Sendable, Identifiable {
        public let id: UUID, title: String, topic: String, summary: String, posted: Date
    }
    public struct Fact: Decodable, Sendable, Identifiable { public let id: UUID, text: String }
    public struct Earning: Decodable, Sendable { public let currency: String, minor: String }
    public struct Offer: Decodable, Sendable, Identifiable {
        public let id: UUID, edition: UUID, title: String, summary: String, state: String
        public let paid: Bool, mine: Bool, hidden: Bool, withdrawn: Bool, entitled: Bool
        public let targetEUR: Int?
        public let product: String?, steps: [String]?, author: String?, profile: UUID?, reports: Int
        public let installed: UUID?, installed_version: UUID?, sync: Bool?, photos: [UUID]
    }
    public struct Flow: Decodable, Sendable, Identifiable {
        public let id: UUID, title: String, graph: [Node], version: Int, published: String, mine: Bool
        public let author: String?, profile: UUID?, reports: Int
    }
    public struct Node: Codable, Sendable, Equatable {
        public var kind: String, text: String, jump: Int
        public init(kind: String = "draft", text: String = "", jump: Int = 2) {
            self.kind = kind; self.text = text; self.jump = jump
        }
    }
}

public enum DeskLogic {
    public static let kinds = ["draft","branch","skill","calendar","mail","web","table","video","code","translate","files","report","reminder"]
    public static func preview(_ graph: [DeskState.Node], input: String) -> [DeskState.Node]? {
        guard (1...30).contains(graph.count), graph.enumerated().allSatisfy({ index, node in
            kinds.contains(node.kind) && !node.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
            node.text.utf16.count <= 400 && (node.kind != "branch" || (node.jump > index + 1 && node.jump <= graph.count + 1))
        }) else { return nil }
        var result: [DeskState.Node] = [], i = 0
        while i < graph.count {
            let item = graph[i]
            if item.kind == "branch" { i = input.localizedCaseInsensitiveContains(item.text) ? i + 1 : item.jump - 1 }
            else { result.append(item); i += 1 }
        }
        return result
    }
    public static func streak(_ dates: [Date], now: Date = .now, calendar: Calendar = .current) -> Int {
        let days = Set(dates.filter { $0 <= now }.map { calendar.startOfDay(for: $0) })
        var day = calendar.startOfDay(for: now), result = 0
        if !days.contains(day), let prev = calendar.date(byAdding: .day, value: -1, to: day) { day = prev }
        while days.contains(day), let prev = calendar.date(byAdding: .day, value: -1, to: day), prev < day {
            result += 1; day = prev
        }
        return result
    }
    public static func share(_ messages: [Message], all: Bool, german: Bool) -> String {
        let saved = messages.filter { $0.id > 0 && ($0.role == .user || $0.role == .assistant) && !$0.content.isEmpty }
        if !all { return saved.last(where: { $0.role == .assistant })?.content ?? "" }
        return saved.map { ($0.role == .user ? (german ? "Ich" : "Me") : "L.U.K.A.S.") + "\n" + $0.content }.joined(separator: "\n\n")
    }
}
