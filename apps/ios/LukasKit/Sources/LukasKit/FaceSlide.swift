// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Where an eye, a brow or the mouth goes when Lukas looks somewhere: along the curved glass of his face.
/// Turned around the middle of the head it would sink into the glass and be cut off.
/// The numbers are those of scripts/head/model.js: x to the right, y up, z to the viewer.
public struct FaceSlide: Equatable, Sendable {
    /// Where the part has to be moved to, after it was turned around the middle of the head.
    public let position: SIMD3<Double>
    /// The turn as a quaternion (x, y, z, w).
    public let turn: SIMD4<Double>
    /// How far its middle really goes.
    public let way: SIMD2<Double>

    /// `middle` and `half` are the middle and half the size of the part while he looks straight ahead.
    public init(middle: SIMD2<Double>, half: SIMD2<Double>, gaze: SIMD2<Double>) {
        // It stops before the rim. A part that touches it already may move away from it.
        func fits(_ share: SIMD2<Double>) -> Bool {
            (0..<16).allSatisfy { step in
                let angle = Double(step) * .pi / 8, across = cos(angle), up = sin(angle)
                let rest = middle + half * SIMD2(copysign(pow(abs(across), 0.7), across), copysign(pow(abs(up), 0.7), up))
                let room = Self.room(rest + gaze * share)
                return room >= 1.6 || room >= Self.room(rest) - 1e-9
            }
        }
        var share = SIMD2(1.0, 1.0)
        while share.y > 0, !fits(SIMD2(0, share.y)) { share.y = max(0, share.y - 0.05) }
        while share.x > 0, !fits(share) { share.x = max(0, share.x - 0.05) }
        way = gaze * share

        let goal = middle + way, before = Self.lean(middle, half), after = Self.lean(goal, half)
        let pitch = (atan(after.y) - atan(before.y)) / 2, yaw = -(atan(after.x) - atan(before.x)) / 2
        turn = SIMD4(sin(pitch) * cos(yaw), cos(pitch) * sin(yaw), sin(pitch) * sin(yaw), cos(pitch) * cos(yaw))
        // The glass is not equally round everywhere. A little more distance keeps all of the part in front of it.
        let lift = 0.3 * min(1, (way * way).sum().squareRoot() / 5)
        position = SIMD3(goal.x, goal.y, Self.front(goal) + lift) - Self.turned(SIMD3(middle.x, middle.y, Self.front(middle)), turn)
    }

    /// A point of the part, moved along.
    func moved(_ point: SIMD3<Double>) -> SIMD3<Double> { Self.turned(point, turn) + position }

    /// How far the front of the head stands out at a place.
    static func front(_ place: SIMD2<Double>) -> Double {
        let flat = pow(abs(place.x / 31), 3.3) + pow(abs(place.y / 25.5), 3.3)
        return flat >= 1 ? 0 : 25 * pow(1 - pow(flat, 2.5 / 3.3), 1 / 2.5)
    }

    /// How far inside the opening of the glass a place lies.
    static func room(_ place: SIMD2<Double>) -> Double {
        let x = abs(place.x) - 11, y = abs(place.y + 1) - 2.5
        return 13.6 - (max(x, 0) * max(x, 0) + max(y, 0) * max(y, 0)).squareRoot() - min(max(x, y), 0)
    }

    private static func lean(_ at: SIMD2<Double>, _ half: SIMD2<Double>) -> SIMD2<Double> {
        let step = SIMD2(max(half.x, 0.1), max(half.y, 0.1)) * 0.6
        return SIMD2(front(at + SIMD2(step.x, 0)) - front(at - SIMD2(step.x, 0)), front(at + SIMD2(0, step.y)) - front(at - SIMD2(0, step.y))) / (2 * step)
    }

    private static func turned(_ point: SIMD3<Double>, _ turn: SIMD4<Double>) -> SIMD3<Double> {
        func cross(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> SIMD3<Double> { SIMD3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x) }
        let axis = SIMD3(turn.x, turn.y, turn.z), half = cross(axis, point) * 2
        return point + half * turn.w + cross(axis, half)
    }
}
