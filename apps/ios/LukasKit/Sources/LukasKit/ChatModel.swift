// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// One conversation on the screen: what is saved, what is being written and what waits for a yes.
@MainActor @Observable
public final class ChatModel {
    public enum Problem: Equatable, Sendable {
        case couldNotLoad(LukasError)
        /// The message did not reach Lukas. The draft is back in the field.
        case notSent(LukasError)
        /// The line broke before Lukas confirmed the message. It may exist.
        case notConfirmed
        /// Lukas reported this himself.
        case failed(String)
        case noAnswer
        case decisionFailed
    }

    public private(set) var conversationId: Int?
    public private(set) var title = ""
    public private(set) var messages: [Message] = []
    public private(set) var attachments: [ChatFile] = []
    public private(set) var approvals: [Approval] = []
    public private(set) var turn: ChatTurn?
    /// The line is gone, Lukas keeps working. The app asks until the answer is there.
    public private(set) var isCatchingUp = false
    public private(set) var isLoading = false
    public private(set) var isUploading = false
    public private(set) var ratings: [Int: Bool] = [:]
    public var problem: Problem?
    public var draft = ""
    public private(set) var pending: [ChatFile] = []
    /// The next message asks about this notice.
    public var about: Notice?
    /// Model and thinking depth of the next messages.
    public var choice = ModelChoice()
    /// What the last answer really used.
    public private(set) var lastUsed: (model: String, depth: ThinkingDepth?, ownServer: Bool)?
    /// Who else can take a message.
    public private(set) var helpers: [Agent] = []
    /// What went out with the running question, until the saved message takes over.
    public private(set) var sent: (files: [ChatFile], notice: Notice?) = ([], nil)

    /// Written while he is working.
    public private(set) var waiting: [WaitingMessage] = [] { didSet { if let conversationId { room[conversationId] = waiting } } }
    /// Written while he is working and already part of the running answer.
    public private(set) var joined: [(id: Int, text: String)] = []

    public let service: any LukasService
    public let language: String
    /// How long to wait between two questions while catching up.
    public var pause: Duration = .seconds(2.5)

    /// The words of the running answer, in an even flow.
    public let writing = WritingText()

    @ObservationIgnored public var onFlow: ((FlowEvent) -> Void)?
    /// Asked right before a message goes out. false: it stays in the field.
    @ObservationIgnored public var mayAsk: () -> Bool = { true }
    /// Only nil selects Lukas. A device turn owns its failures and cancellation.
    @ObservationIgnored public var selectPlanTurn: (@MainActor (OutgoingMessage) -> ChatPlanTurn?)?
    /// Catch-up may refer to a paired job even if no live turn survived.
    @ObservationIgnored public var canQueueFollowUp: @MainActor () -> Bool = { true }
    private var planTurn: ChatPlanTurn?
    public var isPlanTurn: Bool { planTurn != nil }
    public var cloudTask: CloudPlanTask? { planTurn?.cloud }
    @ObservationIgnored var planTransport: (any PlanTransport)?
    public func enablePlanRecovery(_ cloud: LukasCloud) { planTransport = cloud }
    @ObservationIgnored private var detached = false
    @ObservationIgnored private var corrections: Task<Void, Never>?
    @ObservationIgnored private var stopRequested = false
    public private(set) var confirmedAnswers = 0
    @ObservationIgnored private var live: ChatTurn?
    @ObservationIgnored private var paintPlanned = false
    @ObservationIgnored private var work: Task<Void, Never>?
    @ObservationIgnored private var turnKey: UUID?
    @ObservationIgnored private var granted: [Approval] = []
    @ObservationIgnored private var isBackFromBrowser = false
    @ObservationIgnored private let room: WaitingRoom

    public init(service: any LukasService, conversationId: Int? = nil, language: String, room: WaitingRoom = WaitingRoom()) {
        self.room = room
        self.service = service
        self.conversationId = conversationId
        self.language = language
        if let conversationId { waiting = room[conversationId] }
    }

