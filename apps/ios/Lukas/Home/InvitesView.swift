// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

/// The owner invites friends. A code is shown once, right after it was made. Afterwards nobody can read it,
/// not here and not on the server.
struct InvitesView: View {
    @Environment(AppState.self) private var app
    @State private var invites: [LukasCloud.Invite] = []
    @State private var fresh: LukasCloud.NewInvite?
    @State private var note = ""
    @State private var plan: LukasCloud.InvitePlan = .pro
    @State private var problem: String?
    @State private var isLoaded = false
    @State private var isBusy = false
    @State private var hasCopied = false
    @State private var ending: LukasCloud.Invite?

    var body: some View {
        Form {
            Section {
                if let fresh { code(fresh).listRowInsets(EdgeInsets()) } else {
                    Picker(t("Plan", "Tarif"), selection: $plan) {
                        ForEach(LukasCloud.InvitePlan.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented).disabled(isBusy).accessibilityIdentifier("invite-plan")
                    TextField(t("For whom? Only you see this.", "Für wen? Das siehst nur du."), text: $note).submitLabel(.done).onSubmit { create() }.accessibilityIdentifier("invite-note")
                    Button { create() } label: { if isBusy { ProgressView() } else { Text(t("Create invitation", "Einladung erstellen")) } }.disabled(isBusy).accessibilityIdentifier("create-invite")
                }
                if let problem { ProblemNote(text: problem).listRowInsets(EdgeInsets()) }
            } footer: {
                Text(t("Whoever has the code gets a new, empty Lukas with \(plan.title) for 30 days. They see nothing of yours. A code works once and has to be used within two weeks.",
                       "Wer den Code hat, bekommt für 30 Tage einen neuen, leeren Lukas mit \(plan.title). Von dir ist darin nichts zu sehen. Ein Code gilt einmal und muss innerhalb von zwei Wochen benutzt werden."))
            }
            .listRowBackground(Color.sunken)
            if !invites.isEmpty {
                Section(t("Invited so far", "Bisher eingeladen")) { ForEach(invites) { row($0) } }.listRowBackground(Color.sunken)
            } else if !isLoaded && problem == nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
        }
        .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink).solidTopEdge().floatingBottom {}
        .navigationTitle(t("Invite friends", "Freunde einladen")).navigationBarTitleDisplayMode(.inline)
        .animation(.smooth, value: fresh)
        .task { await load() }
        .refreshable { await load() }
        .sensoryFeedback(.success, trigger: fresh)
    }

    private func code(_ made: LukasCloud.NewInvite) -> some View {
        VStack(spacing: 14) {
            Text(made.invite.note.isEmpty ? t("Your invitation", "Deine Einladung") : t("Invitation for \(made.invite.note)", "Einladung für \(made.invite.note)")).font(.headline)
            if let granted = made.invite.plan {
                Text(t("\(granted.title) for \(made.invite.days) days", "\(granted.title) für \(made.invite.days) Tage"))
            }
            Text(made.code).font(.system(.title3, design: .monospaced, weight: .bold)).multilineTextAlignment(.center).textSelection(.enabled).privacySensitive().accessibilityIdentifier("invite-code")
            Text(t("Send it now. This code is not shown again.", "Schick ihn jetzt weiter. Dieser Code wird nicht noch einmal angezeigt.")).font(.footnote).multilineTextAlignment(.center)
            HStack(spacing: 10) {
                ShareLink(item: letter(made.code, days: made.invite.days)) { Label(t("Share", "Teilen"), systemImage: "square.and.arrow.up") }.buttonStyle(.action)
                Button { copy(made.code) } label: { Label(hasCopied ? t("Copied", "Kopiert") : t("Copy", "Kopieren"), systemImage: hasCopied ? "checkmark" : "doc.on.doc").contentTransition(.symbolEffect(.replace)) }.buttonStyle(.quiet)
            }
            Button(t("Done", "Fertig")) { fresh = nil; hasCopied = false; note = ""; plan = .pro }.font(.subheadline.weight(.semibold)).frame(minHeight: 44).accessibilityIdentifier("invite-done")
        }
        // A button of the form would take the whole row otherwise.
        .buttonStyle(.borderless)
        .foregroundStyle(.onStage).padding(20).frame(maxWidth: .infinity).background(Color.stage)
    }

