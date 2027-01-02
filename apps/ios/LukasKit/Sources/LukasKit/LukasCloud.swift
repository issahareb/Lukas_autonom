// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The hosted Lukas around the chat: who is asking, which plan, and how to leave again.
/// The chat itself speaks the language of `HTTPLukas`.
public final class LukasCloud: Sendable {
    /// What can be used without an account. The app shows nothing the server does not offer.
    public struct Offer: Codable, Equatable, Sendable {
        public struct SignIn: Codable, Equatable, Sendable {
            /// The client of this service at X, and where X sends the browser back to.
            public struct X: Codable, Equatable, Sendable { public var client: String; public var redirect: String }
            public var apple: Bool
            /// The Google client of this app. nil: Google is not offered.
            public var google: String?
            public var x: X?
            public var email: Bool
            /// Whether somebody can invite others here. Then there is a place for a code.
            public var invite: Bool?
            /// Questions without signing in, once per device.
            public var guest: Int?
            public var isEmpty: Bool { !apple && google == nil && x == nil && !email }
        }
        public struct Plan: Codable, Equatable, Identifiable, Sendable {
            public var name: String
            public var title: String
            public var products: [String]
            /// How much more than Free.
            public var factor: Int
            /// Answers at the same time, bytes of all files and of the files of one message.
            public var atOnce: Int
            public var storage: Int
            public var messageFiles: Int
            public var maxFile: Int?
            /// Jobs that Lukas does on his own at a fixed time.
            public var jobs: Int?
            /// A computer of his own for this person.
            public var computer: Bool?
            public var ide: Bool?
            /// Web searches in a month.
            public var searches: Int?
            public var id: String { name }
            public init(name: String, title: String, products: [String], factor: Int, atOnce: Int, storage: Int, messageFiles: Int) {
                (self.name, self.title, self.products, self.factor) = (name, title, products, factor)
                (self.atOnce, self.storage, self.messageFiles) = (atOnce, storage, messageFiles)
            }
        }
        var service: String
        public var storePolicy: Int?
        public var signIn: SignIn
        public var plans: [Plan]
        /// Notifications that arrive at once.
        public var push: Bool?
        /// The plan a product of the App Store belongs to.
        public func plan(of product: String) -> Plan? { plans.first { $0.products.contains(product) } }
    }
    public enum Entry: Equatable, Sendable {
        case signedIn(token: String, isNew: Bool)
        /// The address is only claimed so far. A code went there.
        case confirm(email: String, ticket: String)
    }
    public struct Account: Decodable, Equatable, Sendable {
        public struct Storage: Decodable, Equatable, Sendable { public var used: Int; public var total: Int; public var maxFile: Int?; public var chatLimit: Int?; public var chatUsed: Int? }
        public struct Computer: Decodable, Equatable, Sendable { public var since: Date; public var running: Bool }
        /// Travels inside a purchase, so that Apple's messages find their way back.
        public var id: UUID
        public var name: String
        public var email: String
        public var aiAllowed: Bool?
        public var signIn: [String]
        public var plan: String
        public var title: String
        public var until: Date?
        public var renews: Bool?
        public var storage: Storage
        /// Whether Lukas and the person have introduced themselves.
        public var met: Bool?
        /// A plan for some days from an invitation.
        public var invited: Bool?
        /// May invite others.
        public var phoneRequests: Bool?
        /// Present only on the account paired with a personal installation.
        public var personalKnowledge: String?
        public var personalHistory: Bool?
        public var owner: Bool?
        public var canGrantPlans: Bool?
        public var temporaryPlan: Bool?
        public var productStudy: ProductStudy?
        /// Whether this service can write news. Everything else about it: `news()`.
        public var news: Bool?
        /// The AI providers this account pays itself, the one in use first. nil: this service keeps no keys.
        public var ownKeys: [String]?
        /// The computer he has used for this person so far.
        public var computer: Computer?
        /// Questions left without signing in. nil: not a guest.
        public var guest: Int?
        /// Came by invitation or as a guest and has not signed in yet: the account exists only on this phone.
        public var mailbox: UUID?
        public var isLoose: Bool { signIn.isEmpty }
        public var isFree: Bool { plan == "free" }
    }
    /// A key of one's own. The key itself never comes back, only its last four characters.
    public struct OwnKey: Decodable, Equatable, Identifiable, Sendable {
        public enum Provider: String, Decodable, Sendable, CaseIterable {
            case openai, anthropic
            public var name: String { self == .openai ? "OpenAI" : "Anthropic" }
            /// Where one makes a key.
            public var page: URL { URL(string: self == .openai ? "https://platform.openai.com/api-keys" : "https://platform.claude.com/settings/keys")! }
        }
        public var provider: Provider
        public var hint: String
        public var id: Provider { provider }
    }
    public struct Standing: Decodable, Equatable, Sendable { public var plan: String; public var title: String; public var until: Date? }
    /// What somebody says about themselves. An empty text takes an earlier answer back.
    public struct Introduction: Encodable, Equatable, Sendable {
        public enum Use: String, Encodable, Sendable { case `private`, company }
        public var name = ""
        /// 1994-05-17
        public var birthday = ""
        public var use: Use?
        public var company = ""
        public var website = ""
        public init() {}
    }
    public enum InvitePlan: String, Codable, Sendable, CaseIterable {
        case pro, max
        public var title: String { self == .max ? "Max" : "Pro" }
    }
    public struct Invite: Decodable, Equatable, Identifiable, Sendable {
        public enum State: String, Decodable, Sendable { case open, active, ended }
        public var id: Int
        public var note: String
        public var days: Int
        public var plan: InvitePlan?
        public var state: State
        /// Open: until then it can be used. Active: until then the plan runs.
        public var until: Date?
        /// What it may cost at most and what it has cost so far, in USD.
        public var usd: Double?
        public var spent: Double?
    }
    /// The code is told this one time. Afterwards nobody can read it anywhere.
    public struct NewInvite: Decodable, Equatable, Sendable { public var code: String; public var invite: Invite }
    /// News by e-mail. It takes a yes here and one from the mailbox.
    public struct News: Decodable, Equatable, Sendable {
        public enum State: String, Decodable, Sendable { case off, waiting, on }
        public enum Answer: String, Sendable { case yes, no, later }
        /// The words belong to the consent, so the server gives them and keeps them.
        public struct Question: Decodable, Equatable, Sendable { public var title: String; public var text: String; public var yes: String; public var no: String }
        public var possible: Bool
        /// Now is a good moment for the question.
        public var ask: Bool
        public var state: State
        public var email: String?
        public var question: Question?
    }
    public struct NewsDraft: Encodable, Equatable, Sendable {
        public var subject = ""
        public var text = ""
        public var subjectEn = ""
        public var textEn = ""
        public init() {}
        /// The English version is there as a whole or not at all.
        public var isComplete: Bool {
            func has(_ text: String) -> Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            return has(subject) && has(text) && has(subjectEn) == has(textEn)
        }
    }
    public struct NewsMail: Decodable, Equatable, Identifiable, Sendable {
        public enum State: String, Decodable, Sendable { case draft, sending, sent }
        public var id: Int
        public var subject: String
        public var text: String
        public var subjectEn: String
        public var textEn: String
        public var state: State
        public var tested: Bool
        public var reached: Int
        public var draft: NewsDraft {
            var draft = NewsDraft()
            (draft.subject, draft.text, draft.subjectEn, draft.textEn) = (subject, text, subjectEn, textEn)
            return draft
        }
    }
    public struct NewsMails: Decodable, Equatable, Sendable { public var readers: Int; public var mails: [NewsMail] }
    /// Work Lukas does on his own at a fixed time. It is planned in the chat.
    public struct Job: Decodable, Equatable, Identifiable, Sendable {
        public var id: Int
        public var title: String
        public var instruction: String
        /// 07:30 on the clock of the person.
        public var time: String
        /// 1 is Monday, 7 is Sunday. Empty: once.
        public var days: [Int]
        public var nextAt: Date?
        public var lastAt: Date?
        /// Why it did not run the last time: "failed", "missed", "budget", "plan", "asleep" or "paused". Empty: all is well.
        public var state: String
        /// Results that nobody has opened yet.
        public var news: Int
        public var conversationId: Int?