    public var isBusy: Bool { turn != nil || isCatchingUp }
    public var openApprovals: [Approval] { approvals.filter(\.isOpen) }
    public var canSend: Bool {
        !isBusy && !isUploading && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty)
    }

    // MARK: Waiting

    /// The draft is text that can wait until he is done. Files go out with a message of their own.
    public var canWait: Bool { isBusy && !isPlanTurn && canQueueFollowUp() && pending.isEmpty && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    public func wait() {
        guard canWait else { return }
        let newest = max(messages.map(\.id).max() ?? 0, live?.savedMessageId ?? 0, joined.last?.id ?? 0)
        var item = WaitingMessage(draft.trimmingCharacters(in: .whitespacesAndNewlines), after: newest)
        draft = ""
        switch FollowUp(item.text) {
        case .stop: stop()
        case .queue: waiting.append(item)
        case .correct:
            item.target = turnKey
            // If delivery is already too late, corrections still precede unrelated jobs.
            let place = waiting.firstIndex { $0.state == .waiting && FollowUp($0.text) == .queue } ?? waiting.endIndex
            waiting.insert(item, at: place)
            if live?.isSaved == true { deliverCorrections() }
        }
    }

    private func deliverCorrections() {
        guard !isPlanTurn, canQueueFollowUp(), let id = conversationId, let key = turnKey, !stopRequested else { return }
        for item in waiting where item.state == .waiting && item.target == key {
            mark(item.id, .adding)
            let previous = corrections
            corrections = Task { [weak self, service, language] in
                await previous?.value
                guard let self, self.turnKey == key, self.conversationId == id, !self.stopRequested,
                      self.waiting.contains(where: { $0.id == item.id && $0.state == .adding }) else { return }
                guard self.canQueueFollowUp() else { return self.mark(item.id, .held) }
                do { try await service.correct(item.text, key: item.id, to: id, turn: key, language: language) }
                catch {
                    guard self.turnKey == key, !self.stopRequested,
                          self.waiting.contains(where: { $0.id == item.id && $0.state == .adding }) else { return }
                    self.mark(item.id, .waiting)
                }
            }
        }
    }

    private func mark(_ id: UUID, _ state: WaitingMessage.State) {
        waiting = waiting.map { var item = $0; if item.id == id { item.state = state }; return item }
    }

    /// Right into the running answer. Without one it goes out as a message now.
    public func sendNow(_ item: WaitingMessage) {
        guard !isPlanTurn, canQueueFollowUp() else { return }
        guard isBusy, let id = conversationId else { return begin(item, byItself: false) }
        guard item.canJoin, item.state != .adding, item.state != .sending else { return }
        mark(item.id, .adding)
        let target = turnKey
        Task { [weak self, service, language] in
            guard let self, self.waiting.contains(where: { $0.id == item.id && $0.state == .adding }) else { return }
            guard self.turnKey == target, self.isBusy, !self.isPlanTurn, self.canQueueFollowUp() else { return self.mark(item.id, .held) }
            // Too late or no connection: it goes out by itself after this answer.
            do { try await service.add(item.text, key: item.id, to: id, language: language) } catch {
                guard self.waiting.contains(where: { $0.id == item.id && $0.state == .adding }) else { return }
                self.mark(item.id, .waiting)
                self.continueWaiting()
            }
        }
    }

    public func remove(_ item: WaitingMessage) { waiting.removeAll { $0.id == item.id } }
    public func edit(_ item: WaitingMessage) {
        remove(item)
        draft = draft.isEmpty ? item.text : draft + "\n\n" + item.text
    }

    private func begin(_ item: WaitingMessage, byItself: Bool) {
        guard !isBusy else { return }
        guard canQueueFollowUp() else { return mark(item.id, .held) }
        mark(item.id, .sending)
        begin(item.text, files: [], approval: nil, isDraft: false, waited: byItself)
    }

    // MARK: Cards

    /// The steps of the running answer, or of the last one.
    private var steps: [WorkStep] {
        if let turn { return turn.entries.compactMap { if case .step(let step) = $0 { step } else { nil } } }
        return messages.last?.role == .assistant ? messages.last?.steps ?? [] : []
    }
    /// Lukas needs a hand in his browser.
    public var handover: Handover? { steps.reversed().lazy.compactMap { Handover(step: $0, conversation: self.conversationId) }.first }
    /// The browser session of this conversation, if he works or worked in one just now.
    public var browserSession: String? {
        handover?.session ?? turn?.runningTool.flatMap { WorkStep.browserSession(tool: $0.tool, input: $0.input) }
            ?? steps.reversed().lazy.compactMap(\.browserSession).first
    }
    /// What Lukas wants to know before he goes on.
    public var clarification: Clarification? {
        isBusy ? nil : steps.reversed().lazy.compactMap { Clarification(step: $0, conversation: self.conversationId) }.first
    }

    public func answer(_ question: Clarification, with answers: [String]) {
        guard !isBusy, question.id == clarification?.id, answers.count == question.questions.count, mayAsk() else { return }
        begin(Clarification.reply(answers, language: language), files: [], approval: nil, isDraft: false)
    }

    /// The browser is back with Lukas. He looks at the page and goes on with the task.
    public func finishedInBrowser() {
        isBackFromBrowser = true
        continueWaiting()
    }

    // MARK: Loading

    public func load() async {
        guard let id = conversationId, turn == nil, !isPlanTurn, !detached else { return }
        isLoading = messages.isEmpty
        defer { isLoading = false }
        do {
            let detail = try await service.conversation(id)
            guard conversationId == id, turn == nil, !isPlanTurn, !detached else { return }
            take(detail)
            problem = nil
            await loadSides(id)
            guard conversationId == id, turn == nil, !isPlanTurn, !detached else { return }
            // A re-opened subscription task is always recovered by saved IDs,
            // even if the user has since changed the funding picker.
            if let last = messages.last, last.role == .user, last.modell?.planCloud == true,
               let raw = last.modell?.personalTurn,
               let key = UUID(uuidString: raw), let planTransport, !isCatchingUp {
                let latest = try? await planTransport.continuation(.status, in: id)
                guard conversationId == id, turn == nil, !isPlanTurn, !detached,
                      messages.last?.id == last.id, !Task.isCancelled else { return }
                if let latest, latest.matches(key, saved: last.id) {
                    followPlan(planTransport, latest, key: key, message: last)
                    return
                }
                // Never attach a different session's task to generic catch-up.
                problem = .notConfirmed
                return
            }
            if detail.laeuft == true { if !isCatchingUp { catchUp(after: messages.last { $0.role == .user }?.id ?? 0) } } else if !waiting.isEmpty { continueWaiting() }
        } catch {
            guard conversationId == id, turn == nil, !isPlanTurn, !detached else { return }
            if case .server(status: 404, message: _) = Self.reason(error) {
                title = ""; messages = []; attachments = []; pending = []; approvals = []; waiting = []
            }
            if messages.isEmpty { problem = .couldNotLoad(Self.reason(error)) }
        }
    }

    private func followPlan(_ api: any PlanTransport, _ snapshot: PlanSnapshot, key: UUID, message: Message) {
        guard let id = conversationId, !isBusy else { return }
        holdWaiting()
        let observer = CloudPlanTask(api: api, turn: key, language: language, saved: message.id)
        observer.pause = pause
        let route = observer.route(initial: snapshot)
        planTurn = route
        turnKey = key
        isCatchingUp = true
        stopRequested = false
        onFlow?(.reconnecting)
        work = Task {
            // The question is already in messages. Keep it there exactly once.
            var result = ChatTurn(question: message.content)
            result.apply(.saved(messageId: message.id))
            try? await route.run(id) { event in result.apply(event) }
            guard turnKey == key, planTurn === route else { return }
            await finishPlan(result, broken: nil, key: key, giveBack: {})
            isCatchingUp = false
        }
    }

    private func take(_ detail: ConversationDetail) {
        title = detail.title
        messages = detail.messages.filter { $0.role != .system }
        waiting = WaitingMessage.settle(waiting, with: messages, isOver: false)
        markSeen()
    }

    // MARK: Looked at

    /// Somebody has this conversation in front of them. An answer that arrives meanwhile is not marked as new.
    public var isInView = false { didSet { if isInView { markSeen() } } }
    @ObservationIgnored public var onSeen: ((Int) -> Void)?
    @ObservationIgnored private var seen = 0
    private func markSeen() {
        guard isInView, let id = conversationId, let newest = messages.last(where: { $0.role == .assistant })?.id, newest > seen else { return }
        let before = seen
        seen = newest
        onSeen?(id)
        Task { [weak self, service] in
            do { try await service.see(message: newest, in: id) } catch { if self?.seen == newest { self?.seen = before } }
        }
    }

    private typealias Sides = (files: [ChatFile]?, requests: [Approval]?)

    private func sides(_ id: Int) async -> Sides {
        async let files = try? service.attachments(conversation: id)
        async let requests = try? service.approvals(conversation: id)
        return await (files, requests)
    }

    private func take(_ sides: Sides) {
        if let files = sides.files {
            attachments = files
            let known = Set(pending.map(\.id))
            pending = files.filter { known.contains($0.id) && $0.messageId == nil }
        }
        if let requests = sides.requests { approvals = requests }
    }

    private func loadSides(_ id: Int) async { take(await sides(id)) }

    // MARK: Sending

    public func send() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canSend, mayAsk() else { return }
        // Files alone are allowed. The server needs a sentence with them.
        let fallback = language == "de" ? "Sieh dir das bitte an." : "Please take a look at this."
        begin(text.isEmpty ? fallback : text, files: pending, approval: nil, isDraft: true)
    }

    /// Asked once. Without an answer the choice is simply not there.
    public func readHelpers() async {
        guard helpers.isEmpty, let found = try? await service.agents() else { return }
        helpers = found
    }

    /// The same words once more, this time for one of the agents. The answer comes into this conversation.
    public func pass(_ message: Message, to agent: Agent) {
        guard !isBusy, message.role == .user, mayAsk() else { return }
        begin(AgentCall(agent: agent.id, task: AgentCall(message.content)?.task ?? message.content).text, files: [], approval: nil, isDraft: false)
    }

    private func begin(_ text: String, files: [ChatFile], approval: Approval?, isDraft: Bool, waited: Bool? = nil) {
        let keptDraft = draft, notice = isDraft ? about : nil
        let message = OutgoingMessage(text: text, attachments: files.map(\.id), approval: approval?.id, notice: notice?.id, language: language, choice: choice, hasWaited: waited ?? false)
        // Only Lukas has a queue. Its messages, including a manual "Send now",
        // keep their original destination even if the picker has since changed.
        planTurn = waited == nil ? selectPlanTurn?(message) : nil
        if isPlanTurn { holdWaiting() }
        detached = false
        if isDraft { draft = ""; pending = []; about = nil }
        problem = nil
        stopRequested = false
        onFlow?(.started)
        sent = (files, notice)
        let start = ChatTurn(question: text)
        live = start
        turn = start
        turnKey = message.turn
        work = Task {
            await run(message, files: files, notice: notice, restore: isDraft ? keptDraft : nil)
        }
    }

    private func run(_ message: OutgoingMessage, files: [ChatFile], notice: Notice?, restore: String?) async {
        func giveBack() {
            guard let restore else { return }
            if draft.isEmpty { draft = restore }
            else if isPlanTurn, !restore.isEmpty { draft = restore + "\n\n" + draft }
            pending = files
            if about == nil { about = notice }
        }
        let newestBefore = messages.map(\.id).max() ?? 0
        var broken: LukasError?
        do {
            try Task.checkCancellation()
            let id = try await conversation(about: notice)
            guard turnKey == message.turn else { return }
            if stopRequested {
                giveBack()
                finishTurn()
                return
            }
            if let planTurn {
                try await planTurn.run(id) { [weak self] event in
                    guard let self, self.turnKey == message.turn, self.planTurn != nil else { return }
                    self.apply(event)
                }
            } else {
                for try await event in service.send(message, to: id) {
                    guard turnKey == message.turn else { return }
                    apply(event)
                }
            }
        } catch is CancellationError {
        } catch { broken = Self.reason(error) }
        // resume() or close() took over. This turn must not report anything any more.
        guard turnKey == message.turn else { return }

        let result = live ?? ChatTurn(question: message.text)
        if isPlanTurn {
            await finishPlan(result, broken: broken, key: message.turn, giveBack: giveBack)
            return
        }
        if let failure = result.failure {
            onFlow?(.failed)
            finishTurn()
            problem = .failed(failure)
            if !result.isSaved { giveBack() } else { await load() }
        } else if result.isDone {
            // Read back what was saved before the live copy goes away, so nothing flickers.
            await finishSaved()
        } else if result.isSaved {
            finishTurn()
            catchUp(after: result.savedMessageId ?? 0)
        } else {
            finishTurn()
            let certain: Bool
            if case .server? = broken { certain = true } else { certain = broken == .unauthorized || conversationId == nil }
            if certain {
                giveBack()
                onFlow?(.failed)
                problem = .notSent(broken ?? .offline)
            } else if let id = conversationId, let detail = try? await service.conversation(id),
                      let last = detail.messages.last(where: { $0.role == .user }), last.content == message.text, last.id > newestBefore {
                // Only the confirmation got lost. The message is there.
                take(detail)
                catchUp(after: last.id)
            } else {
                giveBack()
                onFlow?(.unconfirmed)
                problem = .notConfirmed
            }
        }
        continueWaiting()
    }

    /// A new conversation exists only with its first message, not with every tap on "New".
    private func conversation(about notice: Notice? = nil) async throws -> Int {
        if let conversationId { return conversationId }
        let time = Date.now.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits).locale(Locale(identifier: "de_DE")))
        let name = notice.map { (language == "de" ? "Rückfrage: " : "Question: ") + $0.betreff.prefix(80) } ?? "Chat \(time)"
        let created = try await service.createConversation(title: name)
        conversationId = created.id
        room[created.id] = waiting
        title = created.title
        return created.id
    }

    private func apply(_ event: ChatEvent) {
        live?.apply(event)
        writing.set(live?.reply ?? "", isComplete: { if case .answer = event { true } else { false } }())
        switch event {
        case .saved where isPlanTurn:
            paint()
        case .saved:
            waiting.removeAll { $0.state == .sending }
            if stopRequested, let id = conversationId, let key = turnKey {
                Task { try? await service.stop(conversation: id, turn: key) }
            } else { deliverCorrections() }
            paint()
        case .joined(let key, let id):
            if let item = waiting.first(where: { $0.id.uuidString.lowercased() == key }) {
                joined.append((id, item.text))
                remove(item)
            }
        case .text where turn?.reply.isEmpty == false && turn?.phase == .writing:
            break
        case .thought where turn?.phase == live?.phase:
            // Many small pieces a second. Drawing the page for each of them would make the phone warm.
            guard !paintPlanned else { return }
            paintPlanned = true
            Task { [weak self] in
                try? await Task.sleep(for: .milliseconds(250))
                self?.paint()
            }
        case .step(let step):
            paint()
            // A stopped step can mean that Lukas needs a yes for it.
            if !isPlanTurn, !step.ok, let id = conversationId { Task { [weak self] in await self?.refreshApprovals(id) } }
        default:
            paint()
        }
    }

    private func paint() {
        paintPlanned = false
        if let live { turn = live }
    }

    private func finishTurn() {
        if let live, let model = live.model { lastUsed = (model, live.depth, live.ownServer) }
        live = nil
        planTurn = nil
        turn = nil
        turnKey = nil
        corrections = nil
        joined = []
        writing.clear()
    }

    /// After device execution or explicit cloud handoff, check the same chat.
    /// Read the transcript once, including after a lost save acknowledgement.
    private func finishPlan(_ result: ChatTurn, broken: LukasError?, key: UUID, giveBack: @MainActor () -> Void) async {
        defer { finishTurn() }
        guard !detached else { return }
        var saved = result.savedMessageId
        var detail: ConversationDetail?
        if let id = conversationId {
            // Stopping generation cancels its task. The read still needs to see
            // the already saved question, particularly for a local conversation.
            detail = try? await Task { [service] in try await service.conversation(id) }.value
            guard !detached else { return }
            if let detail {
                if saved == nil {
                    // Equal prompts in adjacent turns are common. Never attribute a
                    // previous answer or another device's submission by text alone.
                    saved = detail.messages.last(where: {
                        $0.role == .user && $0.modell?.personalTurn?.lowercased() == key.uuidString.lowercased()
                    })?.id
                }
                if !Task.isCancelled, result.isDone { await writing.finish() }
                let extras = await sides(id)
                guard !detached else { return }
                take(detail)
                take(extras)
            }
        }
        // An ambiguous handoff must never turn back into a sendable duplicate.
        if saved == nil && cloudTask?.submitted != true { giveBack() }
        guard !stopRequested else {
            if cloudTask != nil, let failure = result.failure { problem = .failed(failure) }
            return
        }
        if let failure = result.failure {
            problem = .failed(failure)
        } else if let saved {
            guard let detail else {
                problem = .couldNotLoad(.offline)
                onFlow?(.unconfirmed)
                return
            }
            if cloudTask != nil, !detail.messages.contains(where: {
                $0.id == saved && $0.role == .user && $0.modell?.planCloud == true &&
                    $0.modell?.personalTurn?.lowercased() == key.uuidString.lowercased()
            }) {
                problem = .notConfirmed
                onFlow?(.unconfirmed)
                return
            }
            let next = detail.messages.first { $0.id > saved && $0.role != .system }
            if result.isDone, next?.role == .assistant, next?.content.isEmpty == false {
                onFlow?(.answerSaved)
                confirmedAnswers += 1
                return
            }
            problem = .noAnswer
        } else if conversationId == nil || broken == .unauthorized {
            problem = .notSent(broken ?? .offline)
        } else if case .server? = broken {
            problem = .notSent(broken ?? .offline)
        } else {
            onFlow?(.unconfirmed)
            problem = .notConfirmed
            return
        }
        onFlow?(.failed)
    }

    private func finishSaved() async {
        guard let id = conversationId else { return finishTurn() }
        let key = turnKey, saved = live?.savedMessageId
        if let detail = try? await service.conversation(id) {
            let sides = await sides(id)
            await writing.finish()
            guard conversationId == id, key == turnKey else { return }
            finishTurn()
            take(detail)
            take(sides)
            if let saved, let last = messages.last, last.role == .assistant, last.id > saved,
               !last.content.isEmpty, !stopRequested {
                onFlow?(.answerSaved)
                confirmedAnswers += 1
            }
        } else {
            let answered = live
            finishTurn()
            catchUp(after: answered?.savedMessageId ?? 0)
        }
    }

    public func stop() {
        guard isBusy, !isPlanTurn || !stopRequested else { return }
        stopRequested = true
        onFlow?(.stopRequested)
        if let planTurn {
            planTurn.stop()
            work?.cancel()
            return
        }
        let key = turnKey, service = service
        // After a stop nothing goes out by itself any more. What was handed over is looked up once more.
        waiting = waiting.map { var item = $0; if item.state != .sending { item.state = item.state == .adding ? .sending : .held }; return item }
        guard let id = conversationId else { return }
        // Lukas answers a stop with a last sentence. The open line stays, so that it arrives.
        Task { try? await service.stop(conversation: id, turn: key) }
    }

    /// When the screen goes away. Lukas keeps working on the server.
    public func close() {
        if isBusy { onFlow?(.leftWhileBusy) }
        if isPlanTurn {
            isInView = false
            detached = true
            if cloudTask != nil { work?.cancel() } // detach only, no server Stop
            return
        }
        finishTurn()
        isCatchingUp = false
        work?.cancel()
        work = nil
    }

    /// Back from the background, or a different network: the open line may be dead without notice.
    public func resume() {
        guard !isPlanTurn else { return }
        guard conversationId != nil, let live, live.isSaved, !live.isDone else {
            if turn == nil { Task { await load() } }
            return
        }
        let saved = live.savedMessageId ?? 0
        finishTurn()
        work?.cancel()
        catchUp(after: saved)
    }

    // MARK: Catching up

    private func catchUp(after saved: Int) {
        guard let id = conversationId else { return }
        onFlow?(.reconnecting)
        isCatchingUp = true
        work = Task { [weak self] in
            var quiet = 0
            while !Task.isCancelled {
                guard let self else { return }
                let detail = try? await self.service.conversation(id)
                guard !Task.isCancelled, self.conversationId == id else { return }
                if let detail {
                    let answered = detail.messages.contains { $0.role == .assistant && $0.id > saved }
                    if detail.laeuft != true {
                        quiet += 1
                        if answered || quiet >= 3 {
                            self.take(detail)
                            await self.loadSides(id)
                            self.isCatchingUp = false
                            if !answered { self.problem = .noAnswer }
                            self.onFlow?(answered ? .answerSaved : .unconfirmed)
                            self.continueWaiting()
                            return
                        }
                    } else {
                        quiet = 0
                        self.take(detail)
                        await self.refreshApprovals(id)
                    }
                }
                try? await Task.sleep(for: self.pause)
            }
            self?.isCatchingUp = false
        }
    }

    // MARK: Decisions

    private func refreshApprovals(_ id: Int) async {
        if let rows = try? await service.approvals(conversation: id), conversationId == id { approvals = rows }
    }

    public func decide(_ approval: Approval, _ decision: ApprovalDecision) async {
        do {
            let saved = try await service.decide(approval.id, decision)
            approvals = approvals.map { $0.id == saved.id ? saved : $0 }
            if decision != .deny {
                granted.append(approval)
            }
            continueWaiting()
        } catch {
            onFlow?(.approvalFailed)
            problem = .decisionFailed
            if let id = conversationId { await refreshApprovals(id) }
        }
    }

    /// The yes was given on the card. This only tells Lukas to carry on with exactly that action.
    private func continueWaiting() {
        guard !isBusy else { return }
        guard canQueueFollowUp() else {
            holdWaiting()
            return
        }
        if isBackFromBrowser {
            isBackFromBrowser = false
            return begin(language == "de" ? "Ich bin im Browser fertig." : "I'm done in the browser.", files: [], approval: nil, isDraft: false)
        }
        waiting = WaitingMessage.settle(waiting, with: messages, isOver: true)
        guard !granted.isEmpty else {
            // What Lukas asks comes first.
            if problem == nil, openApprovals.isEmpty, clarification == nil, handover == nil, let next = waiting.first, next.state == .waiting { begin(next, byItself: true) }
            return
        }
        let next = granted.removeFirst()
        let action = ToolLabels.label(next.tool, .request, language: language)
        begin(language == "de" ? "Freigabe #\(next.id) erteilt: \(action)" : "Approval #\(next.id) granted: \(action)", files: [], approval: next, isDraft: false)
    }

    private func holdWaiting() {
        waiting = waiting.map { var item = $0; item.state = .held; return item }
        granted.removeAll()
        isBackFromBrowser = false
    }

    public func decideFrontier(_ card: FrontierCard, allow: Bool, model: String? = nil) async {
        guard let id = conversationId else { return }
        do {
            let updated = try await service.decideFrontier(card, in: id, allow: allow, model: model, language: language)
            live?.update(frontier: updated)
            paint()
        } catch {
            // The turn went on without an answer.
            let current = try? await service.frontierCard(in: id)
            live?.update(frontier: current ?? nil)
            paint()
        }
    }

    public func rate(_ message: Message, good: Bool, note: String = "") async -> Bool {
        do {
            try await service.rate(message: message.id, in: message.conversationId, good: good, note: note)
            ratings[message.id] = good
            return true
        } catch { return false }
    }

    // MARK: Files

    public func attach(_ files: [FileToSend]) async {
        guard !files.isEmpty, !isUploading, !isPlanTurn else { return }
        onFlow?(.uploadStarted)
        isUploading = true
        defer { isUploading = false }
        do {
            let id = try await conversation()
            pending += try await service.upload(Array(files.prefix(5)), to: id)
            onFlow?(.uploaded)
        } catch {
            onFlow?(.uploadFailed)
            problem = .notSent(Self.reason(error))
        }
    }

    public func detach(_ attachment: ChatFile) async {
        pending.removeAll { $0.id == attachment.id }
        try? await service.removeAttachment(attachment.id)
    }

    public func files(of message: Message) -> [ChatFile] { attachments.filter { $0.messageId == message.id } }

    public static func reason(_ error: any Error) -> LukasError { error as? LukasError ?? .offline }
}

