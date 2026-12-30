// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/// Lukas' expressions, the same as in the dashboard (lukas-avatar.tsx). Mouth and brows are parts of
/// the 3D model with the name of the expression. The eyes only open and close.
public enum FaceExpression: String, CaseIterable, Sendable {
    case neutral, happy, sad, curious, sleepy, surprised, frustrated, wink, delighted

    public var eyes: (left: Double, right: Double) {
        switch self {
        case .neutral: (1, 1)
        case .happy: (0.8, 0.8)
        case .sad: (0.78, 0.78)
        case .curious: (0.8, 1.05)
        case .sleepy: (0.2, 0.2)
        case .surprised: (1.1, 1.1)
        case .frustrated: (0.48, 0.72)
        case .wink: (1, 0.13)
        case .delighted: (0.1, 0.1)
        }
    }
    /// Eyes narrowed with joy.
    public var hasArcs: Bool { self == .delighted }
}
