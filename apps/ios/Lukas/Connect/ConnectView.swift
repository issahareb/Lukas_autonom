// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import VisionKit

/// Address and access code, then who receives the messages, then a yes.
struct ConnectView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    /// Set when it lies on the welcome page and not in a sheet.
    var leave: (() -> Void)?
    @State private var address = ""
    @State private var code = ""
    @State private var showsCode = false
    @State private var checking = false
    @State private var problem: String?
    @State private var scans = false
    @State private var candidate: AppState.Candidate?
    @FocusState private var field: Field?
    private enum Field { case address, code }

    var body: some View {
        NavigationStack {
            Form {
                // The fastest way comes first.
                if DataScannerViewController.isSupported {
                    Section {
                        Button { scans = true } label: { Label(t("Scan the code from the dashboard", "Code aus dem Dashboard scannen"), systemImage: "qrcode.viewfinder") }
                            .buttonStyle(.actionWide).plainRow()
                    } footer: {
                        Text("Dashboard \(Image(systemName: "chevron.forward")) \(t("Settings", "Einstellungen")) \(Image(systemName: "chevron.forward")) \(t("iPhone app", "iPhone-App"))")
                            .accessibilityLabel(t("Dashboard, Settings, iPhone app", "Dashboard, Einstellungen, iPhone-App"))
                    }
                }
                Section {
                    TextField("lukas.example.com", text: $address)
                        .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($field, equals: .address).submitLabel(.next).onSubmit { field = .code }
                        .accessibilityLabel(t("Address of your Lukas", "Adresse deines Lukas")).accessibilityIdentifier("address")
                } header: { Text(t("Address", "Adresse")) } footer: {
                    Text(t("The same address you open in the browser.", "Dieselbe Adresse, die du im Browser öffnest."))
                }
                .listRowBackground(Color.sunken)
                Section {
                    HStack {
                        Group {
                            if showsCode { TextField(t("Access code", "Zugangscode"), text: $code) }
                            else { SecureField(t("Access code", "Zugangscode"), text: $code) }
                        }
                        // As a password, iOS would offer to save it for a website. The app keeps it in the keychain itself.
                        .textContentType(.oneTimeCode).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .focused($field, equals: .code).submitLabel(.go).onSubmit(check)
                        .accessibilityIdentifier("code")
                        Button { showsCode.toggle() } label: { Image(systemName: showsCode ? "eye.slash" : "eye") }
                            .buttonStyle(.plain).foregroundStyle(.muted)
                            .accessibilityLabel(showsCode ? t("Hide code", "Code verbergen") : t("Show code", "Code anzeigen"))
                    }
                } header: { Text(t("Access code", "Zugangscode")) } footer: {
                    Text(t("The code you use for the dashboard. It is stored in the keychain of this iPhone and goes only to your server.",
                           "Der Code, mit dem du dich am Dashboard anmeldest. Er liegt im Schlüsselbund dieses iPhones und geht nur an deinen Server."))
                }
                .listRowBackground(Color.sunken)
                Section { Link(t("How to set up a server", "So richtest du einen Server ein"), destination: Links.setup) }.listRowBackground(Color.sunken)
                if let problem { Section { ProblemNote(text: problem).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(t("Connect", "Verbinden")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { app.pairing = nil; if let leave { leave() } else { dismiss() } } }
                ToolbarItem(placement: .confirmationAction) {
                    if checking { ProgressView() } else {
                        Button(t("Next", "Weiter"), action: check).disabled(address.isEmpty || code.isEmpty).accessibilityIdentifier("next")
                    }
                }
            }
            .navigationDestination(item: $candidate) { ConsentView(candidate: $0) }
        }
        .sheet(isPresented: $scans) { ScannerView { found in scans = false; take(found) } }
        .onAppear {
            guard app.pairing == nil && address.isEmpty else { return }
            // Someone who is connected already, for example after a new access code, keeps the address.
            address = app.isHosted ? "" : app.address?.url.absoluteString ?? ""
            field = address.isEmpty ? .address : .code
        }
        .onChange(of: app.pairing, initial: true) { _, found in if let found { take(found) } }
        .onChange(of: address) { old, new in problem = nil; app.welcomeFace = nil; Gaze.shared.typed(old, new) }
        .onChange(of: code) { problem = nil }
        // He looks away while a secret is typed.
        .onChange(of: field) { _, now in app.welcomeFace = now == .code && !showsCode ? .sleepy : nil }
        .onChange(of: problem) { _, now in if now != nil { app.welcomeFace = .sad } }
        .onChange(of: candidate) { _, now in app.welcomeFace = now == nil ? nil : .happy }
        .onDisappear { app.welcomeFace = nil }
    }

    private func take(_ pairing: Pairing) {
        address = pairing.address.url.absoluteString
        code = pairing.code
        app.pairing = nil
    }

    private func check() {
        guard !checking else { return }
        let target: ServerAddress
        do { target = try ServerAddress(address) } catch {
            problem = switch error {
            case .empty: t("Please enter the address of your Lukas.", "Bitte gib die Adresse deines Lukas ein.")
            case .invalid: t("That is not a complete address. Example: lukas.example.com", "Das ist keine vollständige Adresse. Beispiel: lukas.example.com")
            case .unencrypted: t("This address is not encrypted. Outside your home network the app needs https, otherwise others could read the access code.",
                                 "Diese Adresse ist nicht verschlüsselt. Außerhalb deines Heimnetzes braucht die App https, sonst könnten andere den Zugangscode mitlesen.")
            }
            return
        }
        checking = true
        problem = nil
        let secret = code.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            defer { checking = false }
            do { candidate = try await app.check(target, code: secret) } catch { problem = ConnectView.explain(ChatModel.reason(error), target) }
        }
    }

    static func explain(_ error: LukasError, _ address: ServerAddress) -> String {
        switch error {
        case .unauthorized: t("Lukas answers, but this access code is not right.", "Lukas antwortet, aber dieser Zugangscode stimmt nicht.")
        case .notLukas: t("Something answers at \(address.host), but it is not Lukas.", "Unter \(address.host) antwortet etwas, aber nicht Lukas.")
        case .offline: t("\(address.host) does not answer. Check the address and whether the server is running. In the home network the iPhone must be in the same Wi-Fi.",
                         "\(address.host) antwortet nicht. Prüfe die Adresse und ob der Server läuft. Im Heimnetz muss das iPhone im selben WLAN sein.")
        case .server(let status, let message): message ?? t("The server reports error \(status).", "Der Server meldet Fehler \(status).")
        }
    }
}