    private func letter(_ code: String, days: Int) -> String {
        t("I invite you to try L.U.K.A.S. for \(days) days. Open the app, tap “I have an invitation” and enter this code:\n\n\(code)\n\nIt works once.",
          "Ich lade dich ein, L.U.K.A.S. \(days) Tage lang auszuprobieren. Öffne die App, tippe auf „Ich habe eine Einladung“ und gib diesen Code ein:\n\n\(code)\n\nEr gilt einmal.")
    }

    /// A secret: it stays on this phone and leaves the clipboard after ten minutes.
    private func copy(_ code: String) {
        UIPasteboard.general.setItems([["public.utf8-plain-text": code]], options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(600)])
        hasCopied = true
    }

    private func row(_ invite: LukasCloud.Invite) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(invite.note.isEmpty ? t("Without a name", "Ohne Namen") : invite.note).fontWeight(.medium)
                Text([invite.plan?.title, state(invite)].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(.muted)
                if let usd = invite.usd, let spent = invite.spent { Text(t("\(money(spent)) of \(money(usd)) used", "\(money(spent)) von \(money(usd)) verbraucht")).font(.footnote).monospacedDigit().foregroundStyle(.muted) }
            }
            Spacer()
            if invite.state != .ended {
                Button(t("End", "Beenden"), role: .destructive) { ending = invite }.font(.subheadline.weight(.semibold)).buttonStyle(.borderless).accessibilityIdentifier("end-invite")
                    .confirmationDialog(t("End this invitation?", "Einladung beenden?"), isPresented: Binding(get: { ending?.id == invite.id }, set: { if !$0 { ending = nil } }), titleVisibility: .visible) {
                        Button(t("End", "Beenden"), role: .destructive) { end(invite) }
                    } message: {
                        Text(invite.state == .open ? t("The code stops working.", "Der Code gilt dann nicht mehr.") : t("Access from this invitation ends immediately. The account and its content remain.", "Der Zugang über diese Einladung endet sofort. Das Konto und seine Inhalte bleiben erhalten."))
                    }
            }
        }
    }

    private func state(_ invite: LukasCloud.Invite) -> String {
        let day = invite.until?.formatted(.dateTime.day().month(.wide).locale(AppLanguage.locale)) ?? ""
        return switch invite.state {
        case .open: t("Not used yet, valid until \(day)", "Noch nicht benutzt, gültig bis \(day)")
        case .active: t("In use until \(day)", "In Benutzung bis \(day)")
        case .ended: t("Ended", "Beendet")
        }
    }

    /// What the models cost is counted in US dollars, like on the bill of the provider.
    private func money(_ amount: Double) -> String { amount.formatted(.currency(code: "USD").locale(AppLanguage.locale)) }

    private func load() async {
        guard let cloud = app.cloud else { return }
        do { invites = try await cloud.invites(); isLoaded = true; problem = nil } catch is CancellationError {} catch { problem = SignInChoices.explain(error) }
    }
    private func create() {
        guard !isBusy else { return }
        let selected = plan, label = note
        work { cloud in fresh = try await cloud.invite(note: label, plan: selected) }
    }
    private func end(_ invite: LukasCloud.Invite) { work { try await $0.end(invite: invite.id) } }

    private func work(_ job: @escaping @MainActor (LukasCloud) async throws -> Void) {
        guard let cloud = app.cloud else { return }
        (isBusy, problem) = (true, nil)
        Task {
            defer { isBusy = false }
            do { try await job(cloud); await load() } catch { problem = SignInChoices.explain(error) }
        }
    }
}
