// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Where the finger was. The keyboard of the iPhone belongs to the system and tells an app nothing about
/// touches, but the letter that has just appeared says which key it was. This stays in the view, it is
/// neither stored nor sent.
public enum KeyPlace {
    /// 0...1 across and down the keyboard, including the row of suggestions at its top.
    public struct Place: Equatable, Sendable {
        public var x: Double, y: Double
        public init(x: Double, y: Double) { self.x = x; self.y = y }
    }

    static let rows = (suggestions: 0.07, first: 0.215, second: 0.372, third: 0.537, last: 0.7)

    /// - Parameter keyboard: language of the keyboard, for example "de-DE". It decides about QWERTZ.
    public static func after(_ old: String, _ new: String, keyboard: String) -> Place? {
        guard old != new else { return nil }
        // Emptied by "send" or filled by the app: nobody typed.
        if new.isEmpty && old.count > 1 { return nil }
        if new.count < old.count { return Place(x: 0.93, y: rows.third) }
        let start = zip(old, new).prefix { $0 == $1 }.count
        let typed = new.dropFirst(start).prefix(new.count - old.count)
        // A whole word came from the suggestions.
        guard typed.count == 1, let key = typed.first else { return Place(x: 0.5, y: rows.suggestions) }
        return place(of: key, german: keyboard.lowercased().hasPrefix("de"))
    }

    static func place(of key: Character, german: Bool) -> Place {
        if key == " " { return Place(x: 0.5, y: rows.last) }
        if key.isNewline { return Place(x: 0.88, y: rows.last) }
        // One key can become several letters here: "ß" is "ss".
        let letter = String(key).folding(options: german ? [.caseInsensitive] : [.caseInsensitive, .diacriticInsensitive], locale: nil).first ?? key
        let layout: [(keys: String, y: Double, start: Double, step: Double)] = german
            ? [("qwertzuiopü", rows.first, 0.5 / 11, 1 / 11.0), ("asdfghjklöä", rows.second, 0.5 / 11, 1 / 11.0), ("yxcvbnm", rows.third, 0.231, 0.0893)]
            : [("qwertyuiop", rows.first, 0.05, 0.1), ("asdfghjkl", rows.second, 0.1, 0.1), ("zxcvbnm", rows.third, 0.2, 0.1)]
        for row in layout {
            if let index = row.keys.firstIndex(of: letter) {
                return Place(x: row.start + Double(row.keys.distance(from: row.keys.startIndex, to: index)) * row.step, y: row.y)
            }
        }
        // Digits have a row of their own on the second page. Everything else is somewhere in the middle.
        if let index = "1234567890".firstIndex(of: letter) { return Place(x: 0.05 + Double("1234567890".distance(from: "1234567890".startIndex, to: index)) * 0.1, y: rows.first) }
        return Place(x: 0.5, y: rows.second)
    }
}
