// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import WidgetKit

/// The app and widget share only aggregate counters. No tokens, IDs, images or chat text.
struct WidgetStatus: Codable, Equatable, Sendable {
    static let kind = "LukasStatus"
    static let lifetime: TimeInterval = 15 * 60

    struct Counts: Codable, Equatable, Sendable {
        let working: Bool
        let unread: Int
        let approvals: Int
        let updates: Int
    }

    let updated: Date
    let counts: Counts
    var expiry: Date { updated.addingTimeInterval(Self.lifetime) }

    private static var file: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.digital.hareb.lukas.widgets")?
            .appendingPathComponent("status-v1.json")
    }

    static func latest(at now: Date) -> WidgetStatus? {
        guard let file, let data = try? Data(contentsOf: file),
              let value = try? JSONDecoder().decode(Self.self, from: data),
              value.updated <= now, now < value.expiry else { return nil }
        return value
    }

    @MainActor static func publish(_ counts: Counts?) {
        guard let file else { return }
        let now = Date()
        if let counts {
            if let previous = latest(at: now), previous.counts == counts,
               now.timeIntervalSince(previous.updated) < 60 { return }
            do {
                let snapshot = Self(updated: now, counts: counts)
                try JSONEncoder().encode(snapshot).write(to: file, options: [.atomic, .completeFileProtection])
            } catch {
                try? FileManager.default.removeItem(at: file)
            }
        } else {
            guard FileManager.default.fileExists(atPath: file.path) else { return }
            try? FileManager.default.removeItem(at: file)
        }
        WidgetCenter.shared.reloadTimelines(ofKind: kind)
    }
}