        /// "Werktags um 07:30"
        public func rhythm(_ language: String) -> String {
            let german = language == "de", days = days.sorted()
            let names = german ? ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"] : ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
            let which = switch days {
            case []: german ? "Einmal" : "Once"
            case [1, 2, 3, 4, 5, 6, 7]: german ? "Täglich" : "Every day"
            case [1, 2, 3, 4, 5]: german ? "Werktags" : "On weekdays"
            case [6, 7]: german ? "Am Wochenende" : "At the weekend"
            default: days.filter { (1...7).contains($0) }.map { names[$0 - 1] }.joined(separator: ", ")
            }
            return which + (german ? " um " : " at ") + time
        }
    }
    /// Something Lukas remembers about the person.
    public struct Fact: Decodable, Equatable, Identifiable, Sendable {
        public var id: Int
        public var text: String
        public var createdAt: Date
        public var contextSpace: String?
        public var goalRefs: [Int]?
    }

    private let line: ServerLine
    public let workspace: WorkspaceAPI
    private let costOverview = ConcurrentRead<Outcomes>()
    public var address: ServerAddress { line.address }

    public init(address: ServerAddress, token: String? = nil, language: String) {
        let connection = ServerLine(address: address, code: token, language: language)
        line = connection
        workspace = WorkspaceAPI(line: connection)
    }

    // MARK: Without an account

    public func offer() async throws -> Offer {
        let offer: Offer = try await line.get("/cloud")
        guard offer.service == "lukas-cloud" else { throw LukasError.notLukas }
        return offer
    }

    /// Used once, by one sign-in. It ties the answer of Apple or Google to this attempt.
    public func nonce() async throws -> String {
        struct Answer: Decodable { var nonce: String }
        return try ServerLine.decoded(Answer.self, await line.call("POST", "/cloud/nonce", body: [:])).nonce
    }

    public func signIn(apple token: String, nonce: String, name: String) async throws -> Entry {
        try await enter("apple", ["token": token, "nonce": nonce, "name": name])
    }
    public func signIn(google token: String, nonce: String) async throws -> Entry {
        try await enter("google", ["token": token, "nonce": nonce])
    }
    public func signIn(x code: String, verifier: String) async throws -> Entry {
        try await enter("x", ["code": code, "verifier": verifier])
    }
    public func sendCode(to email: String) async throws { _ = try await line.call("POST", "/cloud/sign-in/email", body: ["email": email]) }
    public func signIn(email: String, code: String, ticket: String? = nil) async throws -> Entry {
        var body = ["email": email, "code": code]
        if let ticket { body["ticket"] = ticket }
        return try await enter("code", body)
    }

    /// Opens a new, empty Lukas for whoever has the code.
    public func signIn(invite code: String) async throws -> Entry { try await enter("invite", ["code": code]) }
    /// Opens a new, empty Lukas for a few questions. `device` is what Apple gives an app to recognise a device.
    public func signIn(device: Data) async throws -> Entry { try await enter("guest", ["device": device.base64EncodedString()]) }

    /// The ticket with which a Lukas may ring this phone. Nobody has to be signed in for it. A ticket that still
    /// fits comes back unchanged.
    public func register(phone token: Data, ticket: String?) async throws -> String {
        var body = ["token": token.map { ($0 < 16 ? "0" : "") + String($0, radix: 16) }.joined()]
        if let ticket { body["ticket"] = ticket }
        struct Answer: Decodable { var ticket: String }
        return try ServerLine.decoded(Answer.self, await line.call("POST", "/cloud/push", body: body)).ticket
    }
    public func forget(ticket: String) async throws { _ = try await line.call("DELETE", "/cloud/push", body: ["ticket": ticket]) }

    private func enter(_ way: String, _ body: [String: String]) async throws -> Entry {
        var request = line.request("POST", "/cloud/sign-in/\(way)")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let (head, data) = try await line.transport.load(request, limit: 64_000)
        // Nobody is signed in yet, so 401 means "this did not fit", and the server says what.
        if head.statusCode == 401 { throw LukasError.server(status: 401, message: ServerLine.reason(in: data)) }
        try ServerLine.check(head, data)
        struct Answer: Decodable { var token: String?; var created: Bool?; var confirm: String?; var ticket: String? }
        let answer = try ServerLine.decoded(Answer.self, data)
        if let token = answer.token { return .signedIn(token: token, isNew: answer.created == true) }
        guard let email = answer.confirm, let ticket = answer.ticket else { throw LukasError.notLukas }
        return .confirm(email: email, ticket: ticket)
    }

