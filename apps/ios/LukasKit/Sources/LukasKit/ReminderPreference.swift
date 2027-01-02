// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Device preference for operational updates. The system permission and the
/// account-specific opt-in for recurring skills are independent of this value.
public struct ReminderPreference: Sendable {
    private static let key = "notifications.updates"
    public private(set) var wanted: Bool

    public init(in defaults: UserDefaults) {
        // Old builds also wrote false when signing out. Only migrate a choice
        // from an existing connection. Missing values follow iOS by default.
        let connected = defaults.string(forKey: "server") != nil && !defaults.bool(forKey: "demo")
        let legacy = connected ? defaults.object(forKey: "remind") as? Bool : nil
        if let saved = defaults.object(forKey: Self.key) as? Bool {
            wanted = saved
        } else if let legacy {
            wanted = legacy
            defaults.set(legacy, forKey: Self.key)
        } else {
            wanted = true
        }
        defaults.removeObject(forKey: "remind")
    }

    public mutating func choose(_ value: Bool, in defaults: UserDefaults) {
        wanted = value
        defaults.set(value, forKey: Self.key)
    }

    /// Reply delivery has its own switch. Free has no job channel.
    public static let answerKey = "notifyFinishedAnswers"
    public static func followsAnswers(in defaults: UserDefaults) -> Bool {
        defaults.object(forKey: answerKey) as? Bool ?? true
    }

    public func active(permitted: Bool, supported: Bool, answersOnly: Bool = false, answers: Bool = true) -> Bool {
        wanted && permitted && supported && (!answersOnly || answers)
    }
}
