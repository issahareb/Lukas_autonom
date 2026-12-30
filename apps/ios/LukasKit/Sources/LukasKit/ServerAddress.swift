// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Where the user's own Lukas runs. The access code only ever travels over an
/// encrypted connection, or inside the user's own network.
public struct ServerAddress: Hashable, Sendable, Codable {
    public let url: URL

    public enum Problem: Error, Equatable, Sendable {
        case empty
        case invalid
        /// Plain http to a public address would send the access code in the clear.
        case unencrypted
    }

    public init(_ input: String) throws(Problem) {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw .empty }
        if !text.contains("://") {
            let host = Self.host(of: "https://" + text)
            text = (host.map(Self.isPrivate) == true ? "http://" : "https://") + text
        }
        guard var parts = URLComponents(string: text),
              let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = Self.host(of: text), !host.isEmpty,
              parts.user == nil, parts.password == nil else { throw .invalid }
        if scheme == "http" && !Self.isPrivate(host) { throw .unencrypted }
        parts.scheme = scheme
        parts.query = nil
        parts.fragment = nil
        var path = parts.path
        while path.hasSuffix("/") { path.removeLast() }
        // Someone copies the address of a dashboard page, not of the server.
        if let range = path.range(of: #"/(api|chat|settings|approvals|notifications|dashboard)(/.*)?$"#, options: .regularExpression) {
            path.removeSubrange(range)
        }
        parts.path = path
        guard let url = parts.url else { throw .invalid }
        self.url = url
    }

    public var host: String { Self.host(of: url.absoluteString) ?? url.absoluteString }
    public var isEncrypted: Bool { url.scheme == "https" }

    public func api(_ path: String, query: [String: String] = [:]) -> URL {
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        parts.path += "/api" + path
        if !query.isEmpty {
            parts.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        return parts.url!
    }

    private static func host(of text: String) -> String? {
        URLComponents(string: text)?.host?
            .trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
            .lowercased()
    }

    /// The device itself, the home network, .local names and private overlay networks (100.64/10).
    static func isPrivate(_ host: String) -> Bool {
        if host == "localhost" || host.hasSuffix(".local") || host == "::1" { return true }
        let v4 = host.split(separator: ".", omittingEmptySubsequences: false).map { UInt8($0) }
        if v4.count == 4, let a = v4[0], let b = v4[1], v4[2] != nil, v4[3] != nil {
            return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && (16...31).contains(b))
                || (a == 169 && b == 254) || (a == 100 && (64...127).contains(b))
        }
        if host.contains(":") {
            return host.hasPrefix("fc") || host.hasPrefix("fd") || host.hasPrefix("fe80:")
        }
        return false
    }
}

/// Content of the QR code in the dashboard: address and access code in one step.
public struct Pairing: Equatable, Sendable {
    public let address: ServerAddress
    public let code: String

    public init?(_ text: String) {
        guard let parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "lukas", parts.host?.lowercased() == "connect" else { return nil }
        func value(_ name: String) -> String? { parts.queryItems?.first { $0.name == name }?.value }
        guard let server = value("server"), let code = value("code")?.trimmingCharacters(in: .whitespacesAndNewlines),
              !code.isEmpty, code.count <= 512, let address = try? ServerAddress(server) else { return nil }
        self.address = address
        self.code = code
    }
}
