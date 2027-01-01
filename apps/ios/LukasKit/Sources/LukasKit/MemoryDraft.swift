// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// A draft never holds a server or a credential. Only the checked lines leave the phone.
/// It has room for years of projects: whoever moves in brings everything, not a sample.
public struct MemoryDraft: Sendable {
    public enum Problem: Error { case tooLarge, question, noFacts }
    public static let byteLimit = 20_000_000
    /// Bound a single on-device preview. Further batches go into the same account.
    public static let lineLimit = 10_000
    /// So many go to the server at once.
    static let part = 400
    static let longest = 300

    public let lines: [String]
    public let skipped: Int
    /// More entries than this single preview can show.
    public let isCut: Bool
    public private(set) var chosen = Set<Int>()
    public var selection: [String] { lines.indices.filter { chosen.contains($0) }.map { lines[$0] } }
    var parts: [[String]] {
        let all = selection
        return stride(from: 0, to: all.count, by: Self.part).map { Array(all[$0..<min($0 + Self.part, all.count)]) }
    }

    /// Can take a moment with a big file, so not on the main thread.
    public init(_ text: String) throws {
        guard text.utf8.count <= Self.byteLimit else { throw Problem.tooLarge }
        guard !OtherAI.isPrompt(String(text.prefix(20_000))) else { throw Problem.question }
        var found = [String](), seen = Set<String>(), omitted = 0, heading = "", cut = false
        reading: for row in text.split(whereSeparator: \.isNewline) {
            let raw = row.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !raw.isEmpty else { continue }
            if raw.hasPrefix("#") {
                // Below a big heading like "Projects" the small ones name the project. Its lines are not clear without it.
                let name = Self.plain(String(raw.drop { $0 == "#" }))
                heading = raw.hasPrefix("###") && name.utf16.count <= 60 ? name : ""
                omitted += 1
                continue
            }
            guard !raw.hasPrefix("~~~"), !raw.hasPrefix("```"), !raw.hasPrefix("|") else { omitted += 1; continue }
            var fact = Self.plain(raw)
            guard !fact.hasSuffix(":"), fact.utf16.count >= 4, !Self.matches(fact, Self.sensitive) else { omitted += 1; continue }
            if !heading.isEmpty, fact.range(of: heading, options: .caseInsensitive) == nil { fact = heading + ": " + fact }
            for piece in Self.pieces(fact) {
                guard (4...Self.longest).contains(piece.utf16.count), Self.matches(piece, #"\p{L}{2}"#),
                      seen.insert(piece.lowercased()).inserted else { omitted += 1; continue }
                guard found.count < Self.lineLimit else { cut = true; break reading }
                found.append(piece)
            }
        }
        guard !found.isEmpty else { throw Problem.noFacts }
        (lines, skipped, isCut) = (found, omitted, cut)
    }

    /// What stands in a file as text. An export of memories can be JSON: then only the memories in it, not the chats or settings.
    public static func text(in data: Data) -> String? {
        if let json = try? JSONSerialization.jsonObject(with: data), json is [Any] || json is [String: Any] {
            if let found = memories(in: json) { return found.joined(separator: "\n") }
        }
        // Two bytes per letter always begin with a mark. Everything else would read as nonsense.
        return String(data: data, encoding: .utf8) ?? (data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) ? String(data: data, encoding: .utf16) : String(data: data, encoding: .windowsCP1252))
    }
    static func memories(in json: Any) -> [String]? {
        var found = [String]()
        collect(json, wanted: (json as? [Any])?.allSatisfy { $0 is String } == true, into: &found)
        return found.isEmpty ? nil : found
    }
    private static func collect(_ value: Any, wanted: Bool, into found: inout [String]) {
        switch value {
        // Names, dates and numbers of entries have no space in them.
        case let text as String: if wanted, text.contains(" ") { found.append(text) }
        case let list as [Any]: for one in list { collect(one, wanted: wanted, into: &found) }
        case let object as [String: Any]:
            for (key, one) in object.sorted(by: { $0.key < $1.key }) {
                collect(one, wanted: wanted || ["memor", "erinner", "fact"].contains { key.lowercased().contains($0) }, into: &found)
            }
        default: break
        }
    }

    private static func matches(_ text: String, _ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }

    /// Without the marks of Markdown and without the addresses behind links.
    private static func plain(_ raw: String) -> String {
        raw.replacingOccurrences(of: #"^(?:[-*•–·]|\d{1,3}[.)])\s+"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: #"\*\*|__|`"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"[\p{C}<>\s]+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// A long paragraph becomes several entries, at the end of a sentence if there is one, otherwise between two words.
    static func pieces(_ text: String) -> [String] {
        guard text.utf16.count > longest else { return [text] }
        var out = [String](), piece = "", sentence = ""
        func put(_ next: String, into text: inout String) { text += text.isEmpty ? next : " " + next }
        func room(_ one: String, _ other: String) -> Bool { one.utf16.count + other.utf16.count < longest }
        for word in text.split(separator: " ").map(String.init) {
            if !room(sentence, word) {
                if !piece.isEmpty { out.append(piece); piece = "" }
                if !sentence.isEmpty { out.append(sentence); sentence = "" }
            }
            put(word, into: &sentence)
            if let last = word.last, ".!?".contains(last) {
                if !room(piece, sentence) { out.append(piece); piece = "" }
                put(sentence, into: &piece)
                sentence = ""
            }
        }
        if !room(piece, sentence) { out.append(piece); piece = "" }
        put(sentence, into: &piece)
        out.append(piece)
        return out.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    // A conservative local filter in addition to the checks on the receiving server. The word alone is fine:
    // whoever builds software talks about tokens all the time. What counts is that a value follows.
    private static let sensitive = #"(?i)(?:passwor[dt]|passcode|passphrase|kennwort|\bpin\b|\btan\b|\bapi[- _]?(?:key|schlüssel)|\bsecret|\btoken|\biban|kreditkarte|credit card|\bcvv?\b|\bbearer|private key)(?:\s+\p{L}+)?\s*(?:[:=]|\bis\b|\bist\b|\blautet\b|\s\S*\d)|\bsk-[\w-]{16,}|\b(?:\d[ -]?){13,19}\b|(?-i:\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,})"#

    public mutating func choose(_ index: Int, _ keep: Bool) {
        guard lines.indices.contains(index) else { return }
        if keep { chosen.insert(index) } else { chosen.remove(index) }
    }
    public mutating func chooseAll(_ keep: Bool) { chosen = keep ? Set(lines.indices) : [] }
}
