// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import LukasKit
import UserNotifications
import SwiftUI

@MainActor
enum SkillReturn {
    static let key = "skillReturnAccount"
    static let target = "skillReturnTarget"
    static let prefix = "lukas.workflow."
    static var generation = UUID()
    private static let center = UNUserNotificationCenter.current()

    static func cancel(forget: Bool = false) {
        let defaults = UserDefaults.standard
        let previous = defaults.string(forKey: "skillReturnID")
        generation = UUID()
        if let previous {
            center.removePendingNotificationRequests(withIdentifiers: [previous])
            center.removeDeliveredNotifications(withIdentifiers: [previous])
            defaults.removeObject(forKey: "skillReturnID")
        }
        if forget {
            defaults.removeObject(forKey: key)
            defaults.removeObject(forKey: target)
        }
    }

    static func schedule(_ cloud: LukasCloud, account: UUID, known: [LukasCloud.Skill]? = nil) {
        let defaults = UserDefaults.standard
        guard defaults.string(forKey: key) == account.uuidString else { return }
        cancel()
        let token = generation
        Task {
            let items: [LukasCloud.Skill]
            if let known { items = known }
            else { items = (try? await cloud.skills()) ?? [] }
            guard token == generation, AppState.shared.cloud === cloud, AppState.shared.account?.id == account,
                  let when = items.compactMap({ ReturnWindow.next($0.occasions ?? [], now: .now) }).min()
            else { return }
            let content = UNMutableNotificationContent()
            content.title = "L.U.K.A.S."
            content.body = t("Ready to reuse a workflow? Open Skills when it suits you.",
                             "Wieder Zeit für einen bewährten Ablauf? Deine Skills sind bereit.")
            content.sound = nil
            let time = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: when)
            let id = prefix + token.uuidString
            defaults.set(id, forKey: "skillReturnID")
            let request = UNNotificationRequest(identifier: id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: time, repeats: false))
            try? await center.add(request)
            if token != generation { center.removePendingNotificationRequests(withIdentifiers: [id]) }
        }
    }
}

struct ReturnChoice: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let account: UUID
    let skills: [LukasCloud.Skill]
    @AppStorage("skillReturnAccount") private var enabled = ""
    @State private var refused = false
    @State private var waiting = false
    var body: some View {
        Toggle(t("Remind me about routines", "An Routinen erinnern"), isOn: Binding(get: { enabled == account.uuidString }, set: { on in
            if !on { SkillReturn.cancel(forget: true); return }
            waiting = true
            Task {
                defer { waiting = false }
                let allowed = await Reminders.allow()
                guard app.account?.id == account, app.cloud === cloud else { return }
                refused = !allowed
                guard allowed else { return }
                enabled = account.uuidString
                SkillReturn.schedule(cloud, account: account, known: skills)
            }
        })).disabled(waiting)
        Text(t("After positive feedback on two different days, one quiet reminder after 3–14 days away. Timing stays on this device. No task details appear on the lock screen.",
               "Nach positivem Feedback an zwei verschiedenen Tagen folgt eine stille Erinnerung nach 3–14 Tagen Pause. Zeitpunkt lokal berechnet. Keine Auftragsdetails auf dem Sperrbildschirm.")).font(.footnote)
        if refused { Text(t("Allow notifications in Settings.", "Mitteilungen in den iPhone-Einstellungen erlauben.")).foregroundStyle(.secondary) }
    }
}
