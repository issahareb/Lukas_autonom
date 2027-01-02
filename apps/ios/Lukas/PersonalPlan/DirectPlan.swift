// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Observation
import SwiftUI
import UIKit

struct PlanPermission: Identifiable {
    let id = UUID()
    let name: String
    let detail: String
    let arguments: String
}

struct PlanOptions: Sendable {
    let session: String
    let model: String
    let memory: Bool
    let tools: Bool
    let agents: Bool
    let background: Bool
    let callLimit: Int
}

@MainActor @Observable
final class DirectPlan: Identifiable {
    typealias Event = @MainActor (ChatEvent) -> Void
    typealias Object = [String: Any]
    let id = UUID()
    let scope: String
    private weak var app: AppState?
    private let auth: DirectPlanAuth
    private let store: DirectPlanStore
    private(set) var identity: DirectPlanIdentity?
    private(set) var busy = false
    private(set) var running = false
    private(set) var notice: String?
    private(set) var localChat: ChatModel?
    private var device: DeviceConversation?
    private(set) var approval: PlanPermission?
    @ObservationIgnored private var decision: CheckedContinuation<Bool, Never>?
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var work: Task<Void, Never>?
    private var background: DirectPlanBackground?
    private var currentTurn: UUID?
    private var closed = false
    private var needsSave = false
    private var inBackground = false
    private var archive = DirectPlanArchive(binding: "")
    var messages: [DirectPlanMessage] { archive.messages }
    var memories: [DirectPlanMemory] { archive.memories }
    var usage: DirectPlanUsage { archive.usage }

    #if DEBUG && LUKAS_PLAN_COMPARISON
    private(set) var comparisonRuns: [PlanMeasurement] = []
    var comparisonNotes: [UUID:PlanPair] = [:]
    private var comparisonTokens: [(cached:Int?,thinking:Int?,effort:String?)] = []
    private func resetComparison() {
        comparisonRuns.removeAll()
        comparisonNotes.removeAll()
        comparisonTokens.removeAll()
    }
    private func finishComparison(number: Int, date: Date, previous: Int, model: String, completed: Bool) {
        let details = comparisonTokens
        defer { comparisonTokens.removeAll() }
        let measured = usage.unmeasured == 0 && usage.calls > 0 && details.count == usage.calls
        let input = measured ? usage.inputTokens : nil
        let output = measured ? usage.outputTokens : nil
        let cached = measured && details.allSatisfy({ $0.cached != nil }) ? details.compactMap { $0.cached }.reduce(0,+) : nil
        let thinking = measured && details.allSatisfy({ $0.thinking != nil }) ? details.compactMap { $0.thinking }.reduce(0,+) : nil
        let effort = details.first?.effort
        let metrics = PlanUsage(model:model, effort:details.allSatisfy({ $0.effort == effort }) ? effort : nil,
                                input:input, output:output, cached:cached, thinking:thinking,
                                total:measured ? usage.inputTokens + usage.outputTokens : nil)
        comparisonRuns.append(PlanMeasurement(started:date,model:model,context:previous,task:number,
                                              seconds:usage.seconds,usage:completed ? metrics : nil))
    }
    #endif

    private static func preference(_ scope: String) -> String { "Lukas.directPlan.v2." + scope }
    static func wasSelected(_ scope: String) -> Bool { UserDefaults.standard.bool(forKey: preference(scope)) }
    static func clearSelection(_ scope: String) {
        UserDefaults.standard.removeObject(forKey: preference(scope))
        UserDefaults.standard.removeObject(forKey: preference(scope) + ".options")
    }

    private(set) var selected = false
    func select(_ enabled: Bool) {
        guard current, !busy, !running, !enabled || identity != nil else { return }
        selected = enabled
        if !enabled { useBackground = false; useCloud = false }
        if app?.isHosted == true {
            UserDefaults.standard.set(enabled, forKey: Self.preference(scope))
            saveOptions()
        }
    }

    func saveOptions() {
        guard current, identity != nil else { return }
        UserDefaults.standard.set(["memory": useMemory, "tools": useTools, "agents": allowAgents,
                                   "calls": callLimit] as [String: Any], forKey: Self.preference(scope) + ".options")
    }

