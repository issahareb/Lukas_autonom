// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import CryptoKit
import Foundation
import Security

enum PlanError: Error, Equatable {
    case storage, callback, timeout, identity, denied, expired, policy, limit, incomplete, unavailable
    case emptyCatalog, revokedLocally, device
}

/// No credentials are serialized. A saved registration cannot make requests.
struct PlanRegistration: Codable, Identifiable, Sendable {
    let id: String
    let subject: String
    let email: String?
    let needsConsent: Bool
}

struct PlanProfile: Codable {
    let host: String
    var registrations: [PlanRegistration] = []
    var welcomed = false

    mutating func record(_ registration: PlanRegistration) throws {
        if let index = registrations.firstIndex(where: { $0.id == registration.id }) {
            guard registrations[index].subject == registration.subject else { throw PlanError.identity }
            registrations[index] = registration
        } else {
            registrations.append(registration)
        }
    }
}

struct PlanAttempt: Sendable {
    private static let resource = "https://api.openai.com/v1"
    private static let initial = "dynamic_agent_client"
    let host: String
    let previous: PlanRegistration?
    let state = PlanAttempt.random(), nonce = PlanAttempt.random(), verifier = PlanAttempt.random()

    private static func random() -> String {
        var generator = SystemRandomNumberGenerator()
        return encode(Data((0..<32).map { _ in UInt8.random(in: .min ... .max, using: &generator) }))
    }

    private static func encode(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    func authorization(for redirect: URL) throws -> URL {
        var fields = [
            "client_id": previous?.id ?? Self.initial, "response_type": "code",
            "ext_agent_host_id": host, "redirect_uri": redirect.absoluteString,
            "scope": "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
            "resource": Self.resource, "state": state, "nonce": nonce, "code_challenge_method": "S256",
            "code_challenge": Self.encode(Data(SHA256.hash(data: Data(verifier.utf8))))
        ]
        if previous == nil { fields["agent_name_hint"] = "L.U.K.A.S." }
        if previous?.needsConsent == true { fields["prompt"] = "consent" }
        var url = URLComponents(string: "https://auth.openai.com/api/accounts/authorize")
        url?.queryItems = fields.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let result = url?.url else { throw PlanError.callback }
        return result
    }

    func exchange(_ url: URL, redirect: URL) throws -> (client: String, fields: [String: String]) {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let items = parts.queryItems, parts.fragment == nil else { throw PlanError.callback }
        parts.query = nil
        guard parts.url?.absoluteString == redirect.absoluteString, redirect.scheme == "http",
              redirect.host == "127.0.0.1", redirect.port != nil, redirect.path == "/auth/callback",
              Set(items.map(\.name)).count == items.count,
              items.first(where: { $0.name == "state" })?.value == state else { throw PlanError.callback }
        if items.contains(where: { $0.name == "error" }) { throw PlanError.denied }
        let supplied = items.first { $0.name == "client_id" }
        guard let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty,
              let client = supplied == nil ? previous?.id : supplied?.value,
              client.wholeMatch(of: /oaiapp_[A-Za-z0-9_-]{1,200}/) != nil,
              previous == nil || client == previous?.id else { throw PlanError.callback }
        return (client, ["client_id": client, "grant_type": "authorization_code", "code": code,
                         "code_verifier": verifier, "redirect_uri": redirect.absoluteString, "resource": Self.resource])
    }
}

/// A foreground session ends at expiry or when its private sheet is closed.
/// The refresh token is only used to revoke this session. There is no background refresh.
struct PlanGrant: Decodable, Sendable {
    let access_token: String
    let refresh_token: String?
    let id_token: String
    let token_type: String
    let expires_in: Int
    let scope: String
    var permitsInference: Bool {
        let scopes = Set(scope.split(separator: " ").map(String.init))
        return scopes.isSuperset(of: ["resource.invoke", "chatgpt.tokens.use.direct"])
    }
}
#endif
