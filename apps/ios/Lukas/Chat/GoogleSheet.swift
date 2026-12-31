// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Searching with Google in the own browser. The person sees and changes what goes out, and nothing
/// goes out before they tap. Lukas does not learn what they find there.
struct GoogleSheet: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let service: any LukasService
    @State var text: String
    /// Whether this installation lets anything go to Google. nil: not known yet.
    @State private var isAllowed: Bool?
    @State private var isUnknown = false
    @FocusState private var hasFocus: Bool

    private var search: GoogleText { GoogleText(text, own: app.address?.host) }

    private var reason: String? {
        if isAllowed == false { return t("This installation works locally only. Searching with Google is switched off.", "Diese Installation arbeitet nur lokal. Die Suche mit Google ist ausgeschaltet.") }
        return switch search.problem {
        case .secret: t("This looks like a password or a key. Remove it first.", "Das sieht nach einem Passwort oder Schlüssel aus. Entferne es zuerst.")
        case .internal: t("This contains an internal address. Remove it first.", "Hier steht eine interne Adresse. Entferne sie zuerst.")
        case .long: t("Shorten the text to \(GoogleText.most) characters.", "Kürze den Text auf \(GoogleText.most) Zeichen.")
        case .empty, nil: nil
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    TextField(t("Search text", "Suchtext"), text: $text, axis: .vertical)
                        .lineLimit(1...5).focused($hasFocus).submitLabel(.search).padding(16)
                        .background(Color.sunken, in: .rect(cornerRadius: 20, style: .continuous)).accessibilityIdentifier("google-text")
                    Text(t("Google gets only this text, nothing else from the conversation. You can change it.", "Google bekommt nur diesen Text, sonst nichts aus dem Gespräch. Du kannst ihn ändern."))
                        .font(.footnote).foregroundStyle(.muted)
                    if let reason { ProblemNote(text: reason) }
                    if isUnknown {
                        ProblemNote(text: t("Could not check whether Google may be used here.", "Es ließ sich nicht prüfen, ob Google hier genutzt werden darf."), action: (t("Try again", "Nochmal"), { Task { await ask() } }))
                    }
                    Button { open() } label: { Label(t("Open in Google", "In Google öffnen"), systemImage: "arrow.up.right") }
                        .buttonStyle(.actionWide).disabled(isAllowed != true || search.page == nil).accessibilityIdentifier("google-open")
                        .accessibilityHint(t("Opens your browser", "Öffnet deinen Browser"))
                }
                .padding(20)
            }
            .background(Color.paper)
            .navigationTitle(t("Search with Google", "Mit Google suchen")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large]).presentationBackground(Color.paper).presentationCornerRadius(36)
        .task { await ask() }
    }

    private func ask() async {
        isUnknown = false
        do { isAllowed = try await service.opensGoogle() } catch is CancellationError {} catch { isUnknown = true }
    }

    private func open() {
        guard isAllowed == true, let page = search.page else { return }
        openURL(page)
        dismiss()
    }
}
