// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What a file is, judged on the phone and without a model. Memories tell something about a person.
/// Whatever clearly does something else is named, so nobody ends up with "Always run the tests" as a memory.
/// In doubt it counts as memories: the person sees every line before anything is kept.
public enum TextKind: Equatable, Sendable {
    case memories
    /// Tells an AI how to work.
    case instructions
    /// Exported conversations. Memories are only between the lines.
    case chats
    /// Source code, settings or a table.
    case code
    /// An article, a contract, a manual.
    case document

    public init(data: Data, name: String = "") {
        if let json = try? JSONSerialization.jsonObject(with: data), json is [Any] || json is [String: Any] {
            if MemoryDraft.memories(in: json) != nil { self = .memories; return }
            self = Self.holdsChats(json) ? .chats : .code
            return
        }
        self.init(MemoryDraft.text(in: data) ?? "", name: name)
    }

    public init(_ text: String, name: String = "") {
        let rows = text.prefix(200_000).split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let lines = rows.filter { !$0.hasPrefix("#") && !$0.hasPrefix("```") && !$0.hasPrefix("~~~") && !$0.hasPrefix("---") }
        guard !lines.isEmpty else { self = .memories; return }
        func share(_ pattern: String) -> Double { Double(lines.count { $0.range(of: pattern, options: .regularExpression) != nil }) / Double(lines.count) }

        let person = share(Self.person), orders = share(Self.order)
        let start = rows.prefix(6).joined(separator: "\n")
        let isAddressed = start.range(of: Self.address, options: .regularExpression) != nil
            || name.range(of: Self.instructionName, options: .regularExpression) != nil
        if person < 0.3, orders > person, orders >= (isAddressed ? 0.08 : 0.35) { self = .instructions; return }
        if isAddressed, person < 0.1 { self = .instructions; return }
        if lines.count >= 5, share(Self.codeLine) >= 0.4 { self = .code; return }
        if lines.count >= 8, share(Self.speaker) >= 0.3 { self = .chats; return }
        let long = lines.count { $0.count > 220 }
        if person < 0.1, text.count > 1_500, long * 2 >= lines.count { self = .document; return }
        self = .memories
    }

    private static func holdsChats(_ json: Any) -> Bool {
        let first = (json as? [Any])?.first ?? json
        guard let entry = first as? [String: Any] else { return false }
        if ["mapping", "chat_messages", "messages", "conversations", "conversation"].contains(where: { entry[$0] != nil }) { return true }
        return entry["role"] != nil && entry["content"] != nil
    }

    private static let mark = #"^(?:[-*•–·]\s+|\d{1,3}[.)]\s+)?(?:\*\*)?(?:\[[^\]]{1,24}\]\s*-?\s*)?"#
    /// Somebody is described: "User prefers …", "Wohnt in …", "Ich arbeite …".
    private static let person = "(?i)" + mark + #"(?:(?:the )?user\b|the person\b|(?:der|die) (?:nutzer|person|user)|nutzer(?:in)?\b|(?:i|i'm|i’m|my|we|our)\b|(?:ich|mein|meine|meinen|wir|unser|unsere)\b|(?:he|she|they|er|sie)\s|(?:lives|works|likes|loves|prefers|wants|has|is|was|owns|speaks|studies|plans|uses|enjoys|dislikes|runs|founded)\b|(?:wohnt|lebt|arbeitet|mag|liebt|bevorzugt|möchte|will|hat|ist|war|besitzt|spricht|studiert|plant|nutzt|interessiert|heißt|betreibt|führt|trainiert|isst)\b|(?:name|beruf|wohnort|geburtstag|alter|job|location|birthday|age|hobbys?|hobbies)\s*:|\p{Lu}\p{L}+ (?:is|has|lives|works|likes|prefers|wants|ist|hat|wohnt|lebt|arbeitet|mag|bevorzugt|möchte|will)\b)"#
    /// Somebody is told what to do.
    private static let order = "(?i)" + mark + #"(?:(?:always|never|do not|don't|don’t|must|you (?:are|must|should|will|can)|your (?:task|job|role)|act as|make sure|ensure|avoid|use|write|create|implement|fix|add|read|run|check|return|respond|answer|follow|keep|prefer|start|stop|include|commit|test|ask|when |if )\b|(?:immer|nie|niemals|bitte|du (?:bist|sollst|darfst|musst|kannst)|deine (?:aufgabe|rolle)|handle als|stelle? sicher|achte|vermeide|nutze|verwende|schreibe?|erstelle|baue|prüfe|lies|gib|führe|halte|beachte|füge|ändere|lösche|antworte|frage?|teste|wenn |falls |keine? )(?:\b|(?<=\s))|.{0,80}\b(?:nicht|niemals|immer) \p{L}+en[.!]?$)"#
    private static let address = #"(?i)^(?:#+\s*)?(?:you are |du bist |act as |system prompt|instructions?\b|anweisung|arbeitsanweisung|arbeitsregeln|claude\.md|agents\.md|---\s*\n\s*name:)|\n(?:#+\s*)?(?:you are an? |du bist (?:ein|eine) )"#
    private static let instructionName = #"(?i)(?:^|[^\p{L}])(?:claude|agents?|gemini|copilot|cursor|skill|system|prompts?|instructions?|anweisung(?:en)?|arbeitsanweisung(?:en)?|regeln|rules)(?:[^\p{L}]|$)"#
    private static let codeLine = #"[{};]$|^(?:import |from \S+ import|const |let |var |func |def |class |return\b|<\/?\w+|\}|@\w+|\/\/|#include)|^"[^"]+"\s*:|^[\w.-]+\s*=\s*\S+$|(?:[;,\t][^;,\t]*){5,}"#
    private static let speaker = #"(?i)^(?:\*\*)?(?:user|you|du|ich|chatgpt|claude|gemini|assistant|human|copilot|nutzer)(?: said| sagte)?\s*:"#
}
