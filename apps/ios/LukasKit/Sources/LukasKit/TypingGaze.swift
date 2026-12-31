// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// How he watches somebody type. Nobody follows every single key: the look rests on the part of the keyboard
/// where the fingers are, wanders along with them and moves only now and then.
public struct TypingGaze: Sendable {
    /// Between two movements. Fast typists press six to eight keys in this time.
    static let rest = 0.7
    /// After this long he begins anew at the key that was pressed.
    static let pause = 1.6
    /// Less than this is not worth a movement.
    static let least = 0.09

    private var middle: KeyPlace.Place?
    private var shown: KeyPlace.Place?
    private var lastKey = -Double.infinity
    private var lastMove = -Double.infinity
    public init() {}

    /// - Parameter time: seconds on any clock that only goes forward.
    /// - Returns: where to look now, or nil to keep still.
    public mutating func typed(_ key: KeyPlace.Place, at time: Double) -> KeyPlace.Place? {
        if time - lastKey > Self.pause { middle = nil; shown = nil }
        lastKey = time
        // One key alone moves the look only a little.
        let pull = middle == nil ? 1 : 0.2
        let before = middle ?? key
        let now = KeyPlace.Place(x: before.x + (key.x - before.x) * pull, y: before.y + (key.y - before.y) * pull)
        middle = now
        // Towards the middle of the keyboard: a hint of the direction is enough.
        let place = KeyPlace.Place(x: 0.5 + (now.x - 0.5) * 0.6, y: 0.4 + (now.y - 0.4) * 0.5)
        if let shown {
            guard time - lastMove >= Self.rest, abs(place.x - shown.x) + abs(place.y - shown.y) >= Self.least else { return nil }
        }
        shown = place
        lastMove = time
        return place
    }
}
