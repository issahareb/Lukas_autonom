// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import LukasKit
import UserNotifications
import SwiftUI

struct RoutineTap: Equatable {
    let account: UUID
    let skill: UUID
    let revision: Int
    let deadline = Date.now.addingTimeInterval(120)
}

@MainActor
enum SkillReturn {
    static let key = "skillReturnAccount"
    nonisolated static let prefix = "lukas.workflow."
    private static let center = UNUserNotificationCenter.current()
    private static let defaults = UserDefaults.standard
    private static var generation = UUID()
    private static var pending: Task<Void, Never>?
    private static var refreshed: Date?

    static func enabled(_ account: UUID) -> Bool { defaults.bool(forKey: ReturnWindow.preference(account)) }

    static func permitted(_ settings: UNNotificationSettings) -> Bool {
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: true
        default: false
        }
    }

    private static func removeNotification() {
        ReturnWindow.record(nil, in: defaults, now: .now)
        if let id = defaults.string(forKey: "skillReturnID") {
            center.removePendingNotificationRequests(withIdentifiers: [id])
            center.removeDeliveredNotifications(withIdentifiers: [id])
            defaults.removeObject(forKey: "skillReturnID")
        }
    }

    // Called by AppState.forget() during launch as well. Using the singleton
    // here would re-enter its own one-time initialization.
    static func cancel(in app: AppState) {
        pending?.cancel()
        generation = UUID()
        refreshed = nil
        removeNotification()
        defaults.removeObject(forKey: key)
        defaults.removeObject(forKey: "skillReturnTarget")
        app.routineTap = nil
    }

    private static func current(_ cloud: LukasCloud, _ account: UUID) -> Bool {
        let app = AppState.shared
        return app.cloud === cloud && app.account?.id == account && app.account?.isLoose == false &&
            !app.isSignedOut && enabled(account)
    }

    static func schedule(_ cloud: LukasCloud, account: UUID, force: Bool = false) {
        guard enabled(account) else {
            if defaults.string(forKey: key) == account.uuidString { cancel(in: AppState.shared) }
            return
        }
        guard current(cloud, account) else { return }
        if defaults.string(forKey: key) != account.uuidString {
            cancel(in: AppState.shared)
            defaults.set(account.uuidString, forKey: key)
        }
        let recentlyLoaded = !force && (refreshed.map { Date.now.timeIntervalSince($0) < 300 } ?? false)
        if force { refreshed = nil }
        pending?.cancel()
        let token = UUID()
        generation = token
        pending = Task {
            let settings = await center.notificationSettings()
            guard token == generation, current(cloud, account) else { return }
            guard permitted(settings) else { cancel(in: AppState.shared); return }
            if recentlyLoaded { return }
            // A transient network error must not erase a valid reminder.
            guard let items = try? await cloud.routines(), token == generation, current(cloud, account) else { return }
            refreshed = .now
            let now = Date.now
            let lastUsed = ReturnWindow.lastUsed(in: defaults, now: now)
            let choices = items.compactMap { item -> (LukasCloud.Routine, Date)? in
                guard let date = ReturnWindow.next(item.uses, now: now, lastUsed: lastUsed) else { return nil }
                return (item, date)
            }
            guard let (routine, when) = choices.min(by: { $0.1 < $1.1 }) else {
                removeNotification()
                return
            }
            let content = UNMutableNotificationContent()
            content.title = "L.U.K.A.S."
            content.categoryIdentifier = Reminders.routineCategory
            content.sound = nil
            let name = routine.title.split(whereSeparator: { $0.isNewline }).joined(separator: " ").prefix(80)
            let personal = !AppState.shared.locksWithFaceID && settings.showPreviewsSetting == .whenAuthenticated
            let weekday = Calendar.current.component(.weekday, from: when)
            let weekly = routine.uses.filter { Calendar.current.component(.weekday, from: $0) == weekday }
            let day = when.formatted(.dateTime.weekday(.wide).locale(AppLanguage.locale))
            if personal && Set(weekly.map { Calendar.current.startOfDay(for: $0) }).count >= 2 {
                content.body = t("You usually use “\(name)” on \(day)s. Shall I prepare it?",
                                 "Du nutzt „\(name)“ oft am \(day). Soll ich das für dich vorbereiten?")
            } else if personal {
                content.body = t("Time for “\(name)” again? Shall I prepare it?", "Wieder Zeit für „\(name)“? Soll ich das für dich vorbereiten?")
            } else {
                content.body = t("It's time for one of your usual tasks. Open a draft?", "Eine deiner regelmäßigen Aufgaben steht wieder an. Entwurf öffnen?")
            }
            content.userInfo = ["skill": routine.id.uuidString, "revision": routine.revision]
            let time = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: when)
            let id = prefix + token.uuidString
            let request = UNNotificationRequest(identifier: id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: time, repeats: false))
            // Reserve before yielding. A superseding task can cancel this exact
            // request without ever forgetting today's already elapsed slot.
            removeNotification()
            guard when > .now else { refreshed = nil; return }
            defaults.set(id, forKey: "skillReturnID")
            ReturnWindow.record(when, in: defaults, now: .now)
            do { try await center.add(request) } catch {
                if token == generation { removeNotification(); refreshed = nil }
                return
            }
            guard token == generation, current(cloud, account) else {
                center.removePendingNotificationRequests(withIdentifiers: [id])
                return
            }
        }
    }

    static func tapped(id: String, skill: UUID, revision: Int) {
        let app = AppState.shared
        guard id == defaults.string(forKey: "skillReturnID"), app.isHosted, !app.isSignedOut,
              let account = defaults.string(forKey: key).flatMap(UUID.init(uuidString:)), enabled(account),
              app.account == nil || app.account?.id == account else { return }
        app.routineTap = RoutineTap(account: account, skill: skill, revision: revision)
    }

    static func open(_ tap: RoutineTap) async {
        let app = AppState.shared
        guard let cloud = app.cloud, current(cloud, tap.account), !app.isLocked else { return }
        let items = try? await cloud.routines()
        guard !Task.isCancelled, app.routineTap == tap, current(cloud, tap.account), !app.isLocked else { return }
        app.routineTap = nil
        guard tap.deadline > .now, let item = items?.first(where: { $0.id == tap.skill && $0.revision == tap.revision }),
              !item.title.contains(where: { $0.isNewline }) else {
            app.farewell = t("Couldn't confirm this routine. Check your skills.", "Ich konnte diese Routine gerade nicht bestätigen. Schau unter Skills nach.")
            return
        }
        guard let chat = app.chat, WorkflowEntry.canStart(chat), app.voice == nil, app.brain.entry == nil else {
            app.farewell = t("Finish your current task first. You can start the routine in Skills.",
                             "Schließe zuerst deine aktuelle Aufgabe ab. Die Routine kannst du unter Skills starten.")
            return
        }
        app.showsChats = false
        app.newChat()
        app.chat?.draft = "/skill " + item.title + "\n"
        app.diagnostics.record(.templateStarted)
    }
}

