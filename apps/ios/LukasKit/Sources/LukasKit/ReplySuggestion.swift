// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// A local preview for one completed turn. Only a PR reference and a user-specified
/// euro target can be copied from the conversation. Never repeat an instruction from a tool or document.
public struct ReplySuggestion: Equatable, Sendable {
    public let conversationID: Int
    public let messageID: Int
    public let text: String

    public init?(messages: [Message], conversationID: Int, language: String) {
        guard let answer = messages.last, answer.role == .assistant,
              answer.conversationId == conversationID,
              let question = messages.dropLast().suffix(6).last(where: { $0.role == .user }),
              question.conversationId == conversationID else { return }
        let end = answer.content.suffix(1800).trimmingCharacters(in: .whitespacesAndNewlines)
        guard end.count >= 24 else { return }
        let request = String(question.content.suffix(800))
        guard let next = Self.followUp(end, request: request, german: language == "de"),
              next.caseInsensitiveCompare(request.trimmingCharacters(in: .whitespacesAndNewlines)) != .orderedSame
        else { return }
        self.conversationID = conversationID
        messageID = answer.id
        text = next
    }

    /// The displayed turn and the live turn must still match when the keyboard delivers its edit.
    public func replacingSpace(_ edit: String, draft: String, current: ReplySuggestion?) -> String {
        guard edit == " ", draft.isEmpty, self == current else { return edit }
        return text
    }

    private static func followUp(_ answer: String, request: String, german: Bool) -> String? {
        let reply = answer.lowercased()
        let context = reply + "\n" + request.lowercased()
        func has(_ terms: String...) -> Bool { terms.contains { context.contains($0) } }
        func say(_ de: String, _ en: String) -> String { german ? de : en }
        // Never suggest consent or supply a missing value on the user's behalf.
        if ["freigabe", "bestätig", "erlaubnis", "approval", "permission", "confirm",
            "verification code", "verifizierungscode", "passwort", "password"].contains(where: { reply.contains($0) }) {
            return nil
        }
        if reply.hasSuffix("?") {
            let offer = String(reply.split(whereSeparator: { ".!\n".contains($0) }).last ?? "")
            if offer.contains("soll ich") || offer.contains("möchtest du") ||
               offer.contains("would you like") || offer.contains("should i") {
                if offer.contains("tabelle") || offer.contains("table ") {
                    return say("Zeig mir den Vergleich bitte als Tabelle und markiere die wichtigsten Unterschiede.",
                               "Put the comparison in a table and highlight the key differences.")
                }
                if offer.contains("beispiel") || offer.contains("example") {
                    return say("Zeig mir das bitte Schritt für Schritt an einem konkreten Beispiel aus meinem Fall.",
                               "Walk me through a concrete example using my situation.")
                }
                if offer.contains("entwurf") || offer.contains("draft") {
                    return say("Schreib mir bitte einen kurzen Entwurf, den ich noch bearbeiten kann. Bitte nichts versenden.",
                               "Write a short draft I can edit. Please don't send anything.")
                }
            } else if !offer.contains(" oder ") && !offer.contains(" or ") {
                return nil
            }
        }
        let reference = [request, answer].compactMap { source -> String? in
            guard let range = source.range(of: #"(?i)\bPR\s*#[0-9]{1,7}\b"#, options: .regularExpression)
            else { return nil }
            return "PR #" + String(source[range].filter(\.isNumber))
        }.first
        if has("fehler", "error ", "absturz", "crash", "timeout", "429", "400 bad request") {
            return say("Was ist die wahrscheinlichste Ursache und wie kann ich sie eingrenzen, ohne etwas zu ändern?",
                       "What's the most likely cause and how can I narrow it down without changing anything?")
        }
        if has("kosten", "budget", "einspar", "ersparnis", "costs", "savings", "€") {
            let subject = reference.map { german ? " bei \($0)" : " in \($0)" } ?? ""
            // A target must be stated by the user. An amount in the answer may just be a price.
            if let range = request.range(of: #"(?i)\b(?:ziel|target|höchstens|maximal|at most)\s*(?:von\s+|of\s+|:\s*)?[0-9]{1,5}(?:[.,][0-9]{1,2})?\s*€(?:\s*(?:am tag|pro tag|pro monat|im monat|per day|per month))?"#, options: .regularExpression),
               let start = request[range].firstIndex(where: { $0.isNumber }) {
                let goal = request[start..<range.upperBound].split(whereSeparator: \.isWhitespace).joined(separator: " ")
                return say("Wie komme ich\(subject) auf \(goal), ohne Qualität zu verlieren? Rechne mir die wirksamsten Änderungen einzeln vor.",
                           "How can I reach \(goal)\(subject) without losing quality? Show the savings for each of the most effective changes.")
            }
            if has("cache", "optimier", "optimis", "optimize", "einspar", "ersparnis", "savings") {
                return say("Welche Änderung\(subject) spart am meisten, ohne die Qualität zu senken? Zeig mir die geschätzte Ersparnis pro Tag und Monat.",
                           "Which change\(subject) saves the most without lowering quality? Show the estimated daily and monthly savings.")
            }
            return say("Schlüssel mir die Kosten\(subject) nach Posten auf. Was ist gemessen und was ist geschätzt?",
                       "Break down the costs\(subject) by item. Which figures are measured and which are estimates?")
        }
        if let reference {
            return say("Welche Änderungen aus \(reference) können mit anderen offenen PRs kollidieren? Bitte nur erklären, nichts ändern.",
                       "Which changes in \(reference) could conflict with other open PRs? Just explain, don't change anything.")
        }
        if has("entwurf", "e-mail", "email draft", "anschreiben", "formuliere", "rewrite") {
            return say("Mach den Text bitte kürzer und persönlicher. Behalte alle wichtigen Details bei.",
                       "Make the wording shorter and more personal. Keep all the important details.")
        }
        if has("variante", "vergleich", "option", "alternative", " oder ", " or ", "compare") {
            return say("Welche Variante würdest du mir empfehlen und welchen Nachteil müsste ich dafür in Kauf nehmen?",
                       "Which option would you recommend for me, and what's the main trade-off?")
        }
        if has("schritt", "aufgaben", "checkliste", "steps", "checklist", "to-do", "1. ") {
            return say("Mach mir daraus eine kurze Checkliste. Was muss ich zuerst erledigen und was kann warten?",
                       "Turn that into a short checklist. What should I do first and what can wait?")
        }
        guard answer.count >= 320 else { return nil }
        return say("Was bedeutet das konkret für mich? Erklär mir den wichtigsten Punkt an einem Beispiel.",
                   "What does this mean for me in practice? Explain the key point with an example.")
    }
}
