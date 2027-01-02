// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct ProfileEditor: View {
    @Environment(AppState.self) private var app

    var body: some View {
        if !app.isSignedOut, let server = app.service as? HTTPLukas {
            ProfileFields(server: server, cloud: app.cloud, accountID: app.account?.id)
                .id(app.account?.id)
                .id(ObjectIdentifier(server))
        }
    }
}

private struct ProfileFields: View {
    @Environment(AppState.self) private var app
    let server: HTTPLukas
    let cloud: LukasCloud?
    let accountID: UUID?
    @State private var original: ProfileDraft?
    @State private var draft = ProfileDraft()
    @State private var saving = false
    @State private var saved = false
    @State private var problem: String?

    private var current: Bool {
        (app.service as? HTTPLukas) === server && app.cloud === cloud && app.account?.id == accountID && !app.isSignedOut
    }

    var body: some View {
        Section {
            if let original {
                fields.disabled(saving)
                if !saving, cloud != nil, let name = app.account?.name, name != original.name {
                    Text(t("Your account name changed while you were editing.", "Dein Kontoname hat sich während der Bearbeitung geändert."))
                        .font(.footnote).foregroundStyle(.muted)
                    Button(t("Use current name", "Aktuellen Namen übernehmen")) { useName(name) }
                } else if draft.trimmed != original.trimmed {
                    if let validation {
                        Text(validation).font(.footnote).foregroundStyle(.warn)
                    }
                    if let problem { ProblemNote(text: problem) }
                    if saving {
                        ProgressView(t("Saving…", "Wird gespeichert …"))
                    } else {
                        Button(t("Save changes", "Änderungen speichern")) { save(original) }
                            .disabled(validation != nil || !current)
                            .accessibilityIdentifier("profile-save")
                    }
                } else if saved {
                    Label(t("Saved", "Gespeichert"), systemImage: "checkmark.circle")
                        .font(.subheadline).foregroundStyle(.glowText)
                }
            } else if let problem {
                ProblemNote(text: problem)
                Button(t("Reload profile", "Profil neu laden")) { self.problem = nil }
                    .accessibilityIdentifier("profile-retry")
            } else {
                ProgressView(t("Loading profile…", "Profil wird geladen …")).task { await load() }
            }
        } header: {
            Text(t("Your details", "Deine Angaben"))
        } footer: {
            if cloud == nil, original != nil {
                Text(t("Lukas can use your company or name when answering calls and in the website chat. He can also mention your website in the chat.",
                       "Lukas kann am Telefon und im Website-Chat deine Firma oder deinen Namen nennen. Im Chat kann er auch deine Website angeben."))
            }
        }
    }

    @ViewBuilder private var fields: some View {
        LabeledContent(t("Name", "Name")) {
            TextField(t("Your name", "Dein Name"), text: $draft.name)
                .textContentType(.name).textInputAutocapitalization(.words).autocorrectionDisabled()
                .multilineTextAlignment(.trailing).accessibilityIdentifier("profile-name")
        }
        .onChange(of: app.account?.name) { _, name in
            guard cloud != nil, current, !saving, let name, let original,
                  original.trimmed == draft.trimmed else { return }
            useName(name)
        }
        .onChange(of: draft) {
            if let original, original.trimmed != draft.trimmed {
                saved = false
                problem = nil
            }
        }
        if cloud == nil {
            VStack(alignment: .leading, spacing: 6) {
                Text(t("About me", "Über mich")).font(.subheadline).foregroundStyle(.muted)
                TextField(t("What should Lukas know about you?", "Was sollte Lukas über dich wissen?"), text: $draft.about, axis: .vertical)
                    .lineLimit(2...6).accessibilityIdentifier("profile-about")
                if draft.about.utf16.count > 1500 {
                    Text(t("Lukas uses the first 1,500 characters in private chats.", "Lukas nutzt in privaten Chats die ersten 1.500 Zeichen."))
                        .font(.footnote).foregroundStyle(.muted)
                }
            }
            LabeledContent(t("Company", "Firma")) {
                TextField(t("Optional", "Optional"), text: $draft.company)
                    .textContentType(.organizationName).autocorrectionDisabled()
                    .multilineTextAlignment(.trailing).accessibilityIdentifier("profile-company")
            }
            LabeledContent(t("Website", "Website")) {
                TextField("example.com", text: $draft.website)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .multilineTextAlignment(.trailing).accessibilityIdentifier("profile-website")
            }
        }
    }

    private func useName(_ name: String) {
        draft = ProfileDraft(name: name)
        original = draft
        saved = false
        problem = nil
    }

    // Both servers measure their limits in UTF-16. Keep the full draft visible for corrections.
    private var validation: String? {
        let value = draft.trimmed
        if value.name.utf16.count > 80 { return t("Use up to 80 characters for your name.", "Dein Name darf bis zu 80 Zeichen lang sein.") }
        if value.about.utf16.count > 4000 { return t("Use up to 4,000 characters for About me.", "„Über mich“ darf bis zu 4.000 Zeichen lang sein.") }
        if value.company.utf16.count > 120 { return t("Use up to 120 characters for your company.", "Der Firmenname darf bis zu 120 Zeichen lang sein.") }
        if value.website.utf16.count > 200 { return t("Use up to 200 characters for the website.", "Die Webadresse darf bis zu 200 Zeichen lang sein.") }
        return nil
    }

    private func load() async {
        guard current else { return }
        do {
            let profile: ProfileDraft
            if cloud != nil {
                if app.account == nil || saved {
                    guard await app.refreshAccount() else { throw LukasError.offline }
                }
                guard let account = app.account else { throw LukasError.notLukas }
                profile = ProfileDraft(name: account.name)
            } else {
                profile = try await server.profile()
            }
            guard current, !Task.isCancelled else { return }
            draft = profile
            original = profile
        } catch {
            guard current, !Task.isCancelled else { return }
            problem = SignInChoices.explain(error)
        }
    }

    private func save(_ original: ProfileDraft) {
        let edit = draft.trimmed
        guard current, !saving, self.original == original, validation == nil, edit != original.trimmed else { return }
        saving = true
        problem = nil
        Task {
            defer { saving = false }
            guard current else { return }
            do {
                let updated: ProfileDraft
                if let cloud {
                    guard app.account?.name == original.name else { return }
                    try await cloud.updateProfileName(edit.name)
                    guard current else { return }
                    // A failed refresh after a successful PUT can only retry the read.
                    guard await app.refreshAccount(), let account = app.account else {
                        guard current else { return }
                        saved = true
                        self.original = nil
                        problem = t("Name saved. Your account couldn’t be refreshed.", "Name gespeichert. Dein Konto konnte nicht neu geladen werden.")
                        return
                    }
                    updated = ProfileDraft(name: account.name)
                } else {
                    updated = try await server.saveProfile(edit, replacing: original)
                }
                guard current else { return }
                draft = updated
                self.original = updated
                saved = true
            } catch {
                guard current else { return }
                problem = SignInChoices.explain(error)
            }
        }
    }
}