struct ReturnChoice: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    let cloud: LukasCloud
    let account: UUID
    @AppStorage private var decision: Bool?
    @State private var allowed = false
    @State private var refused = false
    @State private var waiting = false

    init(cloud: LukasCloud, account: UUID) {
        self.cloud = cloud
        self.account = account
        _decision = AppStorage(ReturnWindow.preference(account))
    }

    private func choose(_ on: Bool) {
        guard !waiting, app.account?.id == account, app.cloud === cloud else { return }
        decision = on
        if !on { SkillReturn.cancel(in: app); return }
        waiting = true
        Task {
            defer { waiting = false }
            let granted = await Reminders.allow()
            guard app.account?.id == account, app.cloud === cloud, decision == true else { return }
            allowed = granted
            refused = !granted
            if granted { SkillReturn.schedule(cloud, account: account, force: true) }
        }
    }

    var body: some View {
        Group {
            if decision == nil {
                Text(t("Remind you about recurring skills?", "Soll Lukas dich an regelmäßige Skills erinnern?"))
                HStack {
                    Button(t("Yes, remind me", "Ja, erinnern")) { choose(true) }
                        .accessibilityIdentifier("routine-allow")
                    Spacer()
                    Button(t("No thanks", "Nein, danke")) { choose(false) }
                        .accessibilityIdentifier("routine-decline")
                }.buttonStyle(.borderless)
            } else {
                Toggle(t("Proactive reminders", "Proaktive Erinnerungen"),
                       isOn: Binding(get: { decision == true }, set: { choose($0) }))
                    .accessibilityIdentifier("routine-enabled")
            }
        }
        .disabled(waiting)
        .task(id: phase) {
            guard phase == .active else { return }
            let settings = await UNUserNotificationCenter.current().notificationSettings()
            guard !Task.isCancelled else { return }
            allowed = SkillReturn.permitted(settings)
            refused = settings.authorizationStatus == .denied
            if decision == true && allowed { SkillReturn.schedule(cloud, account: account) }
        }
        Text(t("At most once a day on this iPhone. A tap opens a draft. You decide when to send it.",
               "Höchstens einmal am Tag auf diesem iPhone. Ein Tipp öffnet einen Entwurf. Du entscheidest, wann du ihn abschickst.")).font(.footnote)
        if decision == true && refused {
            Text(t("Allow notifications in Settings.", "Erlaube Mitteilungen in den iPhone-Einstellungen.")).foregroundStyle(.secondary)
        }
    }
}
