// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What goes to Google when somebody searches there themselves: only this text, and never a key, a
/// password or an address from the own network. The dashboard has the same rules in google-text.ts,
/// and both are tried with the same list.
public struct GoogleText: Equatable, Sendable {
    public enum Problem: String, Sendable { case empty, long, secret, `internal` }
    public static let most = 300

    public let text: String
    public let problem: Problem?

    /// `own`: the address this Lukas runs at. Nobody outside needs to know it.
    public init(_ raw: String, own: String? = nil) {
        let clean = raw.split(whereSeparator: \.isWhitespace).joined(separator: " "), own = own ?? ""
        text = clean
        problem = if clean.isEmpty { .empty }
            else if Self.secret.contains(where: clean.matches) { .secret }
            else if clean.matches(Self.inside) || (!own.isEmpty && clean.localizedCaseInsensitiveContains(own)) { .internal }
            else if clean.count > Self.most { .long }
            else { nil }
    }

    /// The page in the person's own browser. nil as long as something is wrong with the text.
    public var page: URL? {
        guard problem == nil else { return nil }
        var parts = URLComponents(string: "https://www.google.com/search")!
        parts.queryItems = [URLQueryItem(name: "q", value: text)]
        // A plus sign would arrive as a space.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url
    }

    private static let secret = [
        #"(?i)\b(?:sk|pk|rk)[-_][\w-]{16,}|\bgh[a-z]_\w{20,}|\bgithub_pat_\w{20,}|\bxox[a-z]-[\w-]{10,}|\bAIza[\w-]{30,}|\bA[KS]IA[A-Z0-9]{16}\b|\beyJ[\w-]{8,}\.[\w-]{8,}\.|-----BEGIN |\bBearer\s+[\w.~+/-]{16,}|\b(?:passwor[dt]|kennwort|passwd|api[-_ ]?key|secret|token)\s*[:=]\s*\S+"#,
        #"(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}"#,
    ]
    private static let inside = #"(?i)\blocalhost\b|\b(?:127|10)(?:\.\d{1,3}){3}\b|\b192\.168(?:\.\d{1,3}){2}\b|\b172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}\b|\b169\.254(?:\.\d{1,3}){2}\b|\[(?:::1|f[cd][0-9a-f]{2}:|fe80:)|(?:^|[\s/@.])[a-z0-9-]+\.(?:local|internal|intranet|lan|corp|home\.arpa)\b|\bhttps?://(?:[^\s/@]+@|[a-z0-9-]+(?:[:/\s]|$))"#
}

extension String {
    fileprivate func matches(_ pattern: String) -> Bool { range(of: pattern, options: .regularExpression) != nil }
}
