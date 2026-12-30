// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

extension XCUIElement {
    /// Whether a finger can hit it, asked only once it stands still. While a list is still rolling, XCTest
    /// finds no point to tap and ends the whole walk instead of answering no.
    @MainActor var isHittableAtRest: Bool {
        var last = CGRect.null
        for _ in 0..<15 {
            // A list takes rows away that leave the screen. Asking a missing one for its frame would end the walk.
            guard let now = try? snapshot().frame else { return false }
            if now == last { return !now.isEmpty && isHittable }
            last = now
            Thread.sleep(forTimeInterval: 0.2)
        }
        return false
    }

    /// Taps a field and writes once the field listens. A page that is still sliding in takes the first tap away.
    @MainActor func enter(_ text: String) {
        for _ in 0..<4 {
            tap()
            for _ in 0..<15 where !listens { Thread.sleep(forTimeInterval: 0.2) }
            if listens { break }
        }
        typeText(text)
    }
    @MainActor private var listens: Bool { value(forKey: "hasKeyboardFocus") as? Bool ?? false }
}
