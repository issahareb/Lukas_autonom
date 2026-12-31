// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

extension FaceExpression {
    /// A cue for a short remark directed at Lukas. Never infer a lasting trait or read a file,
    /// a quoted message or the assistant's reply. Silence is preferable to a misplaced reaction.
    public static func reaction(to text: String) -> FaceExpression? {
        guard text.utf8.prefix(601).count <= 600,
              !text.contains(where: { $0.isNewline || "`<>“”„«»\"".contains($0) }),
              !text.contains("://") else { return nil }
        let words = text.lowercased().split { !$0.isLetter && !$0.isNumber }.joined(separator: " ")
        if words.isEmpty {
            switch text.trimmingCharacters(in: .whitespaces) {
            case "❤️", "❤", "🥰", "👏", "🙌": return .delighted
            case "🥺": return .sad
            default: return nil
            }
        }
        let line = words.hasPrefix("lukas ") ? String(words.dropFirst(6)) : words
        let phrase = line.hasSuffix(" lukas") ? String(line.dropLast(6)) : line
        if ["du bist dumm", "du bist so dumm", "du bist ein idiot", "du idiot", "bist du dumm",
            "du bist nutzlos", "du bist scheiße", "du bist scheisse", "you are useless",
            "you re useless", "you idiot", "you are stupid", "are you stupid"].contains(phrase) {
            return .sad
        }
        if ["das klappt nicht", "das funktioniert nicht", "das war falsch", "das ist falsch",
            "das nervt", "das war nicht gut", "that was wrong", "this is wrong", "this doesn t work"]
            .contains(phrase) { return .curious }
        if ["danke", "vielen dank", "dankeschön", "danke dir", "thanks", "thank you"].contains(phrase) {
            return .happy
        }
        if ["gut gemacht", "danke gut gemacht", "sehr gut", "super gemacht", "super", "stark", "stark gemacht", "toll gemacht", "du bist der beste",
            "du bist super", "du bist toll", "ich liebe dich", "klasse gemacht", "perfekt",
            "great job", "well done", "you re the best", "you are the best", "love you"].contains(phrase) {
            return .delighted
        }
        let letters = String(text.filter { $0.isLetter })
        if letters.count >= 8 && letters == letters.uppercased() && letters != letters.lowercased() && !text.contains("?") &&
            (text.contains("!!") || ["hör auf", "mach endlich", "kümmer dich", "warum", "stop", "do it"].contains(where: { phrase.hasPrefix($0 + " ") })) {
            return .surprised
        }
        return nil
    }
}