    var useMemory = false
    var useTools = true
    var allowAgents = true
    var useBackground = false
    // Neither option survives a launch, a chat switch or the next send.
    var useCloud = false {
        didSet {
            if useCloud { useBackground = false }
        }
    }
    private(set) var cloudAvailable = false
    var callLimit = 24
    var model = ""

    init(app: AppState, scope: String) {
        self.app = app
        self.scope = scope
        auth = DirectPlanAuth(scope: scope)
        store = DirectPlanStore(scope: scope)
        selected = app.isHosted && Self.wasSelected(scope)
        useMemory = app.isHosted
        if let options = UserDefaults.standard.dictionary(forKey: Self.preference(scope) + ".options") {
            useMemory = options["memory"] as? Bool ?? false
            useTools = options["tools"] as? Bool ?? true
            allowAgents = options["agents"] as? Bool ?? true
            callLimit = max(4, min(96, options["calls"] as? Int ?? 24))
        }
        do {
            if let account = try auth.status() { try restore(account) }
        } catch { notice = DirectPlanError.storage.explanation }
    }
    private var current: Bool { !closed && app?.directPlanScope == scope }
    private var foreground: Bool {
        current && !inBackground && app?.isLocked == false && UIApplication.shared.applicationState == .active
    }

    func refreshCloudOption() async {
        guard current, let app, app.isHosted, let cloud = app.cloud,
              let session = identity?.session, app.account?.aiAllowed != false else {
            cloudAvailable = false
            return
        }
        let available = (try? await cloud.canContinuePlan()) == true
        guard current, !Task.isCancelled, app.cloud === cloud, identity?.session == session else { return }
        cloudAvailable = available
    }

    private func restore(_ account: DirectPlanIdentity) throws {
        guard current, let first = account.models.first else { throw DirectPlanError.conflict }
        do { archive = try store.read(for: account) }
        catch { throw DirectPlanError.storage }
        identity = account
        if app?.service == nil {
            let device = DeviceConversation(history: archive.messages.map { DeviceLine(user: $0.user, text: $0.text) },
                                            title: "L.U.K.A.S.")
            let chat = ChatModel(service: device, conversationId: 1, language: AppLanguage.code)
            chat.selectPlanTurn = { [weak self] message in
                self?.prepare(message) ?? DirectPlan.blocked()
            }
            self.device = device
            self.localChat = chat
            selected = true
        }
        model = first
        notice = archive.unfinished ? DirectPlanError.interrupted.explanation : nil
    }

    func connect() {
        guard foreground, !busy, !running, identity == nil else { return }
        busy = true
        notice = nil
        work = Task { @MainActor in
            defer { busy = false; work = nil }
            do {
                let account: DirectPlanIdentity
                if let existing = try auth.status() { account = existing }
                else { account = try await auth.connect() }
                guard current, !Task.isCancelled else { return }
                try restore(account)
            } catch {
                if current { notice = ((error as? DirectPlanError) ?? .unavailable).explanation }
            }
        }
    }

    func disconnect() {
        guard foreground, !busy, !running, let identity else { return }
        do { try store.erase() }
        catch { notice = DirectPlanError.storage.explanation; return }
        detach(identity, expired: false)
    }

    private func detach(_ account: DirectPlanIdentity, expired: Bool) {
        #if DEBUG && LUKAS_PLAN_COMPARISON
        resetComparison()
        #endif
        identity = nil
        localChat?.close()
        localChat = nil
        device = nil
        if !expired { selected = false; Self.clearSelection(scope) }
        useBackground = false
        useCloud = false
        cloudAvailable = false
        useMemory = false
        allowAgents = false
        archive = DirectPlanArchive(binding: "")
        needsSave = false
        model = ""
        busy = true
        notice = nil
        // Capture the original account before the person closes the sheet or signs in elsewhere.
        let cloud = expired ? nil : app?.cloud
        Task { @MainActor in
            let stop = Task { if let cloud { return (try? await cloud.stopSessionPlanTasks()) == true }; return true }
            let revoked = (try? await auth.disconnect(session: account.session)) == true
            let stopped = await stop.value
            guard current else { return }
            busy = false
            if expired { notice = DirectPlanError.expired.explanation }
            else if !stopped {
                notice = t("Device disconnected. Cloud stop unconfirmed. Review running tasks and revoke access in ChatGPT.",
                           "Gerät getrennt. Cloud-Stopp unbestätigt. Prüfe laufende Aufträge und entziehe den Zugriff in ChatGPT.")
            } else if !revoked {
                notice = t("Local data erased. Check the connection in ChatGPT to finish revoking access.",
                           "Lokale Daten gelöscht. Prüfe in ChatGPT, ob der Zugriff vollständig entzogen wurde.")
            }
        }
    }

