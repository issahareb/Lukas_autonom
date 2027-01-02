// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UserNotifications

/// A change of connection discards pushed pages, search text and pending account dialogs.
struct SettingsView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        SettingsIndex().id(app.service.map { ObjectIdentifier($0) })
    }
}

private struct SettingsIndex: View {
    @Environment(AppState.self) private var app
    @State private var query = ""
    @State private var asksToLeave = false
    @FocusState private var searching: Bool

    var body: some View {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let pages = SettingsPage.allCases.filter { $0.visible(in: app) && $0.matches(term, in: app) }
        NavigationStack {
            Form {
                Section { search }.plainRow()
                if app.isDemo && term.isEmpty { Section { DemoNote() }.plainRow() }
                ForEach(SettingsPage.Grouping.allCases, id: \.self) { grouping in
                    let matches = pages.filter { $0.group == grouping }
                    if !matches.isEmpty {
                        Section {
                            ForEach(matches, id: \.self) { page in
                                NavigationLink { SettingsDetail(page: page) } label: {
                                    row(page)
                                }
                                .accessibilityIdentifier("settings-" + page.rawValue)
                            }
                        }.listRowBackground(Color.card)
                    }
                }
                if term.isEmpty || leave.localizedStandardContains(term) {
                    Section {
                        Button(leave, role: .destructive) { asksToLeave = true }
                            .accessibilityIdentifier("leave")
                    }.listRowBackground(Color.card)
                } else if pages.isEmpty {
                    Section { ContentUnavailableView.search(text: term) }.plainRow()
                }
            }
            .settingsLayout(t("Settings", "Einstellungen"), large: true)
            .task(id: app.tab) {
                guard app.tab == .settings else { searching = false; return }
                guard app.isHosted else { return }
                try? await app.loadOffer()
                await app.readAccount()
                await app.readNews()
            }
        }
        .confirmationDialog(leaveQuestion, isPresented: $asksToLeave, titleVisibility: .visible) {
            Button(app.isDemo ? t("Leave", "Verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Trennen"), role: .destructive) {
                app.signOut()
            }.accessibilityIdentifier("leave-now")
        } message: {
            if app.account?.isLoose == true {
                Text(t("Add a sign-in first if you want to keep access to this account.",
                       "Füge zuerst eine Anmeldung hinzu, wenn du weiter auf dieses Konto zugreifen möchtest."))
            } else if app.isHosted {
                Text(t("Local account data will be removed. Your conversations stay in your account.",
                       "Die lokalen Kontodaten werden entfernt. Deine Gespräche bleiben in deinem Konto."))
            } else if !app.isDemo {
                Text(t("The access code and local files will be removed. Your data stays on your server.",
                       "Zugangscode und lokale Dateien werden entfernt. Deine Daten bleiben auf deinem Server."))
            }
        }
    }

