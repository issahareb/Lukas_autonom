// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// When a goal is worked on. The server names the kinds in German.
public struct GoalPlan: Codable, Equatable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable, CaseIterable { case daily = "taeglich", workdays = "werktags", weekly = "woechentlich", interval = "intervall" }
    public var art: Kind
    public var zeit: String?
    /// Monday is 1.
    public var tage: [Int]?
    public var minuten: Int?

    public static func daily(_ time: String) -> Self { Self(art: .daily, zeit: time) }
    public static func workdays(_ time: String) -> Self { Self(art: .workdays, zeit: time) }
    public static func weekly(_ day: Int, _ time: String) -> Self { Self(art: .weekly, zeit: time, tage: [day]) }
    public static func every(minutes: Int) -> Self { Self(art: .interval, minuten: minutes) }

    var body: [String: Any] {
        var body: [String: Any] = ["art": art.rawValue]
        if let zeit { body["zeit"] = zeit }
        if let tage { body["tage"] = tage }
        if let minuten { body["minuten"] = minuten }
        return body
    }

    /// "Monday at 9:00" in the person's language. The server's own words are German.
    public func words(language: String) -> String {
        let german = language == "de"
        let at = zeit.map { german ? " um \($0)" : " at \($0)" } ?? ""
        switch art {
        case .daily: return (german ? "Täglich" : "Daily") + at
        case .workdays: return (german ? "Werktags" : "On weekdays") + at
        case .weekly:
            let names = german ? ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
                : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
            let days = (tage ?? []).compactMap { (1...7).contains($0) ? names[$0 - 1] : nil }
            return (german ? "Jeden " : "Every ") + days.joined(separator: ", ") + at
        case .interval:
            let minutes = minuten ?? 0
            if minutes == 60 { return german ? "Stündlich" : "Hourly" }
            if minutes % 1440 == 0 { return german ? "Alle \(minutes / 1440) Tage" : "Every \(minutes / 1440) days" }
            if minutes % 60 == 0 { return german ? "Alle \(minutes / 60) Stunden" : "Every \(minutes / 60) hours" }
            return german ? "Alle \(minutes) Minuten" : "Every \(minutes) minutes"
        }
    }
}

/// One section of a goal and who works on it.
public struct GoalSection: Codable, Equatable, Hashable, Sendable {
    public var title: String
    public var agent: String?
    /// "open", "working", "done" or "failed".
    public var status: String
    public var isDone: Bool { status == "done" }
    public var isWorking: Bool { status == "working" }
    public var isStuck: Bool { status == "failed" }
}

/// Something only the person can know. An empty answer is still open.
public struct GoalQuestion: Codable, Equatable, Hashable, Sendable {
    public var question: String
    public var options: [String]
    public var answer: String
}

public struct Goal: Codable, Identifiable, Equatable, Hashable, Sendable {
    public let id: Int
    public var title: String
    public var description: String
    public var status: String
    public var progress: String
    public var doneWhen: String?
    /// What speaks for the goal being reached. The person decides.
    public var evidence: String?
    /// "operator" or "lukas". Nothing for old goals nobody can tell it for.
    public var origin: String?
    public var agent: String?
    public var plan: GoalPlan?
    public var nextRun: Date?
    public var lastRun: Date?
    public var running: Bool?
    /// Missing on servers from before goals were divided.
    public var steps: [GoalSection]?
    public var questions: [GoalQuestion]?

    public var sections: [GoalSection] { steps ?? [] }
    public var sectionsDone: Int { sections.filter(\.isDone).count }
    public var openQuestions: [GoalQuestion] { (questions ?? []).filter(\.answer.isEmpty) }
    /// He cannot go on before somebody has answered.
    public var hasQuestion: Bool { isActive && !openQuestions.isEmpty }
    public var isRunning: Bool { running == true }
    public var isActive: Bool { status == "active" }
    /// Lukas set it himself. Nobody asked for it.
    public var isHisIdea: Bool { origin == "lukas" }
    public var isDone: Bool { ["completed", "abandoned", "failed"].contains(status) }
    /// Somebody says it is reached and waits for the person.
    public var needsDecision: Bool { status == "paused" && evidence?.isEmpty == false }
}

public struct GoalReport: Codable, Identifiable, Equatable, Sendable {
    public let id: Int
    public var agent: String?
    public var status: String
    public var text: String
    public var reached: String?
    /// The section it belongs to, counted from 1. Nothing: the goal as a whole.
    public var step: Int?
    public var createdAt: Date
    public var worked: Bool { status == "ok" }
}

