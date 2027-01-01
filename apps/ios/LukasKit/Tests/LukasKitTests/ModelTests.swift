// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor private func until(_ what: String, _ condition: () -> Bool) async {
    for _ in 0..<400 where !condition() { try? await Task.sleep(for: .milliseconds(5)) }
    #expect(condition(), "\(what) did not happen")
}

/// The demo, with a line that can break at a chosen place.
private final class Shaky: LukasService, @unchecked Sendable {
    enum Cut { case none, beforeArrival, afterArrival, afterSaved, failedAfterSave, refused }
    let demo: DemoLukas
    init(pace: Double = 0) { demo = DemoLukas(language: "en", pace: pace) }
    var reviews: [ActionReview] = []
    var reviewed: [Int] = []
    func actionReviews(in conversation: Int) async throws -> [ActionReview] { reviews }
    func review(_ action: ActionReview, as outcome: ReviewOutcome) async throws {
        reviewed.append(action.id)
    }
    var cut: Cut = .none
    /// A slow line for the files of a conversation.
    var slowFiles = Duration.zero
    var sent: [OutgoingMessage] = []
    var isDemo: Bool { true }

    func send(_ message: OutgoingMessage, to conversation: Int) -> AsyncThrowingStream<ChatEvent, any Error> {
        sent.append(message)
        let cut = cut, demo = demo
        return AsyncThrowingStream { continuation in
            Task {
                do {
                    switch cut {
                    case .refused: throw LukasError.server(status: 409, message: "busy")
                    case .beforeArrival: throw LukasError.offline
                    default: break
                    }
                    for try await event in demo.send(message, to: conversation) {
                        if cut == .afterArrival { continue }
                        continuation.yield(event)
                        if cut == .failedAfterSave, case .saved = event {
                            continuation.yield(.failure("No model available"))
                            continuation.finish()
                            return
                        }
                        // A disconnected client must not stop the demo server from saving its reply.
                        if cut == .afterSaved, case .saved = event { continuation.finish() }
                    }
                    if cut == .afterArrival { throw LukasError.offline }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
        }
    }
    func status() async throws -> LukasStatus { try await demo.status() }
    func waiting() async throws -> Waiting { try await demo.waiting() }
    func brain() async throws -> Brain { try await demo.brain() }
    func providers() async throws -> [AIProvider] { try await demo.providers() }
    func goals() async throws -> [Goal] { try await demo.goals() }
    func reports(goal: Int) async throws -> [GoalReport] { try await demo.reports(goal: goal) }
    func save(goal: GoalDraft, as id: Int?) async throws -> Goal { try await demo.save(goal: goal, as: id) }
    func move(goal: Int, _ step: GoalStep) async throws -> Goal { try await demo.move(goal: goal, step) }
    func run(goal: Int) async throws -> Goal { try await demo.run(goal: goal) }
    func answer(goal: Int, _ answers: [String]) async throws -> Goal { try await demo.answer(goal: goal, answers) }
    func delete(goal: Int) async throws { try await demo.delete(goal: goal) }
    func agents() async throws -> [Agent] { try await demo.agents() }
    func models() async throws -> [ModelProvider] { try await demo.models() }
    func openVoice(_ sdp: String) async throws -> VoiceConnection { try await demo.openVoice(sdp) }
    func closeVoice(_ connection: VoiceConnection) async { await demo.closeVoice(connection) }
    func usage(since midnight: Date) async throws -> UsageToday? { try await demo.usage(since: midnight) }
    func enter(balance usd: Double, for account: String) async throws { try await demo.enter(balance: usd, for: account) }
    func conversations() async throws -> [Conversation] { try await demo.conversations() }
    func createConversation(title: String) async throws -> Conversation { try await demo.createConversation(title: title) }
    func conversation(_ id: Int) async throws -> ConversationDetail {
        var detail = try await demo.conversation(id)
        if cut == .failedAfterSave {
            detail.messages.removeAll { $0.role == .assistant }
            detail.laeuft = false
        }
        return detail
    }
    func deleteConversation(_ id: Int) async throws { try await demo.deleteConversation(id) }
    func stop(conversation: Int, turn: UUID?) async throws { try await demo.stop(conversation: conversation, turn: turn) }
    func rate(message: Int, in conversation: Int, good: Bool, note: String) async throws {}
    func frontierCard(in conversation: Int) async throws -> FrontierCard? { try await demo.frontierCard(in: conversation) }
    func decideFrontier(_ card: FrontierCard, in conversation: Int, allow: Bool, model: String?, language: String) async throws -> FrontierCard? {
        try await demo.decideFrontier(card, in: conversation, allow: allow, model: model, language: language)
    }
    func approvals(conversation: Int?) async throws -> [Approval] { try await demo.approvals(conversation: conversation) }
    func decide(_ approval: Int, _ decision: ApprovalDecision) async throws -> Approval { try await demo.decide(approval, decision) }
    func notices() async throws -> [Notice] { try await demo.notices() }
    func answer(notice: Int, text: String) async throws { try await demo.answer(notice: notice, text: text) }
    func markRead(notice: Int) async throws { try await demo.markRead(notice: notice) }
    func emergencyStop() async throws -> EmergencyStop { try await demo.emergencyStop() }
    func setEmergencyStop(_ active: Bool, reason: String) async throws -> EmergencyStop { try await demo.setEmergencyStop(active, reason: reason) }
    func attachments(conversation: Int) async throws -> [ChatFile] {
        if slowFiles > .zero { try? await Task.sleep(for: slowFiles) }
        return try await demo.attachments(conversation: conversation)
    }
    func upload(_ files: [FileToSend], to conversation: Int) async throws -> [ChatFile] { try await demo.upload(files, to: conversation) }
    func removeAttachment(_ id: Int) async throws { try await demo.removeAttachment(id) }
    func content(of attachment: ChatFile) async throws -> Data { try await demo.content(of: attachment) }
}

@MainActor @Suite struct ChatFlow {
    private func model(_ service: Shaky, _ id: Int? = nil) -> ChatModel {
        let model = ChatModel(service: service, conversationId: id, language: "en")
        model.pause = .milliseconds(5)
        return model
    }

    @Test func sendsAndShowsWhatWasSaved() async {
        let chat = model(Shaky())
        chat.draft = "  How much revenue?  "
        chat.send()
        #expect(chat.draft.isEmpty && chat.isBusy && chat.turn?.question == "How much revenue?")
        await until("the answer") { !chat.isBusy }
        #expect(chat.messages.map(\.role) == [.user, .assistant])
        #expect(chat.messages.last?.content.contains("18,420") == true)
        #expect(chat.title == "How much revenue?" && chat.problem == nil)
    }

    @Test func whoeverMayNotAskKeepsTheText() async {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0), language: "en")
        var asked = 0, may = false
        chat.mayAsk = { asked += 1; return may }
        chat.draft = "What shall I cook tomorrow?"
        chat.send(); chat.send()
        #expect(asked == 2 && chat.draft == "What shall I cook tomorrow?" && chat.messages.isEmpty && !chat.isBusy)
        may = true
        chat.send()
        await until("the answer") { !chat.isBusy }
        #expect(chat.draft.isEmpty && chat.messages.map(\.role) == [.user, .assistant])
    }

