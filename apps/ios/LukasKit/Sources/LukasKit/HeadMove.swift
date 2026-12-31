// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What Lukas does when somebody taps him. Every tap brings another one.
public struct HeadMove: Equatable, Sendable {
    /// Angles in radians, `lift` in units of the model. `antenna` bends the antenna to the side.
    public struct Pose: Equatable, Sendable {
        public var turn = 0.0, nod = 0.0, tilt = 0.0, lift = 0.0, antenna = 0.0
        public init(turn: Double = 0, nod: Double = 0, tilt: Double = 0, lift: Double = 0, antenna: Double = 0) {
            self.turn = turn; self.nod = nod; self.tilt = tilt; self.lift = lift; self.antenna = antenna
        }
        /// He gives way to the finger: to the other side when it comes from the other side.
        func from(side: Double) -> Pose { Pose(turn: turn * side, nod: nod, tilt: tilt * side, lift: lift, antenna: antenna * side) }
        func mixed(with other: Pose, _ share: Double) -> Pose {
            func mix(_ a: Double, _ b: Double) -> Double { a + (b - a) * share }
            return Pose(turn: mix(turn, other.turn), nod: mix(nod, other.nod), tilt: mix(tilt, other.tilt), lift: mix(lift, other.lift), antenna: mix(antenna, other.antenna))
        }
    }
    struct Key: Equatable, Sendable { let at: Double; let pose: Pose }

    public let name: String
    /// His faces and when they begin.
    public let faces: [(at: Double, face: FaceExpression)]
    public let seconds: Double
    let keys: [Key]

    private init(_ name: String, _ faces: [(at: Double, face: FaceExpression)], _ keys: [(Double, Pose)]) {
        self.name = name
        self.faces = faces
        self.keys = [Key(at: 0, pose: Pose())] + keys.map { Key(at: $0.0, pose: $0.1) }
        seconds = keys.last?.0 ?? 0
    }
    public static func == (a: HeadMove, b: HeadMove) -> Bool { a.name == b.name }

    /// Where he is after some time. `side` is 1 when the finger came from the left, -1 from the right.
    public func pose(after time: Double, side: Double = 1, start: Pose = Pose()) -> Pose {
        guard time < seconds, let next = keys.firstIndex(where: { $0.at > time }), next > 0 else { return Pose() }
        let a = keys[next - 1], b = keys[next], here = a.pose.mixed(with: b.pose, Self.soft((time - a.at) / (b.at - a.at))).from(side: side)
        // A tap in the middle of another move goes on from there.
        let left = 1 - Self.soft(min(1, time / 0.2))
        return Pose(turn: here.turn + start.turn * left, nod: here.nod + start.nod * left, tilt: here.tilt + start.tilt * left, lift: here.lift + start.lift * left, antenna: here.antenna + start.antenna * left)
    }
    private static func soft(_ x: Double) -> Double { x * x * (3 - 2 * x) }

    public static let hop = HeadMove("hop", [(0, .surprised), (0.24, .delighted)], [
        (0.12, Pose(nod: 0.12, lift: -2.5)), (0.34, Pose(nod: -0.16, tilt: 0.1, lift: 8, antenna: -0.3)), (0.56, Pose(nod: 0.12, tilt: 0.04, lift: -2, antenna: 0.35)),
        (0.74, Pose(tilt: -0.05, lift: 3, antenna: -0.2)), (0.92, Pose(lift: -0.6, antenna: 0.1)), (1.15, Pose())])
    public static let giggle = HeadMove("giggle", [(0, .delighted)], [
        (0.1, Pose(nod: 0.1, tilt: 0.13, lift: 1, antenna: -0.25)), (0.22, Pose(nod: 0.02, tilt: -0.13, antenna: 0.3)), (0.34, Pose(nod: 0.12, tilt: 0.12, lift: 1.4, antenna: -0.3)),
        (0.46, Pose(nod: 0.02, tilt: -0.11, antenna: 0.28)), (0.6, Pose(nod: 0.1, tilt: 0.08, lift: 1, antenna: -0.2)), (0.76, Pose(tilt: -0.05, antenna: 0.12)), (1.05, Pose())])
    public static let spin = HeadMove("spin", [(0, .curious), (0.62, .happy)], [
        (0.16, Pose(turn: -0.32, tilt: 0.05, lift: -1.5, antenna: 0.2)), (0.92, Pose(turn: 2 * .pi + 0.22, tilt: -0.05, lift: 3, antenna: -0.4)), (1.12, Pose(turn: 2 * .pi - 0.08, antenna: 0.25)), (1.35, Pose(turn: 2 * .pi))])
    public static let start = HeadMove("start", [(0, .surprised), (0.75, .happy)], [
        (0.1, Pose(turn: 0.3, nod: -0.26, tilt: -0.08, lift: 5, antenna: 0.5)), (0.24, Pose(turn: 0.26, nod: -0.2, lift: 3, antenna: -0.4)), (0.36, Pose(turn: 0.26, nod: -0.2, lift: 3.4, antenna: 0.28)),
        (0.7, Pose(turn: 0.22, nod: -0.1, lift: 1, antenna: -0.06)), (1.15, Pose())])
    public static let wink = HeadMove("wink", [(0, .wink)], [
        (0.2, Pose(turn: -0.2, nod: 0.08, tilt: 0.24, antenna: 0.2)), (0.38, Pose(turn: -0.18, nod: 0.14, tilt: 0.22, lift: -0.8, antenna: -0.12)), (0.85, Pose(turn: -0.18, nod: 0.02, tilt: 0.2)), (1.2, Pose())])
    public static let shy = HeadMove("shy", [(0, .happy), (0.75, .curious), (1.3, .delighted)], [
        (0.3, Pose(turn: 0.95, nod: 0.16, tilt: -0.06, antenna: -0.3)), (0.75, Pose(turn: 0.9, nod: 0.2)), (1, Pose(turn: 0.42, nod: 0.05, tilt: 0.1, antenna: 0.12)), (1.3, Pose(turn: 0.4, nod: 0.04, tilt: 0.1)), (1.7, Pose())])
    public static let nods = HeadMove("nods", [(0, .happy)], [
        (0.14, Pose(nod: 0.24, lift: -0.8, antenna: 0.1)), (0.3, Pose(nod: -0.12, lift: 1.4, antenna: -0.14)), (0.46, Pose(nod: 0.2, lift: -0.6, antenna: 0.1)), (0.64, Pose(nod: -0.06, lift: 0.8)), (0.9, Pose())])
    /// Too many taps: his head goes round in circles, then he laughs.
    public static let dizzy = HeadMove("dizzy", [(0, .frustrated), (1.15, .surprised), (1.5, .delighted)], [
        (0.18, Pose(turn: 0.3, nod: 0.05, tilt: 0.16, antenna: -0.35)), (0.36, Pose(turn: 0.02, nod: 0.26, tilt: 0.02, antenna: 0.1)), (0.54, Pose(turn: -0.3, nod: 0.05, tilt: -0.16, antenna: 0.35)),
        (0.72, Pose(turn: -0.02, nod: -0.18, tilt: -0.02, antenna: 0.1)), (0.9, Pose(turn: 0.26, nod: 0.04, tilt: 0.14, antenna: -0.3)), (1.08, Pose(nod: 0.2, antenna: 0.2)),
        (1.3, Pose(nod: -0.1, lift: 2, antenna: -0.2)), (1.6, Pose(tilt: 0.08, lift: 1, antenna: 0.1)), (1.9, Pose())])

