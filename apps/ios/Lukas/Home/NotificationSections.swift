// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UserNotifications

/// iOS controls delivery. Activity, optional skill reminders and email are separate choices.
struct NotificationSections: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var requesting = false

    var body: some View {
        Section {
            LabeledContent(t("iOS notifications", "iOS-Mitteilungen"), value: status)
                .accessibilityIdentifier("notification-status")
                .task { await app.refreshNotifications() }
            if app.notificationStatus == .notDetermined {
                if app.supportsReminders {
                    Button(t("Allow notifications", "Mitteilungen erlauben")) {
                        requesting = true
                        Task {
                            defer { requesting = false }
                            await app.requestNotifications()
                        }
                    }.disabled(requesting).accessibilityIdentifier("notification-request")
                }
            } else if app.notificationStatus != nil {
                Button(app.notificationStatus == .denied
                       ? t("Open notification settings", "Mitteilungen in iOS öffnen")
                       : t("Banners, sounds & badges", "Banner, Töne & Kennzeichen")) {
                    if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                }.accessibilityIdentifier("notification-settings")
            }
        } header: { Text(t("On this iPhone", "Auf diesem iPhone")) } footer: {
            if app.supportsReminders, app.notificationStatus == .notDetermined {
                Text(app.isHosted
                    ? t("Allow notifications for updates on your work.", "Mit deiner Erlaubnis informiert dich Lukas über fertige Ergebnisse.")
                    : t("Once allowed, Lukas alerts you to approval requests and new inbox items.",
                        "Sobald du Mitteilungen erlaubst, meldet Lukas offene Freigaben und neue Einträge im Posteingang."))
            }
        }
        if app.supportsReminders, let permission = app.notificationStatus, Reminders.permitted(permission) {
            activity
        }
        if let cloud = app.cloud, let account = app.account, !account.isLoose, !app.isSignedOut {
            Section(t("Skill reminders", "Skill-Erinnerungen")) {
                ReturnChoice(cloud: cloud, account: account.id).id(account.id)
            }
            if account.news == true { NewsSection() }
        }
        if !app.isSignedOut, !app.isHosted || app.account?.isFree == false {
            Section {
                Button {
                    app.tab = app.isHosted ? .goals : .inbox
                } label: {
                    Label(app.isHosted ? t("View jobs", "Aufträge ansehen") : t("Open inbox", "Posteingang öffnen"),
                          systemImage: app.isHosted ? "calendar" : "tray")
                }.accessibilityIdentifier("notification-inbox")
            }
        }
    }

    private var activity: some View {
        Section {
            Toggle(activityTitle, isOn: Binding(get: { app.reminds }, set: { app.setReminders($0) }))
                .accessibilityIdentifier("notification-activity")
            if app.reminds, app.ringsAtOnce, !app.onlyAnswerNotifications {
                Toggle(t("Also when a reply is ready", "Auch bei fertigen Antworten"),
                       isOn: Binding(get: { app.notifyFinishedAnswers }, set: { app.setAnswerNotifications($0) }))
                    .accessibilityIdentifier("notification-answers")
            }
        } header: {
            Text(t("Activity", "Aktivität"))
        } footer: {
            if app.reminds {
                if app.ringsAtOnce {
                    Text(app.isHosted
                        ? t("Lukas and Apple deliver alerts without message text. Reply alerts apply when you leave a chat while Lukas is working.",
                            "Lukas und Apple übermitteln Hinweise ohne Nachrichtentext. Antwortmeldungen gelten, wenn du die App während der Bearbeitung verlässt.")
                        : t("For approvals, Lukas and Apple receive the action type and reference without recipients or message text. Hold to approve once or decline. Review sensitive actions in the app.",
                            "Bei Freigaben erhalten Lukas und Apple Aktionsart und Kennung, ohne Empfänger oder Nachrichtentext. Gedrückt halten, um einmal zuzustimmen oder abzulehnen. Sensible Aktionen prüfst du in der App."))
                } else if app.onlyAnswerNotifications {
                    Text(t("Push is not connected. Reply alerts need an active push connection.",
                           "Ohne Push-Verbindung kommen aktuell keine Antwortmeldungen an."))
                } else {
                    Text(t("iOS checks periodically in the background. Notifications can be delayed.",
                           "iOS prüft in Abständen im Hintergrund. Hinweise können später eintreffen."))
                }
            }
        }
    }

    private var activityTitle: String {
        if !app.isHosted { return t("Approvals & inbox", "Freigaben & Posteingang") }
        if app.onlyAnswerNotifications { return t("Reply notifications", "Fertige Antworten") }
        return t("Job notifications", "Abgeschlossene Aufträge")
    }

    private var status: String {
        guard let status = app.notificationStatus else { return t("Checking…", "Wird geprüft …") }
        switch status {
        case .notDetermined: return t("Not set up", "Nicht eingerichtet")
        case .denied: return t("Off", "Aus")
        case .authorized: return t("Allowed", "Erlaubt")
        case .provisional: return t("Quiet", "Leise")
        case .ephemeral: return t("Temporary", "Vorübergehend")
        @unknown default: return t("Unknown", "Unbekannt")
        }
    }
}
