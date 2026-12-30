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
            public var id: String { name }
            public init(name: String, title: String, products: [String], factor: Int, sessionHours: Double, atOnce: Int, storage: Int, messageFiles: Int) {
                (self.name, self.title, self.products, self.factor, self.sessionHours) = (name, title, products, factor, sessionHours)
                (self.atOnce, self.storage, self.messageFiles) = (atOnce, storage, messageFiles)
            }
        }
        var service: String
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
        /// Travels inside a purchase, so that Apple's messages find their way back.
        public var id: UUID
        public var name: String
        public var email: String
        public var signIn: [String]
        public var plan: String
        public var title: String
        public var until: Date?
        public var renews: Bool?
        public var storage: Storage
        public var isFree: Bool { plan == "free" }
    }
    public struct Standing: Decodable, Equatable, Sendable { public var plan: String; public var title: String; public var until: Date? }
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

    public func account() async throws -> Account { try await line.get("/cloud/account") }
    public func signOut() async throws { _ = try await line.call("POST", "/cloud/sign-out", body: [:]) }

    /// A purchase in the App Store, exactly as Apple signed it.
    public func claim(purchase signed: String) async throws -> Standing {
        try ServerLine.decoded(Standing.self, await line.call("POST", "/cloud/purchase", body: ["signed": signed]))
    }

    public func facts() async throws -> [Fact] { try await line.get("/cloud/facts") }
    public func forget(fact: Int) async throws { _ = try await line.call("DELETE", "/cloud/facts/\(fact)") }

    /// Everything the server has about this person, as one file.
    public func export() async throws -> Data { try await line.call("GET", "/cloud/export", limit: 200 * 1024 * 1024) }

    /// `appleCode` ends "Sign in with Apple" at Apple too. True when that worked.
    public func deleteAccount(appleCode: String?) async throws -> Bool {
        struct Answer: Decodable { var apple: Bool }
        return try ServerLine.decoded(Answer.self, await line.call("DELETE", "/cloud/account", body: appleCode.map { ["appleCode": $0] } ?? [:])).apple
    }
}
