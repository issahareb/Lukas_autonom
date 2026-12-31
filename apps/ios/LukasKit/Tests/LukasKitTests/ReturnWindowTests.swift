// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Testing
import Foundation
@testable import LukasKit

@Test func routinesRequireDistinctDaysAndAvoidNightHours() throws {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = try #require(TimeZone(secondsFromGMT: 0))
    let now = Date(timeIntervalSince1970: 86400 * 20000)
    #expect(ReturnWindow.next([now, now], now: now, calendar: calendar) == nil)
    let date = try #require(ReturnWindow.next([now.addingTimeInterval(-7*86400), now], now: now, calendar: calendar))
    #expect(date.timeIntervalSince(now) == (7*24+10)*3600)
    #expect(ReturnWindow.next([now.addingTimeInterval(-70*86400), now], now: now, calendar: calendar) == nil)
}
