// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// An immutable, one-turn request. Only the Lukas session authenticates transport.
/// There is deliberately no field for an OpenAI token, local session or API key.
struct PlanHandoff: Encodable, Sendable {
    let turn, content, model, sprache, zone: String
    let attachmentIds: [Int]
    let useMemory, useTools, useAgents: Bool
    let maxCalls: Int
    let cloudConsent = true

    init(message: OutgoingMessage, model: String, memory: Bool, tools: Bool, agents: Bool, maxCalls: Int) {
        turn = message.turn.uuidString.lowercased()
        content = message.text
        attachmentIds = message.attachments
        self.model = model
        sprache = message.language.lowercased().hasPrefix("de") ? "de" : "en"
        zone = TimeZone.current.identifier
        useMemory = memory
        useTools = tools
        useAgents = agents
        self.maxCalls = maxCalls
    }
}

struct PlanCapability: Decodable, Sendable {
    let available, automaticFallback: Bool
    let code: String
    var ready: Bool { available && !automaticFallback && code == "chatgpt_cloud_ready" }
}

public struct PlanAction: Decodable, Identifiable, Equatable, Sendable {
    public let id, text: String
}

struct PlanSnapshot: Decodable, Sendable {
    enum State: String, Decodable, Sendable { case none, queued, running, waiting, completed, stopped, failed, uncertain }
    let state: State
    let turn: String?
    let savedMessageId: Int?
    var approval: PlanAction?
    var calls, tools, helpers: Int?

    func matches(_ key: UUID, saved: Int?) -> Bool {
        guard state != .none, turn == key.uuidString.lowercased(), let savedMessageId, savedMessageId > 0,
              saved == nil || saved == savedMessageId else { return false }
        if let approval {
            guard state == .waiting, !approval.id.isEmpty, !approval.text.isEmpty else { return false }
        }
        return true
    }
}

enum PlanCommand: Sendable {
    case start(PlanHandoff), status, stop(UUID), decide(UUID, String, Bool)
}

protocol PlanTransport: Sendable {
    func canContinuePlan() async throws -> Bool
    func continuation(_ command: PlanCommand, in conversation: Int) async throws -> PlanSnapshot
}

/// A single observer bound to one account transport, conversation and turn.
/// Changing chats cancels observation only. The server owns all work after handoff.
@MainActor @Observable public final class CloudPlanTask {
    public private(set) var action: PlanAction?
    public private(set) var progress = ""
    public private(set) var deciding = false
    public private(set) var warning: String?
    private let api: any PlanTransport
    private let key: UUID
    private let german: Bool
    private var conversation: Int?
    private var answered = Set<String>()
    private var stopping = false
    private var saved: Int?
    private(set) var submitted = false
    var pause: Duration = .seconds(2)

    init(api: any PlanTransport, turn: UUID, language: String, saved: Int? = nil) {
        self.api = api
        key = turn
        german = language == "de"
        self.saved = saved
        submitted = saved != nil
    }

    public static func prepare(cloud: LukasCloud, message: OutgoingMessage, model: String, memory: Bool,
                               tools: Bool, agents: Bool, maxCalls: Int,
                               mayStart: @escaping @MainActor () -> Bool) -> ChatPlanTurn {
        let request = PlanHandoff(message: message, model: model, memory: memory,
                                  tools: tools, agents: agents, maxCalls: maxCalls)
        return CloudPlanTask(api: cloud, turn: message.turn, language: request.sprache)
            .route(request: request, mayStart: mayStart)
    }

    func route(request: PlanHandoff? = nil, initial: PlanSnapshot? = nil,
               mayStart: @escaping @MainActor () -> Bool = { false }) -> ChatPlanTurn {
        let route = ChatPlanTurn(run: { [self] conversation, emit in
            var snapshot = initial
            if let request {
                guard !submitted, !Task.isCancelled, mayStart(), (4...96).contains(request.maxCalls),
                      (try? await api.canContinuePlan()) == true, !Task.isCancelled, mayStart() else {
                    emit(.failure(german ? "Cloud-Ausführung nicht verfügbar. Nichts gesendet." :
                                  "Cloud execution unavailable. Nothing was sent."))
                    return
                }
                submitted = true
                emit(.model(name: "ChatGPT · " + request.model, depth: nil, ownServer: false))
                // Let this one submission settle before sending an explicit Stop.
                // A missing acknowledgement permits only a read, never another POST.
                do {
                    snapshot = try await Task { [api] in try await api.continuation(.start(request), in: conversation) }.value
                } catch LukasError.server(let code, _) where [400, 401, 403, 404, 413, 429].contains(code) {
                    submitted = false
                    emit(.failure(german ? "Cloud-Auftrag abgelehnt. Prüfe Verbindung, Modell und Anhänge." :
                                  "Cloud task declined. Check your connection, model and attachments."))
                    return
                } catch { snapshot = nil }
            }
            await observe(conversation, initial: snapshot, emit: emit)
        }, stop: { [self] in stopping = true; action = nil })
        route.cloud = self
        return route
    }