    private func edit(_ change: (inout DirectPlanArchive) -> Void) -> Bool {
        guard foreground, !busy, !running, identity?.binding == archive.binding else { return false }
        var copy = archive
        change(&copy)
        do { try store.write(copy) }
        catch { notice = DirectPlanError.storage.explanation; return false }
        archive = copy
        needsSave = false
        notice = nil
        return true
    }

    func remember(_ text: String) -> Bool {
        let note = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard DirectPlanTools.allowedText(note, limit: 4_000) else { notice = DirectPlanError.invalid.explanation; return false }
        return edit { $0.memories.append(DirectPlanMemory(id: UUID(), text: note)) }
    }

    func removeMemory(_ id: UUID) {
        _ = edit { $0.memories.removeAll { $0.id == id } }
    }


    func clearLocalChat() {
        guard let device, let localChat, !localChat.isBusy else { return }
        guard edit({ $0.messages = []; $0.usage = DirectPlanUsage(); $0.unfinished = false }) else { return }
        Task { await device.clear(); await localChat.load() }
    }

    static func blocked() -> ChatPlanTurn {
        ChatPlanTurn(run: { _, emit in emit(.failure(DirectPlanError.expired.explanation)) }, stop: {})
    }

    /// The composer freezes the route and one-shot background authorization
    /// before the normal conversation is created. Never fall through to Lukas.
    func prepare(_ message: OutgoingMessage) -> ChatPlanTurn {
        guard current, selected, let identity, identity.models.contains(model) else { return Self.blocked() }
        let options = PlanOptions(session: identity.session, model: model, memory: useMemory,
                                  tools: useTools, agents: allowAgents, background: useBackground,
                                  callLimit: min(96, max(4, callLimit)))
        useBackground = false
        if useCloud {
            useCloud = false
            guard cloudAvailable, foreground, let app, let cloud = app.cloud, let source = app.chat,
                  app.isHosted, app.account != nil, app.account?.aiAllowed != false,
                  message.approval == nil, message.notice == nil, !message.hasWaited,
                  message.text.utf16.count <= 100_000,
                  message.text.isEmpty ? !message.attachments.isEmpty : DirectPlanTools.allowedText(message.text, limit: 400_000),
                  message.attachments.count <= 5, message.attachments.allSatisfy({ $0 > 0 }) else {
                return ChatPlanTurn(run: { _, emit in emit(.failure(DirectPlanError.policy.explanation)) }, stop: {})
            }
            // Ownership is transferred before the first inference. Never call
            // account.start, request an OAuth token or switch routes on failure.
            return CloudPlanTask.prepare(cloud: cloud, message: message, model: options.model,
                                         memory: options.memory, tools: options.tools, agents: options.agents,
                                         maxCalls: options.callLimit) { [weak self, weak source] in
                guard let self, let app = self.app, let source else { return false }
                return self.foreground && self.selected && self.identity?.session == options.session &&
                    self.model == options.model && app.cloud === cloud && app.chat === source &&
                    app.account?.aiAllowed != false && source.isPlanTurn && app.tab == .chat
            }
        }
        return ChatPlanTurn(run: { [weak self] conversation, emit in
            guard let self, !Task.isCancelled else { emit(.failure(DirectPlanError.interrupted.explanation)); return }
            await self.run(message, in: conversation, options: options, emit: emit)
        }, stop: { [weak self] in self?.stop(message.turn) })
    }

