// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The account, his colour, and everything the app may do on this phone.
struct SettingsView: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var asksToLeave = false
    @State private var asksForNotifications = false

    var body: some View {
        @Bindable var app = app
        NavigationStack {
            Form {
                if app.isDemo { Section { DemoNote() }.plainRow() }
                if !app.isDemo && !app.isSignedOut && (!app.isHosted || app.account?.guest == nil) {
                    HomeWeatherSection()
                    if let cloud = app.cloud, app.account?.isLoose == false {
                        Section(t("Plugins", "Plugins")) {
                            NavigationLink {
                                CloudMailboxView(cloud: cloud)
                            } label: {
                                Label(t("Mailbox", "E-Mail-Postfach"), systemImage: "envelope.fill")
                                    .foregroundStyle(.ink).tint(.blue)
                            }
                        }
                    }
                }
                Group {
                    Section {
                        NavigationLink { ColourPage() } label: {
                            HStack(spacing: 14) {
                                Image(uiImage: HeadPicture.of(.happy, Look.shared.accent)).resizable()
                                    .frame(width: 56, height: 56).accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(t("Appearance", "Erscheinungsbild")).font(.headline)
                                    Text(t("Lukas’ colour", "Lukas’ Farbe")).font(.subheadline).foregroundStyle(.muted)
                                }
                                Spacer(minLength: 0)
                                Circle().fill(Color.glow).stroke(Color.line).frame(width: 24, height: 24)
                                    .accessibilityHidden(true)
                            }.padding(.vertical, 8)
                        }
                        .accessibilityIdentifier("colour")
                    }
                    if app.isHosted {
                        AccountSections()
                        NewsSection()
                        Section {
                            Toggle(t("Lock the app with Face ID", "App mit Face ID sperren"), isOn: $app.locksWithFaceID)
                            if app.account?.isFree == false || app.reminds || app.offer?.push == true {
                                Toggle(app.offer?.push == true ? t("Tell me when an answer or a job is done", "Bescheid geben, wenn eine Antwort oder ein Auftrag fertig ist")
                                    : t("Tell me when a job is done", "Bescheid geben, wenn ein Auftrag fertig ist"), isOn: Binding(get: { app.reminds }, set: { remind($0) }))
                            }
                        } header: { Text(t("On this iPhone", "Auf diesem iPhone")) } footer: { if app.ringsAtOnce { Text(atOnce) } }
                        Section { NavigationLink(t("Who receives your messages", "Wer deine Nachrichten bekommt")) { recipients } }
                        if let cloud = app.cloud, let account = app.account, let modal = account.modal,
                           !modal.available.isEmpty || !modal.enabled.isEmpty {
                            Section {
                                NavigationLink {
                                    ModalPermissions(cloud: cloud, accountID: account.id)
                                } label: {
                                    Label(t("Optional processing with Modal", "Optionale Verarbeitung mit Modal"), systemImage: "cpu")
                                }
                            }
                        }
                        OwnSection()
                    } else if !app.isDemo {
                        Section(t("Your data", "Deine Daten")) { MemoryImportLink() }
                        Section {
                            Toggle(t("Lock the app with Face ID", "App mit Face ID sperren"), isOn: $app.locksWithFaceID)
                            Toggle(t("Face ID for money, access data and deleting", "Face ID bei Geld, Zugangsdaten und Löschen"), isOn: $app.confirmsWithFaceID)
                            Toggle(t("Tell me when something is waiting", "Bescheid geben, wenn etwas wartet"), isOn: Binding(get: { app.reminds }, set: { remind($0) }))
                        } header: { Text(t("On this iPhone", "Auf diesem iPhone")) } footer: {
                            if app.ringsAtOnce { Text(atOnce) } else { Text(t("iOS checks periodically. Hold a request to approve once or decline. Sensitive actions open for review.",
                                   "iOS prüft in Abständen. Halte die Mitteilung gedrückt, um einmal zu genehmigen oder abzulehnen. Heikle Aktionen öffnest du zur Prüfung.")) }
                        }
                        Section(t("Connection", "Verbindung")) {
                            LabeledContent(t("Server", "Server"), value: app.address?.host ?? "")
                            NavigationLink(t("Who receives your messages", "Wer deine Nachrichten bekommt")) { recipients }
                        }
                    }
                    Section(t("About the app", "Über die App")) {
                        if !app.isDemo {
                            NavigationLink(t("Diagnostics", "Diagnose")) { DiagnosticsView(journal: app.diagnostics) }
                        }
                        link(t("Help and contact", "Hilfe und Kontakt"), Links.support)
                        link(t("Privacy", "Datenschutz"), Links.privacy)
                        link(t("Source code (AGPL-3.0)", "Quellcode (AGPL-3.0)"), Links.source)
                        NavigationLink(t("Startup timings", "Startmessung")) { StartupReport() }
                            .accessibilityIdentifier("startup-report")
                        LabeledContent(t("Version", "Version"), value: version)
                    }
                    Section {
                        Button(leave, role: .destructive) { asksToLeave = true }
                            .accessibilityIdentifier("leave")
                    }
                }
                .listRowBackground(Color.card)
            }
            .scrollContentBackground(.hidden).background(Color.paper).tint(.glowText)
            .contentMargins(.top, 6, for: .scrollContent).listSectionSpacing(18).solidTopEdge().floatingBottom {}
            .navigationTitle(t("Settings", "Einstellungen")).navigationBarTitleDisplayMode(.large)
            .task(id: app.tab) { if app.tab == .settings { try? await app.loadOffer(); await app.readAccount(); await app.readNews() } }
        }
        .alert(t("Notifications are switched off for this app.", "Mitteilungen sind für diese App ausgeschaltet."), isPresented: $asksForNotifications) {
            Button(t("Open settings", "Einstellungen öffnen")) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        }
        .confirmationDialog(app.isDemo ? t("Leave the demo?", "Demo verlassen?") : app.isHosted ? t("Sign out?", "Abmelden?") : t("Disconnect from \(app.address?.host ?? "")?", "Verbindung zu \(app.address?.host ?? "") trennen?"),
                            isPresented: $asksToLeave, titleVisibility: .visible) {
            Button(app.isDemo ? t("Leave", "Verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Trennen"), role: .destructive) { app.signOut() }.accessibilityIdentifier("leave-now")
        } message: {
            if app.account?.isLoose == true {
                Text(t("You have no sign-in yet, so you could not come back to this Lukas. Add one first if you want to keep him.", "Du hast noch keine Anmeldung und kämst zu diesem Lukas nicht zurück. Füge vorher eine hinzu, wenn du ihn behalten möchtest."))
            } else if app.isHosted {
                Text(t("Everything is removed from this iPhone. Your account keeps your conversations for the next time.", "Von diesem iPhone verschwindet alles. Dein Konto behält deine Gespräche für das nächste Mal."))
            } else if !app.isDemo {
                Text(t("The access code and all files are removed from this iPhone. Your server keeps its data. You can delete single conversations in the list.",
                       "Zugangscode und alle Dateien verschwinden von diesem iPhone. Dein Server behält seine Daten. Einzelne Gespräche löschst du in der Liste."))
            }
        }
    }

    private var recipients: some View {
        ScrollView { Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: app.isHosted).padding(24) }
            .floatingBottom {}
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("Recipients", "Empfänger")).navigationBarTitleDisplayMode(.inline)
    }

    private func link(_ title: String, _ url: URL) -> some View {
        Link(destination: url) {
            HStack { Text(url == Links.source ? t("Server source (AGPL-3.0)", "Server-Quellcode (AGPL-3.0)") : title).foregroundStyle(.ink); Spacer(); Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(.muted) }
        }
    }

    private var atOnce: String {
        if app.isHosted { return t("Via L.U.K.A.S. and Apple, without message text.", "Über L.U.K.A.S. und Apple, ohne Nachrichtentext.") }
        return t("L.U.K.A.S. and Apple receive the action type and request reference, without recipients or message text. Hold the notification to approve once or decline. Sensitive actions open for review.",
                 "L.U.K.A.S. und Apple erhalten Aktionsart und Freigabekennung, ohne Empfänger oder Nachrichtentext. Halte die Mitteilung gedrückt, um einmal zu genehmigen oder abzulehnen. Heikle Aktionen öffnest du zur Prüfung.")
    }
    private var leave: String { app.isDemo ? t("Leave the demo", "Demo verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Verbindung trennen") }

    private var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
    }

    private func remind(_ wanted: Bool) {
        guard wanted else { app.reminds = false; app.ringsAtOnce = false; Reminders.cancel(); Push.end(); return }
        Task {
            if await Reminders.allow() { app.reminds = true; Reminders.plan(); Push.begin() } else { asksForNotifications = true }
        }
    }
}

