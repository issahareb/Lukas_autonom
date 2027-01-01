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

@Test func routineConsentIsExplicitAndSavedPerAccount() throws {
    let suite = UUID().uuidString
    let prefs = try #require(UserDefaults(suiteName: suite))
    defer { prefs.removePersistentDomain(forName: suite) }
    let a = ReturnWindow.preference(UUID()), b = ReturnWindow.preference(UUID())
    #expect(prefs.object(forKey: a) == nil)
    #expect(!prefs.bool(forKey: a))
    prefs.set(false, forKey: a)
    prefs.set(true, forKey: b)
    let reopened = try #require(UserDefaults(suiteName: suite))
    #expect((reopened.object(forKey: a) as? Bool) == false)
    #expect(reopened.bool(forKey: b))
}

@Test func oneRoutinePerLocalDaySurvivesDismissalAndRescheduling() throws {
    let suite = UUID().uuidString
    let prefs = try #require(UserDefaults(suiteName: suite))
    defer { prefs.removePersistentDomain(forName: suite) }
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = try #require(TimeZone(identifier: "Europe/Berlin"))
    let first = try #require(cal.date(from: DateComponents(year: 2027, month: 3, day: 28, hour: 10)))
    let now = first.addingTimeInterval(60)
    let due = first.addingTimeInterval(3600)
    let tomorrow = try #require(cal.date(byAdding: .day, value: 1, to: due))
    func weekly(_ date: Date) throws -> [Date] {
        try [-14, -7].map { offset in try #require(cal.date(byAdding: .day, value: offset, to: date)) }
    }
    ReturnWindow.record(first, in: prefs, now: first.addingTimeInterval(-3600))
    ReturnWindow.record(nil, in: prefs, now: now)
    ReturnWindow.record(tomorrow, in: prefs, now: now)
    let reopened = try #require(UserDefaults(suiteName: suite))
    let used = ReturnWindow.lastUsed(in: reopened, now: now)
    let laterToday = try weekly(due), nextDay = try weekly(tomorrow)
    #expect(used == first)
    #expect(ReturnWindow.next(laterToday, now: now, calendar: cal) == due)
    #expect(ReturnWindow.next(laterToday, now: now, calendar: cal, lastUsed: used) == nil)
    #expect(ReturnWindow.next(nextDay, now: now, calendar: cal, lastUsed: used) == tomorrow)
    ReturnWindow.record(nil, in: reopened, now: now)
    #expect(ReturnWindow.lastUsed(in: reopened, now: tomorrow) == first)
}
