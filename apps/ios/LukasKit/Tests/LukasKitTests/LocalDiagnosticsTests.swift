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

    @Test func onlyFreshEligibleRepliesStartAQuietPeriod() throws {
        let suite = UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        let cadence = ReviewCadence(defaults: store)
        #expect(!cadence.consider(from: 0, to: 1, eligible: false))
        #expect(!cadence.consider(from: 1, to: 1, eligible: true))
        #expect(!cadence.consider(from: 1, to: 0, eligible: true))
        #expect(!cadence.consider(from: 0, to: 1, eligible: true))
        #expect(!cadence.consider(from: 1, to: 2, eligible: true))
        #expect(!cadence.claim(version: "1"))
        #expect(cadence.consider(from: 2, to: 3, eligible: true))
        // An interrupted delay must not consume the version or time allowance.
        #expect(!cadence.consider(from: 3, to: 4, eligible: false))
        #expect(cadence.consider(from: 4, to: 5, eligible: true))
        cadence.resetSession()
        #expect(!cadence.claim(version: "1"))
    }

    @Test func reviewAttemptIsLimitedAcrossVersionsAndLaunches() throws {
        let suite = UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        let first = ReviewCadence(defaults: store)
        let now = Date(timeIntervalSince1970: 1000000000)
        _ = first.consider(from: 0, to: 1, eligible: true)
        _ = first.consider(from: 1, to: 2, eligible: true)
        #expect(!first.claim(version: "1", now: now))
        first.resetSession()
        _ = first.consider(from: 0, to: 1, eligible: true)
        #expect(!first.claim(version: "1", now: now))
        _ = first.consider(from: 1, to: 2, eligible: true)
        _ = first.consider(from: 2, to: 3, eligible: true)
        #expect(!first.claim(version: "", now: now))
        #expect(first.claim(version: "1", now: now))
        let second = ReviewCadence(defaults: store)
        for i in 0..<3 { _ = second.consider(from: i, to: i + 1, eligible: true) }
        let later = now.addingTimeInterval(121 * 86400)
        #expect(!second.claim(version: "1", now: later))
        #expect(!second.claim(version: "2", now: now.addingTimeInterval(119 * 86400)))
        #expect(second.claim(version: "2", now: later))
    }
}