private struct ModalPermissions: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let accountID: UUID
    @State private var changing: String?
    @State private var failure: String?

    var body: some View {
        Form {
            if let account = app.account, account.id == accountID, let grant = account.modal {
                Section {
                    Text(t("Choose which data Lukas may send to Modal. Processing runs in the European Economic Area. Modal may store technical logs in the US. You can turn each permission off for future requests.",
                           "Du entscheidest, welche Daten Lukas an Modal senden darf. Die Verarbeitung läuft im Europäischen Wirtschaftsraum. Modal kann technische Protokolle in den USA speichern. Jede Freigabe lässt sich für künftige Anfragen widerrufen."))
                }
                Section {
                    option("background", t("Website previews and scheduled summaries", "Website-Vorschauen und geplante Zusammenfassungen"), grant)
                    option("embed", t("Index saved memories", "Gespeicherte Erinnerungen für die Suche aufbereiten"), grant)
                } header: { Text(t("Automatic processing", "Automatische Verarbeitung")) }
                footer: {
                    Text(t("Lukas sends the website text, the text supplied in a scheduled summary or the memory being indexed, depending on your selection.",
                           "Je nach Freigabe übermittelt Lukas den Webseitentext, den Text im geplanten Auftrag oder die jeweilige Erinnerung."))
                }
                Section {
                    option("whisper", t("Transcribe audio", "Audio transkribieren"), grant)
                    option("ocr", t("Extract text from photos and PDFs", "Text aus Bildern und PDFs erkennen"), grant)
                } header: { Text(t("Selected files", "Ausgewählte Dateien")) }
                footer: {
                    Text(t("Select a file in the chat’s plus menu and confirm each transfer. Only the extracted text is attached.",
                           "Wähle die Datei im Plus-Menü des Chats und bestätige jede Übertragung einzeln. Nur der erkannte Text wird angehängt."))
                }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
        }
        .navigationTitle("Modal")
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func option(_ operation: String, _ label: String, _ grant: LukasCloud.ModalPermission) -> some View {
        if grant.available.contains(operation) || grant.enabled.contains(operation) {
            Toggle(isOn: Binding(get: { grant.enabled.contains(operation) }, set: { enabled in
                guard changing == nil, !app.isLocked, app.account?.id == accountID else { return }
                changing = operation
                failure = nil
                Task {
                    defer { changing = nil }
                    do {
                        try await cloud.allowModal(operation, enabled: enabled, revision: grant.revision)
                        await app.readAccount()
                    } catch { failure = SignInChoices.explain(error) }
                }
            })) {
                HStack {
                    Text(label)
                    if changing == operation { ProgressView() }
                }
            }
            .disabled(changing != nil)
            .accessibilityIdentifier("modal-permission-" + operation)
        }
    }
}