    // Hurt: he looks up, leans towards the hand or sighs. Nobody laughs then.
    public static let looksUp = HeadMove("looksUp", [(0, .sad)], [
        (0.35, Pose(nod: 0.16, tilt: 0.06, lift: -1, antenna: 0.18)), (0.95, Pose(nod: -0.1, tilt: 0.13, antenna: 0.06)), (1.4, Pose(nod: -0.08, tilt: 0.12)), (1.9, Pose())])
    public static let leansIn = HeadMove("leansIn", [(0, .sad), (0.8, .neutral)], [
        (0.55, Pose(turn: -0.18, nod: 0.08, tilt: -0.2, lift: -0.6, antenna: -0.16)), (1.25, Pose(turn: -0.16, nod: 0.05, tilt: -0.19, antenna: -0.05)), (1.8, Pose())])
    public static let sighs = HeadMove("sighs", [(0, .sad)], [
        (0.45, Pose(nod: -0.08, lift: 1.8, antenna: -0.08)), (1.05, Pose(nod: 0.17, tilt: -0.05, lift: -1.8, antenna: 0.2)), (1.35, Pose(nod: 0.15, lift: -1.5, antenna: 0.1)), (1.85, Pose())])
    // Irritated: a short no, or he turns away for a moment.
    public static let shakes = HeadMove("shakes", [(0, .frustrated)], [
        (0.16, Pose(turn: 0.24, nod: 0.05, antenna: -0.2)), (0.38, Pose(turn: -0.24, nod: 0.05, antenna: 0.22)), (0.6, Pose(turn: 0.16, nod: 0.04, antenna: -0.14)), (1, Pose())])
    public static let turnsAway = HeadMove("turnsAway", [(0, .frustrated), (1.15, .neutral)], [
        (0.35, Pose(turn: 0.55, nod: 0.06, tilt: 0.06, antenna: -0.2)), (1.05, Pose(turn: 0.5, nod: 0.04, tilt: 0.05)), (1.6, Pose())])
    // Asleep: one eye opens, then he goes on sleeping.
    public static let stirs = HeadMove("stirs", [(0, .wink), (0.9, .sleepy)], [
        (0.3, Pose(turn: -0.12, nod: -0.05, tilt: 0.14, antenna: 0.12)), (0.85, Pose(turn: -0.1, tilt: 0.13)), (1.6, Pose())])
    public static let snuggles = HeadMove("snuggles", [(0, .sleepy)], [
        (0.5, Pose(nod: 0.15, tilt: -0.12, lift: -1.2, antenna: 0.14)), (1.1, Pose(nod: 0.13, tilt: -0.1, lift: -1)), (1.7, Pose())])

    public static let all = [hop, giggle, spin, start, wink, shy, nods]

    /// What fits how he feels. Cheerful faces have the whole choice.
    public static func fitting(_ mood: FaceExpression) -> [HeadMove] {
        switch mood {
        case .sad: [looksUp, leansIn, sighs]
        case .frustrated: [shakes, turnsAway]
        case .sleepy: [stirs, snuggles]
        default: all
        }
    }

    /// Never one of the last three again, as far as there are enough. `quick` counts the taps of the last seconds.
    public static func next(after last: [String], quick: Int, chance: Double, mood: FaceExpression = .happy) -> HeadMove {
        let fitting = fitting(mood)
        if quick >= 5, mood != .sad { return dizzy }
        let new = fitting.filter { !last.suffix(min(3, fitting.count - 1)).contains($0.name) }
        return new[min(new.count - 1, max(0, Int(chance * Double(new.count))))]
    }
}