/// Somebody who can take over a goal.
public struct Agent: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    public var name: String
    public var purpose: String
    public var colour: String?
    public var builtIn: Bool
}

/// What the person enters. An existing goal keeps what is not changed here.
public struct GoalDraft: Equatable, Sendable {
    public var title = ""
    public var description = ""
    public var doneWhen = ""
    public var agent: String?
    public var plan: GoalPlan?
    public init() {}
    public init(_ goal: Goal) {
        title = goal.title; description = goal.description == goal.title ? "" : goal.description
        doneWhen = goal.doneWhen ?? ""; agent = goal.agent; plan = goal.plan
    }
    public var isComplete: Bool { !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    func body(zone: TimeZone = .current) -> [String: Any] {
        ["title": title, "description": description.isEmpty ? title : description, "doneWhen": doneWhen,
         "agent": agent.map { $0 as Any } ?? NSNull(), "plan": plan.map { $0.body as Any } ?? NSNull(), "timezone": zone.identifier]
    }
}

public enum GoalStep: Sendable { case pause, resume, complete, setAside
    var status: String { switch self { case .pause: "paused"; case .resume: "active"; case .complete: "completed"; case .setAside: "abandoned" } }
}

@MainActor @Observable public final class GoalsModel {
    private let service: any LukasService
    public private(set) var goals: [Goal] = []
    public private(set) var agents: [Agent] = []
    public private(set) var reports: [Int: [GoalReport]] = [:]
    public private(set) var isLoaded = false
    public private(set) var problem: LukasError?

    public init(service: any LukasService) { self.service = service }

    public var open: [Goal] { goals.filter { !$0.isDone }.sorted { rank($0) < rank($1) } }
    /// What the person wanted, and everything that waits for them. His own ideas stand apart.
    public var wished: [Goal] { open.filter { !$0.isHisIdea || $0.needsDecision } }
    public var hisIdeas: [Goal] { open.filter { $0.isHisIdea && !$0.needsDecision } }
    public var done: [Goal] { goals.filter(\.isDone) }
    /// How many wait for the person.
    public var decisions: Int { goals.filter { $0.needsDecision || $0.hasQuestion }.count }
    public var isWorking: Bool { goals.contains(where: \.isRunning) }
    public var refreshInterval: Duration { .seconds(isWorking ? 4 : 60) }
    /// What waits for the person first, then what is being worked on, then the rest in its order.
    private func rank(_ goal: Goal) -> Int { goal.needsDecision || goal.hasQuestion ? 0 : goal.isRunning ? 1 : goal.isActive ? 2 : 3 }

    public func name(of agent: String?) -> String { agent.map { id in agents.first { $0.id == id }?.name ?? id } ?? "Lukas" }

    public func load() async {
        await attempt {
            async let people = self.service.agents()
            let goals = try await self.service.goals()
            // Without the list of agents the goals are still worth showing.
            if let people = try? await people { self.agents = people }
            self.goals = goals; self.isLoaded = true
        }
    }
    public func loadReports(of goal: Int) async { await attempt { self.reports[goal] = try await self.service.reports(goal: goal) } }

    /// true: it is stored, and the form can close.
    @discardableResult public func save(_ draft: GoalDraft, as id: Int?) async -> Bool {
        await attempt { self.put(try await self.service.save(goal: draft, as: id)) }
    }
    @discardableResult public func step(_ step: GoalStep, _ goal: Int) async -> Bool {
        await attempt { self.put(try await self.service.move(goal: goal, step)) }
    }
    @discardableResult public func run(_ goal: Int) async -> Bool {
        await attempt {
            var started = try await self.service.run(goal: goal)
            started.running = true
            self.put(started)
        }
    }
    /// The answers in the order of the open questions. Work goes on by itself.
    @discardableResult public func answer(_ answers: [String], to goal: Int) async -> Bool {
        await attempt { self.put(try await self.service.answer(goal: goal, answers)) }
    }
    @discardableResult public func delete(_ goal: Int) async -> Bool {
        await attempt { try await self.service.delete(goal: goal); self.goals.removeAll { $0.id == goal }; self.reports[goal] = nil }
    }

    private func put(_ goal: Goal) {
        if let place = goals.firstIndex(where: { $0.id == goal.id }) { goals[place] = goal } else { goals.insert(goal, at: 0) }
    }
    @discardableResult private func attempt(_ work: @MainActor () async throws -> Void) async -> Bool {
        do { try await work(); problem = nil; return true }
        catch is CancellationError { return false }
        catch { problem = error as? LukasError ?? .offline; return false }
    }
}
