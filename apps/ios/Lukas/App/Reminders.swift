// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import BackgroundTasks
import LukasKit
import UserNotifications

/// Asks the server now and then whether something waits. iOS decides when that happens.
/// The text on the lock screen never contains what it is about.
enum Reminders {
    static let task = "digital.hareb.lukas.refresh"

    static func allow() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) == true
    }

    static func plan() {
        guard UserDefaults.standard.bool(forKey: "remind") else { return }
        let request = BGAppRefreshTaskRequest(identifier: task)
        request.earliestBeginDate = .now.addingTimeInterval(15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func cancel() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: task)
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        showBadge(0)
    }

    static func showBadge(_ count: Int) {
        UserDefaults.standard.set(count, forKey: "seen")
        UNUserNotificationCenter.current().setBadgeCount(count)
    }

    static func check() async {
        plan()
        let defaults = UserDefaults.standard
        guard defaults.bool(forKey: "remind"), let text = defaults.string(forKey: "server"),
              let address = try? ServerAddress(text), let code = Keychain.read(),
              let waiting = try? await HTTPLukas(address: address, code: code, language: AppLanguage.code).waiting() else { return }
        let before = defaults.integer(forKey: "seen")
        showBadge(waiting.count)
        // Whoever is rung at once has heard of it already.
        guard waiting.count > before, !defaults.bool(forKey: "ringsAtOnce") else { return }
        let content = UNMutableNotificationContent()
        content.title = "L.U.K.A.S."
        content.body = waiting.gesamt.freigaben > 0
            ? t("Something is waiting for your decision.", "Etwas wartet auf deine Entscheidung.")
            : t("There is news for you.", "Es gibt Neues für dich.")
        content.sound = .default
        content.userInfo = ["open": "inbox"]
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "waiting", content: content, trigger: nil))
    }
}

/// A tap on the notification opens the inbox, or the conversation with the answer.
@MainActor
final class NotificationTaps: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationTaps()

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let request = response.notification.request, id = request.identifier, content = request.content.userInfo
        let conversation = content["kind"] as? String == "answer" ? content["conversation"] as? Int : nil
        Task { @MainActor in
            let app = AppState.shared
            if id.hasPrefix(SkillReturn.prefix) {
                guard let owner = UserDefaults.standard.string(forKey: SkillReturn.key),
                      app.isHosted, app.account == nil || app.account?.id.uuidString == owner else { return }
                UserDefaults.standard.set(owner, forKey: SkillReturn.target)
                app.tab = .settings
                return
            }
            guard let conversation else { app.tab = app.isHosted ? .goals : .inbox; return }
            if app.chat?.conversationId == conversation { app.tab = .chat } else { app.open(conversation) }
        }
        done()
    }
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.badge])
    }
}
