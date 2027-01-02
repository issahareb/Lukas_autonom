// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct ReminderPreferenceTests {
    @Test func finishedAnswersHaveTheirOwnDefault() throws {
        let suite = "updates." + UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        #expect(ReminderPreference.followsAnswers(in: store))
        for value in [false, true] {
            store.set(value, forKey: "notifyFinishedAnswers")
            #expect(ReminderPreference.followsAnswers(in: store) == value)
            #expect(ReminderPreference(in: store).active(permitted: true, supported: true))
        }
    }

    @Test func mutingRepliesDoesNotMuteApprovalsOrJobs() throws {
        let suite = "updates." + UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        var preference = ReminderPreference(in: store)
        for enabled in [true, false] {
            preference.choose(enabled, in: store)
            for answers in [true, false] {
                for onlyReplies in [true, false] {
                    let actual = preference.active(permitted: true, supported: true, answersOnly: onlyReplies, answers: answers)
                    #expect(actual == (enabled && (!onlyReplies || answers)))
                }
            }
        }
    }

    @Test func followsPermissionUntilMuted() throws {
        let suite = "updates." + UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        var preference = ReminderPreference(in: store)
        for permitted in [false, true] {
            for supported in [false, true] {
                #expect(preference.active(permitted: permitted, supported: supported) == (permitted && supported))
            }
        }
        preference.choose(false, in: store)
        store.set(true, forKey: "remind")
        preference = ReminderPreference(in: store)
        #expect(!preference.active(permitted: true, supported: true))
        preference.choose(true, in: store)
        #expect(!preference.active(permitted: false, supported: true))
        #expect(ReminderPreference(in: store).active(permitted: true, supported: true))
    }

    @Test(arguments: [false, true])
    func migratesAnExistingConnection(_ choice: Bool) throws {
        let suite = "updates." + UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        store.set("https://server.example", forKey: "server")
        store.set(choice, forKey: "remind")
        #expect(ReminderPreference(in: store).wanted == choice)
        #expect(store.object(forKey: "remind") == nil)
        store.removeObject(forKey: "server")
        #expect(ReminderPreference(in: store).wanted == choice)
    }

    @Test(arguments: [false, true])
    func legacySignOutIsNotAnOptOut(_ demo: Bool) throws {
        let suite = "updates." + UUID().uuidString
        let store = try #require(UserDefaults(suiteName: suite))
        defer { store.removePersistentDomain(forName: suite) }
        if demo { store.set("https://server.example", forKey: "server") }
        store.set(demo, forKey: "demo")
        store.set(false, forKey: "remind")
        let migrated = ReminderPreference(in: store)
        #expect(migrated.wanted)
        #expect(store.object(forKey: "remind") == nil)
        #expect(!migrated.active(permitted: false, supported: true))
    }
}
