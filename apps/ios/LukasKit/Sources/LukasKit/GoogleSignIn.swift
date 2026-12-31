// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum Fingerprint {
    static func sha256(_ text: String) -> Data {
        #if canImport(CryptoKit)
        Data(SHA256.hash(data: Data(text.utf8)))
        #else
        // Linux only runs the tests of this package, and none of them signs in with Apple or Google.
        preconditionFailure("SHA-256 needs CryptoKit")
        #endif
    }
    /// What Apple and Google get to see of the number of a sign-in.
    public static func hex(_ text: String) -> String { sha256(text).map { String(format: "%02x", $0) }.joined() }
}

/// "Continue with Google" as Google describes it for apps, without a library: the browser asks the
/// person, and only this app can trade the answer for the signed name (PKCE, RFC 7636).
public struct GoogleSignIn: Sendable {
    public let url: URL
    /// The browser comes back with an address that starts like this.
    public let scheme: String
    private let client: String, verifier: String, state: String
    private var redirect: String { scheme + ":/oauth2redirect" }

    /// nil when the server names a client that is none of Google's.
    public init?(client: String, nonce: String) {
        let end = ".apps.googleusercontent.com"
        guard client.hasSuffix(end), client.count > end.count, client.utf8.allSatisfy({ Self.isPlain($0) }) else { return nil }
        self.client = client
        scheme = "com.googleusercontent.apps." + client.dropLast(end.count)
        verifier = Proof.random()
        state = Proof.random()
        var parts = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        parts.queryItems = ["client_id": client, "redirect_uri": scheme + ":/oauth2redirect", "response_type": "code", "scope": "openid email profile",
                            "code_challenge": Proof.challenge(verifier), "code_challenge_method": "S256", "state": state, "nonce": Fingerprint.hex(nonce)]
            .sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        url = parts.url!
    }

    func code(in answer: URL) throws -> String { try Proof.code(in: answer, state: state) }

    /// The signed name for the server of Lukas.
    public func token(from answer: URL) async throws -> String {
        var form = URLComponents()
        form.queryItems = [URLQueryItem(name: "client_id", value: client), URLQueryItem(name: "code", value: try code(in: answer)), URLQueryItem(name: "code_verifier", value: verifier),
                           URLQueryItem(name: "grant_type", value: "authorization_code"), URLQueryItem(name: "redirect_uri", value: redirect)]
        var request = URLRequest(url: URL(string: "https://oauth2.googleapis.com/token")!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        // A plus is a space in a form.
        request.httpBody = Data((form.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B").utf8)
        let transport = Transport()
        defer { transport.close() }
        let (head, data) = try await transport.load(request, limit: 64_000)
        guard head.statusCode == 200 else { throw LukasError.server(status: head.statusCode, message: nil) }
        struct Answer: Decodable { var id_token: String }
        return try ServerLine.decoded(Answer.self, data).id_token
    }

    private static func isPlain(_ byte: UInt8) -> Bool {
        (0x30...0x39).contains(byte) || (0x61...0x7A).contains(byte) || byte == 0x2D || byte == 0x2E
    }
}

/// "Continue with X". The browser returns over the server of Lukas, because X only knows web addresses. The server
/// trades the code in, and it can do that only with the number that has never left this app.
public struct XSignIn: Sendable {
    public let url: URL
    /// The server sends the browser on to an address that starts like this.
    public static let scheme = "lukas"
    public let verifier: String
    private let state: String

    public init(_ way: LukasCloud.Offer.SignIn.X) {
        verifier = Proof.random()
        state = Proof.random()
        var parts = URLComponents(string: "https://x.com/i/oauth2/authorize")!
        // The least X lets a sign-in ask for: who it is. No e-mail address, no right to write.
        parts.queryItems = ["client_id": way.client, "redirect_uri": way.redirect, "response_type": "code", "scope": "tweet.read users.read",
                            "code_challenge": Proof.challenge(verifier), "code_challenge_method": "S256", "state": state]
            .sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        url = parts.url!
    }

    public func code(in answer: URL) throws -> String { try Proof.code(in: answer, state: state) }
}

/// What ties the answer of a browser to the app that asked (RFC 7636).
private enum Proof {
    static func random() -> String { text(Data((0..<32).map { _ in UInt8.random(in: .min ... .max) })) }
    static func challenge(_ verifier: String) -> String { text(Fingerprint.sha256(verifier)) }
    private static func text(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    /// "No, thanks" is a cancellation, not an error.
    static func code(in answer: URL, state: String) throws -> String {
        let items = URLComponents(url: answer, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard value("state") == state else { throw LukasError.notLukas }
        if value("error") == "access_denied" { throw CancellationError() }
        guard let code = value("code"), !code.isEmpty else { throw LukasError.notLukas }
        return code
    }
}
