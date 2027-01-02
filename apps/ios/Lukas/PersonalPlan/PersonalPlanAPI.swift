// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import CryptoKit
import Foundation
import LukasKit
import Security

/// This API uses the paired Personal installation and a distinct owner secret.
/// The iPhone never receives an OpenAI access or refresh token.
@MainActor
struct PersonalPlanAPI {
    struct Status: Decodable, Sendable {
        let connected: Bool
        let models: [String]
        let account: String?
        let session: String?
        let job: Job?
        let revocationUnconfirmed: Bool?
    }

    struct Job: Decodable, Sendable {
        enum State: String, Decodable, Sendable {
            case running, done, cancelled, blocked, limit, expired, failed, interrupted
        }
        let id, model: String
        let state: State
        let text: String?
        let steps, calls, inputTokens, outputTokens, unmeasured: Int
        let started: Double
        let ended: Double?
    }

    enum Failure: Error {
        case invalidKey, keychain, changed, unexpected, status(Int)
    }

    private let app: AppState
    let address: ServerAddress
    let scope: String

    init?(_ app: AppState) {
        guard !app.isDemo, !app.isHosted, !app.isSignedOut, app.service != nil,
              let address = app.address, address.isEncrypted,
              address.host.trimmingCharacters(in: CharacterSet(charactersIn: ".")) !=
                AppState.hosted?.host.trimmingCharacters(in: CharacterSet(charactersIn: ".")),
              let code = app.serverCode, !code.isEmpty, !code.contains("\r"), !code.contains("\n")
        else { return nil }
        self.app = app
        self.address = address
        scope = Data(SHA256.hash(data: Data((address.url.absoluteString + "\0" + code).utf8))).base64EncodedString()
    }

    private func currentCode() throws -> String {
        try Task.checkCancellation()
        guard !app.isLocked, Self(app)?.scope == scope, let code = app.serverCode else { throw Failure.changed }
        return code
    }

    private static let keyService = (Bundle.main.bundleIdentifier ?? "Lukas") + ".personal-plan.owner"
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: Self.keyService,
         kSecAttrAccount as String: scope, kSecAttrSynchronizable as String: false]
    }

    /// Called by AppState when the local pairing is removed.
    @discardableResult static func forgetAll() -> Bool {
        let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                    kSecAttrService as String: keyService, kSecAttrSynchronizable as String: false]
        let result = SecItemDelete(query as CFDictionary)
        return result == errSecSuccess || result == errSecItemNotFound
    }

    func forget() throws {
        _ = try currentCode()
        let result = SecItemDelete(query as CFDictionary)
        guard result == errSecSuccess || result == errSecItemNotFound else { throw Failure.keychain }
    }

    func ownerKey() throws -> String? {
        var attributes = query
        attributes[kSecReturnData as String] = true
        var value: CFTypeRef?
        let result = SecItemCopyMatching(attributes as CFDictionary, &value)
        if result == errSecItemNotFound { return nil }
        guard result == errSecSuccess, let bytes = value as? Data,
              let key = String(data: bytes, encoding: .utf8) else { throw Failure.keychain }
        return key
    }

    func pair(_ candidate: String) async throws -> Status {
        let key = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
        let status: Status = try await request("status", owner: key)
        // A server switch or sign-out must win over a late pairing response.
        _ = try currentCode()
        let changes: [String: Any] = [kSecValueData as String: Data(key.utf8),
                                      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let insert = query.merging(changes) { _, value in value }
        var result = SecItemAdd(insert as CFDictionary, nil)
        if result == errSecDuplicateItem { result = SecItemUpdate(query as CFDictionary, changes as CFDictionary) }
        guard result == errSecSuccess else { throw Failure.keychain }
        return status
    }

    func status() async throws -> Status { try await request("status") }
    func disconnect(session: String?, previous: String?) async throws -> Status {
        let expected: Any = (session as Any?) ?? NSNull()
        let last: Any = (previous as Any?) ?? NSNull()
        return try await request("disconnect", ["session": expected, "previous": last])
    }
    func cancel(_ id: String) async throws -> Status { try await request("cancel", ["id": id]) }

    /// Only call from the one-job confirmation action. Never retry a submission.
    func submit(id: String, previous: String?, session: String, model: String, prompt: String,
                image: Data? = nil) async throws -> Status {
        let last: Any = (previous as Any?) ?? NSNull()
        var body: [String: Any] = ["id": id, "previous": last, "session": session, "model": model,
                                   "prompt": prompt, "background": true]
        if let image {
            guard image.count <= 1_500_000, image.starts(with: [0xff, 0xd8, 0xff]) else { throw Failure.unexpected }
            body["image"] = "data:image/jpeg;base64," + image.base64EncodedString()
        }
        return try await request("submit", body)
    }

    func connect() async throws -> Status {
        struct Start: Decodable, Sendable { let url: String }
        let callback = try await PersonalPlanLogin.authorize { redirect in
            let start: Start = try await request("authorize", ["redirect": redirect.absoluteString])
            guard let parts = URLComponents(string: start.url), parts.scheme == "https",
                  parts.host == "auth.openai.com", parts.port == nil,
                  parts.user == nil, parts.password == nil, parts.fragment == nil,
                  parts.percentEncodedPath == "/api/accounts/authorize",
                  parts.queryItems?.filter({ $0.name == "redirect_uri" }).map({ $0.value ?? "" }) == [redirect.absoluteString],
                  let url = parts.url else { throw Failure.unexpected }
            return url
        }
        // Returning from a second-factor app can leave the app's Face ID
        // curtain up briefly. Never deliver a callback while locked.
        let deadline = ContinuousClock.now.advanced(by: .seconds(30))
        while app.isLocked, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(150))
        }
        return try await request("exchange", ["callback": callback.absoluteString])
    }

    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        return URLSession(configuration: configuration, delegate: PersonalPlanTransport(), delegateQueue: nil)
    }()

    private func request<Reply: Decodable & Sendable>(_ operation: String, _ body: [String: Any] = [:],
                                                     owner: String? = nil) async throws -> Reply {
        let code = try currentCode()
        guard let key = try owner ?? ownerKey(), key.utf8.count == 64,
              key.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else {
            throw Failure.invalidKey
        }
        let url = address.api("/personal-plan/" + operation)
        var message = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        message.httpMethod = "POST"
        message.setValue("application/json", forHTTPHeaderField: "Content-Type")
        message.setValue("Bearer " + code, forHTTPHeaderField: "Authorization")
        message.setValue(key, forHTTPHeaderField: "X-Lukas-Plan-Owner")
        message.httpBody = try JSONSerialization.data(withJSONObject: body, options: .withoutEscapingSlashes)
        let (data, response) = try await Self.session.data(for: message)
        _ = try currentCode()
        guard let http = response as? HTTPURLResponse, http.url == url else { throw Failure.unexpected }
        guard (200...299).contains(http.statusCode) else { throw Failure.status(http.statusCode) }
        guard let reply = try? JSONDecoder().decode(Reply.self, from: data) else { throw Failure.unexpected }
        return reply
    }
}

private final class PersonalPlanTransport: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
