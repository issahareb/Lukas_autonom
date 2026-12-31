// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/// Tells stroking from turning: a hand that strokes his head goes back and forth, one that turns it goes one way.
public struct StrokeSense: Sendable {
    /// The shortest way that counts, in widths of his head, and how long a hand may rest in between.
    static let least = 0.14, rest = 0.9
    private var turn: Double?
    private var way = 0.0
    private var last = 0.0
    public private(set) var strokes = 0

    public init() {}
    public var isStroking: Bool { strokes >= 3 }

    /// `x` in widths of his head, `time` in seconds. True at every new stroke of a stroking hand.
    public mutating func move(to x: Double, at time: Double) -> Bool {
        if time - last > Self.rest { self = StrokeSense() }
        last = time
        guard let from = turn else { turn = x; return false }
        let step = x - from
        // On in the same direction: the turning point moves along.
        if way != 0, step * way > 0 { turn = x; return false }
        guard abs(step) >= Self.least else { return false }
        way = step > 0 ? 1 : -1
        turn = x
        strokes += 1
        return isStroking
    }
}
