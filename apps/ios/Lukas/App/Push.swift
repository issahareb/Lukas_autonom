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
    private static var ticket: String? {
        get { UserDefaults.standard.string(forKey: "ticket") }
        set { UserDefaults.standard.set(newValue, forKey: "ticket") }
    }

    /// Runs on every return to the app and does something once.
    static func begin() {
        let app = AppState.shared
        guard app.reminds, AppState.hosted != nil, let service = app.service, !service.isDemo, told != ObjectIdentifier(service) else { return }
        told = ObjectIdentifier(service)
        UIApplication.shared.registerForRemoteNotifications()
    }

    static func got(_ token: Data) async {
        let app = AppState.shared
        guard app.reminds, let desk = AppState.hosted, let service = app.service, !service.isDemo else { return }
        do {
            let new = try await LukasCloud(address: desk, language: AppLanguage.code).register(phone: token, ticket: ticket)
            // Switched off or moved to another Lukas in the meantime.
            guard app.reminds, app.service === service else { return }
            ticket = new
            try await service.ring(new)
            app.ringsAtOnce = true
        } catch {
            // An older server does not know this. Everything else is worth another try.
            if case LukasError.server(let status, _) = error, status == 404 { app.ringsAtOnce = false } else { told = nil }
        }
    }
    static func failed() { AppState.shared.ringsAtOnce = false }

    /// Nobody rings this phone any more. Also runs while the state of the app is still being built.
    static func end() {
        told = nil
        guard let old = ticket, let desk = AppState.hosted else { return }
        ticket = nil
        Task { try? await LukasCloud(address: desk, language: AppLanguage.code).forget(ticket: old) }
    }

    /// The app goes away while he answers. Then he rings when he is done.
    static func leave() {
        let app = AppState.shared
        guard app.ringsAtOnce, let ticket, let service = app.service, let chat = app.chat, chat.isBusy, let conversation = chat.conversationId else { return }
        stay(.invalid)
        stay(UIApplication.shared.beginBackgroundTask { stay(.invalid) })
        Task { try? await service.ring(ticket, whenAnsweredIn: conversation); stay(.invalid) }
    }
    /// The little time iOS gives for this. A new one ends the one before.
    private static var time = UIBackgroundTaskIdentifier.invalid
    private static func stay(_ new: UIBackgroundTaskIdentifier) {
        if time != .invalid { UIApplication.shared.endBackgroundTask(time) }
        time = new
    }
}

final class PushDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) { Task { await Push.got(token) } }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { Push.failed() }
}
