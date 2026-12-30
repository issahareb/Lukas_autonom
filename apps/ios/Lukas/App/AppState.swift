// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LocalAuthentication
import LukasKit
import Observation
import SwiftUI

/// The connection to one Lukas and what the app remembers about it.
@MainActor @Observable
final class AppState {
    static let shared = AppState()

    enum Tab: Hashable { case chat, inbox, lukas }

    /// A server that answered and accepted the code. Nothing is stored before the user agrees.
    struct Candidate: Identifiable {
        let address: ServerAddress
        let code: String
        let service: HTTPLukas
        let providers: [AIProvider]
        var id: ServerAddress { address }
    }

    private(set) var service: (any LukasService)?
    private(set) var address: ServerAddress?
    private(set) var inbox: InboxModel?
    private(set) var chat: ChatModel?
    private(set) var providers: [AIProvider] = []
    /// AI providers that joined after the user agreed. No message leaves before a new yes.
    private(set) var newProviders: [AIProvider] = []
    private(set) var isLocked = false
    /// The code no longer works, for example because it was changed on the server.
    private(set) var isSignedOut = false
    var tab: Tab = .chat
    /// Address and code from a scanned or opened link, waiting for a look and a tap.
    var pairing: Pairing?
    var isConnecting = false

    var locksWithFaceID = false { didSet { defaults.set(locksWithFaceID, forKey: "lock") } }
    var confirmsWithFaceID = true { didSet { defaults.set(confirmsWithFaceID, forKey: "confirm") } }
    var reminds = false { didSet { defaults.set(reminds, forKey: "remind") } }

    @ObservationIgnored private let defaults = UserDefaults.standard
    /// Face ID itself sends the app into the background for a moment. It must not ask in a circle.
    @ObservationIgnored private var asksToUnlock = true

    private init() {
        defaults.register(defaults: ["confirm": true])
        locksWithFaceID = defaults.bool(forKey: "lock")
        confirmsWithFaceID = defaults.bool(forKey: "confirm")
        reminds = defaults.bool(forKey: "remind")
        FileStore.shared.clear()

        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("-LukasStartFresh") {
            forget()
        } else if arguments.contains("-LukasDemo") {
            startDemo()
        } else if defaults.bool(forKey: "demo") {
            startDemo()
        } else if let text = defaults.string(forKey: "server"), let address = try? ServerAddress(text), let code = Keychain.read() {
            start(HTTPLukas(address: address, code: code, language: AppLanguage.code), at: address)
            isLocked = locksWithFaceID
        }
    }

    var isDemo: Bool { service?.isDemo == true }

    // MARK: Connecting

    func check(_ address: ServerAddress, code: String) async throws -> Candidate {
        let service = HTTPLukas(address: address, code: code, language: AppLanguage.code)
        _ = try await service.status()
        return Candidate(address: address, code: code, service: service, providers: try await service.providers())
    }

    /// The user has seen who receives the messages and agreed.
    func accept(_ candidate: Candidate) -> Bool {
        guard Keychain.save(candidate.code) else { return false }
        defaults.set(candidate.address.url.absoluteString, forKey: "server")
        defaults.set(false, forKey: "demo")
        agree(to: candidate.providers)
        providers = candidate.providers
        start(candidate.service, at: candidate.address)
        return true
    }

    func startDemo() {
        defaults.set(true, forKey: "demo")
        start(DemoLukas(language: AppLanguage.code), at: nil)
    }

    private func start(_ service: any LukasService, at address: ServerAddress?) {
        self.service = service
        self.address = address
        inbox = InboxModel(service: service)
        chat = ChatModel(service: service, language: AppLanguage.code)
        isSignedOut = false
        pairing = nil
        isConnecting = false
        tab = .chat
    }

    /// Everything this app knows about the server leaves the phone. The server keeps its data.
    func forget() {
        chat?.close()
        Keychain.delete()
        for key in ["server", "demo", "agreed", "lock", "remind", "seen"] { defaults.removeObject(forKey: key) }
        FileStore.shared.clear()
        Reminders.cancel()
        service = nil; address = nil; inbox = nil; chat = nil
        providers = []; newProviders = []
        locksWithFaceID = false; reminds = false; isLocked = false; isSignedOut = false
        confirmsWithFaceID = true
    }

    // MARK: Who receives the messages

    private func agree(to providers: [AIProvider]) {
        let known = Set(defaults.stringArray(forKey: "agreed") ?? [])
        defaults.set(known.union(providers.filter { !$0.own }.map(\.id)).sorted(), forKey: "agreed")
        newProviders = []
    }
    func agreeToNewProviders() { agree(to: newProviders) }

    /// Runs on every return to the app and before a new conversation.
    func refresh() async {
        guard let service else { return }
        let inbox = inbox
        async let waiting: Void? = inbox?.load()
        if !service.isDemo { await readProviders(service) }
        _ = await waiting
        Reminders.showBadge(service.isDemo ? 0 : inbox?.count ?? 0)
    }

    private func readProviders(_ service: any LukasService) async {
        do {
            let current = try await service.providers()
            providers = current
            isSignedOut = false
            let agreed = Set(defaults.stringArray(forKey: "agreed") ?? [])
            newProviders = current.filter { !$0.own && !agreed.contains($0.id) }
        } catch LukasError.unauthorized {
            isSignedOut = true
        } catch {}
    }

    // MARK: Conversations

    func newChat() { open(nil) }

    func open(_ conversation: Int?) {
        guard let service else { return }
        chat?.close()
        chat = ChatModel(service: service, conversationId: conversation, language: AppLanguage.code)
        tab = .chat
    }

    /// The question opens a conversation. The notice stays open.
    func ask(about notice: Notice, _ question: String) {
        open(nil)
        chat?.about = notice
        chat?.draft = question
        chat?.send()
    }

    func open(_ url: URL) {
        switch url.host()?.lowercased() {
        // A link can come from anyone. It only fills in the fields, the user connects.
        case "connect": if let found = Pairing(url.absoluteString) { pairing = found; isConnecting = true }
        case "inbox": tab = .inbox
        default: break
        }
    }

    // MARK: Face ID

    func lockIfNeeded() {
        guard locksWithFaceID, service != nil else { return }
        isLocked = true
        asksToUnlock = true
    }

    /// Asks on its own once after each return. After a "cancel" only the button asks again.
    func unlockOnReturn() async { if asksToUnlock { await unlock() } }

    func unlock() async {
        guard isLocked else { return }
        asksToUnlock = false
        if await Self.isOwner(t("Open L.U.K.A.S.", "L.U.K.A.S. öffnen")) { isLocked = false }
    }

    /// Money, messages to others and access data ask for the owner of the phone once more.
    func mayDecide(_ approval: Approval) async -> Bool {
        guard confirmsWithFaceID, approval.isSensitive, !isDemo else { return true }
        return await Self.isOwner(ToolLabels.label(approval.tool, .request, language: AppLanguage.code))
    }

    static func isOwner(_ reason: String) async -> Bool {
        let context = LAContext()
        var problem: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &problem) else {
            // Without a passcode the phone itself is open. Refusing here would lock the user out for good.
            return problem?.code == LAError.passcodeNotSet.rawValue
        }
        return (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) == true
    }
}