    // MARK: The account

    public func allowAI(_ providers: [AIProvider]) async throws {
        _ = try await line.call("PUT", "/cloud/permission", body: ["providers": providers.map(\.id)])
    }
    public func withdrawAI() async throws {
        _ = try await line.call("DELETE", "/cloud/permission")
    }

    public func account() async throws -> Account { try await line.get("/cloud/account") }
    public func signOut() async throws { _ = try await line.call("POST", "/cloud/sign-out", body: [:]) }

    /// A purchase in the App Store, exactly as Apple signed it.
    public func claim(purchase signed: String) async throws -> Standing {
        try ServerLine.decoded(Standing.self, await line.call("POST", "/cloud/purchase", body: ["signed": signed]))
    }

    /// For somebody who already has an account.
    public func redeem(invite code: String) async throws { _ = try await line.call("POST", "/cloud/invite", body: ["code": code]) }

    public struct Mailbox: Decodable, Sendable {
        public let provider: String?
        public let choices: [String]
    }
    public struct GmailGrant: Decodable, Sendable {
        public let url: URL
        public let state: String
        public let verifier: String
    }
    public func mailbox() async throws -> Mailbox { try await line.get("/cloud/mailbox") }
    public func startGmail() async throws -> GmailGrant {
        try ServerLine.decoded(GmailGrant.self, await line.call("POST", "/cloud/mailbox/gmail", body: [:]))
    }
    public func finishGmail(_ grant: GmailGrant, code: String) async throws -> Mailbox {
        try ServerLine.decoded(Mailbox.self, await line.call("POST", "/cloud/mailbox/gmail/finish",
            body: ["state": grant.state, "verifier": grant.verifier, "code": code]))
    }
    public func connectIMAP(_ provider: String, user: String, password: String) async throws -> Mailbox {
        guard line.request("PUT", "/cloud/mailbox/imap").url?.scheme == "https" else { throw URLError(.secureConnectionFailed) }
        return try ServerLine.decoded(Mailbox.self, await line.call("PUT", "/cloud/mailbox/imap",
            body: ["provider": provider, "user": user, "password": password]))
    }
    public func disconnectMailbox() async throws -> Mailbox {
        try ServerLine.decoded(Mailbox.self, await line.call("DELETE", "/cloud/mailbox"))
    }

    // MARK: Keys of one's own

    public func ownKeys() async throws -> [OwnKey] { try await line.get("/cloud/keys") }
    /// The service asks the provider whether the key is valid. That costs nothing.
    public func save(key: String, of provider: OwnKey.Provider) async throws -> [OwnKey] {
        try ServerLine.decoded([OwnKey].self, await line.call("PUT", "/cloud/keys/\(provider.rawValue)", body: ["key": key]))
    }
    public func removeKey(of provider: OwnKey.Provider) async throws -> [OwnKey] {
        try ServerLine.decoded([OwnKey].self, await line.call("DELETE", "/cloud/keys/\(provider.rawValue)"))
    }

    // MARK: Getting to know each other

    public func introduce(_ person: Introduction) async throws {
        _ = try await line.call("PUT", "/cloud/profile", body: ["name": person.name, "birthday": person.birthday, "use": person.use?.rawValue ?? "",
                                                                "company": person.company, "website": person.website, "met": true])
    }
    /// Lukas reads the page and says what he understood. He keeps nothing of it yet.
    public func read(website: String) async throws -> [String] { try await suggestions("website", ["website": website]) }
    /// Takes the answer of another AI apart. Nothing is kept yet here either.
    public func take(memories text: String) async throws -> [String] { try await suggestions("memories", ["text": text]) }
    private func suggestions(_ kind: String, _ body: [String: String]) async throws -> [String] {
        struct Answer: Decodable { var facts: [String] }
        return try ServerLine.decoded(Answer.self, await line.call("POST", "/cloud/meet/\(kind)", body: body)).facts
    }
    /// What the person has confirmed.
    /// The server may skip duplicates and facts that do not fit. Only report confirmed additions.
    /// A long list goes in parts, and after each he says how many he has seen.
    public func importMemories(_ draft: MemoryDraft, sent: @MainActor (Int) -> Void = { _ in }) async throws -> Int {
        struct Reply: Decodable { let saved: Int }
        var saved = 0, seen = 0
        for part in draft.parts {
            let new = try ServerLine.decoded(Reply.self, await line.call("POST", "/cloud/facts", body: ["facts": part])).saved
            guard (0...part.count).contains(new) else { throw LukasError.notLukas }
            saved += new
            seen += part.count
            await sent(seen)
        }
        return saved
    }

    public func remember(_ facts: [String]) async throws {
        for start in stride(from: 0, to: facts.count, by: MemoryDraft.part) {
            _ = try await line.call("POST", "/cloud/facts", body: ["facts": Array(facts[start..<min(start + MemoryDraft.part, facts.count)])])
        }
    }

    // MARK: A dedicated number for Lukas

    public struct NumberRequest: Decodable, Identifiable, Equatable, Sendable {
        public enum Status: String, Decodable, Sendable { case pending, assigned, declined, cancelled }
        public let id: UUID
        public let country: String
        public let area: String
        public let status: Status
        public let number: String?
        public let account: UUID?
        public var canApply: Bool { status == .declined || status == .cancelled }
    }

    public func numberRequest() async throws -> NumberRequest? {
        struct Answer: Decodable { let request: NumberRequest? }
        let answer: Answer = try await line.get("/cloud/phone-request")
        return answer.request
    }

    public func requestNumber(country: String, area: String) async throws -> NumberRequest {
        try ServerLine.decoded(NumberRequest.self, await line.call("POST", "/cloud/phone-request", body: ["country": country, "area": area]))
    }

    public func cancelNumberRequest(_ id: UUID) async throws {
        _ = try await line.call("DELETE", "/cloud/phone-request/\(id.uuidString.lowercased())")
    }

    public func pendingNumbers() async throws -> [NumberRequest] { try await line.get("/cloud/phone-review") }

    public func resolveNumber(_ id: UUID, verifiedNumber: String?) async throws {
        var body: [String: Any] = ["status": "declined"]
        if let verifiedNumber { body = ["status": "assigned", "number": verifiedNumber, "verified": true] }
        _ = try await line.call("PUT", "/cloud/phone-review/\(id.uuidString.lowercased())", body: body)
    }

    // MARK: Temporary access for existing accounts

