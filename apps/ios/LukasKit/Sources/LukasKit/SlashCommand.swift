// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What "/" offers above the keyboard. Choosing one writes its beginning into the field.
public struct SlashCommand: Identifiable, Equatable, Sendable {
    public let id: String
    public let symbol: String
    public let name: String
    public let about: String
    /// What stands in the field afterwards.
    public let text: String
    /// Complete as it is, so it goes off at once.
    public let sends: Bool

    public static func all(language: String, isHosted: Bool) -> [SlashCommand] {
        let german = language == "de"
        func make(_ id: String, _ symbol: String, _ de: (String, String), _ en: (String, String), _ text: (String, String)? = nil, sends: Bool = false) -> SlashCommand {
            let (name, about) = german ? de : en
            return SlashCommand(id: id, symbol: symbol, name: name, about: about, text: text.map { german ? $0.0 : $0.1 } ?? "/\(name) ", sends: sends)
        }
        let everywhere = [
            make("summary", "text.alignleft", ("zusammenfassen", "Das Wichtigste in wenigen Sätzen"), ("summarize", "The essentials in a few sentences"),
                 ("Fasse das in wenigen Sätzen zusammen: ", "Summarize this in a few sentences: ")),
            make("write", "pencil", ("schreiben", "Mail, Beitrag oder Brief entwerfen"), ("write", "Draft a mail, post or letter"),
                 ("Schreibe einen Entwurf für ", "Write a draft for ")),
            make("translate", "character.bubble", ("übersetzen", "In eine andere Sprache"), ("translate", "Into another language"),
                 ("Übersetze ins Englische: ", "Translate into German: ")),
        ]
        guard !isHosted else { return everywhere }
        return [
            make("goal", "target", ("ziel", "Ziel setzen, auch mit Rhythmus: „jeden Montag um 9“"), ("goal", "Set a goal, with a rhythm if you like: “every Monday at 9”")),
            make("agent", "person.2", ("agent", "Einem Agenten eine Aufgabe geben"), ("agent", "Give an agent a task")),
            make("research", "magnifyingglass", ("recherche", "Gründlich suchen, mit Quellen"), ("research", "Search thoroughly, with sources")),
            make("today", "sun.max", ("heute", "Was heute ansteht"), ("today", "What today brings"), ("/heute", "/today"), sends: true),
        ] + everywhere
    }

    /// Only while the first word is being typed. "/ziel laufen" is a message, "1/2" is one too.
    public static func matching(_ draft: String, in commands: [SlashCommand]) -> [SlashCommand] {
        guard draft.hasPrefix("/"), !draft.dropFirst().contains(where: \.isWhitespace) else { return [] }
        let typed = draft.dropFirst().folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        guard !typed.isEmpty else { return commands }
        return commands.filter { $0.name.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).hasPrefix(typed) || $0.id.hasPrefix(typed) }
    }
}
