// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import BackgroundTasks
import LukasKit
import UserNotifications

/// Asks the server now and then whether something waits. iOS decides when that happens.
/// No arguments, recipient names or message text on the lock screen.
enum Reminders {
    static let task = "digital.hareb.lukas.refresh"

    static let approvalCategory = "lukas.approval"
    static let allowOnce = "lukas.allowOnce"
    static let routineCategory = "lukas.routine"
    static let prepare = "lukas.prepareRoutine"
    static let deny = "lukas.deny"

    static func registerActions() {
        let yes = UNNotificationAction(identifier: allowOnce, title: t("Approve once", "Einmal genehmigen"),
                                       options: [.authenticationRequired, .foreground])
        let no = UNNotificationAction(identifier: deny, title: t("Decline", "Ablehnen"),
                                      options: [.authenticationRequired, .foreground, .destructive])
        let category = UNNotificationCategory(identifier: approvalCategory, actions: [yes, no], intentIdentifiers: [], options: [])
        let start = UNNotificationAction(identifier: prepare, title: t("Open draft", "Entwurf öffnen"),
                                         options: [.authenticationRequired, .foreground])
        let routine = UNNotificationCategory(identifier: routineCategory, actions: [start], intentIdentifiers: [], options: [])
        UNUserNotificationCenter.current().setNotificationCategories([category, routine])
    }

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
              !code.isEmpty else { return }
        let service = HTTPLukas(address: address, code: code, language: AppLanguage.code)
        guard let waiting = try? await service.waiting() else { return }
        guard defaults.bool(forKey: "remind"), defaults.string(forKey: "server") == text else { return }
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
        if waiting.gesamt.freigaben > 0, let requests = try? await service.approvals(conversation: nil),
           let request = requests.first(where: { $0.isOpen && $0.expiresAt > .now }),
           let reference = request.notificationRef {
            content.categoryIdentifier = approvalCategory
            content.userInfo = ["kind": "decision", "reference": reference]
            let label = reference.hasPrefix("other.") || reference.hasPrefix("connector.")
                ? t("Review action", "Aktion prüfen") : ToolLabels.label(request.tool, .request, language: AppLanguage.code)
            content.body = t("Approval #", "Freigabe #") + String(request.id) + " · " + label
        }
        guard defaults.bool(forKey: "remind"), defaults.string(forKey: "server") == text else { return }
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "waiting", content: content, trigger: nil))
    }
}

struct ApprovalTap: Identifiable {
    let id = UUID()
    let reference: String
    let decision: ApprovalDecision?
    let deadline = Date.now.addingTimeInterval(90)
}

/// A tap on the notification opens the inbox, or the conversation with the answer.
@MainActor
final class NotificationTaps: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationTaps()

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let request = response.notification.request, id = request.identifier, content = request.content.userInfo
        let action = response.actionIdentifier
        let skill = (content["skill"] as? String).flatMap(UUID.init(uuidString:))
        let revision = content["revision"] as? Int
        let routine = request.content.categoryIdentifier == Reminders.routineCategory
        let reference = request.content.categoryIdentifier == Reminders.approvalCategory && content["kind"] as? String == "decision"
            ? content["reference"] as? String : nil
        let conversation = content["kind"] as? String == "answer" ? content["conversation"] as? Int : nil
        Task { @MainActor in
            let app = AppState.shared
            if id.hasPrefix(SkillReturn.prefix) {
                if routine, let skill, let revision, action == Reminders.prepare || action == UNNotificationDefaultActionIdentifier {
                    SkillReturn.tapped(id: id, skill: skill, revision: revision)
                }
                return
            }
            if let reference {
                guard app.reminds, !app.isDemo, !app.isHosted, !app.isSignedOut, app.service != nil else { return }
                let decision: ApprovalDecision? = action == Reminders.allowOnce ? .once : action == Reminders.deny ? .deny : nil
                app.approvalTap = ApprovalTap(reference: reference, decision: decision)
                app.tab = .inbox
                return
            }
            guard let conversation else { app.tab = app.isHosted ? .goals : .inbox; return }
            if app.chat?.conversationId == conversation { app.tab = .chat } else { app.open(conversation) }
        }
        done()
    }
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        if notification.request.content.categoryIdentifier == Reminders.routineCategory {
            done([.banner, .list])
            return
        }
        done(notification.request.content.categoryIdentifier == Reminders.approvalCategory ? [.banner, .list, .badge] : [.badge])
    }
}