extension AppState.Candidate: Hashable {
    static func == (a: Self, b: Self) -> Bool { a.address == b.address && a.code == b.code }
    func hash(into hasher: inout Hasher) { hasher.combine(address); hasher.combine(code) }
}

/// Before the first message: where it goes and which AI providers see it.
struct ConsentView: View {
    @Environment(AppState.self) private var app
    let candidate: AppState.Candidate
    var accepted: () -> Void = {}
    @State private var failed = false
    @State private var saving = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                if candidate.account == nil {
                    Text(t("Who receives your messages", "Wer deine Nachrichten bekommt")).font(.title.weight(.heavy))
                }
                Recipients(host: candidate.address.host, providers: candidate.providers, isHosted: candidate.account != nil)
                if !candidate.address.isEncrypted {
                    ProblemNote(text: t("The connection stays in your home network and is not encrypted.", "Die Verbindung bleibt in deinem Heimnetz und ist nicht verschlüsselt."))
                }
                if failed { ProblemNote(text: t("Could not save your choice. Reconnect and try again.", "Deine Auswahl ließ sich nicht speichern. Verbinde dich erneut.")) }
            }
            .padding(24)
        }
        .background(Color.paper).foregroundStyle(.ink)
        .navigationTitle(candidate.account == nil ? "" : t("Your data", "Deine Daten"))
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 2) {
                Button(candidate.account == nil ? t("Agree and connect", "Zustimmen und verbinden") : t("Agree and start", "Zustimmen und loslegen")) {
                    saving = true
                    Task {
                        defer { saving = false }
                        var confirmed = candidate
                        if let account = candidate.account {
                            guard !AppState.isStoreBuild || account.aiAllowed != nil else { failed = true; return }
                            if account.aiAllowed != nil {
                                do {
                                    let service = LukasCloud(address: candidate.address, token: candidate.code, language: AppLanguage.code)
                                    try await service.allowAI(candidate.providers)
                                    confirmed.account?.aiAllowed = true
                                } catch { failed = true; return }
                            }
                        }
                        if app.accept(confirmed) { accepted() } else { failed = true }
                    }
                }
                .buttonStyle(.actionWide).disabled(saving).accessibilityIdentifier("agree")
                if candidate.account?.aiAllowed == false {
                    Button(t("Open account without AI", "Konto ohne KI öffnen")) {
                        if app.accept(candidate) { accepted() } else { failed = true }
                    }.disabled(saving).frame(minHeight: 44).accessibilityIdentifier("without-ai")
                }
                HStack(spacing: 6) {
                    small(t("Privacy policy", "Datenschutzerklärung"), Links.privacy)
                    if candidate.account != nil { small(t("Terms of use", "Nutzungsbedingungen"), Links.terms) }
                }
            }
            .padding(.horizontal, 24).padding(.top, 12).background(Color.paper)
        }
    }

    private func small(_ text: String, _ url: URL) -> some View {
        Link(destination: url) { Text(text).font(.footnote.weight(.medium)).padding(.horizontal, 10).frame(minHeight: 44).contentShape(.rect) }
    }
}