    public struct TemporaryPlan: Decodable, Identifiable, Sendable {
        public let id: UUID
        public let email: String
        public let plan: InvitePlan
        public let until: Date
    }

    public func temporaryPlans() async throws -> [TemporaryPlan] {
        try await line.get("/cloud/temporary-plans")
    }

    public func grantTemporaryPlan(email: String, plan: InvitePlan, minutes: Int, requestID: UUID) async throws -> TemporaryPlan {
        let body: [String: Any] = ["email": email, "plan": plan.rawValue, "minutes": minutes,
                                   "requestID": requestID.uuidString.lowercased()]
        return try ServerLine.decoded(TemporaryPlan.self, await line.call("POST", "/cloud/temporary-plans", body: body))
    }

    public func revokeTemporaryPlan(_ id: UUID) async throws {
        _ = try await line.call("DELETE", "/cloud/temporary-plans/\(id.uuidString.lowercased())")
    }

    // MARK: Invitations, only for the owner

    public struct UsageRow: Decodable, Sendable {
        public let label: String
        public let booked, reserved, estimated, tokens: Double
        public let bookings: Int
    }
    public struct ActivityRow: Decodable, Sendable {
        public let label: String
        public let count, failed: Int
    }
    public struct QuotaReset: Decodable, Sendable, Identifiable {
        public let id: String
        public let at: Date
        public let plan, actor, build: String?
        public let expiry: Date?
        public let prior, restored, tokens: Double?
        public let searches, available: Int?
        public let booked, subsequent: Double
        public let sponsored: Bool
    }
    public struct Comparison: Decodable, Sendable, Identifiable {
        public let id: UUID
        public let service, result, plan, build: String
        public let at: Date
        public let resets: Int
    }
    public struct Opinions: Decodable, Sendable, Identifiable {
        public var id: String { service + (extra ? "-extra" : "-base") }
        public let service: String
        public let extra: Bool
        public let less, same, more, unsure: Int
    }
    public func compare(service: String, result: String, request: UUID) async throws {
        _ = try await line.call("POST", "/cloud/activity/comparison",
                               body: ["service":service, "result":result, "request":request.uuidString.lowercased()])
    }
    public struct OperatorPerson: Decodable, Sendable, Identifiable {
        public let resetcount: Int
        public let verified: Bool
        public let id: UUID
        public let label: String
        public let joined: Date
        public let opened, login, seen: Date?
        public let stopped: Bool
        public let booked, reserved, estimated, tokens: Double
        public let bookings: Int
    }
    public struct Overview: Decodable, Sendable {
        public struct Summary: Decodable, Sendable {
            public let accounts, joined, active, consuming, bookings, resetcount: Int
            public let booked, reserved, estimated, tokens: Double
        }
        public let summary: Summary
        public let people: [OperatorPerson]
        public let comparisons: [Opinions]
        public let models, daily: [UsageRow]
        public let activity: [ActivityRow]
        public let next: UUID?
    }
    public struct OperatorDetail: Decodable, Sendable {
        public let plan: String
        public let remaining: Double?
        public let searches: Int?
        public let resets: Date?
        public let models: [UsageRow]
        public let activity, actions: [ActivityRow]
        public let history: [QuotaReset]
        public let comparisons: [Comparison]
        public let reset: String?
    }
    public func appOpened() async throws {
        _ = try await line.call("POST", "/cloud/activity/open", body: ["kind":"open"])
    }
    public func overview(days: Int, after: UUID? = nil) async throws -> Overview {
        var query = ["days":String(days)]
        if let after { query["after"] = after.uuidString.lowercased() }
        return try await line.get("/cloud/operator", query: query)
    }
    public func operatorDetail(_ id: UUID, days: Int) async throws -> OperatorDetail {
        try await line.get("/cloud/operator/" + id.uuidString.lowercased(), query: ["days":String(days)])
    }
    public func resetQuota(_ id: UUID, version: String) async throws {
        _ = try await line.call("POST", "/cloud/operator/" + id.uuidString.lowercased() + "/reset", body: ["version":version])
    }

    public func invites() async throws -> [Invite] { try await line.get("/cloud/invites") }
    public func invite(note: String, plan: InvitePlan = .pro) async throws -> NewInvite {
        try ServerLine.decoded(NewInvite.self, await line.call("POST", "/cloud/invites", body: ["note": note, "plan": plan.rawValue]))
    }
    public func end(invite: Int) async throws { _ = try await line.call("DELETE", "/cloud/invites/\(invite)") }

    // MARK: News by e-mail

    public func news() async throws -> News { try await line.get("/cloud/news") }
    public func answer(news answer: News.Answer) async throws -> News { try ServerLine.decoded(News.self, await line.call("PUT", "/cloud/news", body: ["answer": answer.rawValue])) }
    public func newsMails() async throws -> NewsMails { try await line.get("/cloud/news-mails") }
    public func save(news draft: NewsDraft, as id: Int?) async throws -> NewsMail {
        let body = ["subject": draft.subject, "text": draft.text, "subjectEn": draft.subjectEn, "textEn": draft.textEn]
        return try ServerLine.decoded(NewsMail.self, await line.call(id == nil ? "POST" : "PUT", "/cloud/news-mails" + (id.map { "/\($0)" } ?? ""), body: body))
    }
    /// Only to the owner.
    public func test(newsMail id: Int) async throws { _ = try await line.call("POST", "/cloud/news-mails/\(id)/test") }
    public func send(newsMail id: Int) async throws { _ = try await line.call("POST", "/cloud/news-mails/\(id)/send") }
    public func delete(newsMail id: Int) async throws { _ = try await line.call("DELETE", "/cloud/news-mails/\(id)") }

    // MARK: What he does on his own

    public func jobs() async throws -> [Job] { try await line.get("/cloud/jobs") }
    /// Switches a job on again that was planned before jobs got their safeguards.
    public func resume(job: Int) async throws { _ = try await line.call("POST", "/cloud/jobs/\(job)/resume") }
    public func delete(job: Int) async throws { _ = try await line.call("DELETE", "/cloud/jobs/\(job)") }

    // MARK: What he remembers