    private func run(_ message: OutgoingMessage, in conversation: Int, options: PlanOptions, emit: @escaping Event) async {
        guard foreground, !running, !busy, selected, let identity, identity.session == options.session,
              model == options.model, let app else { emit(.failure(DirectPlanError.conflict.explanation)); return }
        guard message.approval == nil, message.notice == nil, !message.hasWaited,
              message.text.utf16.count <= 100_000,
              message.text.isEmpty ? !message.attachments.isEmpty : DirectPlanTools.allowedText(message.text, limit: 400_000)
        else { emit(.failure(DirectPlanError.invalid.explanation)); return }
        let account: DirectPlanAccount?
        if let cloud = app.cloud, app.account != nil, app.account?.aiAllowed != false {
            account = DirectPlanAccount(cloud: cloud, conversation: conversation, turn: message.turn)
        } else if app.service == nil, device != nil {
            account = nil
        } else { emit(.failure(DirectPlanError.policy.explanation)); return }
        guard edit({ journal in
            journal.usage = DirectPlanUsage()
            journal.unfinished = true
        }) else { emit(.failure(DirectPlanError.storage.explanation)); return }
        let turn = message.turn
        running = true
        currentTurn = turn
        #if DEBUG && LUKAS_PLAN_COMPARISON
        let comparisonNumber = message.attachments.isEmpty ? PlanComparison.number(for:message.text) : nil
        let comparisonStart = Date()
        comparisonTokens.removeAll()
        #endif
        let started = ProcessInfo.processInfo.systemUptime
        if options.background {
            background = DirectPlanBackground(turn: turn) { [weak self] in self?.stop(turn) }
        }
        let task = Task { @MainActor in
            var failure: DirectPlanError?
            var delivered = false
            #if DEBUG && LUKAS_PLAN_COMPARISON
            var priorTurns: Int?
            #endif
            do {
                try self.check(turn, options)
                let context: DirectAccountContext
                if let account {
                    context = try await account.start(text: message.text, attachments: message.attachments,
                                                      model: options.model, language: message.language,
                                                      useMemory: options.memory, useTools: options.tools)
                } else {
                    context = try await localContext(message)
                }
                #if DEBUG && LUKAS_PLAN_COMPARISON
                priorTurns = context.history.dropLast().filter { ($0["role"] as? String) == "user" }.count
                #endif
                emit(.saved(messageId: context.savedMessageId))
                try self.check(turn, options)
                emit(.model(name: "ChatGPT · " + options.model, depth: nil, ownServer: false))
                let agent = DirectPlanAgent(plan: self, turn: turn, options: options,
                                            account: account, context: context, emit: emit)
                let result = try await agent.answer()
                try self.check(turn, options)
                if let account {
                    try await account.finish(result)
                } else if let device {
                    archive.messages.append(DirectPlanMessage(id: UUID(), turn: turn, user: false, text: result))
                    _ = await device.append(user: false, text: result)
                } else { throw DirectPlanError.conflict }
                delivered = true
                try self.check(turn, options)
                emit(.answer(result))
                emit(.done)
            } catch {
                failure = error as? DirectPlanError ?? .interrupted
                if let account, !delivered {
                    // A cancelled inference must not also cancel releasing the server-side turn.
                    Task { @MainActor in await account.cancel() }
                }
                if current { emit(.failure((failure ?? .interrupted).explanation)) }
            }
            guard currentTurn == turn else { return }
            resolve(approval?.id, allowed: false)
            currentTurn = nil
            work = nil
            running = false
            archive.usage.seconds = max(0, ProcessInfo.processInfo.systemUptime - started)
            #if DEBUG && LUKAS_PLAN_COMPARISON
            if let number = comparisonNumber, let previous = priorTurns, current,
               self.identity?.session == options.session {
                finishComparison(number:number,date:comparisonStart,previous:previous,model:options.model,completed:delivered)
            }
            comparisonTokens.removeAll()
            #endif
            archive.unfinished = !delivered
            notice = failure?.explanation
            save()
            background?.finish(success: delivered && !needsSave)
            background = nil
            if current, failure == .expired || (failure == .policy && (try? auth.status()) == nil) {
                detach(identity, expired: true)
            }
        }
        work = task
        await withTaskCancellationHandler {
            await task.value
        } onCancel: { [weak self] in
            task.cancel()
            Task { @MainActor in self?.stop(turn) }
        }
    }

    private func localContext(_ message: OutgoingMessage) async throws -> DirectAccountContext {
        guard let device else { throw DirectPlanError.conflict }
        let image = try await device.photo(message.attachments)
        guard current, currentTurn == message.turn, !Task.isCancelled else { throw DirectPlanError.interrupted }
        var input = recentHistory()
        if let image {
            guard image.count <= 1_500_000, image.starts(with: [0xff, 0xd8, 0xff]) else { throw DirectPlanError.unsupported }
            let parts: [Object] = [["type": "input_text", "text": message.text],
                ["type": "input_image", "image_url": "data:image/jpeg;base64," + image.base64EncodedString(), "detail": "auto"]]
            input.append(["role": "user", "content": parts])
        } else { input.append(["role": "user", "content": message.text]) }
        archive.messages.append(DirectPlanMessage(id: UUID(), turn: message.turn, user: true, text: message.text))
        save()
        let id = await device.append(user: true, text: message.text)
        return DirectAccountContext(savedMessageId: id, instructions: "", history: input, tools: [], readOnly: [])
    }

