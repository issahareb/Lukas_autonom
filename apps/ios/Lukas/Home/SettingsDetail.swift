// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct SettingsDetail: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var choosingModel = false
    @AppStorage("showReplySuggestions") private var showReplies = true
    @AppStorage("readingPace") private var pace = ReadingPace.normal
    @AppStorage("appearance") private var appearance = Appearance.system
    let page: SettingsPage

    var body: some View {
        Form {
            if page.visible(in: app) {
                sections.listRowBackground(Color.card)
            }
        }
        .settingsLayout(page.title)
        .sheet(isPresented: $choosingModel) {
            if app.choosesModel, let chat = app.chat { ModelSheet(chat: chat) }
        }
    }

    @ViewBuilder private var sections: some View {
        switch page {
        case .profile:
            if app.isHosted { AccountSections() }
            ProfileEditor()
            workspace(.creator)
        case .notifications: NotificationSections()
        case .personalization: personalization
        case .lukas: assistant
        case .security: security
        case .privacy: privacy
        case .storage: StorageSection()
        case .connections: connections
        case .admin:
            AdminSection()
            if app.account?.owner == true { workspace(.results) }
        case .about: about
        }
    }

    @ViewBuilder private var personalization: some View {
        Section(t("Appearance", "Erscheinungsbild")) {
            Picker(t("Theme", "Darstellung"), selection: $appearance) {
                Text(t("System", "System")).tag(Appearance.system)
                Text(t("Light", "Hell")).tag(Appearance.light)
                Text(t("Dark", "Dunkel")).tag(Appearance.dark)
            }.accessibilityIdentifier("settings-theme")
            NavigationLink { ColourPage() } label: {
                HStack(spacing: 12) {
                    Image(uiImage: HeadPicture.of(.happy, Look.shared.accent)).resizable()
                        .frame(width: 44, height: 44).accessibilityHidden(true)
                    Text(t("Lukas’ colour", "Lukas’ Farbe"))
                    Spacer(minLength: 0)
                    Circle().fill(Color.glow).stroke(Color.line).frame(width: 22, height: 22).accessibilityHidden(true)
                }
            }.accessibilityIdentifier("colour")
        }
        if !app.isDemo && !app.isSignedOut && (!app.isHosted || app.account?.guest == nil) { HomeWeatherSection() }
        workspace(.interests)
        Section {
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            } label: {
                LabeledContent(t("App language", "App-Sprache")) {
                    Text(AppLanguage.code == "de" ? "Deutsch" : "English")
                    Image(systemName: "arrow.up.right").font(.footnote)
                }
            }
        } footer: {
            Text(t("Change the app language in iPhone Settings.", "Die App-Sprache änderst du in den iPhone-Einstellungen."))
        }
    }

    @ViewBuilder private var assistant: some View {
        Section {
            if app.choosesModel, app.chat != nil {
                Button { choosingModel = true } label: {
                    LabeledContent(t("Model & thinking depth", "Modell & Denktiefe"), value: app.choice.settingsLabel)
                }.accessibilityIdentifier("settings-model")
            }
            Toggle(t("Show reply suggestions", "Antwortvorschläge anzeigen"), isOn: $showReplies)
                .accessibilityIdentifier("settings-reply-suggestions")
        } header: {
            Text("Chat")
        } footer: {
            if showReplies {
                Text(t("Press Space to insert a suggestion as an editable draft.",
                       "Mit der Leertaste übernimmst du einen Vorschlag als bearbeitbaren Entwurf."))
            }
        }
        Section {
            Picker(t("Read-aloud speed", "Vorlesetempo"), selection: $pace) {
                Text(t("Slower", "Langsamer")).tag(ReadingPace.slow)
                Text(t("Normal", "Normal")).tag(ReadingPace.normal)
                Text(t("Faster", "Schneller")).tag(ReadingPace.fast)
            }.accessibilityIdentifier("settings-reading-pace")
        }
        if !app.isDemo {
            Section(t("Memory", "Gedächtnis")) {
                tool(app.isHosted ? .memory : .knowledge, title: t("Manage memories", "Erinnerungen verwalten"))
                MemoryImportLink()
            }
        }
        if app.isHosted, app.account?.isLoose == false, !app.isSignedOut { SkillSuggestionSection() }
        Section(t("How Lukas works", "Arbeitsweise")) {
            if !app.isHosted {
                tool(.skills)
            } else if let cloud = app.cloud, let account = app.account, !account.isLoose, !app.isSignedOut {
                NavigationLink {
                    LearnedSkills(cloud: cloud).id(account.id).floatingBottom {}
                } label: { Label("Skills", systemImage: Tool.skills.symbol) }
            }
            if !app.isHosted && !app.isDemo { tool(.agents) }
            tool(.lukas, title: t("Usage & emergency stop", "Verbrauch & Not-Stopp"))
        }
    }

    @ViewBuilder private var connections: some View {
        if app.isHosted {
            AccountConnections()
        } else {
            Section {
                LabeledContent(t("Server", "Server"), value: app.address?.host ?? "")
                tool(.plugins, title: t("Plugins & mailbox", "Plugins & Postfach"))
                tool(.phone)
            }
        }
    }

    @ViewBuilder private var security: some View {
        @Bindable var app = app
        Section {
            Toggle(t("Lock app with Face ID", "App mit Face ID sperren"), isOn: $app.locksWithFaceID)
                .accessibilityIdentifier("settings-app-lock")
        } header: { Text(t("On this iPhone", "Auf diesem iPhone")) } footer: {
            Text(app.isHosted
                ? t("When locked, voice chat stops in the background and screen sharing is unavailable.",
                    "Bei aktiver App-Sperre endet der Sprachchat im Hintergrund. Die Bildschirmfreigabe ist dann deaktiviert.")
                : t("Unlock with Face ID, Touch ID or your passcode when you return.",
                    "Entsperre die App beim Zurückkehren mit Face ID, Touch ID oder Gerätecode."))
        }
        if !app.isHosted {
            Section {
                Toggle(t("Confirm sensitive actions", "Sensible Aktionen bestätigen"), isOn: $app.confirmsWithFaceID)
                    .accessibilityIdentifier("settings-confirm-sensitive")
            } header: { Text(t("Approvals", "Freigaben")) } footer: {
                Text(t("Face ID, Touch ID or your passcode adds a check for payments, contracts, credentials and deletions. Approval rules still apply.",
                       "Bei Zahlungen, Verträgen, Zugangsdaten und Löschungen prüft das iPhone zusätzlich deine Identität. Die Freigaberegeln gelten weiterhin."))
            }
        }
    }

    @ViewBuilder private var privacy: some View {
        Section {
            NavigationLink {
                ScrollView { Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: app.isHosted).padding(24) }
                    .floatingBottom {}.background(Color.paper).foregroundStyle(.ink)
                    .navigationTitle(t("Recipients", "Empfänger")).navigationBarTitleDisplayMode(.inline)
            } label: {
                Label(t("Who receives your messages", "Wer deine Nachrichten bekommt"), systemImage: "person.2")
            }
            link(t("Privacy policy", "Datenschutzerklärung"), Links.privacy)
        }
        if app.isHosted {
            workspace(.research)
            AccountDataSections()
        } else {
            Section {
                if app.agreedToVoice {
                    Button(t("Reset voice permission", "Sprachfreigabe zurücksetzen"), role: .destructive) {
                        app.agreedToVoice = false
                    }
                } else {
                    LabeledContent(t("Voice chat", "Sprachchat"), value: t("Ask before starting", "Vor dem Start fragen"))
                }
            } header: { Text(t("Audio with OpenAI", "Audio an OpenAI")) } footer: {
                Text(t("During voice chat your voice and IP address go directly to OpenAI. After a reset, Lukas asks again before your next conversation.",
                       "Im Sprachchat gehen Stimme und IP-Adresse direkt an OpenAI. Nach dem Zurücksetzen fragt Lukas vor dem nächsten Gespräch erneut."))
            }
        }
    }

    @ViewBuilder private var about: some View {
        Section {
            link(t("Help and contact", "Hilfe und Kontakt"), Links.support)
            if app.isDemo { link(t("Privacy policy", "Datenschutzerklärung"), Links.privacy) }
            link(t("Server source (AGPL-3.0)", "Server-Quellcode (AGPL-3.0)"), Links.source)
            LabeledContent(t("Version", "Version"), value: version)
        }
        Section(t("Troubleshooting", "Fehlersuche")) {
            if !app.isDemo {
                NavigationLink(t("Diagnostics", "Diagnose")) { DiagnosticsView(journal: app.diagnostics) }
            }
            NavigationLink(t("Startup timings", "Startmessung")) { StartupReport() }
                .accessibilityIdentifier("startup-report")
        }
    }

    private var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
    }

    private func link(_ title: String, _ url: URL) -> some View {
        Link(destination: url) {
            HStack {
                Text(title).foregroundStyle(.ink)
                Spacer()
                Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(.muted)
            }
        }
    }

    private func tool(_ tool: Tool, title: String? = nil) -> some View {
        Button { app.open(tool) } label: {
            HStack {
                Label(title ?? tool.title, systemImage: tool.symbol)
                Spacer()
                Image(systemName: "arrow.up.forward").font(.footnote).foregroundStyle(.muted)
            }
        }
        .accessibilityIdentifier("settings-open-" + tool.rawValue)
    }

    @ViewBuilder private func workspace(_ topic: DeskPreferences.Topic) -> some View {
        if let cloud = app.cloud, let account = app.account, !account.isLoose, account.guest == nil, !app.isSignedOut {
            Section {
                NavigationLink(topic.title) {
                    WorkspacePreferencePage(cloud: cloud, account: account.id, app: app, topic: topic).id(account.id)
                }
            }
        }
    }
}