    public struct HistoryItem: Decodable, Identifiable, Sendable {
        public let id: Int
        public let title: String
        public let detail, date, uses, successes, failures, score, samples: String?
        public let room, file: Int?
    }
    public func history(_ section: String, before: Int?, room: Int?) async throws -> [HistoryItem] {
        var query = ["section": section]
        if let before { query["before"] = String(before) }
        if let room { query["room"] = String(room) }
        return try await line.get("/cloud/personal-history", query: query)
    }
    public func historyFile(_ id: Int) async throws -> Data {
        try await line.call("GET", "/attachments/file/\(id)", limit: 256 * 1024 * 1024)
    }

    public func facts() async throws -> [Fact] { try await line.get("/cloud/facts") }
    public func memoryPage(before: Int? = nil, limit: Int = 100, space: String? = nil) async throws -> [Fact] {
        var query = ["limit": String(max(1, min(200, limit)))]
        if let before { query["before"] = String(before) }
        if let space { query["space"] = space }
        return try await line.get("/cloud/facts", query: query)
    }
    public func forget(fact: Int) async throws { _ = try await line.call("DELETE", "/cloud/facts/\(fact)") }

    /// Read-only, including before the account's first run.
    public func computerStatus() async throws -> String {
        struct Reply: Decodable, Sendable { let state: String }
        let reply: Reply = try await line.get("/cloud/computer/status")
        return reply.state
    }

    public struct Execution: Decodable, Sendable {
        public let output: String
        public let code: Int?
        public let timedOut, truncated, lost: Bool
    }

    public enum ComputerProblem: String, Error, Decodable, Sendable {
        case filename, fields, operation, source, size, busy, duplicate, unavailable, access
        case monthly, shared, startup, unknown, frequency
        case requestID = "request_id"
    }

    public enum ComputerPhase: String, Decodable, Sendable { case preparing, running }

    /// The status endpoint never creates a machine or replays the operation.
    public func computerPhase(_ requestID: UUID) async throws -> ComputerPhase {
        struct Status: Decodable { let phase: ComputerPhase }
        let status: Status = try await line.get("/cloud/computer/run/\(requestID.uuidString.lowercased())")
        return status.phase
    }

    /// One deliberately submitted program. No automatic retry on timeout.
    public func run(kind: String, source: String, requestID: UUID, filename: String? = nil) async throws -> Execution {
        var request = line.request("POST", "/cloud/computer/run")
        // Provisioning, command, settlement and the response have distinct deadlines.
        request.timeoutInterval = 315
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var body = ["kind": kind, "source": source, "requestID": requestID.uuidString]
        if let filename { body["name"] = filename }
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (head, data) = try await line.transport.load(request, limit: 512 * 1024)
        if head.statusCode >= 400 {
            struct Rejection: Decodable { let reason: ComputerProblem }
            if let refusal = try? JSONDecoder().decode(Rejection.self, from: data) { throw refusal.reason }
            if head.statusCode == 429 {
                if ServerLine.reason(in: data) == "Computer budget exhausted" { throw ComputerProblem.monthly }
                throw ComputerProblem.frequency
            }
        }
        try ServerLine.check(head, data)
        return try ServerLine.decoded(Execution.self, data)
    }

    /// Empties his computer. The next time he starts with a new one.
    public func clearComputer() async throws { _ = try await line.call("DELETE", "/cloud/computer") }

    /// Everything the server has about this person, as one file.
    public func export() async throws -> Data { try await line.call("GET", "/cloud/export", limit: 200 * 1024 * 1024) }

    /// `appleCode` ends "Sign in with Apple" at Apple too. True when that worked.
    public func deleteAccount(appleCode: String?) async throws -> Bool {
        struct Answer: Decodable { var apple: Bool }
        return try ServerLine.decoded(Answer.self, await line.call("DELETE", "/cloud/account", body: appleCode.map { ["appleCode": $0] } ?? [:])).apple
    }
}

extension LukasCloud {
    public struct SkillOffer: Decodable, Sendable {
        public let trace: [String], keywords: [String]
        public let title: String, steps: [String], proof: String, previous: String?, note: String
    }
    public struct Skill: Decodable, Sendable, Identifiable {
        public let confirmed: Int?, automatic: Bool?
        public let revision: Int?, evolve: Bool?, approved: Bool?, occasions: [Date]?
        public let trace: [String], keywords: [String], imported: Bool, sharedTitle: String, sharedSteps: [String]
        public let id: String, title: String, steps: [String], scope: String, note: String, token: String?
    }
    public struct SharedSkill: Decodable, Sendable, Identifiable {
        public let title: String, steps: [String], token: String
        public var id: String { token }
    }
    public func suggestedSkill(message: Int, manual: Bool = false) async throws -> SkillOffer? {
        let result = try await reviewResult(message: message, manual: manual)
        return result.offer
    }
    public struct ReviewResult: Decodable, Sendable {
        public let offer: SkillOffer?
        public let updated: Bool?
    }
    public func reviewResult(message: Int, manual: Bool) async throws -> ReviewResult {
        let data = try await line.call("POST", "/cloud/learned/suggest/\(message)", body: ["action": manual ? "review" : "auto"])
        return try ServerLine.decoded(ReviewResult.self, data)
    }
    public struct Routine: Decodable, Sendable {
        public let id: UUID
        public let title: String
        public let revision: Int
        public let uses: [Date]
    }
    public func routines() async throws -> [Routine] { try await line.get("/cloud/learned/routines") }
    public func skills() async throws -> [Skill] { try await line.get("/cloud/learned") }
    public func catalog(search: String = "") async throws -> [SharedSkill] {
        try await line.get("/cloud/learned/catalog", query: search.isEmpty ? [:] : ["q":search])
    }
    public func sharedSkill(_ id: UUID) async throws -> SharedSkill {
        try await line.get("/cloud/learned/copy/\(id.uuidString.lowercased())")
    }
    public func keepSkill(_ offer: SkillOffer, message: Int, note: String) async throws {
        _ = try await line.call("POST", "/cloud/learned/save", body: ["action":"save-private", "message":String(message), "proof":offer.proof, "note":note])
    }
    public func importSkill(_ item: SharedSkill) async throws {
        guard let id = UUID(uuidString: item.token) else { throw LukasError.notLukas }
        _ = try await line.call("POST", "/cloud/learned/copy/\(id.uuidString.lowercased())", body: ["action":"import-private"])
    }
    public func skillVisibility(_ item: Skill, scope: String) async throws {
        guard let id = UUID(uuidString: item.id) else { throw LukasError.notLukas }
        _ = try await line.call("POST", "/cloud/learned/visibility/\(id.uuidString.lowercased())", body: ["scope":scope, "action":"confirm-"+scope, "previous":item.token ?? ""])
    }
    public func setAutomatic(_ item: Skill, allowed: Bool) async throws {
        guard item.imported, let id = UUID(uuidString: item.id) else { throw LukasError.notLukas }
        _ = try await line.call("POST", "/cloud/learned/automatic/\(id.uuidString.lowercased())", body: ["action": allowed ? "allow-suggestions" : "manual-only"])
    }
    public func deleteSkill(_ item: Skill) async throws {
        guard let id = UUID(uuidString: item.id) else { throw LukasError.notLukas }
        _ = try await line.call("DELETE", "/cloud/learned/\(id.uuidString.lowercased())")
    }
}

