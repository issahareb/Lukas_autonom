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
    enum Cut { case none, beforeArrival, afterArrival, afterSaved, refused }
    let demo = DemoLukas(language: "en", pace: 0)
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
                switch cut {
                case .refused: continuation.finish(throwing: LukasError.server(status: 409, message: "busy")); return
                case .beforeArrival: continuation.finish(throwing: LukasError.offline); return
                default: break
                }
                for try await event in demo.send(message, to: conversation) {
                    if cut == .afterArrival { continue }
                    continuation.yield(event)
                    if cut == .afterSaved, case .saved = event {
                        continuation.finish()
                    }
                }
                if cut == .afterArrival { continuation.finish(throwing: LukasError.offline) } else { continuation.finish() }
            }
        }
    }
    func status() async throws -> LukasStatus { try await demo.status() }
    func waiting() async throws -> Waiting { try await demo.waiting() }
    func brain() async throws -> Brain { try await demo.brain() }
    func providers() async throws -> [AIProvider] { try await demo.providers() }
    func models() async throws -> [ModelProvider] { try await demo.models() }
    func openVoice(_ sdp: String) async throws -> VoiceConnection { try await demo.openVoice(sdp) }
    func closeVoice(_ connection: VoiceConnection) async { await demo.closeVoice(connection) }
    func usage(since midnight: Date) async throws -> UsageToday? { try await demo.usage(since: midnight) }
    func enter(balance usd: Double, for account: String) async throws { try await demo.enter(balance: usd, for: account) }
    func conversations() async throws -> [Conversation] { try await demo.conversations() }
    func createConversation(title: String) async throws -> Conversation { try await demo.createConversation(title: title) }
    func conversation(_ id: Int) async throws -> ConversationDetail { try await demo.conversation(id) }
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
        #expect(ApprovalPreview(tool: request.tool, text: request.argumentsPreview).fields.count >= 2)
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
