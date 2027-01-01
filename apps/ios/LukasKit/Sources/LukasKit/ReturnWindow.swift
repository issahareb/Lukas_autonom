// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// One quiet nudge per pattern. Opening the app never moves a deadline.
public enum ReturnWindow {
    public static func preference(_ account: UUID) -> String { "routine.consent." + account.uuidString }

    // One slot per local day across accounts. Keep the last elapsed slot even
    // if the notification was dismissed, the app was restarted or a new one
    // is already planned. A cancelled future request does not use a slot.
    private static let scheduledKey = "routine.scheduledAt"
    private static let usedKey = "routine.lastUsedAt"

    public static func lastUsed(in defaults: UserDefaults, now: Date) -> Date? {
        if let scheduled = defaults.object(forKey: scheduledKey) as? Date, scheduled <= now {
            defaults.set(scheduled, forKey: usedKey)
            defaults.removeObject(forKey: scheduledKey)
        }
        return defaults.object(forKey: usedKey) as? Date
    }

    public static func record(_ date: Date?, in defaults: UserDefaults, now: Date) {
        _ = lastUsed(in: defaults, now: now)
        defaults.set(date, forKey: scheduledKey)
    }

    public static func next(_ dates: [Date], now: Date, calendar: Calendar = .current, lastUsed: Date? = nil) -> Date? {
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
        if let lastUsed, calendar.isDate(date, inSameDayAs: lastUsed) { return nil }
        return date
    }
}