/// What waits for a person: approvals and messages from Lukas.
@MainActor @Observable
public final class InboxModel {
    public private(set) var approvals: [Approval] = []
    public private(set) var notices: [Notice] = []
    public private(set) var isLoaded = false
    public private(set) var error: LukasError?
    public private(set) var busy: Set<String> = []
    public var decisionFailed = false

    public let service: any LukasService
    public init(service: any LukasService) { self.service = service }

    public var openApprovals: [Approval] { approvals.filter(\.isOpen) }
    public var openNotices: [Notice] {
        notices.filter(\.isOpen).sorted { ($0.dringend ? 0 : 1, $1.createdAt) < ($1.dringend ? 0 : 1, $0.createdAt) }
    }
    public var decided: [Approval] { approvals.filter { !$0.isOpen } }
    /// What Lukas asks or tells, without the daily reports.
    public var messages: [Notice] { openNotices.filter { $0.report == nil } }
    /// The unread daily reports, newest day first. A day that counts as open stands on top.
    public var reports: [Notice] {
        openNotices.filter { $0.report != nil }.sorted { ($0.isUnsettled ? 1 : 0, $0.report?.day ?? "") > ($1.isUnsettled ? 1 : 0, $1.report?.day ?? "") }
    }
    /// What waits for a person. A daily report does so only if an action ended without a clear result.
    public var count: Int { openApprovals.count + messages.count + reports.count(where: \.isUnsettled) }

    public func load() async {
        do {
            async let requests = service.approvals(conversation: nil)
            async let messages = service.notices()
            (approvals, notices) = try await (requests, messages)
            isLoaded = true
            error = nil
        } catch { self.error = ChatModel.reason(error) }
    }

    public func decide(_ approval: Approval, _ decision: ApprovalDecision) async {
        await act("a\(approval.id)") { try await $0.decide(approval.id, decision) }
    }
    public func answer(_ notice: Notice, _ text: String) async -> Bool {
        await act("n\(notice.id)") { try await $0.answer(notice: notice.id, text: text) }
    }
    public func markRead(_ notice: Notice) async {
        await act("n\(notice.id)") { try await $0.markRead(notice: notice.id) }
    }
    public func markReportsRead() async {
        let all = reports.map(\.id)
        await act("reports") { service in for id in all { try await service.markRead(notice: id) }; return true }
    }

    @discardableResult
    private func act<Result: Sendable>(_ key: String, _ action: (any LukasService) async throws -> Result) async -> Bool {
        guard !busy.contains(key) else { return false }
        busy.insert(key)
        defer { busy.remove(key) }
        var done = true
        do { _ = try await action(service) } catch { done = false; decisionFailed = true }
        await load()
        return done
    }
}
