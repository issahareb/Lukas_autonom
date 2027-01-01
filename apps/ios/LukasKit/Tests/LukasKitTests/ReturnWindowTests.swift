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

@Test func remindersStayAnchoredToUseAndExpire() throws {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = try #require(TimeZone(secondsFromGMT: 0))
    let day: TimeInterval = 86400
    let last = Date(timeIntervalSince1970: 20000 * day + 12 * 3600)
    let weekly = [last, last.addingTimeInterval(-7 * day), last.addingTimeInterval(day * 20)]
    let due = last.addingTimeInterval(day * 7)
    #expect(ReturnWindow.next(weekly, now: last.addingTimeInterval(6 * day), calendar: cal) == due)
    #expect(ReturnWindow.next(weekly, now: due, calendar: cal) == nil)
    #expect(ReturnWindow.next([last, last.addingTimeInterval(-day)], now: last, calendar: cal) == last.addingTimeInterval(day * 3))
    #expect(ReturnWindow.next([last, last.addingTimeInterval(-22 * day)], now: last, calendar: cal) == last.addingTimeInterval(day * 14))
}
