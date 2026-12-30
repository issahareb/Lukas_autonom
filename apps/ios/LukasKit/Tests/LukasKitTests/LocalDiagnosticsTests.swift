// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor @Suite struct LocalDiagnosticsTests {
    @Test func optInIsVolatileBoundedAndRedacted() {
        var time: Duration = .seconds(12345)
        let log = LocalDiagnostics(clock: { time })
        log.record(.started)
        #expect(log.report.isEmpty)
        log.enable(true)
        log.record(.started)
        time += .milliseconds(2600)
        log.record(.failed)
        #expect(log.report == "+0s  started\n+2s  failed")
        for _ in 0..<62 { log.record(.uploaded) }
        #expect(log.steps.count == 60)
        #expect(log.steps.allSatisfy { $0.event == .uploaded })
        log.erase()
        #expect(log.enabled && log.steps.isEmpty)
        log.record(.uploadFailed)
        log.enable(false)
        log.record(.answerSaved)
        #expect(!log.enabled && log.report.isEmpty && !LocalDiagnostics().enabled)
    }

    @Test func reviewAttemptIsLimitedAcrossVersionsAndLaunches() throws {
        let suite = UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        let first = ReviewCadence(defaults: store)
        let now = Date(timeIntervalSince1970: 1000000000)
        first.answered()
        first.answered()
        #expect(!first.claim(version: "1", now: now))
        first.resetSession()
        first.answered()
        #expect(!first.claim(version: "1", now: now))
        first.answered()
        first.answered()
        #expect(!first.claim(version: "", now: now))
        #expect(first.claim(version: "1", now: now))
        let second = ReviewCadence(defaults: store)
        for _ in 0..<3 { second.answered() }
        let later = now.addingTimeInterval(121 * 86400)
        #expect(!second.claim(version: "1", now: later))
        #expect(!second.claim(version: "2", now: now.addingTimeInterval(119 * 86400)))
        #expect(second.claim(version: "2", now: later))
    }
}