    @Test func aQuestionKnowsItsModelAndGoesToAnAgent() async throws {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0), language: "en")
        chat.draft = "Compare three ovens"
        chat.send()
        await until("the answer") { !chat.isBusy }
        let first = try #require(chat.messages.first)
        #expect(first.modell?.auto == true && first.modell?.modell == "demo:large")
        await chat.readHelpers()
        let helper = try #require(chat.helpers.first)
        chat.pass(first, to: helper)
        await until("the agent's answer") { !chat.isBusy }
        let last = try #require(chat.messages.last { $0.role == .user })
        #expect(last.content == "/agent \(helper.id) Compare three ovens" && AgentCall(last.content)?.task == "Compare three ovens")
        #expect(AgentCall("/agent writer") == nil && AgentCall("/agent @Writer  two  words ")?.agent == "writer" && AgentCall("Say /agent x y") == nil)
    }

    @Test func onlyNewConfirmedRepliesCountAndNoTextLeavesTheTurn() async {
        let service = Shaky(), chat = model(service)
        let journal = LocalDiagnostics()
        journal.enable(true)
        chat.onFlow = { journal.record($0) }
        chat.draft = "Private customer 12345"
        chat.send()
        await until("confirmed reply") { !chat.isBusy }
        await chat.load()
        #expect(chat.confirmedAnswers == 1)
        #expect(journal.steps.map(\.event) == [.started, .answerSaved])
        #expect(!journal.report.contains("Private"))
        service.cut = .refused
        chat.draft = "Private customer 54321"
        chat.send()
        await until("failure") { !chat.isBusy }
        #expect(chat.confirmedAnswers == 1)
        #expect(journal.steps.last?.event == .failed)
    }

    @Test func emptyMessagesAreNotSent() {
        let service = Shaky(), chat = model(service)
        chat.draft = " \n"
        chat.send()
        #expect(!chat.isBusy && service.sent.isEmpty)
    }

    @Test func aRefusedMessageComesBackAsDraft() async {
        let service = Shaky(), chat = model(service)
        service.cut = .refused
        chat.draft = "Hello"
        chat.send()
        await until("the refusal") { !chat.isBusy }
        #expect(chat.draft == "Hello" && chat.problem == .notSent(.server(status: 409, message: "busy")))
    }

    @Test func aLineThatNeverStoodGivesTheDraftBack() async {
        let service = Shaky(), chat = model(service)
        service.cut = .beforeArrival
        chat.draft = "Hello"
        chat.send()
        await until("the failure") { chat.problem != nil }
        #expect(chat.draft == "Hello" && chat.problem == .notConfirmed && chat.messages.isEmpty)
    }

    // The message arrived and only the confirmation got lost. Sending it again would do the work twice.
    @Test func aLostConfirmationIsNotSentTwice() async {
        let service = Shaky(), chat = model(service)
        service.cut = .afterArrival
        chat.draft = "Hello"
        chat.send()
        await until("the answer") { chat.messages.count == 2 && !chat.isBusy }
        #expect(chat.draft.isEmpty && chat.problem == nil && service.sent.count == 1)
    }

    @Test func aSavedMessageKeepsItsServerFailureOnReload() async {
        let service = Shaky(), chat = model(service)
        service.cut = .failedAfterSave
        chat.draft = "Summarize this statement"
        chat.send()
        await until("saved question") { !chat.isBusy && chat.messages.last?.role == .user }
        await chat.load()
        #expect(chat.problem == .failed("No model available"))
        #expect(chat.draft.isEmpty && service.sent.count == 1)
    }

    @Test func aBrokenLineWaitsForTheSavedAnswer() async {
        let service = Shaky(), chat = model(service)
        service.cut = .afterSaved
        chat.draft = "Hello"
        chat.send()
        await until("the answer") { chat.messages.count == 2 && !chat.isBusy }
        #expect(chat.problem == nil && chat.draft.isEmpty)
    }

    // Out of the pocket again: the old line must not claim that the message was lost.
    @Test func comingBackFromTheBackgroundWaitsForTheAnswer() async {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0.05), language: "en")
        chat.pause = .milliseconds(5)
        chat.draft = "revenue"
        chat.send()
        await until("the start") { chat.turn?.isSaved == true }
        chat.resume()
        #expect(chat.isCatchingUp && chat.turn == nil)
        await until("the answer") { !chat.isBusy }
        #expect(chat.messages.count == 2 && chat.problem == nil && chat.draft.isEmpty)
    }

    @Test func actionReviewIsScopedAndDoesNotSendAContinuation() async {
        let service = Shaky(), chat = model(service, 2)
        let local = ActionReview(id: 17, conversation: 2, tool: "browser_do", createdAt: Date(), revision: "v1", smsId: nil)
        let foreign = ActionReview(id: 18, conversation: 3, tool: "browser_do", createdAt: Date(), revision: "v1", smsId: nil)
        service.reviews = [foreign, local]
        await chat.load()
        chat.draft = "keep this"
        #expect(chat.actionReviews == [local])
        await chat.review(foreign, as: .absent)
        await chat.review(local, as: .done)
        await chat.review(local, as: .absent)
        #expect(service.reviewed == [17])
        #expect(chat.lastReviewed == 17 && chat.actionReviews.isEmpty)
        #expect(service.sent.isEmpty && chat.draft == "keep this")
    }

    @Test func aYesContinuesExactlyThatAction() async throws {
        let service = Shaky(), chat = model(service, 2)
        await chat.load()
        let mail = try #require(chat.openApprovals.first { $0.tool == "email_send" })
        await chat.decide(mail, .once)
        await until("the continuation") { !chat.isBusy && service.sent.count == 1 }
        #expect(service.sent[0].approval == mail.id && service.sent[0].text == "Approval #41 granted: Send email")
        #expect(!chat.openApprovals.contains { $0.id == mail.id })
    }

    @Test func aNoSendsNothing() async throws {
        let service = Shaky(), chat = model(service, 2)
        await chat.load()
        let payment = try #require(chat.openApprovals.first { $0.tool == "browser_do" })
        await chat.decide(payment, .deny)
        #expect(service.sent.isEmpty && !chat.openApprovals.contains { $0.id == payment.id })
    }

    @Test func filesTravelWithTheMessage() async {
        let service = Shaky(), chat = model(service)
        await chat.attach([FileToSend(name: "a.png", mimeType: "image/png", data: Data([1]))])
        #expect(chat.pending.count == 1 && chat.canSend)
        chat.send()
        await until("the answer") { !chat.isBusy }
        #expect(chat.pending.isEmpty && chat.files(of: chat.messages[0]).map(\.filename) == ["a.png"])
        #expect(service.sent[0].text == "Please take a look at this.")
    }

    /// The picture must not vanish between the end of the answer and the next look at the files.
    @Test func aSentPictureStaysInView() async {
        let service = Shaky(), chat = model(service)
        await chat.attach([FileToSend(name: "a.png", mimeType: "image/png", data: Data([1]))])
        service.slowFiles = .milliseconds(150)
        chat.send()
        await until("the answer") { !chat.isBusy }
        #expect(chat.files(of: chat.messages[0]).map(\.filename) == ["a.png"])
    }

    @Test func theInboxCountsAndDecides() async {
        let inbox = InboxModel(service: DemoLukas(language: "de", pace: 0))
        await inbox.load()
        #expect(inbox.count == 4 && inbox.openNotices.first?.dringend == true)
        await inbox.decide(inbox.openApprovals[0], .deny)
        #expect(await inbox.answer(inbox.openNotices[0], "Mittwoch"))
        #expect(inbox.count == 2 && inbox.notices.first { $0.id == 31 }?.antwort == "Mittwoch")
    }
}

