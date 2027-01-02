// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Security

/// Credentials for the on-device route never cross a Lukas API. Separate
/// views of the same Lukas account share a single login/refresh coordinator.
@MainActor
final class DirectPlanAuth {
    private static let resource = "https://api.openai.com/v1"
    private static let scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    private static let service = (Bundle.main.bundleIdentifier ?? "digital.hareb.lukas") + ".direct-plan.v1"

    private struct Registration: Codable {
        let client, subjectHash: String
        var needsConsent: Bool
        var grant: Grant?

        func identity(_ grant: Grant) -> DirectPlanIdentity {
            DirectPlanIdentity(session: grant.session, account: "ChatGPT …" + String(client.suffix(7)),
                               models: grant.models, binding: DirectPlanProof.digest(client + "\0" + subjectHash))
        }
    }

    private struct Grant: Codable {
        let session: String
        let models: [String]
        var access, refresh: String
        var expires: Date
        var rotating = false
    }

    private final class Slot {
        var forgotten = false
        var changing = false
        var rotation: Task<Void, Error>?
    }
    private static var slots: [String: Slot] = [:]
    private let slot: Slot
    private let key: String

    init(scope: String) {
        key = "profile." + scope
        slot = Self.slots[key] ?? Slot()
        Self.slots[key] = slot
    }

    func status() throws -> DirectPlanIdentity? {
        guard !slot.forgotten, let account = try registration(), let grant = account.grant else { return nil }
        return account.identity(grant)
    }

