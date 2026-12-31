// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

extension FaceExpression {
    /// A cue for a short remark directed at Lukas. Never infer a lasting trait or read a file,
    /// a quoted message or the assistant's reply. Silence is preferable to a misplaced reaction.
    public static func reaction(to text: String) -> FaceExpression? {
        guard text.utf8.prefix(601).count <= 600,
              !text.contains(where: { $0.isNewline || "`<>“”„«»\"".contains($0) }),
              !text.contains("://"), !text.contains(":"), !text.contains("‘"),
              !text.trimmingCharacters(in: .whitespaces).hasPrefix("'") else { return nil }
        let words = text.lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: " ")
        if words.isEmpty {
            switch text.trimmingCharacters(in: .whitespaces) {
            case "❤️", "❤", "🥰", "👏", "🙌": return .delighted
            case "🥺": return .sad
            default: return nil
            }
        }
        let greeting = ["hey lukas ", "hallo lukas ", "hi lukas ", "lukas "].first { words.hasPrefix($0) }
        let line = String(words.dropFirst(greeting?.count ?? 0))
        let phrase = line.hasSuffix(" lukas") ? String(line.dropLast(6)) : line
        // Interpret short direct feedback, not individual keywords in a longer order.
        if ["du bist dumm", "du bist so dumm", "du bist ein idiot", "du idiot", "bist du dumm",
            "bist du eigentlich dumm", "du bist echt dumm", "was bist du für ein idiot",
            "du bist nutzlos", "du bist scheiße", "du bist scheisse", "you are useless",
            "you re useless", "you idiot", "you are stupid", "are you stupid"].contains(phrase) {
            return .sad
        }
        if ["das klappt nicht", "das funktioniert nicht", "das war falsch", "das ist falsch",
            "das nervt", "das war nicht gut", "das hast du falsch gemacht", "das ist nicht was ich meinte", "that was wrong", "this is wrong", "this doesn t work"]
            .contains(phrase) { return .curious }
        if ["danke", "vielen dank", "dankeschön", "danke dir", "vielen lieben dank", "danke das hilft", "danke das hat geklappt",
            "thanks", "thank you", "thanks that worked"].contains(phrase) {
            return .happy
        }
        if ["gut gemacht", "danke gut gemacht", "sehr gut", "super gemacht", "super", "stark", "stark gemacht",
            "toll gemacht", "du bist der beste", "das hast du gut gemacht", "das hast du richtig gut gemacht",
            "das hast du super gemacht", "das war richtig gut", "genau so wollte ich das",
            "du bist super", "du bist toll", "ich liebe dich", "klasse gemacht", "perfekt",
            "great job", "well done", "you re the best", "you are the best", "love you"].contains(phrase) {
            return .delighted
        }
        let letters = String(text.filter { $0.isLetter })
        let emphatic = letters.count >= 5 && letters == letters.uppercased() && letters != letters.lowercased()
        let directed = ["hör auf", "mach endlich", "kümmer dich", "was soll das", "warum hast du", "wieso hast du",
                        "jetzt reicht", "lass das", "stop", "do it", "why did you", "what are you doing"]
        if emphatic && (directed.contains { phrase == $0 || phrase.hasPrefix($0 + " ") } ||
                         (text.contains("!!") && (greeting != nil || phrase.hasPrefix("du ") || phrase.hasPrefix("you ")))) {
            return .surprised
        }
        return nil
    }
}
