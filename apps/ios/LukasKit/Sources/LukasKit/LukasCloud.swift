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
    public struct Offer: Decodable, Equatable, Sendable {
        public struct SignIn: Decodable, Equatable, Sendable {
            public var apple: Bool
            /// The Google client of this app. nil: Google is not offered.
            public var google: String?
            public var email: Bool
            /// Whether somebody can invite others here. Then there is a place for a code.
            public var invite: Bool?
            /// Questions without signing in, once per device.
            public var guest: Int?
            public var isEmpty: Bool { !apple && google == nil && !email }
        }
        public struct Plan: Decodable, Equatable, Identifiable, Sendable {
            public var name: String
            public var title: String
            public var products: [String]
            /// How much more than Free.
            public var factor: Int
            public var sessionHours: Double
            /// Answers at the same time, bytes of all files and of the files of one message.
            public var atOnce: Int
            public var storage: Int
            public var messageFiles: Int
            /// Jobs that Lukas does on his own at a fixed time.
            public var jobs: Int?
            /// A computer of his own for this person.
            public var computer: Bool?
            public var id: String { name }
            public init(name: String, title: String, products: [String], factor: Int, sessionHours: Double, atOnce: Int, storage: Int, messageFiles: Int) {
                (self.name, self.title, self.products, self.factor, self.sessionHours) = (name, title, products, factor, sessionHours)
                (self.atOnce, self.storage, self.messageFiles) = (atOnce, storage, messageFiles)
            }
        }
        var service: String
        public var storePolicy: Int?
        public var signIn: SignIn
        public var plans: [Plan]
        /// The plan a product of the App Store belongs to.
        public func plan(of product: String) -> Plan? { plans.first { $0.products.contains(product) } }
    }
    public enum Entry: Equatable, Sendable {
        case signedIn(token: String, isNew: Bool)
        /// The address is only claimed so far. A code went there.
        case confirm(email: String, ticket: String)
    }
    public struct Account: Decodable, Equatable, Sendable {
        public struct Storage: Decodable, Equatable, Sendable { public var used: Int; public var total: Int }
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
        public var owner: Bool?
        /// The computer he has used for this person so far.
        public var computer: Computer?
        /// Questions left without signing in. nil: not a guest.
        public var guest: Int?
        /// Came by invitation or as a guest and has not signed in yet: the account exists only on this phone.
        public var isLoose: Bool { signIn.isEmpty }
        public var isFree: Bool { plan == "free" }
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
    public struct Invite: Decodable, Equatable, Identifiable, Sendable {
        public enum State: String, Decodable, Sendable { case open, active, ended }
        public var id: Int
        public var note: String
        public var days: Int
        public var state: State
        /// Open: until then it can be used. Active: until then the plan runs.
        public var until: Date?
    }
    /// The code is told this one time. Afterwards nobody can read it anywhere.
    public struct NewInvite: Decodable, Equatable, Sendable { public var code: String; public var invite: Invite }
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
        /// Why it did not run the last time: "failed", "budget", "plan" or "asleep". Empty: all is well.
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
    public struct Fact: Decodable, Equatable, Identifiable, Sendable { public var id: Int; public var text: String; public var createdAt: Date }

    private let line: ServerLine
    public var address: ServerAddress { line.address }

    public init(address: ServerAddress, token: String? = nil, language: String) {
        line = ServerLine(address: address, code: token, language: language)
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
    public func remember(_ facts: [String]) async throws { _ = try await line.call("POST", "/cloud/facts", body: ["facts": facts]) }

    // MARK: Invitations, only for the owner

    public func invites() async throws -> [Invite] { try await line.get("/cloud/invites") }
    public func invite(note: String) async throws -> NewInvite { try ServerLine.decoded(NewInvite.self, await line.call("POST", "/cloud/invites", body: ["note": note])) }
    public func end(invite: Int) async throws { _ = try await line.call("DELETE", "/cloud/invites/\(invite)") }

    // MARK: What he does on his own

    public func jobs() async throws -> [Job] { try await line.get("/cloud/jobs") }
    public func delete(job: Int) async throws { _ = try await line.call("DELETE", "/cloud/jobs/\(job)") }

    // MARK: What he remembers

    public func facts() async throws -> [Fact] { try await line.get("/cloud/facts") }
    public func forget(fact: Int) async throws { _ = try await line.call("DELETE", "/cloud/facts/\(fact)") }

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