    func connect() async throws -> DirectPlanIdentity {
        try available()
        let previous = try registration()
        guard previous?.grant == nil, slot.rotation == nil else { throw DirectPlanError.conflict }
        slot.changing = true
        defer { slot.changing = false }
        let host = try Self.host()
        let nonce = try DirectPlanProof.random()
        let state = try DirectPlanProof.random()
        let verifier = try DirectPlanProof.random()
        let started = Date()
        var redirect: String?
        let callback: URL
        do {
            callback = try await PersonalPlanLogin.authorize { url in
                try self.current()
                guard let port = url.port, (1...65535).contains(port),
                      url.absoluteString == "http://127.0.0.1:\(port)/auth/callback" else {
                    throw DirectPlanError.invalid
                }
                redirect = url.absoluteString
                var query = [
                    "client_id": previous?.client ?? "dynamic_agent_client",
                    "response_type": "code", "redirect_uri": url.absoluteString,
                    "resource": Self.resource, "scope": Self.scopes, "ext_agent_host_id": host,
                    "nonce": nonce, "state": state, "code_challenge_method": "S256",
                    "code_challenge": DirectPlanProof.digest(verifier),
                ]
                if previous == nil { query["agent_name_hint"] = "L.U.K.A.S." }
                if previous?.needsConsent == true { query["prompt"] = "consent" }
                guard let target = URL(string: "https://auth.openai.com/api/accounts/authorize?" + Self.form(query))
                else { throw DirectPlanError.invalid }
                return target
            }
        } catch let error as DirectPlanError { throw error }
        catch { throw DirectPlanError.interrupted }
        try current()
        guard let redirect, Date().timeIntervalSince(started) < 300,
              callback.absoluteString.hasPrefix(redirect + "?"), callback.fragment == nil,
              let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems else {
            throw DirectPlanError.invalid
        }
        var returned: [String: String] = [:]
        for field in items {
            guard returned[field.name] == nil else { throw DirectPlanError.invalid }
            returned[field.name] = field.value ?? ""
        }
        guard returned["state"] == state, (returned["iss"] ?? "https://auth.openai.com") == "https://auth.openai.com"
        else { throw DirectPlanError.invalid }
        if returned["error"] != nil { throw DirectPlanError.policy }
        guard let code = returned["code"], !code.isEmpty,
              let client = returned["client_id"] ?? previous?.client,
              client.range(of: #"\Aoaiapp_[A-Za-z0-9_-]{1,200}\z"#, options: .regularExpression) != nil,
              previous == nil || client == previous?.client else { throw DirectPlanError.invalid }

        let issued = Date()
        let tokens = try await Self.exchange(["grant_type": "authorization_code", "code": code, "client_id": client,
                                              "code_verifier": verifier, "redirect_uri": redirect])
        do {
            try current()
            guard let jwt = tokens.id_token else { throw DirectPlanError.invalid }
            let keys = try await Self.request(.keys)
            try current()
            let hash = try DirectPlanProof.subjectHash(idToken: jwt, keySet: keys, client: client, nonce: nonce,
                                                       previous: previous?.subjectHash)
            var registration = Registration(client: client, subjectHash: hash, needsConsent: !tokens.permitsPlan)
            // Even a declined plan permission has a verified client for later consent.
            try save(registration)
            guard tokens.permitsPlan else { throw DirectPlanError.policy }
            let models = try await Self.catalog(tokens.access_token)
            try current()
            let session = UUID().uuidString.lowercased()
            let grant = Grant(session: session, models: models, access: tokens.access_token,
                              refresh: tokens.refresh_token, expires: issued.addingTimeInterval(tokens.expires_in))
            registration.grant = grant
            try save(registration)
            return registration.identity(grant)
        } catch {
            _ = await Self.revoke(client, tokens.refresh_token)
            throw error
        }
    }

    func access(session: String) async throws -> String {
        try available()
        guard let profile = try registration(), let grant = profile.grant, grant.session == session else {
            throw DirectPlanError.expired
        }
        if let rotation = slot.rotation {
            try await rotation.value
        } else if grant.rotating {
            // Previous process lost the token exchange. Do not retry a possibly spent refresh token.
            throw DirectPlanError.expired
        } else if grant.expires.timeIntervalSinceNow > 45 {
            return grant.access
        } else {
            let rotation = Task<Void, Error> { @MainActor in
                defer { self.slot.rotation = nil }
                try await self.rotate(profile, grant)
            }
            slot.rotation = rotation
            try await rotation.value
        }
        try available()
        guard let renewed = try registration()?.grant, renewed.session == session,
              !renewed.rotating, renewed.expires.timeIntervalSinceNow > 0 else { throw DirectPlanError.expired }
        return renewed.access
    }

    private func rotate(_ profile: Registration, _ grant: Grant) async throws {
        var updated = profile
        updated.grant?.rotating = true
        try save(updated)
        let issued = Date()
        let response: Tokens
        do {
            response = try await Self.exchange(["grant_type": "refresh_token", "client_id": profile.client,
                                                "refresh_token": grant.refresh])
        } catch let failure as DirectPlanError {
            switch failure {
            case .expired, .invalid, .policy:
                updated.grant = nil
                updated.needsConsent = true
                try save(updated)
            case .limit, .unavailable:
                // A definite admission failure did not exchange the refresh token.
                try save(profile)
            default: break // An ambiguous exchange must not be replayed.
            }
            throw failure
        }
        do {
            try current()
            if response.scope != nil && !response.permitsPlan {
                updated.needsConsent = true
                updated.grant = nil
                try save(updated)
                throw DirectPlanError.policy
            }
            updated.grant = Grant(session: grant.session, models: grant.models, access: response.access_token,
                                  refresh: response.refresh_token, expires: issued.addingTimeInterval(response.expires_in))
            try save(updated)
        } catch {
            _ = await Self.revoke(profile.client, response.refresh_token)
            throw error
        }
    }

    func disconnect(session: String) async throws -> Bool {
        guard !slot.forgotten, !slot.changing, try registration()?.grant?.session == session else {
            throw DirectPlanError.conflict
        }
        slot.changing = true
        defer { slot.changing = false }
        // If a replacement is already on its way, revoke the newest token.
        if let rotation = slot.rotation { _ = try? await rotation.value }
        guard !slot.forgotten, var profile = try registration(), let grant = profile.grant,
              session == grant.session else { return false }
        profile.grant = nil
        do { try save(profile) }
        catch {
            Self.erase(key)
            _ = await Self.revoke(profile.client, grant.refresh)
            throw DirectPlanError.storage
        }
        return await Self.revoke(profile.client, grant.refresh)
    }

    static func forget(scope: String) {
        let key = "profile." + scope
        slots.removeValue(forKey: key)?.forgotten = true
        erase(key)
    }

    private func current() throws {
        if slot.forgotten || Task.isCancelled { throw DirectPlanError.interrupted }
    }

    private func available() throws {
        try current()
        if slot.changing { throw DirectPlanError.conflict }
    }

    private func registration() throws -> Registration? {
        guard !slot.forgotten else { throw DirectPlanError.interrupted }
        return try Self.read(key)
    }

    private func save(_ profile: Registration) throws {
        guard !slot.forgotten else { throw DirectPlanError.interrupted }
        try Self.write(profile, key)
    }

    // One opaque ID for this installation, independent of the selected Lukas account.
    private static func host() throws -> String {
        if let saved: String = try read("installation") { return saved }
        let value = "urn:uuid:" + UUID().uuidString.lowercased()
        try write(value, "installation")
        return value
    }

    private static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: name, kSecAttrSynchronizable as String: false]
    }

    private static func erase(_ name: String) {
        let result = SecItemDelete(query(name) as CFDictionary)
        // If the device is locked, block reuse until deletion succeeds. No credential here.
        let flag = service + ".erase." + name
        if result == errSecSuccess || result == errSecItemNotFound { UserDefaults.standard.removeObject(forKey: flag) }
        else { UserDefaults.standard.set(true, forKey: flag) }
    }

    private static func read<T: Decodable>(_ name: String) throws -> T? {
        let flag = service + ".erase." + name
        if UserDefaults.standard.bool(forKey: flag) {
            erase(name)
            guard !UserDefaults.standard.bool(forKey: flag) else { throw DirectPlanError.storage }
        }
        var attributes = query(name)
        attributes[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(attributes as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = value as? Data,
              let result = try? JSONDecoder().decode(T.self, from: bytes) else { throw DirectPlanError.storage }
        return result
    }

    private static func write<T: Encodable>(_ value: T, _ name: String) throws {
        guard let data = try? JSONEncoder().encode(value) else { throw DirectPlanError.storage }
        let item = query(name)
        let changes: [String: Any] = [kSecValueData as String: data,
                                       kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let inserted = item.merging(changes) { _, rhs in rhs }
        var status = SecItemAdd(inserted as CFDictionary, nil)
        if status == errSecDuplicateItem { status = SecItemUpdate(item as CFDictionary, changes as CFDictionary) }
        guard status == errSecSuccess else { throw DirectPlanError.storage }
    }

    private struct Tokens: Decodable {
        let access_token, refresh_token, token_type: String
        let id_token, scope: String?
        let expires_in: TimeInterval
        var permitsPlan: Bool {
            let granted = Set((scope ?? "").split(whereSeparator: { $0.isWhitespace }).map(String.init))
            return granted.isSuperset(of: ["resource.invoke", "chatgpt.tokens.use.direct"])
        }
    }

    private static func exchange(_ fields: [String: String]) async throws -> Tokens {
        var values = fields
        values["resource"] = resource
        let body = try await request(.exchange, form: values)
        guard let tokens = try? JSONDecoder().decode(Tokens.self, from: body),
              tokens.token_type.lowercased() == "bearer", tokens.expires_in >= 60,
              [tokens.refresh_token, tokens.access_token].allSatisfy({ value in
                  !value.isEmpty && value.utf8.allSatisfy({ (33...126).contains($0) })
              }) else { throw DirectPlanError.invalid }
        return tokens
    }

    private static func catalog(_ access: String) async throws -> [String] {
        struct Catalog: Decodable {
            struct Model: Decodable { let slug, visibility: String? }
            let models: [Model]
        }
        let data = try await request(.models, bearer: access)
        guard let list = try? JSONDecoder().decode(Catalog.self, from: data) else { throw DirectPlanError.invalid }
        var result: [String] = []
        for model in list.models where model.visibility == "list" {
            if let slug = model.slug, slug.range(of: #"\A[A-Za-z0-9_.:-]{1,100}\z"#, options: .regularExpression) != nil,
               !result.contains(slug) { result.append(slug) }
        }
        guard !result.isEmpty else { throw DirectPlanError.policy }
        return result
    }

    private static func revoke(_ client: String, _ token: String) async -> Bool {
        // Dismissing a sheet must not cancel an already requested revocation.
        await Task { @MainActor in
            for attempt in 0...1 {
                if attempt == 1 { try? await Task.sleep(for: .milliseconds(750)) }
                do {
                    _ = try await request(.revoke, form: ["client_id": client, "token": token,
                                                         "token_type_hint": "refresh_token"])
                    return true
                } catch DirectPlanError.interrupted { continue }
                catch DirectPlanError.unavailable { continue }
                catch { return false }
            }
            return false
        }.value
    }

    private enum Endpoint: String {
        case keys = "https://auth.openai.com/.well-known/jwks.json"
        case models = "https://api.openai.com/v1/models"
        case exchange = "https://auth.openai.com/api/accounts/oauth/token"
        case revoke = "https://auth.openai.com/api/accounts/oauth/revoke"
    }

    private static let http: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 30
        return URLSession(configuration: config, delegate: DirectPlanAuthNoRedirect(), delegateQueue: nil)
    }()

    private static func form(_ fields: [String: String]) -> String {
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return fields.map { key, value in key + "=" + (value.addingPercentEncoding(withAllowedCharacters: safe) ?? "") }
            .joined(separator: "&")
    }

    private static func request(_ endpoint: Endpoint, form values: [String: String]? = nil,
                                bearer: String? = nil) async throws -> Data {
        guard let url = URL(string: endpoint.rawValue) else { throw DirectPlanError.invalid }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData,
                                 timeoutInterval: endpoint == .revoke ? 6 : 20)
        if let values {
            request.httpMethod = "POST"
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(form(values).utf8)
        }
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        let data: Data
        let response: URLResponse
        do { (data, response) = try await http.data(for: request) }
        catch { throw DirectPlanError.interrupted }
        guard let reply = response as? HTTPURLResponse, reply.url == url else { throw DirectPlanError.invalid }
        switch reply.statusCode {
        case 200:
            guard data.count <= (endpoint == .models ? 4_194_304 : 1_048_576) else { throw DirectPlanError.invalid }
            return data
        case 400, 401: throw DirectPlanError.expired
        case 403: throw DirectPlanError.policy
        case 429: throw DirectPlanError.limit
        case 500...599: throw DirectPlanError.unavailable
        default: throw DirectPlanError.invalid
        }
    }
}

private final class DirectPlanAuthNoRedirect: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
