// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Turns the text of an approval into fields a person can read, by the same rules as
/// artifacts/lukas-ui/src/lib/approval-preview.ts. Nothing may disappear on the way:
/// a field without a known label keeps its own name, and the original stays available.
public struct ApprovalPreview: Equatable, Sendable {
    public struct BrowserStep: Equatable, Hashable, Sendable {
        public var action: String
        public var object: String
        public var place: String?
    }
    public enum Kind: Equatable, Sendable {
        case line, text, code, file
        case steps([BrowserStep])
        case payment(card: String, merchant: String, amount: String, currency: String)
    }
    public struct Field: Equatable, Sendable {
        public var name: String
        public var value: String
        public var kind: Kind
    }

    public var text: String?
    public var fields: [Field] = []
    /// A connected service names itself beside the arguments.
    public var service: String?
    /// What Lukas is about to do and why, in his own sentence.
    public var intent: String?
    /// Every part of a browser plan was understood and is shown in words.
    public var isBrowserPlan = false

    /// Who or what the action is aimed at, for the headline of the card.
    public var target: String? {
        for field in fields { if case .payment(_, let merchant, _, _) = field.kind { return merchant } }
        return fields.first { ["to", "an", "nummer", "repo"].contains($0.name) }?.value ?? service
    }

    private static let lines: Set<String> = ["to", "an", "cc", "bcc", "from", "subject", "betreff", "nummer", "phone", "repo", "title", "titel", "name", "slug", "url", "tool", "server", "plan", "zeitzone"]
    private static let code: Set<String> = ["command", "cmd", "code", "prompt", "patch", "diff"]
    private static let actions: [String: (label: String, value: String, place: String?)] = [
        "oeffne": ("Öffnet", "url", nil), "klicke": ("Klickt auf", "wahl", nil), "tippe": ("Schreibt", "text", "wahl"),
        "taste": ("Drückt", "taste", "wahl"), "waehle": ("Wählt", "wert", "wahl"), "lade_hoch": ("Lädt hoch", "datei", "wahl"),
        "scrolle": ("Scrollt", "anzahl", nil), "warte": ("Wartet auf", "wahl", nil),
    ]

