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
        guard waiting.count > before else { return }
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

/// A tap on the notification opens the inbox.
@MainActor
final class NotificationTaps: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationTaps()

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        Task { @MainActor in AppState.shared.tab = AppState.shared.isHosted ? .goals : .inbox }
        done()
    }
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.badge])
    }
}
