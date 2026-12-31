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
                    } footer: { Text(t("Dashboard → Settings → iPhone app", "Dashboard → Einstellungen → iPhone-App")) }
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

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text(t("Who receives your messages", "Wer deine Nachrichten bekommt")).font(.title.weight(.heavy))
                Recipients(host: candidate.address.host, providers: candidate.providers, isHosted: candidate.account != nil)
                if !candidate.address.isEncrypted {
                    ProblemNote(text: t("The connection stays in your home network and is not encrypted.", "Die Verbindung bleibt in deinem Heimnetz und ist nicht verschlüsselt."))
                }
                if failed { ProblemNote(text: t("The access code could not be stored on this iPhone.", "Der Zugangscode ließ sich auf diesem iPhone nicht speichern.")) }
            }
            .padding(24)
        }
        .background(Color.paper).foregroundStyle(.ink)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 2) {
                Button(candidate.account == nil ? t("Agree and connect", "Zustimmen und verbinden") : t("Agree and start", "Zustimmen und loslegen")) {
                    if app.accept(candidate) { accepted() } else { failed = true }
                }
                .buttonStyle(.actionWide).accessibilityIdentifier("agree")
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
    private var others: [AIProvider] { providers.filter { !$0.own } }

    var body: some View {
        if isHosted { hosted } else { own }
    }

    private var hosted: some View {
        VStack(alignment: .leading, spacing: 18) {
            row("person.crop.circle", "Hareb Digital", t("Runs this Lukas. Your account, conversations, files and what Lukas remembers are stored there, so that you find them on every device. You can export and delete all of it in the app.",
                                                        "Betreibt diesen Lukas. Dein Konto, deine Gespräche, deine Dateien und was sich Lukas merkt, liegen dort, damit du sie auf jedem Gerät findest. In der App kannst du alles exportieren und löschen."))
            if !others.isEmpty {
                row("sparkles", others.map(\.name).joined(separator: ", "),
                    t("To answer, these AI providers receive your messages and files and what Lukas remembers about you. Simple questions can also be answered by models on our own servers.",
                      "Für die Antwort bekommen diese KI-Anbieter deine Nachrichten und Dateien und was sich Lukas über dich gemerkt hat. Einfache Fragen können auch Modelle auf eigenen Servern beantworten."))
            }
            row("magnifyingglass", t("The web", "Das Netz"), t("When Lukas looks something up, the search service gets the words he searches for, not your name.",
                                                              "Schlägt Lukas etwas nach, bekommt der Suchdienst die Suchwörter, nicht deinen Namen."))
        }
    }

    private var own: some View {
        VStack(alignment: .leading, spacing: 18) {
            row("server.rack", host, t("Your server receives your messages, files and decisions and stores them there. The maker of the app receives nothing.",
                                       "Dein Server bekommt deine Nachrichten, Dateien und Entscheidungen und speichert sie dort. Der Hersteller der App bekommt nichts."))
            if others.isEmpty {
                row("lock.shield", t("No outside AI provider", "Kein fremder KI-Anbieter"),
                    t("Your server uses only models of its own.", "Dein Server nutzt nur eigene Modelle."))
            } else {
                row("sparkles", others.map(\.name).joined(separator: ", "),
                    t("To answer, your server passes your messages and files, and what Lukas has stored for them, to these AI providers. You choose them in the dashboard under Settings → Models.",
                      "Für die Antwort gibt dein Server deine Nachrichten und Dateien und was Lukas dazu gespeichert hat an diese KI-Anbieter weiter. Du wählst sie im Dashboard unter Einstellungen → Modelle."))
            }
        }
    }

    private func row(_ symbol: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            RowSymbol(name: symbol)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                Text(text).font(.subheadline).foregroundStyle(.muted)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The user agreed to certain providers. When the server adds one, the app asks again.
struct NewProvidersView: View {
    @Environment(AppState.self) private var app
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text(t("A new AI provider was added", "Ein neuer KI-Anbieter ist dazugekommen")).font(.title.weight(.heavy))
                Recipients(host: app.address?.host ?? "", providers: app.newProviders, isHosted: app.isHosted)
            }
            .padding(24).padding(.top, 12)
        }
        .foregroundStyle(.ink)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                Button(t("Agree", "Zustimmen")) { app.agreeToNewProviders() }.buttonStyle(.actionWide)
                Button(app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Verbindung trennen"), role: .destructive) { app.signOut() }.buttonStyle(.quietWide)
            }
            .padding(.horizontal, 24).padding(.vertical, 12)
        }
        .background(Color.paper)
        .interactiveDismissDisabled()
    }
}