    private var search: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(.muted).accessibilityHidden(true)
            TextField(t("Search settings", "Einstellungen suchen"), text: $query)
                .textInputAutocapitalization(.never).autocorrectionDisabled().focused($searching)
                .submitLabel(.search).onSubmit { searching = false }
                .accessibilityIdentifier("settings-search")
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.muted).frame(width: 44, height: 44)
                }.buttonStyle(.plain).accessibilityLabel(t("Clear search", "Suche leeren"))
            }
        }
        .padding(.leading, 16).padding(.trailing, 6).frame(minHeight: 46)
        .background(Color.sunken, in: .capsule)
    }

    private func row(_ page: SettingsPage) -> some View {
        HStack(spacing: 14) {
            if page == .lukas {
                Image(uiImage: HeadPicture.of(.happy, Look.shared.accent)).resizable().scaledToFit()
                    .frame(width: 34, height: 34).accessibilityHidden(true)
            } else {
                Image(systemName: page.symbol).font(.body.weight(.medium)).foregroundStyle(.glowText)
                    .frame(width: 34, height: 34)
                    .background(Color.glowSoft, in: .rect(cornerRadius: 11)).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 3) {
                Text(page.title).font(.body.weight(.medium)).foregroundStyle(.ink)
                if let detail = page.summary(in: app) {
                    Text(detail).font(.subheadline).foregroundStyle(.muted)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            if page == .personalization {
                Spacer(minLength: 0)
                Circle().fill(Color.glow).stroke(Color.line).frame(width: 19, height: 19).accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44).padding(.vertical, page == .profile ? 6 : 1)
        .accessibilityElement(children: .combine)
    }

    private var leave: String {
        app.isDemo ? t("Leave the demo", "Demo verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Verbindung trennen")
    }
    private var leaveQuestion: String {
        if app.isDemo { return t("Leave the demo?", "Demo verlassen?") }
        if app.isHosted { return t("Sign out?", "Abmelden?") }
        let host = app.address?.host ?? ""
        return t("Disconnect from \(host)?", "Verbindung zu \(host) trennen?")
    }
}

/// Search uses locally available features and labels only. Never fetch a profile or index user content.
enum SettingsPage: String, CaseIterable {
    case profile, notifications, personalization, lukas, connections, security, privacy, storage, admin, about
    enum Grouping: CaseIterable { case account, everyday, protection, support }
    var group: Grouping {
        switch self {
        case .profile: .account
        case .notifications, .personalization, .lukas, .connections: .everyday
        case .security, .privacy, .storage: .protection
        case .admin, .about: .support
        }
    }
    var title: String {
        switch self {
        case .profile: t("Profile", "Profil")
        case .notifications: t("Notifications", "Benachrichtigungen")
        case .personalization: t("Personalization", "Personalisierung")
        case .lukas: "Lukas"
        case .connections: t("Connections", "Verbindungen")
        case .security: t("Security", "Sicherheit")
        case .privacy: t("Privacy & data", "Datenschutz & Daten")
        case .storage: t("Files & storage", "Dateien & Speicher")
        case .admin: t("Administration", "Verwaltung")
        case .about: t("Help & about", "Hilfe & Info")
        }
    }
    var symbol: String {
        switch self {
        case .profile: "person.crop.circle"
        case .notifications: "bell"
        case .personalization: "paintpalette"
        case .lukas: "brain"
        case .connections: "puzzlepiece.extension"
        case .security: "faceid"
        case .privacy: "hand.raised"
        case .storage: "folder"
        case .admin: "person.2"
        case .about: "questionmark.circle"
        }
    }

    @MainActor func visible(in app: AppState) -> Bool {
        switch self {
        case .personalization, .lukas, .about: true
        case .storage: app.isHosted && !app.isSignedOut && app.account != nil
        case .admin: app.isHosted && !app.isSignedOut && (app.account?.owner == true || app.account?.canGrantPlans == true)
        default: !app.isDemo
        }
    }

    @MainActor func summary(in app: AppState) -> String? {
        switch self {
        case .profile:
            guard app.isHosted else { return app.address?.host ?? "Personal" }
            guard let account = app.account else { return "Cloud" }
            let name = account.name.isEmpty ? (account.guest != nil ? t("Guest", "Gast") : "Cloud") : account.name
            return name + " · " + account.title
        case .notifications:
            guard app.supportsReminders, let status = app.notificationStatus else { return nil }
            if status == .denied { return t("Off in iOS", "In iOS deaktiviert") }
            if status == .notDetermined { return t("Set up push", "Push einrichten") }
            if !app.reminds { return t("Activity alerts off", "Aktivitätshinweise aus") }
            if app.onlyAnswerNotifications {
                return app.ringsAtOnce ? t("Replies", "Fertige Antworten") : t("Push unavailable", "Push nicht verbunden")
            }
            if app.isHosted { return t("Completed jobs", "Abgeschlossene Aufträge") }
            return t("Approvals and inbox", "Freigaben und Posteingang")
        case .lukas:
            if app.isDemo { return t("Model and thinking depth", "Modell und Denktiefe") }
            return app.isHosted && app.account?.isLoose != false ? t("Memory", "Gedächtnis") : t("Memory and skills", "Gedächtnis und Skills")
        default: return nil
        }
    }

    @MainActor func matches(_ term: String, in app: AppState) -> Bool {
        guard !term.isEmpty else { return true }
        let account = app.account
        let signedIn = account?.isLoose == false
        var words = title + " "
        switch self {
        case .profile:
            words += app.isHosted ? "Name Konto Account Anmeldung Login Abo Subscription Tarif Plan Pro Max E-Mail" : "Name Personal Firma Company Website Über mich About me"
            if signedIn { words += " Alias Erstellerprofil Creator" }
        case .notifications:
            words += "Push Mitteilungen Benachrichtigung Ton Sound Banner Badge Hinweise Alerts"
            if !app.isHosted { words += " Freigaben Approvals Posteingang Inbox" }
            if app.isHosted && !app.onlyAnswerNotifications { words += " Aufträge Jobs" }
            if app.supportsReminders { words += " Antworten Answers" }
            if signedIn { words += " Skills Erinnerungen Reminders" }
            if app.letters?.possible == true { words += " Newsletter E-Mail" }
        case .personalization:
            words += "Farbe Akzent colour color Icon Symbol Darstellung Design Erscheinungsbild Theme Hell Dunkel Light Dark Sprache Language"
            if !app.isDemo && account?.guest == nil { words += " Wetter Standort Weather Location Startseite Home" }
            if signedIn { words += " Interessen Schwerpunkt Themen Focus Topics Interests" }
        case .lukas:
            words += "Chat Vorschläge Leertaste Suggestions Space Vorlesen Tempo Stimme Read aloud Speed Voice Not-Stopp Emergency stop Verbrauch Usage"
            if app.choosesModel { words += " Modell Denktiefe Model Thinking Auto" }
            if !app.isDemo { words += " Gedächtnis Memory Wissen Erinnerungen Import" }
            if !app.isHosted || signedIn { words += " Skills" }
            if signedIn { words += " Vorschlagen Suggest Lernen Learning Automatisch Automatic" }
            if !app.isHosted && !app.isDemo { words += " Agenten Agents" }
        case .connections:
            words += "Server Plugins"
            if !app.isHosted || signedIn { words += " Postfach E-Mail Mailbox" }
            if account?.ownKeys != nil { words += " API Schlüssel Keys" }
            if !app.isHosted || account?.phoneRequests == true { words += " Telefon Rufnummer Phone" }
        case .security:
            words += "Face ID FaceID Sperre App lock Passcode Gerätecode"
            if !app.isHosted { words += " Freigaben Geld Verträge Löschen Approvals Money Delete" }
        case .privacy:
            words += "KI Anbieter AI Provider Empfänger Recipients Permission Freigabe"
            if app.isHosted { words += " Export Konto löschen Delete account Widerruf Revoke" }
            if account?.computer != nil { words += " Computer leeren Empty" }
            if signedIn { words += " Forschung Produktverbesserung Tarifvergleich Research" }
            if !app.isHosted { words += " Audio OpenAI Stimme Voice" }
        case .storage:
            words += "Files Upload Storage Anhänge Attachments"
            if account?.personalHistory == true { words += " Archiv Archive Verlauf History" }
        case .admin:
            if account?.canGrantPlans == true { words += " Testzugänge Temporary access" }
            if account?.owner == true {
                words += " Freunde einladen Invite friends A/B-Auswertung Experiment results"
                if account?.news == true { words += " Newsletter E-Mail" }
                if account?.phoneRequests == true { words += " Rufnummernanträge Phone" }
            }
        case .about:
            words += "Version Kontakt Contact Support Quellcode Source Startmessung Startup"
            if app.isDemo { words += " Privacy Datenschutz" }
            else { words += " Diagnose Diagnostics Protokoll" }
        }
        let tokens = term.split { $0.isWhitespace || $0 == "-" || $0 == "‑" || $0 == "–" }
        return !tokens.isEmpty && tokens.allSatisfy { words.localizedStandardContains(String($0)) }
    }
}

extension View {
    func settingsLayout(_ title: String, large: Bool = false) -> some View {
        scrollContentBackground(.hidden).background(Color.paper).tint(.glowText)
            .scrollDismissesKeyboard(.interactively)
            .contentMargins(.top, 6, for: .scrollContent).listSectionSpacing(18).solidTopEdge().floatingBottom {}
            .navigationTitle(title).navigationBarTitleDisplayMode(large ? .large : .inline)
    }
}
