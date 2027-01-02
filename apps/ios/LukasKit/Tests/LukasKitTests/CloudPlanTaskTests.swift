// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import XCTest
@testable import LukasKit

private actor FixturePlanAPI: PlanTransport {
    private let enabled: Bool
    private let key: UUID
    private let terminal: PlanSnapshot.State
    private let loseStart: Bool
    private var log: [String] = []

    init(_ key: UUID, enabled: Bool = true, terminal: PlanSnapshot.State = .completed, loseStart: Bool = false) {
        self.key = key
        self.enabled = enabled
        self.terminal = terminal
        self.loseStart = loseStart
    }

    func history() -> [String] { log }
    func canContinuePlan() -> Bool { enabled }
    func continuation(_ command: PlanCommand, in conversation: Int) throws -> PlanSnapshot {
        guard conversation == 7 else { throw LukasError.notLukas }
        let state: PlanSnapshot.State
        switch command {
        case .start(let request):
            guard request.turn == key.uuidString.lowercased() else { throw LukasError.notLukas }
            log.append("start")
            if loseStart { throw LukasError.offline }
            state = .queued
        case .status:
            log.append("status")
            state = terminal
        case .stop(let id):
            guard id == key else { throw LukasError.notLukas }
            log.append("stop")
            state = .stopped
        case .decide(let id, let challenge, let approved):
            guard id == key else { throw LukasError.notLukas }
            log.append("decision \(challenge) \(approved)")
            state = .running
        }
        return PlanSnapshot(state: state, turn: key.uuidString.lowercased(), savedMessageId: 10)
    }
}

final class CloudPlanTaskTests: XCTestCase {
    private func request(_ id: UUID) -> PlanHandoff {
        PlanHandoff(message: OutgoingMessage(text: "Read this", attachments: [32], language: "en", turn: id),
                    model: "test", memory: false, tools: true, agents: false, maxCalls: 8)
    }

    func testStrictCapabilityAndWireContract() throws {
        for (enabled, fallback, code, ready) in [
            (true, false, "chatgpt_cloud_ready", true), (true, true, "chatgpt_cloud_ready", false),
            (false, false, "chatgpt_cloud_ready", false), (true, false, "unknown", false)
        ] {
            XCTAssertEqual(PlanCapability(available: enabled, automaticFallback: fallback, code: code).ready, ready)
        }
        let encoded = try JSONEncoder().encode(request(UUID()))
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), Set(["turn", "content", "attachmentIds", "model", "sprache", "zone",
            "useMemory", "useTools", "useAgents", "maxCalls", "cloudConsent"]))
        XCTAssertEqual(fields["cloudConsent"] as? Bool, true)
        XCTAssertEqual(fields["useAgents"] as? Bool, false)
        XCTAssertEqual(fields["useMemory"] as? Bool, false)
    }

    func testSnapshotRequiresExactSavedQuestionAndTask() {
        let id = UUID()
        var row = PlanSnapshot(state: .running, turn: id.uuidString.lowercased(), savedMessageId: 10)
        XCTAssertTrue(row.matches(id, saved: 10))
        XCTAssertFalse(row.matches(UUID(), saved: 10))
        XCTAssertFalse(row.matches(id, saved: 11))
        row.approval = PlanAction(id: "yes", text: "Save memory")
        XCTAssertFalse(row.matches(id, saved: 10))
    }

    @MainActor func testUnavailableOrLostForegroundNeverPosts() async throws {
        for enabled in [false, true] {
            let id = UUID(), api = FixturePlanAPI(id, enabled: enabled)
            let observer = CloudPlanTask(api: api, turn: id, language: "en")
            var checks = 0, events: [ChatEvent] = []
            let route = observer.route(request: request(id), mayStart: { checks += 1; return checks == 1 })
            try await route.run(7) { events.append($0) }
            let history = await api.history()
            XCTAssertTrue(history.isEmpty)
            XCTAssertFalse(observer.submitted)
            guard case .failure? = events.last else { return XCTFail("Should be closed") }
        }
    }

    @MainActor func testLostPostAcknowledgementOnlyReadsStatus() async throws {
        let id = UUID(), api = FixturePlanAPI(id, loseStart: true)
        let observer = CloudPlanTask(api: api, turn: id, language: "de")
        let route = observer.route(request: request(id), mayStart: { true })
        var events: [ChatEvent] = []
        try await route.run(7) { events.append($0) }
        let history = await api.history()
        XCTAssertEqual(history, ["start", "status"])
        XCTAssertTrue(events.contains(.saved(messageId: 10)))
        XCTAssertEqual(events.last, .done)
    }

    @MainActor func testUncertainTaskDoesNotRestart() async throws {
        let id = UUID(), api = FixturePlanAPI(id, terminal: .uncertain)
        let observer = CloudPlanTask(api: api, turn: id, language: "en")
        observer.pause = .milliseconds(1)
        let route = observer.route(request: request(id), mayStart: { true })
        var events: [ChatEvent] = []
        try await route.run(7) { events.append($0) }
        guard case .failure? = events.last else { return XCTFail("Uncertain must not be a success") }
        let history = await api.history()
        XCTAssertEqual(history, ["start", "status"])
    }

    @MainActor func testReattachBindsApprovalAndOnlyExplicitStopCancelsServerWork() async throws {
        for stop in [false, true] {
            let id = UUID(), api = FixturePlanAPI(id, terminal: .running)
            let observer = CloudPlanTask(api: api, turn: id, language: "en", saved: 10)
            let challenge = PlanAction(id: "one", text: "Save memory")
            let row = PlanSnapshot(state: .waiting, turn: id.uuidString.lowercased(),
                                   savedMessageId: 10, approval: challenge)
            let route = observer.route(initial: row)
            let task = Task { @MainActor in try await route.run(7) { _ in } }
            for _ in 0..<100 where observer.action == nil { try await Task.sleep(for: .milliseconds(1)) }
            XCTAssertEqual(observer.action, challenge)
            await observer.decide(PlanAction(id: "one", text: "Change"), approved: true)
            await observer.decide(challenge, approved: false)
            await observer.decide(challenge, approved: true)
            if stop { route.stop() }
            task.cancel()
            try await task.value
            let history = await api.history()
            XCTAssertEqual(history, ["decision one false"] + (stop ? ["stop"] : []))
        }
    }
}
