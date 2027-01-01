// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// One quiet nudge per pattern. Opening the app never moves a deadline.
public enum ReturnWindow {
    public static func next(_ dates: [Date], now: Date, calendar: Calendar = .current) -> Date? {
        let recent = dates.filter { $0 <= now && now.timeIntervalSince($0) < 60*86400 }.sorted()
        let unique = Set(recent.map { calendar.startOfDay(for: $0) }).sorted()
        guard unique.count >= 2, let last = unique.last else { return nil }
        let gaps = zip(unique, unique.dropFirst()).compactMap {
            calendar.dateComponents([.day], from: $0.0, to: $0.1).day
        }.sorted()
        let hours = recent.map { calendar.component(.hour, from: $0) }.sorted()
        guard !gaps.isEmpty,
              let day = calendar.date(byAdding: .day, value: min(14, max(3, gaps[gaps.count / 2])), to: last),
              let date = calendar.date(bySettingHour: min(19, max(10, hours[hours.count / 2])), minute: 0, second: 0, of: day),
              date > now else { return nil }
        return date
    }
}
