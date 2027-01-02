// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import UIKit

/// Notifications that arrive at once. Apple gives this phone an address, the L.U.K.A.S. service turns it into a
/// ticket, and the Lukas of this app rings with it: the hosted one or a server of one's own. Where that does not
/// work, the app keeps looking from time to time (Reminders).
@MainActor
enum Push {
    /// The Lukas that was told in this run of the app.
    private static var told: ObjectIdentifier?
    private static var generation = UUID()
    private static var registration: Task<Void, Never>?
    private static var ticket: String? {
        get { UserDefaults.standard.string(forKey: "ticket") }
        set { UserDefaults.standard.set(newValue, forKey: "ticket") }
    }

    /// Runs on every return to the app and does something once.
    static func begin() {
        let app = AppState.shared
        guard app.reminds, app.supportsReminders, UIApplication.shared.applicationState != .background,
              AppState.hosted != nil, let service = app.service, told != ObjectIdentifier(service) else { return }
        told = ObjectIdentifier(service)
        UIApplication.shared.registerForRemoteNotifications()
    }

    static func got(_ token: Data) {
        // Registering the same APNs token twice can invalidate the other ticket.
        // Finish a previous registration before binding the current session.
        let prior = registration, attempt = generation
        registration = Task {
            await prior?.value
            guard attempt == generation else { return }
            await register(token, attempt: attempt)
        }
    }

    private static func register(_ token: Data, attempt: UUID) async {
        let app = AppState.shared
        guard app.reminds, app.supportsReminders, let desk = AppState.hosted,
              let service = app.service, told == ObjectIdentifier(service) else { return }
        let relay = LukasCloud(address: desk, language: AppLanguage.code)
        do {
            let new = try await relay.register(phone: token, ticket: ticket)
            guard generation == attempt, app.reminds, app.service === service else {
                try? await relay.forget(ticket: new)
                return
            }
            ticket = new
            try await service.ring(new)
            guard generation == attempt, app.reminds, app.service === service else { return }
            app.ringsAtOnce = true
        } catch {
            guard generation == attempt, app.service === service else { return }
            app.ringsAtOnce = false
            // An older server does not know this. Everything else is worth another try.
            if case LukasError.server(let status, _) = error, status == 404 { return }
            told = nil
        }
    }

    static func failed() {
        generation = UUID()
        told = nil
        AppState.shared.ringsAtOnce = false
    }

    /// Nobody rings this phone any more. Also runs while the state of the app is still being built.
    static func end() {
        if told != nil || ticket != nil { UIApplication.shared.unregisterForRemoteNotifications() }
        generation = UUID()
        told = nil
        guard let old = ticket, let desk = AppState.hosted else { return }
        ticket = nil
        Task { try? await LukasCloud(address: desk, language: AppLanguage.code).forget(ticket: old) }
    }

    /// The app goes away while he answers. Then he rings when he is done.
    static func leave() {
        let app = AppState.shared
        guard app.reminds, app.supportsReminders, app.ringsAtOnce, app.notifyFinishedAnswers,
              let ticket, let service = app.service, let chat = app.chat, chat.isBusy, let conversation = chat.conversationId else { return }
        stay(.invalid)
        stay(UIApplication.shared.beginBackgroundTask { stay(.invalid) })
        let attempt = generation
        Task {
            defer { stay(.invalid) }
            guard attempt == generation, app.service === service, app.reminds, app.notifyFinishedAnswers else { return }
            try? await service.ring(ticket, whenAnsweredIn: conversation)
        }
    }
    /// The little time iOS gives for this. A new one ends the one before.
    private static var time = UIBackgroundTaskIdentifier.invalid
    private static func stay(_ new: UIBackgroundTaskIdentifier) {
        if time != .invalid { UIApplication.shared.endBackgroundTask(time) }
        time = new
    }
}

final class PushDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { Push.got(token) }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { Push.failed() }
}