extension LukasCloud {
    public struct Referral: Decodable, Sendable {
        public let code: UUID?, expiresAt: Date?, active: Int, accepted: Bool
    }
    public struct Revision: Decodable, Identifiable, Sendable {
        public let revision: Int, steps: [String], savedAt: Date
        public var id: Int { revision }
    }
    public struct Submission: Decodable, Identifiable, Sendable {
        public let token: UUID, title: String, steps: [String], reasons: [String]
        public var id: UUID { token }
    }
    public struct Outcomes: Decodable, Sendable {
        public struct Pool: Decodable, Sendable {
            public let mode: String, customers: Int?, average: Double?, held: Double?, left: Double?
            public let serviceBoundEUR: Double?, serviceRate: Double?, unfundedEUR: Double?
            public let riskReductionEUR: Double?, prelaunchLeftEUR: Double?, legacyBlocked: Bool?
            public let waitingForBuyer: Bool?, automatic: Bool?, activated: Bool?
            public let conflicts: Int?, meterGaps: Int?, expectedExits: Int?
            public let paidMonths: Double?, bookedPerPaidMonthEUR: Double?
            public let riskEUR: Double?, priorOpenEUR: Double?, overTargetEUR: Double?
            public let initialRate: Double?, bookedEUR: Double?, estimatedEUR: Double?
            public let targetEUR: Double?, spendableEUR: Double?, bufferEUR: Double?, overSpendableEUR: Double?, rateUSDPerEUR: Double?
        }
        public struct Cohort: Decodable, Sendable {
            public let accounts: Int, n1: Int, d1: Int, n7: Int, d7: Int, n30: Int, d30: Int
            public let eligible: Int, converted: Int
        }
        public struct Cost: Decodable, Sendable, Identifiable {
            public let activity: String, bucket: String
            public let booked: Double, estimated: Double, pending: Double
            public let fresh: Double, cached: Double, output: Double
            public var id: String { activity + "/" + bucket }
        }
        public let cohort: Cohort, pool: Pool
        public let costs: [Cost]?
    }
    private var community: String { "/cloud/learned/" }
    public func referrals() async throws -> Referral { try await line.get(community + "recommend") }
    public func recommend(_ action: String, code: UUID? = nil) async throws {
        _ = try await line.call("POST", community + "recommend", body: ["action":action,"code":code?.uuidString ?? ""])
    }
    public func history(_ id: UUID) async throws -> [Revision] {
        try await line.get(community + "history/" + id.uuidString)
    }
    public func revision(_ id: UUID, action: String, number: Int = 0) async throws {
        _ = try await line.call("POST", community + "history/" + id.uuidString, body: ["action":action,"revision":String(number)])
    }
    public func report(_ id: UUID, reason: String) async throws {
        _ = try await line.call("POST", community + "feedback/" + id.uuidString, body: ["action":reason])
    }
    public func clearBlocks() async throws {
        _ = try await line.call("POST", community + "unblock", body: ["action":"clear-blocks"])
    }
    public func submissions() async throws -> [Submission] { try await line.get(community + "owner/queue") }
    public func review(_ id: UUID, action: String) async throws {
        _ = try await line.call("POST", community + "owner/review/" + id.uuidString, body: ["action":action])
    }
    public func outcomes() async throws -> Outcomes {
        let path = community + "owner/outcomes"
        return try await costOverview.read { [line] in try await line.get(path) }
    }
}

extension LukasCloud {
    public struct DeskItem: Decodable, Identifiable, Sendable {
        public let id: Int
        public let title: String
        public let conversation: Int?
        public let excerpt: String?
        public let pinned: Bool?
        public let archived: Bool?
    }
    public struct DeskLine: Decodable, Identifiable, Sendable {
        public let id: Int
        public let role: String
        public let content: String
    }
    public func context(conversation: Int, hit: Int) async throws -> [DeskLine] {
        try ServerLine.decoded([DeskLine].self, await line.call("POST", "/cloud/desk/context",
            body: ["conversation":conversation, "hit":hit]))
    }
    public struct ProjectBook: Decodable, Identifiable, Sendable {
        public let id: Int
        public var title: String
        public var instructions: String
        public var sources: String
        public let revision: Int
        public let history: [String]
        public init() { id = 0; title = ""; instructions = ""; sources = ""; revision = 0; history = [] }
    }
    public struct DeskReply: Decodable, Sendable {
        public let answer: String
        public let book: ProjectBook?
    }
    private struct Selected: Decodable { let id: Int }
    public func find(_ mode: String, query: String, before: Int) async throws -> [DeskItem] {
        try ServerLine.decoded([DeskItem].self, await line.call("POST", "/cloud/desk/find", body: ["mode":mode,"query":query,"before":before]))
    }
    public func libraryFiles(query: String, before: Int) async throws -> [ChatFile] {
        try ServerLine.decoded([ChatFile].self, await line.call("POST", "/cloud/desk/find", body: ["mode":"files","query":query,"before":before]))
    }
    @discardableResult public func organize(_ id: Int, _ op: String, value: String = "", through: Int = 0) async throws -> Int {
        let path = "/cloud/desk/" + (op == "unlock" ? "unlock" : "organize")
        let data = try await line.call("POST", path, body: ["id":id, "op":op, "through":through, (op == "rename" ? "title" : "pass"):value])
        return try ServerLine.decoded(Selected.self, data).id
    }
    public func books() async throws -> [DeskItem] { try await line.get("/cloud/desk/books") }
    public func book(_ id: Int) async throws -> ProjectBook {
        try ServerLine.decoded(ProjectBook.self, await line.call("POST","/cloud/desk/book",body:["id":id,"op":"read"]))
    }
    public func saveBook(_ b: ProjectBook) async throws -> ProjectBook {
        try ServerLine.decoded(ProjectBook.self, await line.call("POST","/cloud/desk/book",body:["op":"save","id":b.id,"revision":b.revision,"title":b.title,"instructions":b.instructions,"sources":b.sources]))
    }
    public func deleteBook(_ b: ProjectBook) async throws {
        _ = try await line.call("POST","/cloud/desk/book",body:["op":"remove","id":b.id,"revision":b.revision])
    }
    public func deskQuestion(mode: String, text: String, book: ProjectBook, history: [String]) async throws -> DeskReply {
        try ServerLine.decoded(DeskReply.self, await line.call("POST","/cloud/desk/ask",body:["id":book.id,"revision":book.revision,"text":text,"mode":mode,"history":Array(history.suffix(12))]))
    }
}

