// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif

/// Measured in the stage's own space. With a very early skip we can still
/// be waiting for the first layout. Hold the greeting instead of guessing.
public enum WelcomePlacement {
    public static func greeting(height: CGFloat) -> CGFloat { height * 0.4 }

    public static func choice(height: CGFloat, largest: CGFloat, slot: CGRect) -> (y: CGFloat, size: CGFloat) {
        let start = greeting(height: height)
        guard slot.width > 0, slot.height > 0 else { return (start, largest) }
        return (min(start, slot.midY), min(largest, slot.width, slot.height))
    }
}

/// All times are monotonic seconds from the same clock. A display-link
/// callback is a chance to draw, not proof of GPU presentation.
public struct StartupTrace: Sendable {
    public enum Event: String, CaseIterable, Sendable {
        case stateReady, root, firstTick, wake, greeting, choices, settled
        case load, loaded, unavailable, build, built, prepared, firstRender, blending, visible
    }

    public private(set) var marks: [Event: Double] = [:]
    public private(set) var longestGap: Double = 0
    public private(set) var gapStart: Double?
    public private(set) var gapsOver50ms = 0
    public private(set) var ticks = 0
    public private(set) var finished = false
    private var last: Double?

    public init() {}

    public mutating func mark(_ event: Event, at time: Double) {
        guard !finished, time.isFinite, time >= 0, marks[event] == nil else { return }
        marks[event] = time
    }

    public mutating func tick(at time: Double) {
        guard !finished, time.isFinite, time >= 0 else { return }
        if let last {
            guard time > last else { return }
            let gap = time - last
            if gap > longestGap { longestGap = gap; gapStart = last }
            if gap > 0.050 + 1e-9 { gapsOver50ms += 1 }
        } else {
            mark(.firstTick, at: time)
        }
        last = time
        ticks += 1
        if let first = marks[.firstTick], time - first >= 7 { finish() }
    }

    public mutating func finish() { finished = true }
}
