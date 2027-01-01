// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import LukasKit
import SwiftUI

struct CloudMailboxView: View {
    @Environment(AppState.self) private var app
    @Environment(\.webAuthenticationSession) private var browser
    let cloud: LukasCloud
    @State private var mailbox: LukasCloud.Mailbox?
    @State private var provider = ""
    @State private var user = ""
    @State private var password = ""
    @State private var busy = false
    @State private var failed = false
    @State private var removing = false

    private let names = ["gmail": "Gmail", "icloud": "iCloud Mail", "fastmail": "Fastmail",
                         "yahoo": "Yahoo Mail", "gmx": "GMX", "webde": "WEB.DE"]

    var body: some View {
        Form {
            Section {
                if let linked = mailbox?.provider {
                    LabeledContent(t("Connected", "Verbunden"), value: names[linked] ?? linked)
                    Button(t("Disconnect", "Postfach trennen"), role: .destructive) { removing = true }
                } else if let mailbox {
                    if mailbox.choices.contains("gmail") {
                        Button { Task { await run { try await gmail() } } } label: {
                            Label(t("Connect Gmail", "Gmail verbinden"), systemImage: "envelope.badge.fill")
                        }
                        .accessibilityIdentifier("connect-gmail")
                    }
                    if mailbox.choices.isEmpty {
                        Text(t("Connections are unavailable.", "Verbindungen sind derzeit nicht verfügbar."))
                    }
                }
            } header: {
                Text(t("Unread in Inbox", "Ungelesen im Posteingang"))
            } footer: {
                Text(t("Home shows the unread count only. Gmail requests metadata access. No messages are opened, sent or marked as read.",
                       "Die Startseite zeigt nur die Anzahl. Gmail fragt nach Zugriff auf Metadaten. Lukas öffnet und sendet keine Nachrichten und markiert nichts als gelesen."))
            }
            if let mailbox, mailbox.provider == nil, !provider.isEmpty {
                Section {
                    Picker(t("Provider", "Anbieter"), selection: $provider) {
                        ForEach(mailbox.choices.filter { $0 != "gmail" }, id: \.self) { id in
                            Text(names[id] ?? id).tag(id)
                        }
                    }.onChange(of: provider) { _, _ in password = ""; user = "" }
                    TextField(t("Email address", "E-Mail-Adresse"), text: $user)
                        .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField(t("App password", "App-Passwort"), text: $password)
                    Button(t("Connect", "Verbinden")) {
                        Task {
                            let credential = password
                            password = ""
                            await run {
                                try await cloud.connectIMAP(provider, user: user.trimmingCharacters(in: .whitespacesAndNewlines), password: credential)
                            }
                        }
                    }.disabled(user.isEmpty || password.isEmpty)
                } header: { Text("IMAP") } footer: {
                    Text(t("Use an app password from this provider. The connection is stored encrypted for your account.",
                           "Nutze ein App-Passwort des Anbieters. Die Verbindung wird für dein Konto verschlüsselt gespeichert."))
                }
            }
            if busy { ProgressView() }
            if failed {
                Section {
                    Text(t("Could not update your connection.", "Die Verbindung konnte nicht aktualisiert werden."))
                    Button(t("Reload", "Neu laden")) { Task { await run { try await cloud.mailbox() } } }
                }
            }
        }
        .navigationTitle(t("Mailbox", "E-Mail-Postfach"))
        .disabled(busy)
        .task { await run { try await cloud.mailbox() } }
        .onDisappear { password = "" }
        .confirmationDialog(t("Disconnect mailbox?", "Postfach trennen?"), isPresented: $removing) {
            Button(t("Disconnect", "Trennen"), role: .destructive) {
                Task { await run { try await cloud.disconnectMailbox() } }
            }
        } message: {
            Text(t("Lukas deletes the saved connection. You can also revoke access at your provider.",
                   "Lukas löscht die gespeicherte Verbindung. Beim Anbieter kannst du den Zugriff zusätzlich widerrufen."))
        }
    }

    private func run(_ action: () async throws -> LukasCloud.Mailbox) async {
        guard !busy, app.cloud === cloud, !app.isSignedOut, !app.isLocked else { return }
        busy = true
        failed = false
        defer { busy = false }
        do {
            let result = try await action()
            guard app.cloud === cloud else { return }
            mailbox = result
            provider = result.choices.first(where: { $0 != "gmail" }) ?? ""
            if result.provider != nil { password = ""; user = "" }
            await app.readAccount()
        } catch {
            if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin && !(error is CancellationError) {
                failed = true
            }
        }
    }

    private func gmail() async throws -> LukasCloud.Mailbox {
        let grant = try await cloud.startGmail()
        guard app.cloud === cloud, !app.isSignedOut, !app.isLocked else { throw CancellationError() }
        guard grant.url.scheme == "https", grant.url.host == "accounts.google.com" else { throw LukasError.notLukas }
        let answer = try await browser.authenticate(using: grant.url, callbackURLScheme: "lukas")
        guard app.cloud === cloud, !app.isSignedOut, !app.isLocked,
              answer.host == "mailbox", let items = URLComponents(url: answer, resolvingAgainstBaseURL: false)?.queryItems,
              items.first(where: { $0.name == "state" })?.value == grant.state,
              let code = items.first(where: { $0.name == "code" })?.value, !code.isEmpty else { throw LukasError.notLukas }
        return try await cloud.finishGmail(grant, code: code)
    }
}