#if os(iOS)
extension LukasCloud {
    /// Use the same authenticated transport and redirect policy as the rest of the app.
    public func videoSocket(screen: Bool) throws -> URLSessionWebSocketTask {
        var request = line.request("GET", "/cloud/video")
        guard let url = request.url, url.scheme == "https",
              var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            throw URLError(.secureConnectionFailed)
        }
        parts.scheme = "wss"
        guard let endpoint = parts.url else { throw URLError(.badURL) }
        request.url = endpoint
        request.setValue(screen ? "screen" : "camera", forHTTPHeaderField: "X-Lukas-Source")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        return line.transport.liveSocket(request)
    }
}
#endif

extension LukasCloud {
    public struct ImageEditOffer: Decodable, Sendable {
        public let own: Bool
        public let model: String
        public let reserveMicros: Int
    }
    public func imageEditOffer() async throws -> ImageEditOffer {
        try await line.get("/cloud/image-edit")
    }
    public func editArea(image: Data, mask: Data, prompt: String, requestID: UUID, approved: ImageEditOffer) async throws -> Data {
        var request = line.request("POST","/cloud/image-edit")
        guard request.url?.scheme == "https" else { throw URLError(.secureConnectionFailed) }
        request.timeoutInterval = 120
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        let body: [String:Any] = ["approved":true, "own":approved.own, "model":approved.model,
            "reserveMicros":approved.reserveMicros, "requestID":requestID.uuidString,
            "image":image.base64EncodedString(), "mask":mask.base64EncodedString(), "prompt":prompt]
        request.httpBody = try JSONSerialization.data(withJSONObject:body)
        let (head,data) = try await line.transport.load(request,limit:6_000_000)
        try ServerLine.check(head,data)
        guard head.mimeType == "image/png" else { throw URLError(.cannotDecodeContentData) }
        return data
    }
}

extension LukasCloud {
    public struct VaultFile: Decodable, Identifiable, Sendable {
        public let id: UUID
        public let name: String
        public let bytes: Int
        public let archived: Bool
    }
    private struct UploadTicket: Decodable { let id: UUID; let partSize: Int }
    private func vaultPath(_ id: UUID) -> String { "/cloud/vault/" + id.uuidString.lowercased() }

    public func vaultFiles() async throws -> [VaultFile] { try await line.get("/cloud/vault") }

    public func removeVaultFile(_ id: UUID) async throws {
        _ = try await line.call("DELETE", vaultPath(id))
    }

    /// The security-scoped URL stays open on the caller's side throughout the transfer.
    public func storeFile(_ url: URL, maximum: Int, progress: @Sendable (Double) async -> Void) async throws {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        let length = try handle.seekToEnd()
        guard length > 0, length <= UInt64(maximum) else { throw CocoaError(.fileReadTooLarge) }
        try handle.seek(toOffset: 0)
        let ticket = try ServerLine.decoded(UploadTicket.self, await line.call("POST", "/cloud/vault",
            body: ["name": url.lastPathComponent, "bytes": Int(length)]))
        let path = vaultPath(ticket.id)
        do {
            guard ticket.partSize == 4 * 1024 * 1024 else { throw URLError(.badServerResponse) }
            var offset = 0
            while offset < Int(length) {
                try Task.checkCancellation()
                let size = min(ticket.partSize, Int(length) - offset)
                guard let data = try handle.read(upToCount: size), data.count == size else { throw CocoaError(.fileReadCorruptFile) }
                var request = line.request("PUT", path + "/" + String(offset / ticket.partSize))
                request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
                request.httpBody = data
                let (head, response) = try await line.transport.load(request, limit: 64_000)
                try ServerLine.check(head, response)
                offset += size
                await progress(Double(offset) / Double(length))
            }
            guard try handle.seekToEnd() == length else { throw CocoaError(.fileReadCorruptFile) }
            _ = try await line.call("POST", path + "/complete")
        } catch {
            // Never delete a completed file when only the acknowledgement was lost.
            _ = try? await Task.detached { [self] in
                try await line.call("DELETE", path, query: ["pending": "1"])
            }.value
            throw error
        }
    }

