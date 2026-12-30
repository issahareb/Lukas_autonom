// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// A draft never holds a server or a credential. Only the checked lines leave the phone.
public struct MemoryDraft: Sendable {
    public enum Problem: Error { case tooLarge, question, noFacts }
    public static let byteLimit = 120_000
    public let lines: [String]
    public let skipped: Int
    public private(set) var chosen = Set<Int>()
    public var selection: [String] { lines.indices.filter { chosen.contains($0) }.map { lines[$0] } }

    public init(_ text: String) throws {
        guard text.utf8.count <= Self.byteLimit else { throw Problem.tooLarge }
        guard !OtherAI.isPrompt(text) else { throw Problem.question }
        var found = [String](), seen = Set<String>(), omitted = 0
        for row in text.split(whereSeparator: \.isNewline) {
            let raw = row.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !raw.isEmpty else { continue }
            guard raw.utf16.count <= 2000, !raw.hasPrefix("#"), !raw.hasPrefix("~~~"),
                  !raw.hasPrefix("```"), !raw.hasPrefix("|") else { omitted += 1; continue }
            let fact = raw.replacingOccurrences(of: #"^(?:[-*•–·]|\d{1,3}[.)])\s+"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
                .replacingOccurrences(of: #"\*\*|__|`"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"[\p{C}<>\s]+"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !fact.hasSuffix(":"), (4...300).contains(fact.utf16.count),
                  fact.range(of: #"\p{L}{2}"#, options: .regularExpression) != nil,
                  fact.range(of: Self.sensitive, options: .regularExpression) == nil,
                  seen.insert(fact.lowercased()).inserted else { omitted += 1; continue }
            found.append(fact)
            if found.count > 300 { throw Problem.tooLarge }
        }
        guard !found.isEmpty else { throw Problem.noFacts }
        lines = found
        skipped = omitted
    }

    // A conservative local filter in addition to the checks on the receiving server.
    private static let sensitive = #"(?i)\b(?:passwor[dt]|passcode|passphrase|kennwort|pin|tan|api[- _]?(?:key|schlüssel)|secret|token|iban|kreditkarte|credit card|cvv?|bearer|private key)\b|\bsk-[\w-]{16,}|\b(?:\d[ -]?){13,19}\b|\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}"#

    public mutating func choose(_ index: Int, _ keep: Bool) {
        guard lines.indices.contains(index) else { return }
        if keep { chosen.insert(index) } else { chosen.remove(index) }
    }
    public mutating func chooseAll(_ keep: Bool) { chosen = keep ? Set(lines.indices) : [] }
}

