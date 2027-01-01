// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Written while Lukas is working. It goes out by itself as soon as he is done, or right into the
/// running answer. It leaves the list only when the server has it.
public struct WaitingMessage: Identifiable, Equatable, Sendable {
    public enum State: Equatable, Sendable {
        case waiting
        /// Goes out only after a tap.
        case held
        /// Handed to the running answer.
        case adding
        /// On its way as a message of its own.
        case sending
    }
    public let id: UUID
    public let text: String
    public internal(set) var state = State.waiting
    /// The newest message of the conversation when this one was written.
    let after: Int
    var target: UUID?

    init(_ text: String, after: Int) { id = UUID(); self.text = text; self.after = after }

    /// A command is a message of its own. It cannot join a running answer.
    public var canJoin: Bool { !text.hasPrefix("/") }

    /// What reached the server is gone from the list. Once nobody works any more, the rest waits again.
    static func settle(_ list: [WaitingMessage], with messages: [Message], isOver: Bool) -> [WaitingMessage] {
        var free = messages.filter { $0.role == .user }
        return list.compactMap { item in
            guard item.state == .adding || item.state == .sending else { return item }
            if let found = free.firstIndex(where: { $0.id > item.after && $0.content == item.text }) {
                free.remove(at: found)
                return nil
            }
            guard isOver else { return item }
            var item = item
            item.state = item.state == .adding ? .waiting : .held
            return item
        }
    }
}

/// Keeps the waiting messages of a conversation while another one is on the screen.
@MainActor public final class WaitingRoom {
    private var lists: [Int: [WaitingMessage]] = [:]
    public init() {}
    subscript(_ conversation: Int) -> [WaitingMessage] {
        get { lists[conversation] ?? [] }
        set { lists[conversation] = newValue.isEmpty ? nil : newValue }
    }
}

/// Only classify text typed by the user. An unrelated task stays in the ordinary queue.
enum FollowUp: Equatable {
    case stop, correct, queue

    init(_ input: String) {
        let text = input.lowercased().split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        func matches(_ pattern: String) -> Bool { text.range(of: pattern, options: .regularExpression) != nil }
        if matches(#"^(?:bitte |please )?(?:stopp?|halt|abbrechen|brich (?:das |jetzt )?ab|hör auf|hoer auf|cancel|stop now|sofort stoppen|stopp? sofort)(?: bitte| please)?[.! ]*$"#) {
            self = .stop
        } else if text.isEmpty || text.hasPrefix("/") || matches(#"^(?:ja|yes|ok|okay|erlaubt|freigabe|genehmigt|approved|approve)\b"#) ||
            matches(#"^(?:(?:wichtig|dringend|important|urgent)[:,! ]+)?(?:danach|anschließend|anschliessend|als nächstes|neue[rns]? (?:aufgabe|auftrag)|separat|außerdem|ausserdem|zusätzlich|next task|new task|after that|then|also please)\b"#) {
            self = .queue
        } else if matches(#"^(?:bitte |please )?(?:stopp?|halt|warte|wait|nein|no|doch nicht|korrektur|nachtrag|änderung|achtung|wichtig|dringend|correction|actually|important|urgent|instead|i meant|ich meinte|ich meine|stattdessen|mach (?:das|es) (?:doch |bitte )?|ändere (?:das|es)|kürzer|shorter|make it|change it|nur|only|ohne|without|nicht|kein(?:e|en|er|es)?|don[’']t|do not|nichts|vergiss nicht|für diese aufgabe|for this task)\b"#) ||
            matches(#"\b(?:nicht (?:mehr )?(?:senden|schicken|löschen|ausführen|veröffentlichen|kaufen|anrufen|hochladen|deployen|mergen)|auf keinen fall|noch nicht|statt|stattdessen|instead of|(?:do not|don[’']t|never) (?:send|delete|run|publish|buy|call|upload|deploy|merge))\b"#) {
            self = .correct
        } else { self = .queue }
    }
}
