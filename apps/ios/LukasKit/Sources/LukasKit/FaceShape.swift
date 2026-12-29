// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Lukas' face with the same geometry as the dashboard (lukas-avatar.tsx), on an 80 × 80 grid.
public enum FaceExpression: String, CaseIterable, Sendable {
    case neutral, happy, sad, curious, sleepy, surprised, frustrated, delighted

    public var eyes: (left: Double, right: Double) {
        switch self {
        case .neutral: (1, 1)
        case .happy: (0.8, 0.8)
        case .sad: (0.78, 0.78)
        case .curious: (0.8, 1.05)
        case .sleepy: (0.2, 0.2)
        case .surprised: (1.1, 1.1)
        case .frustrated: (0.48, 0.72)
        case .delighted: (0.1, 0.1)
        }
    }
    public var brows: String {
        switch self {
        case .sad: "M24 33L34 29M46 29L56 33"
        case .curious: "M24 32L34 32M46 30Q51 25 56 29"
        case .surprised: "M24 30Q29 26 34 29M46 29Q51 26 56 30"
        case .frustrated: "M24 32L34 34M46 31L56 32"
        default: ""
        }
    }
    public var mouth: String {
        switch self {
        case .neutral: "M34 52Q41 55 48 52Q41 55 34 52Z"
        case .happy: "M32 50Q40 62 49 49Q42 53 32 50Z"
        case .sad: "M34 56Q41 48 48 56Q41 48 34 56Z"
        case .curious: "M35 53Q43 55 48 51Q43 55 35 53Z"
        case .sleepy: "M37 54Q41 53 45 54Q41 53 37 54Z"
        case .surprised: "M37 53.5Q41 45 45 53.5Q41 62 37 53.5Z"
        case .frustrated: "M34 54Q39 51 48 53Q42 57 34 54Z"
        case .delighted: "M31 49Q40 65 50 49Q41 52 31 49Z"
        }
    }
    public var smiles: Bool { self == .happy || self == .delighted }
    public var hasArcs: Bool { self == .delighted }
}

/// The few SVG path commands the face uses.
public enum PathCommand: Equatable, Sendable {
    case move(x: Double, y: Double)
    case line(x: Double, y: Double)
    case curve(controlX: Double, controlY: Double, x: Double, y: Double)
    case close

    public static func parse(_ path: String) -> [PathCommand] {
        var commands: [PathCommand] = []
        for hit in path.matches(of: #/([MLQZ])([^MLQZ]*)/#) {
            let numbers = hit.2.split { $0 == " " || $0 == "," }.compactMap { Double($0) }
            switch (hit.1, numbers.count) {
            case ("M", 2): commands.append(.move(x: numbers[0], y: numbers[1]))
            case ("L", 2): commands.append(.line(x: numbers[0], y: numbers[1]))
            case ("Q", 4): commands.append(.curve(controlX: numbers[0], controlY: numbers[1], x: numbers[2], y: numbers[3]))
            case ("Z", 0): commands.append(.close)
            default: return []
            }
        }
        return commands
    }
}
