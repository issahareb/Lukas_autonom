// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

extension XCUIElement {
    /// Whether a finger can hit it, asked only once it stands still. While a list is still rolling, XCTest
    /// finds no point to tap and ends the whole walk instead of answering no.
    @MainActor var isHittableAtRest: Bool {
        var last = CGRect.null
        for _ in 0..<15 {
            guard exists else { return false }
            let now = frame
            if now == last { return !now.isEmpty && isHittable }
            last = now
            Thread.sleep(forTimeInterval: 0.2)
        }
        return false
    }
}