    func check(_ turn: UUID, _ options: PlanOptions) throws {
        guard current, currentTurn == turn, running, !Task.isCancelled, work?.isCancelled != true,
              identity?.session == options.session, model == options.model,
              foreground || (options.background && background?.granted == true)
        else { throw DirectPlanError.interrupted }
    }

    func access(_ turn: UUID, _ options: PlanOptions) async throws -> String {
        try check(turn, options)
        let token = try await auth.access(session: options.session)
        try check(turn, options)
        return token
    }

    func called() {
        archive.usage.calls += 1
        archive.usage.unmeasured += 1
        save()
    }

    func measured(_ reply: DirectPlanReply) {
        #if DEBUG && LUKAS_PLAN_COMPARISON
        comparisonTokens.append((reply.cachedTokens, reply.reasoningTokens, reply.effort))
        #endif
        if let input = reply.inputTokens { archive.usage.inputTokens += input }
        if let output = reply.outputTokens { archive.usage.outputTokens += output }
        if reply.inputTokens != nil && reply.outputTokens != nil { archive.usage.unmeasured -= 1 }
        background?.report(usage.calls - usage.unmeasured)
    }
    func stepped() { archive.usage.steps += 1 }
    func delegated() { archive.usage.subagents += 1 }

    func permission(for call: DirectPlanCall, detail: String) async -> Bool {
        guard current, running, approval == nil, !Task.isCancelled else { return false }
        let request = PlanPermission(name: call.name, detail: detail, arguments: call.arguments)
        return await withTaskCancellationHandler {
            await withCheckedContinuation { reply in
                decision = reply
                approval = request
                timeout = Task { @MainActor [weak self] in
                    do { try await Task.sleep(for: .seconds(120)) } catch { return }
                    self?.resolve(request.id, allowed: false)
                }
            }
        } onCancel: { [weak self] in Task { @MainActor in self?.resolve(request.id, allowed: false) } }
    }

    func resolve(_ id: UUID?, allowed: Bool) {
        guard let id, approval?.id == id else { return }
        let reply = decision
        decision = nil
        approval = nil
        timeout?.cancel()
        timeout = nil
        reply?.resume(returning: allowed && foreground && running)
    }

    private func save() {
        guard current, identity?.binding == archive.binding else { return }
        do { try store.write(archive); needsSave = false }
        catch { needsSave = true; notice = DirectPlanError.storage.explanation }
    }

    func stop(_ turn: UUID? = nil) {
        guard running, turn == nil || turn == currentTurn else { return }
        work?.cancel()
        resolve(approval?.id, allowed: false)
        background?.finish(success: false)
        background = nil
    }

    func phaseChanged(_ phase: ScenePhase) {
        if phase == .background {
            inBackground = true
            if background?.granted != true { stop() }
        } else if phase == .active {
            inBackground = false
            if needsSave, current { save() }
        }
    }

    func close() {
        guard !closed else { return }
        stop()
        work?.cancel()
        localChat?.close()
        closed = true
        selected = false
        #if DEBUG && LUKAS_PLAN_COMPARISON
        resetComparison()
        #endif
        identity = nil
        archive = DirectPlanArchive(binding: "")
    }

    private func recentHistory() -> [Object] {
        // Only matched user/assistant turns. Never resend a stopped request,
        // raw tool results, or the bytes of an earlier photo.
        var result: [Object] = []
        var bytes = 0
        let recent = messages
        for index in recent.indices.dropFirst().reversed() {
            let question = recent[index - 1]
            let answer = recent[index]
            guard question.user, !answer.user, question.turn == answer.turn else { continue }
            bytes += question.text.utf8.count + answer.text.utf8.count
            if bytes > 48_000 || result.count >= 8 { break }
            result.append(["role": "assistant", "content": answer.text])
            result.append(["role": "user", "content": question.text])
        }
        return Array(result.reversed())
    }

}