struct Recipients: View {
    let host: String
    let providers: [AIProvider]
    var isHosted = false
    private var usesNimble: Bool { providers.contains { $0.id == "search-nimble-v1" } }
    private var others: [AIProvider] { providers.filter { !$0.own && !["search-brave", "search-nimble-v1", "compute-railway", "cloud-v1"].contains($0.id) } }

    var body: some View {
        if isHosted { hosted } else { own }
    }

    // Examples explain the model names. Only the server determines the consent scope.
    private var providerNames: String {
        others.map(\.name).joined(separator: ", ")
    }

    private var hosted: some View {
        VStack(alignment: .leading, spacing: 18) {
            row("person.crop.circle", "Hareb Digital",
                t("We run Lukas. Your chats and files stay in your account so you can pick up where you left off.",
                  "Wir betreiben Lukas. Deine Chats und Dateien bleiben in deinem Konto verfügbar, damit du jederzeit weitermachen kannst."))
            if !others.isEmpty {
                row("sparkles", t("AI services", "KI-Dienste"),
                    t("Depending on the task, Lukas shares messages or files with AI services such as OpenAI (GPT, used in ChatGPT), Google (Gemini) or Anthropic (Claude).",
                      "Je nach Aufgabe teilt Lukas Nachrichten oder Dateien mit KI-Diensten wie OpenAI (GPT, bekannt aus ChatGPT), Google (Gemini) oder Anthropic (Claude)."),
                    note: t("Set up for your account: \(providerNames)", "Für dein Konto eingerichtet: \(providerNames)"))
            }
            row("magnifyingglass", t("Web and tools", "Web und Werkzeuge"),
                usesNimble
                    ? t("For web research, Lukas can send search terms, public web addresses or research questions to Nimble. DuckDuckGo can receive search terms as a fallback. Railway processes code and files on the cloud computer.",
                        "Für Webrecherchen kann Lukas Suchbegriffe, öffentliche Webadressen oder Recherchefragen an Nimble senden. Bei Ausfällen kann DuckDuckGo die Suche übernehmen. Auf dem Cloud-Computer verarbeitet Railway Code und Dateien.")
                    : t("When you search or open a page, Lukas shares your search term or the web address. Railway processes code and files on the cloud computer.",
                        "Bei Webanfragen teilt Lukas den Suchbegriff oder die Webadresse. Auf dem Cloud-Computer verarbeitet Railway Code und Dateien."))
            DisclosureGroup(t("How your data is used", "Details zur Datennutzung")) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(t("Hareb Digital stores your account and profile details, chats, files, memories, tasks, reports, purchases and usage. You can manage your data and AI permission under Lukas.",
                           "In deinem Konto sind neben Chats und Dateien auch Konto- und Profildaten, Erinnerungen, Aufträge, Meldungen, Käufe und Nutzungsdaten gespeichert. Unter Lukas verwaltest du deine Daten und die KI-Freigabe."))
                    if !others.isEmpty {
                        Text(t("Your permission allows the AI providers listed for your account to process content for replies and scheduled tasks. Depending on the task, they may also process memories, profile details (including your name and optional birthday), web content and tool results.",
                               "Mit deiner Freigabe dürfen die für dein Konto aufgeführten Anbieter Inhalte für Antworten und geplante Aufgaben verarbeiten. Je nach Aufgabe können sie auch Erinnerungen, Profilangaben wie deinen Namen und den freiwillig angegebenen Geburtstag, Webinhalte und Ergebnisse aus Werkzeugen verarbeiten."))
                    }
                    Text(t("Websites receive the addresses you open. Search terms and research questions can contain personal details, including in scheduled tasks.",
                           "Websites erhalten die aufgerufenen Adressen. Suchbegriffe und Recherchefragen können auch bei geplanten Aufgaben persönliche Angaben enthalten."))
                    if providers.contains(where: { $0.id == "search-brave" }) {
                        Text(t("Brave Search can receive search terms.", "Brave Search kann Suchbegriffe erhalten."))
                    }
                    Text(t("Scheduled tasks can continue when you close the app or sign out.",
                           "Geplante Aufgaben können auch weiterlaufen, wenn du die App schließt oder dich abmeldest."))
                }
                .font(.subheadline).foregroundStyle(.muted).padding(.top, 8)
            }
            .font(.subheadline.weight(.medium))
        }
    }

    private var own: some View {
        VStack(alignment: .leading, spacing: 18) {
            row("globe", t("Remote browser", "Entfernter Browser"), t("If you take control, input including passwords goes to your server and the destination site. Check both before typing.", "Wenn du steuerst, gehen Eingaben einschließlich Passwörtern an deinen Server und die Zielseite. Prüfe beide vor der Eingabe."))
            row("server.rack", host, t("Your server receives your messages, files and decisions and stores them there. Reports you send by email go to the developer.",
                                       "Dein Server bekommt deine Nachrichten, Dateien und Entscheidungen und speichert sie dort. Per E-Mail gesendete Berichte erreichen den Entwickler."))
            if usesNimble {
                row("magnifyingglass", t("Web research", "Webrecherche"),
                    t("For web research, your server can send search terms, public web addresses or research questions to Nimble. DuckDuckGo can receive search terms as a fallback.",
                      "Für Webrecherchen kann dein Server Suchbegriffe, öffentliche Webadressen oder Recherchefragen an Nimble senden. Bei Ausfällen kann DuckDuckGo die Suche übernehmen."))
            }
            if others.isEmpty {
                row("lock.shield", t("Local chat models", "Eigene Chatmodelle"),
                    t("Your server uses its own models for chat.", "Dein Server nutzt für den Chat eigene Modelle."))
            } else {
                row("sparkles", others.map(\.name).joined(separator: ", "),
                    t("To answer, your server passes your messages and files, and what Lukas has stored for them, to these AI providers. In the dashboard, open Settings and choose Models to select them.",
                      "Für die Antwort gibt dein Server deine Nachrichten und Dateien und was Lukas dazu gespeichert hat an diese KI-Anbieter weiter. Öffne im Dashboard die Einstellungen und wähle sie unter „Modelle“ aus."))
            }
        }
    }

    private func row(_ symbol: String, _ title: String, _ text: String, note: String? = nil) -> some View {
        HStack(alignment: .top, spacing: 14) {
            RowSymbol(name: symbol)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                Text(text).font(.subheadline).foregroundStyle(.muted)
                if let note { Text(note).font(.footnote.weight(.medium)).padding(.top, 2) }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The user agreed to certain providers. When the server adds one, the app asks again.
struct NewProvidersView: View {
    @State private var failed = false
    @Environment(AppState.self) private var app
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text(t("Review new recipients", "Neue Empfänger prüfen")).font(.title.weight(.heavy))
                Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: app.isHosted)
            }
            .padding(24).padding(.top, 12)
        }
        .foregroundStyle(.ink)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                if failed { Text(t("Please reconnect.", "Bitte neu verbinden.")) }
                Button(t("Agree", "Zustimmen")) { Task { do { try await app.agreeToNewProviders() } catch { failed = true } } }.buttonStyle(.actionWide)
                Button(app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Verbindung trennen"), role: .destructive) { app.signOut() }.buttonStyle(.quietWide)
            }
            .padding(.horizontal, 24).padding(.vertical, 12)
        }
        .background(Color.paper)
        .interactiveDismissDisabled()
    }
}
