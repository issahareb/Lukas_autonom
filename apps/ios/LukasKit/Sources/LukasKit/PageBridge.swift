// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What a page of the own server asks of the app: a conversation, or a new one with a text.
public struct PageWish: Equatable, Sendable {
    public let conversation: Int?
    public let text: String
    public let sends: Bool

    public init?(_ body: Any) {
        guard let body = body as? [String: Any], body["type"] as? String == "chat" else { return nil }
        let id = (body["id"] as? NSNumber)?.intValue
        conversation = id.flatMap { $0 > 0 ? $0 : nil }
        text = String((body["text"] as? String ?? "").prefix(20_000))
        sends = body["send"] as? Bool ?? false
    }
}

extension ServerAddress {
    /// Scheme, host and port, as a page sees its own origin.
    public var origin: String { Self.origin(of: url) ?? url.absoluteString }
    public static func origin(of url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http", let host = url.host()?.lowercased() else { return nil }
        let port = url.port.flatMap { $0 == (scheme == "https" ? 443 : 80) ? nil : ":\($0)" } ?? ""
        return "\(scheme)://\(host)\(port)"
    }

    /// Runs before a page of the server and signs it in. Another site in the same window gets nothing.
    public func signInScript(code: String) -> String? {
        guard let data = try? JSONEncoder().encode([origin, code]), let values = String(data: data, encoding: .utf8) else { return nil }
        return "(() => { const [origin, code] = \(values); if (location.origin !== origin) return; localStorage.setItem('lukas_token', code); document.documentElement.classList.add('in-app'); })();"
    }

    public func page(_ path: String) -> URL { path.split(separator: "/").reduce(url) { $0.appending(path: String($1)) } }
}