    public func retrieveFile(_ file: VaultFile, progress: @Sendable (Double) async -> Void) async throws -> URL {
        guard !["", ".", ".."].contains(file.name), !file.name.contains("/"), !file.name.contains("\\"),
              file.bytes > 0, file.bytes <= 2_147_483_648 else { throw URLError(.badServerResponse) }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = folder.appendingPathComponent(file.name)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        do {
            try Data().write(to: url, options: .withoutOverwriting)
            let handle = try FileHandle(forWritingTo: url)
            defer { try? handle.close() }
            let part = 4 * 1024 * 1024
            for offset in stride(from: 0, to: file.bytes, by: part) {
                try Task.checkCancellation()
                let data = try await line.call("GET", vaultPath(file.id) + "/" + String(offset / part), limit: part)
                guard data.count == min(part, file.bytes - offset) else { throw URLError(.badServerResponse) }
                try handle.write(contentsOf: data)
                await progress(Double(offset + data.count) / Double(file.bytes))
            }
            try handle.synchronize()
            try Task.checkCancellation()
            return url
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }
}

extension LukasCloud {
    public struct JourneyEvent: Codable, Sendable {
        public let seq: Int?
        public let ms: Int
        public let screen, kind: String
        public let x, y: Int?
        public let boxes: [[Int]]?
        public init(ms: Int, screen: String, kind: String, x: Int? = nil, y: Int? = nil, boxes: [[Int]]? = nil) {
            self.seq = nil
            self.ms = ms
            self.kind = kind
            self.screen = screen
            self.x = x
            self.y = y
            self.boxes = boxes
        }
    }
    public struct Journey: Decodable, Identifiable, Sendable {
        public let id, person: UUID
        public let started: Date
        public let build, elapsed, resets: Int
        public let replay, closed, live: Bool
        public let screen: String
    }
    public struct Journeys: Decodable, Sendable {
        public let items: [Journey]
        public let next: UUID?
    }
    public struct Timeline: Decodable, Sendable {
        public let items: [JourneyEvent]
        public let next: Int?
    }
    public struct Insights: Decodable, Sendable {
        public struct Total: Decodable, Sendable {
            public let sessions, people, replays, live, asked, answered, leftBusy, stopped, failed, incomplete: Int
            public let duration: Double
        }
        public struct Surface: Decodable, Sendable {
            public let screen: String
            public let sessions, visits, exits, live: Int
            public let duration: Double
        }
        public struct Path: Decodable, Sendable { public let source, destination: String, n: Int }
        public struct Action: Decodable, Sendable { public let label: String, n, people: Int }
        public struct Cell: Decodable, Sendable { public let screen: String, x, y, n: Int }
        public struct Version: Decodable, Sendable { public let build, sessions, failed, answered: Int }
        public struct Quality: Decodable, Sendable {
            public let label, dimension: String
            public let requests, saved, failed, limited, stopped, positive, negative, attempts, switches, toolErrors, modelErrors: Int
            public let firstMs, p90, approxUSD, perSaved: Double?
        }
        public struct Activity: Decodable, Sendable { public let daily, weekly, monthly: Int }
        public struct Experiment: Decodable, Sendable {
            public let trial, arm: String
            public let assigned, views, checkouts, eligible7, day7, eligible30, buyers, nonrenewing: Int
            public let meanUSD: Double?
        }
        public let total: Total, screens: [Surface], paths: [Path], actions: [Action], heat: [Cell]
        public let active: Activity, versions: [Version], quality: [Quality]
        public let cohort: Outcomes.Cohort, pool: Outcomes.Pool, costs: [Outcomes.Cost]
        public struct Pattern: Decodable, Sendable {
            public let features: [Int]
            public let n, back: Int
        }
        public struct Wait: Decodable, Sendable {
            public let bucket, n, departed, background, stopped, saved, failed: Int
        }
        public let waits: [Wait]
        public let patterns: [Pattern]
        public let product: ProductGroups?
        public let trial: String, experiments: [Experiment]
    }
    public func beginJourney(replay: Bool, build: Int) async throws -> UUID {
        struct Ticket: Decodable { let id: UUID }
        return try ServerLine.decoded(Ticket.self, await line.call("POST", "/cloud/journeys",
            body: ["consent": 1, "replay": replay, "build": build])).id
    }
    public func sendJourney(_ id: UUID, offset: Int, samples: [JourneyEvent]) async throws {
        let data = try JSONEncoder().encode(samples)
        let array = try JSONSerialization.jsonObject(with: data)
        _ = try await line.call("POST", "/cloud/journeys/" + id.uuidString.lowercased(),
                                body: ["offset": offset, "samples": array])
    }
    public func eraseJourneys() async throws { _ = try await line.call("DELETE", "/cloud/journeys") }
    public func insights(days: Int) async throws -> Insights {
        try await line.get("/cloud/operator/journeys/summary", query: ["days":String(days)])
    }
    public func journeys(days: Int, account: UUID?, before: UUID?) async throws -> Journeys {
        var q = ["days":String(days)]
        if let account { q["account"] = account.uuidString.lowercased() }
        if let before { q["before"] = before.uuidString.lowercased() }
        return try await line.get("/cloud/operator/journeys/sessions", query: q)
    }
    public func timeline(_ id: UUID, after: Int) async throws -> Timeline {
        try await line.get("/cloud/operator/journeys/sessions/" + id.uuidString.lowercased(), query: ["after":String(after)])
    }
}

extension LukasCloud {
    public struct ProductStudy: Decodable, Equatable, Sendable {
        public let name: String
        public let arm: String?
        public let ticket: UUID?
        public let expiry: Date?
        public let eligible: Bool
    }
    public struct ProductGroups: Decodable, Sendable {
        public struct Group: Decodable, Sendable {
            public let trial, arm: String
            public let tester: Bool
            public let assigned, mature, exposed, visible, used, departed, cancellations, dismissed: Int
            public let quick, resets, activated, answered, n1, d1, n7, d7: Int
            public let requests, saved, failed, stopped, positive, rated, previews, followed: Int
            public let booked, estimated, held: Double?
        }
        public struct Budget: Decodable, Sendable {
            public let targetEUR, ordinaryEUR, bufferEUR: Double
            public let state: String
        }
        public struct Comparison: Decodable, Sendable {
            public struct Interval: Decodable, Sendable {
                public let delta, lower, upper: Double
            }
            public struct Rates: Decodable, Sendable {
                public let d1, d7, errors, ratings: Double?
            }
            public struct Cost: Decodable, Sendable {
                public let perAccountUSD, totalUSD: Double
                public let exceeded, pending: Bool
            }
            public struct Archive: Decodable, Sendable {
                public let atLeast: Int
                public let delta: Double
            }
            public let trial, state: String
            public let tier, reason: String?
            public let n, assigned, next, lookSize: Int?
            public let confidence, delta: Double?
            public let sealed, closed: Bool?
            public let archive: Archive?
            public let perArm: Int
            public let minimum, goal, capUSD, totalCapUSD: Double
            public let interval: Interval?
            public let changes: Rates?
            public let limits: Rates
            public let warnings: [String]
            public let cost: Cost?
        }
        public let budget: Budget?
        public let comparisons: [Comparison]?
        public let active: String
        public let groups: [Group]
    }
    public func joinStudy(_ name: String, build: Int) async throws {
        _ = try await line.call("POST", "/cloud/product-trials",
                                body: ["trial":name, "consent":2, "build":build])
    }
    public func leaveStudies() async throws {
        _ = try await line.call("DELETE", "/cloud/product-trials")
    }
    public func studySignal(_ study: ProductStudy, event: String) async throws {
        guard let ticket = study.ticket, let expiry = study.expiry, expiry > Date() else { return }
        _ = try await line.call("POST", "/cloud/product-trials/signal",
                                body: ["trial":study.name, "event":event, "ticket":ticket.uuidString.lowercased()])
    }
}