/// Daily reports are kept apart, and only a day with an unclear result counts.
@MainActor @Suite struct DailyReports {
    @Test(arguments: ["de", "en"]) func theyAreReadAtOnce(language: String) async {
        let inbox = InboxModel(service: DemoLukas(language: language, pace: 0))
        await inbox.load()
        #expect(inbox.reports.count == 3 && inbox.reports.map(\.id) == [20, 21, 22])
        #expect(inbox.reports.filter { !$0.isDailyReport }.isEmpty)
        #expect(inbox.reports.map { $0.report?.toCheck } == [0, 1, 0])
        #expect(inbox.messages.map(\.id) == [31])
        let before = inbox.count
        await inbox.markRead(inbox.reports[0])
        #expect(inbox.count == before && inbox.reports.count == 2)
        await inbox.markReportsRead()
        #expect(inbox.reports.isEmpty && inbox.count == before && inbox.messages.count == 1 && !inbox.decisionFailed)
    }

    @Test func onlyAnUnclearResultWaits() async throws {
        var report = try #require(await DemoLukas(language: "en", pace: 0).notices().first { $0.report?.toCheck == 1 })
        #expect(!report.isUnsettled)
        report.report?.toSettle = 1
        #expect(report.isUnsettled)
    }

    @Test func theServersNumbersAreUnderstood() throws {
        let facts = #"{"day":"2026-12-29","toCheck":2,"notes":["a","b"],"actions":3,"approvals":1,"chats":6,"callsIn":2,"callsOut":1,"requests":1,"modelCalls":40}"#
        let report = try JSONDecoder().decode(ReportFacts.self, from: Data(facts.utf8))
        let day = try #require(report.date)
        #expect(Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: day) == DateComponents(year: 2026, month: 12, day: 29))
        #expect(ReportFacts(day: "x", toCheck: 0, notes: [], actions: 0, approvals: 0, chats: 0, callsIn: 0, callsOut: 0, requests: 0, modelCalls: 0).date == nil)
    }
}

