// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(CoreGraphics)
import CoreGraphics
#endif
import Testing
@testable import LukasKit

struct StartupTests {
    @Test func noTemporaryDropOrOvershoot() {
        for height: CGFloat in [568, 667, 852, 926, 956, 1024] {
            let start = WelcomePlacement.greeting(height: height)
            #expect(start == height * 0.4)
            let waiting = WelcomePlacement.choice(height: height, largest: 320, slot: .zero)
            #expect(waiting.y == start && waiting.size == 320)
            let slot = CGRect(x: 0, y: height * 0.32 - 120, width: 260, height: 240)
            let end = WelcomePlacement.choice(height: height, largest: 320, slot: slot)
            #expect(end.y == slot.midY && end.size == 240)
            let low = CGRect(x: 0, y: start, width: 450, height: 420)
            let constrained = WelcomePlacement.choice(height: height, largest: 320, slot: low)
            #expect(constrained.y == start && constrained.size == 320)
        }
    }

    @Test func initialDelayIsSeparateFromGaps() {
        var trace = StartupTrace()
        trace.mark(.root, at: 0.1)
        trace.tick(at: 0.4)
        trace.tick(at: 0.45)
        trace.tick(at: 0.61)
        trace.tick(at: 0.71)
        #expect(trace.marks[.firstTick] == 0.4)
        #expect(trace.gapsOver50ms == 2)
        #expect(trace.gapStart == 0.45)
        #expect(abs(trace.longestGap - 0.16) < 0.000001)
    }

    @Test func sixtyAndOneHundredTwentyHzAndLateFrame() {
        for rate in [60, 120] {
            var trace = StartupTrace()
            for tick in 0...7 * rate { trace.tick(at: Double(tick) / Double(rate)) }
            #expect(trace.finished)
            #expect(trace.gapsOver50ms == 0)
            #expect(abs(trace.longestGap - 1 / Double(rate)) < 0.000001)
            trace.tick(at: 80)
            trace.mark(.loaded, at: 81)
            #expect(trace.ticks == 7 * rate + 1)
            #expect(trace.marks[.loaded] == nil)
        }
    }

    @Test func ignoreInvalidSamplesAndBackgroundTime() {
        var trace = StartupTrace()
        trace.tick(at: .nan)
        trace.tick(at: -1)
        trace.tick(at: 1)
        trace.tick(at: 0.5)
        trace.tick(at: 1)
        trace.mark(.build, at: 1.01)
        trace.mark(.build, at: 1.02)
        trace.mark(.loaded, at: .infinity)
        trace.finish()
        trace.tick(at: 15)
        #expect(trace.ticks == 1 && trace.longestGap == 0)
        #expect(trace.marks[.build] == 1.01 && trace.marks[.loaded] == nil)
        #expect(trace.gapStart == nil)
    }
}
