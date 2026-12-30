// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

private let server = ProcessInfo.processInfo.environment["LUKAS_TEST_SERVER"]
private let code = ProcessInfo.processInfo.environment["LUKAS_TEST_CODE"] ?? ""

/// Against a real Lukas server with a simulated model, see apps/ios/scripts/live-check.mjs.
/// Without LUKAS_TEST_SERVER these tests are skipped and say so.
@MainActor @Suite(.serialized, .enabled(if: server != nil, "Needs LUKAS_TEST_SERVER"))
struct LiveServer {
    private func lukas(_ code: String = code) throws -> HTTPLukas {
        HTTPLukas(address: try ServerAddress(#require(server)), code: code, language: "de")
    }
    private func wait(_ what: String, seconds: Double = 40, _ condition: () -> Bool) async {
        let end = Date.now.addingTimeInterval(seconds)
        while !condition(), Date.now < end { try? await Task.sleep(for: .milliseconds(30)) }
        #expect(condition(), "\(what) did not happen")
    }

    @Test func aWrongCodeIsRefused() async throws {
        await #expect(throws: LukasError.unauthorized) { try await lukas("wrong").status() }
    }

    @Test func hisColourGoesToTheServerAndBack() async throws {
        let lukas = try lukas()
        #expect(try await Accent.hex(lukas.status().accent) != nil)
        try await lukas.wear(accent: 0xFF9E8A)
        #expect(try await lukas.status().accent == "#ff9e8a")
        try await lukas.wear(accent: Accent.iceHex)
        #expect(try await lukas.status().accent == "#a9c4ff")
    }

    @Test func reviewedImportOnPersonalServer() async throws {
        let server = try lukas()
        var draft = try MemoryDraft("Mara mag Zitronentee.\nMara lernt Französisch.")
        let source = try #require(OtherAI.all.first)
        #expect(try await server.importMemories(draft, from: source) == 0)
        draft.choose(1, true)
        #expect(try await server.importMemories(draft, from: source) == 1)
    }

    @Test func everyScreenGetsItsData() async throws {
        let lukas = try lukas()
        #expect(try await !lukas.status().mood.isEmpty)
        #expect(try await lukas.waiting().count >= 0)
        #expect(try await !lukas.providers().isEmpty)
        _ = try await lukas.conversations()
        _ = try await lukas.approvals(conversation: nil)
        _ = try await lukas.notices()
        let card = try #require(try await lukas.usage(since: Calendar.current.startOfDay(for: .now)))
        #expect(card.plan == nil && card.today.usd >= 0 && abs(card.now.timeIntervalSinceNow) < 60)
        await #expect(throws: LukasError.self) { try await lukas.enter(balance: -1, for: "openai") }
    }

    /// This server has no voice model. The app must hear that from it and not wait.
    @Test func aServerWithoutAVoiceSaysSo() async throws {
        let lukas = try lukas()
        await #expect(throws: LukasError.self) { try await lukas.openVoice("nonsense") }
        let error = await #expect(throws: LukasError.self) { try await lukas.openVoice("v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n") }
        guard case .server(status: 502, message: let message?) = error else { Issue.record("\(String(describing: error))"); return }
        #expect(!message.isEmpty)
        await lukas.closeVoice(VoiceConnection(sdp: "", sessionId: "unknown", closeToken: String(repeating: "a", count: 64)))
    }

    /// The whole way of a handover: no approval, the named page opens, a hand types, Lukas goes on.
    @Test func lukasHandsOverHisBrowser() async throws {
        let lukas = try lukas()
        let chat = ChatModel(service: lukas, language: "de")
        chat.draft = "Gib mir den Browser, ich melde mich selbst an."
        chat.send()
        await wait("the answer") { !chat.isBusy }
        #expect(chat.openApprovals.isEmpty)
        let handover = try #require(chat.handover)
        #expect(handover.session == "musterladen" && handover.kind == .anmeldung && handover.page == "https://shop.example/login")
        let browser = BrowserModel(service: lukas, session: handover.session)
        #expect(await browser.look())
        #expect(browser.view?.offen == false)
        await browser.take(width: 393, height: 620, opening: handover.page)
        await wait("the page") { browser.view?.bild != nil }
        #expect(browser.view?.site == "shop.example" && browser.problem == nil)
        let empty = browser.view?.bild
        browser.send(.tap(x: 0.5, y: 0.35))
        browser.send(.text("anna@example.com"))
        await wait("the typed text") { browser.view?.bild != empty }
        #expect(browser.view?.feld?.name == "E-Mail")
        // An unchanged page comes without a picture.
        #expect(await browser.look())
        #expect(browser.view?.gleich == true && browser.view?.bild != nil)
        await browser.giveBack()
        chat.finishedInBrowser()
        await wait("the way on") { !chat.isBusy && chat.messages.count == 4 }
        #expect(chat.messages.map(\.role) == [.user, .assistant, .user, .assistant] && chat.handover == nil)
        try await lukas.deleteConversation(#require(chat.conversationId))
    }

    @Test func lukasAsksBackWithAnswersToTap() async throws {
        let lukas = try lukas()
        let chat = ChatModel(service: lukas, language: "de")
        chat.draft = "Frag mich zur Einladung."
        chat.send()
        await wait("the answer") { !chat.isBusy }
        let question = try #require(chat.clarification)
        #expect(question.questions.map(\.options.count) == [2, 2] && question.questions[0].recommended == 1 && question.questions[0].options[0].note == "ruhig und klar")
        chat.answer(question, with: ["Eisblau", "Morgen"])
        await wait("the next answer") { !chat.isBusy && chat.messages.count == 4 }
        #expect(chat.messages[2].content == "Antwort auf deine Rückfrage:\n1. Antwort: Eisblau\n2. Antwort: Morgen" && chat.clarification == nil)
        try await lukas.deleteConversation(#require(chat.conversationId))
    }

    @Test func aConversationFromStartToDeletion() async throws {
        let lukas = try lukas()
        let chat = ChatModel(service: lukas, language: "de")
        chat.draft = "Sag Hallo"
        chat.send()
        await wait("the answer") { !chat.isBusy }
        #expect(chat.problem == nil)
        #expect(chat.messages.map(\.role) == [.user, .assistant])
        #expect(chat.messages.last?.content.contains("Größe und Umlaute") == true)
        #expect(chat.title == "Sag Hallo")
        #expect(await chat.rate(try #require(chat.messages.last), good: true))
        let id = try #require(chat.conversationId)
        #expect(try await lukas.conversations().contains { $0.id == id && $0.title == "Sag Hallo" })
        try await lukas.deleteConversation(id)
        #expect(try await !lukas.conversations().contains { $0.id == id })
    }

    /// The list for the menu, a chosen model with a depth, and one that is not connected.
    @Test func aChosenModelReallyAnswers() async throws {
        let lukas = try lukas(), providers = try await lukas.models()
        let model = try #require(providers.flatMap(\.models).first, "the server offers its connected models")
        let chat = ChatModel(service: lukas, language: "de")
        chat.choice = ModelChoice(model: model.id, depth: .high)
        chat.draft = "Sag Hallo"
        chat.send()
        await wait("the answer") { !chat.isBusy }
        #expect(chat.problem == nil && chat.lastUsed?.model == model.id)
        chat.choice = ModelChoice(model: "google:not-connected")
        chat.draft = "Und jetzt?"
        chat.send()
        await wait("the refusal") { !chat.isBusy && chat.problem != nil }
        let isExplained = if case .notSent(.server(status: 400, message: _?))? = chat.problem { true } else { false }
        #expect(isExplained, "the reason must arrive: \(String(describing: chat.problem))")
        #expect(chat.draft == "Und jetzt?")
    }

    @Test func aToolThatNeedsAYes() async throws {
        let chat = ChatModel(service: try lukas(), language: "de")
        chat.draft = "Speichere den Testpreis im Firmenwissen"
        chat.send()
        await wait("the request") { !chat.isBusy && !chat.openApprovals.isEmpty }
        let request = try #require(chat.openApprovals.first)
        #expect(request.tool == "firmenwissen_speichern" && request.conversationId == chat.conversationId)
        #expect(ApprovalPreview(tool: request.tool, text: request.argumentsPreview).fields.contains { $0.value.contains("Der Test kostet 1 Euro.") })
        await chat.decide(request, .once)
        await wait("the continuation") { !chat.isBusy && chat.messages.count >= 4 }
        #expect(chat.openApprovals.isEmpty)
        #expect(chat.messages.contains { $0.steps?.contains { $0.tool == "firmenwissen_speichern" && $0.ok } == true })
    }

    @Test func aLineThatBreaksInTheMiddle() async throws {
        let chat = ChatModel(service: try lukas(), language: "de")
        chat.pause = .milliseconds(300)
        chat.draft = "Antworte langsam"
        chat.send()
        await wait("the first words") { chat.turn?.reply.isEmpty == false }
        // The phone was in the pocket: the line is dead, the server keeps writing.
        chat.resume()
        #expect(chat.isCatchingUp)
        await wait("the saved answer") { !chat.isBusy }
        #expect(chat.problem == nil && chat.messages.last?.role == .assistant)
    }

    @Test func aFileArrivesUnchanged() async throws {
        let lukas = try lukas(), chat = ChatModel(service: lukas, language: "de")
        let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")!
        await chat.attach([FileToSend(name: "Foto \"1\".png", mimeType: "image/png", data: png)])
        #expect(chat.problem == nil)
        let file = try #require(chat.pending.first)
        let stored = try await lukas.content(of: file)
        #expect(file.isImage && stored == png)
        await chat.detach(file)
        let id = try #require(chat.conversationId)
        #expect(try await lukas.attachments(conversation: id).isEmpty)
    }

    @Test func theEmergencyStop() async throws {
        let lukas = try lukas()
        #expect(try await lukas.setEmergencyStop(true, reason: "Test").aktiv)
        #expect(try await lukas.emergencyStop().grund == "Test")
        #expect(try await !lukas.setEmergencyStop(false, reason: "").aktiv)
    }
}