@MainActor @Suite struct DemoFlow {
    @Test(arguments: ["de", "en"]) func theFrontierQuestionCanBeAnswered(language: String) async {
        let chat = ChatModel(service: DemoLukas(language: language, pace: 0.02), language: language)
        chat.draft = "Plan"
        chat.send()
        await until("the card") { chat.turn?.frontier?.isOpen == true }
        if let card = chat.turn?.frontier { await chat.decideFrontier(card, allow: true) }
        #expect(chat.turn?.frontier?.status == "erlaubt" || !chat.isBusy)
        await until("the answer") { !chat.isBusy }
        #expect(chat.messages.last?.content.contains(language == "de" ? "stärkere Modell" : "stronger model") == true)
    }

    /// The orders of the start page, word for word: what goes outside waits for a yes, and nothing happens before it.
    @Test(arguments: ["de", "en"], [(0, "browser_do", 6), (1, "ruf_an", 2), (2, nil, 4)] as [(Int, String?, Int)])
    func theOrdersOfTheStartPageAreUnderstood(language: String, order: (index: Int, tool: String?, steps: Int)) async throws {
        let chat = ChatModel(service: DemoLukas(language: language, pace: 0), language: language)
        chat.draft = DemoLukas.orders(language: language)[order.index].text
        chat.send()
        await until("the answer") { !chat.isBusy && chat.messages.last?.role == .assistant }
        #expect(chat.messages.last?.steps?.filter { !$0.isThought }.count == order.steps)
        guard let tool = order.tool else { return #expect(chat.openApprovals.isEmpty) }
        await until("the request") { !chat.openApprovals.isEmpty }
        let request = try #require(chat.openApprovals.first)
        #expect(request.tool == tool && chat.openApprovals.count == 1)
        // A browser plan says in one sentence what is going to happen. A call shows its details.
        let preview = ApprovalPreview(tool: request.tool, text: request.argumentsPreview)
        #expect(tool == "browser_do" ? preview.isBrowserPlan && preview.intent?.isEmpty == false && !preview.fields.isEmpty : preview.fields.count >= 2)
        await chat.decide(request, .once)
        let end = tool == "ruf_an" ? ["klingelt kein Telefon", "no phone rings"] : ["nichts wirklich online", "really goes online"]
        await until("the result") { !chat.isBusy && end.contains { chat.messages.last?.content.contains($0) == true } }
        #expect(chat.openApprovals.isEmpty)
    }

    @Test func stopEndsTheTurn() async {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0.2), language: "en")
        chat.draft = "revenue"
        chat.send()
        await until("the start") { chat.turn?.isSaved == true }
        chat.stop()
        await until("the end") { !chat.isBusy }
        #expect(chat.messages.last?.content.hasPrefix("Stopped") == true)
    }

    @Test func messagesWrittenMeanwhileWaitAndGoOutOneAfterAnother() async throws {
        let line = Shaky(), chat = ChatModel(service: line, language: "en")
        chat.draft = "  "
        #expect(!chat.canWait)
        chat.draft = "First"
        chat.wait()
        #expect(chat.waiting.isEmpty, "nobody is working")
        chat.send()
        for text in [" Second ", "Wrong", "Third"] { chat.draft = text; #expect(chat.canWait); chat.wait() }
        #expect(chat.waiting.map(\.text) == ["Second", "Wrong", "Third"] && chat.draft.isEmpty)
        chat.edit(chat.waiting[1])
        #expect(chat.draft == "Wrong")
        chat.draft = ""
        await until("all answers") { !chat.isBusy && chat.waiting.isEmpty && chat.messages.count == 6 }
        #expect(line.sent.map(\.text) == ["First", "Second", "Third"])
        #expect(line.sent.map(\.hasWaited) == [false, true, true], "a yes from before the question counts for nothing")
    }

    @Test func automaticCorrectionLeavesTheNextTaskInTheQueue() async throws {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0.05), language: "en")
        chat.draft = "revenue"
        chat.send()
        await until("first turn") { chat.turn?.isSaved == true }
        chat.draft = "Danach eine Tabelle"
        chat.wait()
        chat.draft = "Korrektur: nur Dezember"
        chat.wait()
        await until("correction joined") { chat.joined.first?.text == "Korrektur: nur Dezember" }
        #expect(chat.waiting.map(\.text) == ["Danach eine Tabelle"])
        chat.draft = "Stopp!"
        chat.wait()
        await until("stopped") { !chat.isBusy }
        #expect(chat.waiting.map(\.state) == [.held])
    }

    @Test func followUpIntent() {
        for text in ["Stopp!", "bitte abbrechen", "Please stop.", "Hör auf"] { #expect(FollowUp(text) == .stop) }
        for text in ["Nicht senden!", "Korrektur: 9 Uhr", "70 statt 90", "Don't publish", "Only December"] {
            #expect(FollowUp(text) == .correct)
        }
        for text in ["Danach eine E-Mail", "Wichtig: neuer Auftrag", "Ja", "/goal Stop", "Was heißt Stopp?"] {
            #expect(FollowUp(text) == .queue)
        }
    }

    @Test func aWaitingMessageJoinsTheRunningAnswer() async throws {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0.03), language: "en")
        chat.draft = "revenue"
        chat.send()
        await until("the start") { chat.turn?.isSaved == true }
        for text in ["Only December", "/goal Read more"] { chat.draft = text; chat.wait() }
        #expect(chat.waiting.map(\.canJoin) == [true, false])
        chat.sendNow(chat.waiting[1])
        #expect(chat.waiting[1].state == .waiting, "a command waits")
        chat.remove(chat.waiting[1])
        chat.sendNow(chat.waiting[0])
        #expect(chat.waiting[0].state == .adding)
        await until("he has read it") { !chat.joined.isEmpty }
        #expect(chat.joined.first?.text == "Only December" && chat.waiting.isEmpty)
        await until("the end") { !chat.isBusy }
        #expect(chat.messages.map(\.content).dropLast() == ["revenue", "Only December"])
        #expect(chat.messages.last?.content.contains("Only December") == true && chat.joined.isEmpty)
    }

    @Test func tooLateForThisAnswerMeansTheNextMessage() async {
        let line = Shaky(), chat = ChatModel(service: line, language: "en")
        chat.draft = "First"
        chat.send()
        chat.draft = "Second"
        chat.wait()
        await until("a conversation") { chat.conversationId != nil }
        if let item = chat.waiting.first { chat.sendNow(item) } // This line knows no way into a running answer.
        await until("both answers") { !chat.isBusy && chat.messages.count == 4 }
        #expect(line.sent.map(\.text) == ["First", "Second"] && chat.waiting.isEmpty)
    }

    @Test func afterAStopOrAFailureNothingGoesOutByItself() async throws {
        let line = Shaky(pace: 0.03), room = WaitingRoom(), chat = ChatModel(service: line, language: "en", room: room)
        chat.draft = "First"
        chat.send()
        chat.draft = "Second"
        chat.wait()
        await until("the start") { chat.turn?.isSaved == true }
        chat.stop()
        await until("the end") { !chat.isBusy }
        let item = try #require(chat.waiting.first)
        #expect(item.state == .held && line.sent.count == 1)
        line.cut = .refused
        chat.sendNow(item)
        await until("the refusal") { !chat.isBusy }
        #expect(chat.waiting.map(\.state) == [.held], "it is still there")
        chat.close()

        // Another conversation was open in between.
        line.cut = .none
        let again = ChatModel(service: line, conversationId: chat.conversationId, language: "en", room: room)
        await again.load()
        #expect(again.waiting.map(\.text) == ["Second"] && !again.isBusy)
        again.sendNow(again.waiting[0])
        await until("the answer") { !again.isBusy && again.waiting.isEmpty }
        #expect(line.sent.last?.hasWaited == false && again.messages.suffix(2).first?.content == "Second")
    }

    @Test func aQuestionAboutANoticeCarriesItAndLeavesItOpen() async throws {
        let line = Shaky(), chat = ChatModel(service: line, language: "en")
        let notice = try #require(try await line.notices().first { $0.isOpen })
        chat.about = notice
        chat.draft = "What does this mean?"
        line.cut = .refused
        chat.send()
        #expect(chat.sent.notice == notice && chat.about == nil)
        await until("the refusal") { !chat.isBusy }
        #expect(chat.about == notice, "the reference comes back with the draft")
        line.cut = .none
        chat.send()
        await until("the answer") { !chat.isBusy && chat.messages.count == 2 }
        #expect(line.sent.map(\.notice) == [notice.id, notice.id])
        #expect(chat.title == "Question: \(notice.betreff)")
        #expect(chat.messages[0].noticeId == notice.id && chat.messages[0].noticeSubject == notice.betreff)
        #expect(chat.messages[1].content.contains(notice.betreff))
        #expect(try await line.notices().contains { $0.id == notice.id && $0.isOpen })
        chat.draft = "And now?"
        chat.send()
        await until("the second answer") { !chat.isBusy && chat.messages.count == 4 }
        #expect(line.sent.last?.notice == nil)
    }
}
