// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// For people who bring something of their own: keys of an AI provider, or a whole server. Nobody needs it.
struct OwnSection: View {
    @Environment(AppState.self) private var app
    @State private var connects = false
    @State private var asksFirst = false

    var body: some View {
        Section(t("Advanced", "Für Fortgeschrittene")) {
            if let keys = app.account?.ownKeys, let cloud = app.cloud {
                NavigationLink { OwnKeysView(cloud: cloud) } label: {
                    LabeledContent(t("Your own API keys", "Eigene API-Schlüssel"), value: keys.first.flatMap { LukasCloud.OwnKey.Provider(rawValue: $0) }?.name ?? "")
                }
                .accessibilityIdentifier("own-keys")
            }
            Button(t("Connect your own server", "Eigenen Server verbinden")) { if app.account?.isLoose == true { asksFirst = true } else { connects = true } }
                .accessibilityIdentifier("own-server")
                .sheet(isPresented: $connects) { ConnectView() }
                .confirmationDialog(t("Leave this Lukas?", "Diesen Lukas verlassen?"), isPresented: $asksFirst, titleVisibility: .visible) {
                    Button(t("Connect anyway", "Trotzdem verbinden"), role: .destructive) { connects = true }
                } message: {
                    Text(t("You have no sign-in yet, so you could not come back to him. Add one first if you want to keep him.", "Du hast noch keine Anmeldung und kämst zu ihm nicht zurück. Füge vorher eine hinzu, wenn du ihn behalten willst."))
                }
        }
    }
}

struct OwnKeysView: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    @State private var keys: [LukasCloud.OwnKey]?
    @State private var problem: String?

    var body: some View {
        Form {
            Section {
                Text(t("With a key of your own you pay the AI provider directly, and your plan no longer limits the answers. Web search and Lukas’ computer still belong to the plan.",
                       "Mit einem eigenen Schlüssel zahlst du den KI-Anbieter direkt, und dein Plan begrenzt die Antworten nicht mehr. Websuche und Lukas’ Computer gehören weiter zum Plan."))
                    .font(.subheadline).foregroundStyle(.muted)
                if let problem { ProblemNote(text: problem, action: (t("Try again", "Nochmal"), { Task { await load() } })).listRowInsets(EdgeInsets()) }
            }
            .listRowBackground(Color.sunken)
            if let keys {
                ForEach(LukasCloud.OwnKey.Provider.allCases, id: \.self) { provider in
                    KeySection(provider: provider, known: keys.first { $0.provider == provider }, isInUse: keys.first?.provider == provider, cloud: cloud) { self.keys = $0; tellTheApp() }
                }
            } else if problem == nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
        }
        .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink).floatingBottom {}
        .navigationTitle(t("Your own API keys", "Eigene API-Schlüssel")).navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        problem = nil
        do { keys = try await cloud.ownKeys() } catch { if !(error is CancellationError) { problem = SignInChoices.explain(error) } }
    }
    /// Another provider receives the messages now. The app asks for a yes before the next one.
    private func tellTheApp() { Task { await app.refresh() } }
}

private struct KeySection: View {
    let provider: LukasCloud.OwnKey.Provider
    let known: LukasCloud.OwnKey?
    let isInUse: Bool
    let cloud: LukasCloud
    let changed: ([LukasCloud.OwnKey]) -> Void
    @State private var key = ""
    @State private var problem: String?
    @State private var isBusy = false
    @State private var asksToRemove = false

    var body: some View {
        Section {
            if let known {
                LabeledContent(isInUse ? t("In use", "In Benutzung") : t("Saved", "Gespeichert"), value: "…" + known.hint)
                Button(t("Remove", "Entfernen"), role: .destructive) { asksToRemove = true }.accessibilityIdentifier("remove-\(provider.rawValue)")
                    .confirmationDialog(t("Remove this key?", "Diesen Schlüssel entfernen?"), isPresented: $asksToRemove, titleVisibility: .visible) {
                        Button(t("Remove", "Entfernen"), role: .destructive) { work { try await cloud.removeKey(of: provider) } }
                    } message: { Text(t("It is deleted here. At \(provider.name) it stays valid until you delete it there.", "Hier wird er gelöscht. Bei \(provider.name) gilt er weiter, bis du ihn dort löschst.")) }
            } else {
                // As a password, iOS would offer to save it for a website.
                SecureField(t("API key", "API-Schlüssel"), text: $key).textContentType(.oneTimeCode).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .submitLabel(.done).onSubmit(save).accessibilityIdentifier("key-\(provider.rawValue)")
                Button { save() } label: { if isBusy { ProgressView() } else { Text(t("Check and save", "Prüfen und speichern")) } }
                    .disabled(key.isEmpty).accessibilityIdentifier("save-\(provider.rawValue)")
                Link(t("Create a key at \(provider.name)", "Schlüssel bei \(provider.name) anlegen"), destination: provider.page)
            }
            if let problem { ProblemNote(text: problem).listRowInsets(EdgeInsets()) }
        } header: { Text(provider.name) } footer: {
            if known == nil { Text(t("It is stored encrypted and never shown again. Give it a spending limit at \(provider.name).", "Er wird verschlüsselt gespeichert und nie wieder angezeigt. Setz ihm bei \(provider.name) ein Ausgabenlimit.")) }
            else if !isInUse { Text(t("Lukas uses the key you saved last.", "Lukas benutzt den Schlüssel, den du zuletzt gespeichert hast.")) }
        }
        .listRowBackground(Color.sunken).disabled(isBusy)
    }

    private func save() {
        guard !key.isEmpty else { return }
        let given = key
        work { let now = try await cloud.save(key: given, of: provider); key = ""; return now }
    }

    private func work(_ job: @escaping @MainActor () async throws -> [LukasCloud.OwnKey]) {
        guard !isBusy else { return }
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            do { changed(try await job()) } catch { problem = SignInChoices.explain(error) }
        }
    }
}