    public init(tool: String, text source: String) {
        if tool == "email_send", let mail = Self.mail(source) { fields = mail; return }
        guard let value = JSONValue(parsing: source), case .object(let entries) = value else { text = source; return }
        if tool == "browser_do" {
            if let plan = Self.browserPlan(entries) {
                fields = plan; isBrowserPlan = true
                let said = value["vorhaben"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                intent = said.isEmpty ? nil : said
                return
            }
            // Unknown arguments stay visible as they are. A click is never assumed to be harmless.
            fields = entries.flatMap { name, value -> [Field] in
                guard name == "schritte", case .array(let steps) = value, !steps.isEmpty else { return Self.field(name, value) }
                return steps.enumerated().map { Field(name: "schritte [\($0.offset + 1)/\(steps.count)]", value: $0.element.pretty(), kind: .code) }
            }
            return
        }
        if entries.count == 2, let connector = value["connector"], case .object = connector, case .object(let arguments)? = value["arguments"] {
            fields = arguments.flatMap { Self.field($0.name, $0.value) }
            let parts = [connector["slug"]?.string, connector["destination"]?.string].compactMap { $0 }
            service = parts.isEmpty ? nil : parts.joined(separator: " · ")
            return
        }
        fields = entries.flatMap { Self.field($0.name, $0.value) }
    }

    private static func mail(_ text: String) -> [Field]? {
        guard text.hasPrefix("An:      "), let first = text.firstIndex(of: "\n") else { return nil }
        let to = text[text.index(text.startIndex, offsetBy: 9)..<first]
        let rest = text[text.index(after: first)...]
        guard rest.hasPrefix("Betreff: "), let gap = rest.range(of: "\n\n"), !rest[..<gap.lowerBound].contains("\n") else { return nil }
        return [
            Field(name: "to", value: String(to), kind: .line),
            Field(name: "subject", value: String(rest[..<gap.lowerBound].dropFirst(9)), kind: .line),
            Field(name: "body", value: String(rest[gap.upperBound...]), kind: .text),
        ]
    }

    private static func field(_ name: String, _ value: JSONValue) -> [Field] {
        switch value {
        case .array(let items) where !items.isEmpty:
            let files = items.compactMap { item -> Field? in
                guard case .object(let parts) = item, parts.count == 2, let path = item["path"]?.string, let content = item["content"]?.string else { return nil }
                return Field(name: path, value: content, kind: .file)
            }
            if files.count == items.count { return files }
            let texts = items.compactMap(\.string)
            if texts.count == items.count { return [Field(name: name, value: texts.joined(separator: "\n"), kind: .text)] }
            return [Field(name: name, value: value.pretty(), kind: .code)]
        case .array, .object:
            return [Field(name: name, value: value.pretty(), kind: .code)]
        case .string(let text):
            if code.contains(name) { return [Field(name: name, value: text, kind: .code)] }
            let short = lines.contains(name) || (text.count <= 60 && !text.contains("\n"))
            return [Field(name: name, value: text, kind: short ? .line : .text)]
        case .null, .bool, .number:
            return [Field(name: name, value: value.pretty(), kind: code.contains(name) ? .code : .line)]
        }
    }

    /// A plan is shown in readable steps only when every part of it is understood.
    private static func browserPlan(_ entries: [(name: String, value: JSONValue)]) -> [Field]? {
        guard Set(entries.map(\.name)).count == entries.count,
              entries.allSatisfy({ ["sitzung", "schritte", "zahlung", "adresse", "vorhaben", "einzelfreigabe"].contains($0.name) }) else { return nil }
        let value = JSONValue.object(entries)
        if let said = value["vorhaben"], said.string == nil { return nil }
        if let single = value["einzelfreigabe"] { guard case .bool = single else { return nil } }
        guard value["sitzung"]?.string != nil, case .array(let raw)? = value["schritte"], !raw.isEmpty else { return nil }
        let quiet: Set<String> = ["warte", "scrolle"]
        let isMoreThanLooking = raw.contains { !quiet.contains($0["art"]?.string ?? "") }
        var steps: [BrowserStep] = []
        for item in raw {
            guard case .object(let given) = item, let kind = item["art"]?.string, let known = actions[kind] else { return nil }
            guard given.allSatisfy({ ["art", "ms", known.value, known.place ?? "art"].contains($0.name) }) else { return nil }
            // Waiting and scrolling change nothing. They stay in the original text.
            if quiet.contains(kind) {
                if !isMoreThanLooking { steps.append(BrowserStep(action: kind == "warte" ? "Wartet, bis die Seite fertig ist" : "Sieht sich die Seite weiter unten an", object: "", place: nil)) }
                continue
            }
            let object = item[known.value].map(plain) ?? (kind == "taste" ? "Enter" : "")
            steps.append(BrowserStep(action: known.label, object: known.value == "wahl" ? plainTarget(object) : known.value == "url" ? plainAddress(object) : object,
                                     place: known.place.flatMap { item[$0] }.map { plainTarget(plain($0)) }))
        }
        var fields: [Field] = []
        if let payment = value["zahlung"] {
            guard case .object(let parts) = payment, parts.count == 4, case .number(let card)? = payment["karte"], let merchant = payment["haendler"]?.string,
                  case .number(let amount)? = payment["betrag"], let currency = payment["waehrung"]?.string else { return nil }
            fields.append(Field(name: "zahlung", value: "\(amount) \(currency)", kind: .payment(card: card, merchant: merchant, amount: amount, currency: currency)))
        }
        fields.append(Field(name: "schritte", value: "", kind: .steps(steps)))
        if let address = value["adresse"] { fields += field("adresse", address) }
        return fields
    }

    /// The words a person sees on the page instead of the way a program finds them.
    static func plainTarget(_ selector: String) -> String {
        func bare(_ text: Substring) -> String { text.trimmingCharacters(in: CharacterSet(charactersIn: "\"' ")) }
        if let hit = selector.firstMatch(of: #/^text=\s*(.+)$/#) { return bare(hit.1) }
        if let hit = selector.firstMatch(of: #/text\(\)\s*[=,]\s*("[^"]+"|'[^']+')/#) { return bare(hit.1) }
        if let hit = selector.firstMatch(of: #/:(?:has-text|text-is|text)\(\s*(.+?)\s*\)/#) { return bare(hit.1) }
        if let hit = selector.firstMatch(of: #/\[(?:aria-label|placeholder|title|alt|value)[*^$~|]?=\s*("[^"]+"|'[^']+'|[^\]]+)\]/#) { return bare(hit.1) }
        guard selector.contains(#/(?i)#[a-z_]|[\[\]=>]|^\.[a-z_]|^\/\/|:nth|^(?:button|input|a|select|textarea|div|span|label|form|li|h[1-6])(?:\.[a-z_]|$)/#) else { return selector }
        let names = selector.matches(of: #/[#.]([A-Za-z_][\w\-]*)|\[[\w\-]+[*^$~|]?=\s*["']?([^"'\]]+)["']?\]/#).compactMap { ($0.1 ?? $0.2).map(String.init) }
        let words = names.joined(separator: " ").replacing(#/[\-_]+/#, with: " ").trimmingCharacters(in: .whitespaces)
        return words.isEmpty ? selector : words
    }

    static func plainAddress(_ address: String) -> String {
        guard let url = URLComponents(string: address), let host = url.host, ["http", "https"].contains(url.scheme), url.user == nil else { return address }
        let site = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        return site + (url.port.map { ":\($0)" } ?? "") + (url.path == "/" ? "" : url.path) + (url.query == nil ? "" : " …")
    }

    private static func plain(_ value: JSONValue) -> String { value.string ?? value.pretty() }

    /// The amount as people write it. No digit is rounded away, because someone decides about it.
    public static func price(_ amount: String, _ currency: String, locale: Locale) -> String {
        guard currency.wholeMatch(of: #/[A-Z]{3}/#) != nil, let number = Decimal(string: amount, locale: Locale(identifier: "en_US_POSIX")) else { return "\(amount) \(currency)" }
        return number.formatted(.currency(code: currency).locale(locale).precision(.fractionLength(2...)))
    }
}