    public func decide(_ challenge: PlanAction, approved: Bool) async {
        guard let conversation, !deciding, !stopping, action == challenge,
              answered.insert(challenge.id).inserted else { return }
        deciding = true
        action = nil
        defer { deciding = false }
        // Send only at the actual foreground tap. No delayed dispatch or replay.
        let result = try? await api.continuation(.decide(key, challenge.id, approved), in: conversation)
        warning = result?.matches(key, saved: saved) == true ? nil :
            (german ? "Entscheidung nicht bestätigt. Status wird aktualisiert." :
                      "Decision unconfirmed. Refreshing status.")
    }

    private func observe(_ id: Int, initial: PlanSnapshot?, emit: @MainActor (ChatEvent) -> Void) async {
        conversation = id
        defer { conversation = nil; action = nil }
        var next = initial
        var misses = 0
        while !Task.isCancelled {
            if let update = next, update.matches(key, saved: saved), let message = update.savedMessageId {
                misses = 0
                if saved == nil { saved = message; emit(.saved(messageId: message)) }
                switch update.state {
                case .completed: emit(.done); return
                case .stopped: emit(.failure(german ? "Cloud-Auftrag gestoppt." : "Cloud task stopped.")); return
                case .failed: emit(.failure(german ? "Cloud-Auftrag fehlgeschlagen." : "Cloud task failed.")); return
                case .uncertain, .none: emit(.failure(unknown)); return
                case .queued, .running, .waiting:
                    action = update.approval.flatMap { answered.contains($0.id) ? nil : $0 }
                    progress = summary(update)
                    emit(.progress(progress))
                }
            } else if submitted && (misses > 0 || next != nil) {
                action = nil
                progress = german ? "Cloud-Status wird abgefragt …" : "Checking cloud status …"
                if misses >= 3 { emit(.failure(unknown)); return }
            }
            if next != nil || misses > 0 { try? await Task.sleep(for: pause) }
            guard !Task.isCancelled else { break }
            next = try? await api.continuation(.status, in: id)
            misses += 1
        }
        guard stopping, submitted else { return }
        let stopped = try? await Task { [api, key] in try await api.continuation(.stop(key), in: id) }.value
        if let stopped, stopped.matches(key, saved: saved), stopped.state == .stopped || stopped.state == .completed {
            if let message = stopped.savedMessageId { emit(.saved(messageId: message)) }
        } else {
            emit(.failure(german ? "Stopp nicht bestätigt. Öffne diesen Chat erneut, um den Status zu prüfen." :
                          "Stop unconfirmed. Reopen this chat to check the status."))
        }
    }

    private var unknown: String {
        german ? "Ausführung unklar. Keine automatische Wiederholung. Öffne diesen Chat vor erneutem Senden." :
                 "Execution uncertain. No automatic retry. Reopen this chat before sending again."
    }

    private func summary(_ snapshot: PlanSnapshot) -> String {
        let prefix: String
        switch snapshot.state {
        case .queued: prefix = german ? "Cloud-Auftrag angenommen" : "Cloud task accepted"
        case .waiting: prefix = german ? "Wartet auf Freigabe" : "Waiting for approval"
        default: prefix = german ? "Lukas arbeitet in der Cloud" : "Lukas is working in the cloud"
        }
        let calls = snapshot.calls ?? 0, tools = snapshot.tools ?? 0, helpers = snapshot.helpers ?? 0
        return prefix + (german ? " · \(calls) Modellaufrufe · \(tools) Werkzeuge · \(helpers) Unteragenten" :
                                  " · \(calls) model calls · \(tools) tools · \(helpers) subagents")
    }
}
