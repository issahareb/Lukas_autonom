// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// A finger that pulls the conversations in from the left. Only a clear way to the right counts:
/// everything else belongs to the page below it.
public enum SidePull {
    /// How wide the side bar is on a screen of this width.
    public static func width(on screen: Double) -> Double { min(screen * 0.86, 360) }

    /// Clearly sideways, and not at the end of a long press, which opens a menu or marks text.
    public static func begins(right: Double, down: Double, held: Double) -> Bool {
        right > 0 && right > abs(down) * 1.7 && held < 0.4
    }

    /// How far the side bar is open, from 0 to 1.
    public static func share(moved: Double, width: Double) -> Double { width > 0 ? min(max(moved / width, 0), 1) : 0 }

    /// Where it goes when the finger leaves: a flick decides, else the half.
    public static func opens(share: Double, speed: Double) -> Bool {
        if speed > 350 { return true }
        if speed < -350 { return false }
        return share > 0.42
    }
}
