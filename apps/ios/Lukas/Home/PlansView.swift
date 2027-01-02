// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import StoreKit
import SwiftUI

/// What the paid plans add, what they cost and how they end. The numbers come from the server, the
/// prices from the App Store, so nothing here can promise something else.
struct PlansView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.purchase) private var purchase
    @State private var yearly = false
    @State private var busy: String?
    @State private var problem: String?
    @State private var thanks: String?
    @State private var showManagement = false
    @State private var manages = false
    @State private var isOffline = false
    @State private var asksForCode = false
    @State private var code = ""

    @State private var presentation: DeskStart?
    @State private var participant: UUID?

    private var paid: [LukasCloud.Offer.Plan] { app.offer?.plans.filter { !$0.products.isEmpty } ?? [] }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    hero
                    if let presentation, participant == app.account?.id { PlanEmphasis(info:presentation) }
                    if isOffline {
                        ProblemNote(text: t("The plans cannot be loaded right now.", "Die Pläne lassen sich gerade nicht laden."), action: (t("Try again", "Nochmal"), { Task { await load() } }))
                    } else if paid.isEmpty || app.shop.isLoading { ProgressView().frame(height: 160) } else {
                        Picker(t("Billing", "Abrechnung"), selection: $yearly) {
                            Text(t("Monthly", "Monatlich")).tag(false)
                            Text(t("Yearly", "Jährlich")).tag(true)
                        }
                        .pickerStyle(.segmented).accessibilityIdentifier("billing")
                        if let problem { ProblemNote(text: problem) }
                        if showManagement {
                            Button(t("Check Apple subscription", "Apple-Abo prüfen")) { manages = true }.buttonStyle(.quietWide)
                        }
                        ForEach(paid) { card($0) }
                    }
                    small
                }
                .padding(.horizontal, 18).padding(.bottom, 28)
            }
            .background(Color.paper).foregroundStyle(.ink).solidTopEdge()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Close", "Schließen")) { dismiss() }.accessibilityIdentifier("close-plans") } }
        }
        .task(id:app.account?.id) {
            presentation = nil
            participant = nil
            let person = app.account?.id
            await load()
            guard let person, app.account?.id == person, !Task.isCancelled,
                  let cloud = app.cloud, app.account?.isLoose == false, app.account?.guest == nil,
                  !app.shop.items.isEmpty, !app.isLocked, !app.isSignedOut,
                  let data = try? await cloud.workspace.start(), data.settings.research,
                  let trial = data.trial, app.cloud === cloud, app.account?.id == person,
                  !Task.isCancelled, !app.isLocked, !app.isSignedOut else { return }
            participant = person
            presentation = data
            _ = try? await cloud.workspace.record(trial.trial, "view")
        }
        .onChange(of: manages) { _, open in if open { event("manage") } }
        .onDisappear { app.diagnostics.record(.plansClosed) }
        .onChange(of: yearly) { _, annual in app.diagnostics.record(annual ? .billingYear : .billingMonth) }
        .manageSubscriptionsSheet(isPresented: $manages)
        .alert(t("Your invitation", "Deine Einladung"), isPresented: $asksForCode) {
            TextField("LUKAS-", text: $code).textInputAutocapitalization(.characters).autocorrectionDisabled()
            Button(t("Use", "Einlösen")) { redeem() }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        }
        .sensoryFeedback(.success, trigger: thanks)
    }

    private var hero: some View {
        VStack(spacing: 8) {
            HeadView(expression: thanks == nil ? .happy : .delighted, plays: true).frame(width: 128, height: 128)
            Text(thanks ?? t("More Lukas", "Mehr Lukas")).font(.title.weight(.semibold)).multilineTextAlignment(.center)
            Text(t("Premium models for demanding tasks, and a lot more of everything.", "Premium-Modelle für anspruchsvolle Aufgaben und von allem deutlich mehr."))
                .font(.subheadline).multilineTextAlignment(.center)
        }
        .foregroundStyle(.ink).padding(.horizontal, 24).padding(.vertical, 20).frame(maxWidth: .infinity)
        .background(Color.glowSoft, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private func card(_ plan: LukasCloud.Offer.Plan) -> some View {
        let isMine = app.account?.plan == plan.name
        let item = plan.products.first { $0.hasSuffix(yearly ? ".year" : ".month") }.flatMap { app.shop.items[$0] }
        return VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text(plan.title).font(.title2.weight(.semibold))
                Spacer()
                if isMine { Text(t("Your plan", "Dein Plan")).font(.caption.weight(.semibold)).foregroundStyle(.glowText).padding(.horizontal, 10).padding(.vertical, 4).background(Color.glowSoft, in: .capsule) }
            }
            if let item {
                if participant == app.account?.id, presentation?.trial?.arm == "comparison" {
                    PlanArithmetic(item:item,monthly:plan.products.first { $0.hasSuffix(".month") }.flatMap { app.shop.items[$0] },
                                   yearly:yearly,recommend:plan.name == "pro" && app.account?.isFree == true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(item.price).font(.title.weight(.bold)).monospacedDigit()
                        Text(yearly ? t("per year", "im Jahr") : t("per month", "im Monat")).foregroundStyle(.muted)
                    }
                    if let month = item.perMonth { Text(t("\(month) per month", "\(month) im Monat")).font(.footnote).foregroundStyle(.muted) }
                }
                .accessibilityElement(children: .combine)
            }
            VStack(alignment: .leading, spacing: 9) {
                point(t("\(plan.factor) times as much as Free", "\(plan.factor)-mal so viel wie Free"))
                point(t("One share for the whole month, no locks by the hour or the week", "Ein Kontingent für den ganzen Monat, keine Sperren nach Stunden oder Wochen"))
                if let searches = plan.searches, searches > 0 { point(t("\(searches) web searches a month", "\(searches) Websuchen im Monat")) }
                point(t("Premium models for code, analysis and long tasks", "Premium-Modelle für Code, Analysen und lange Aufgaben"))
                point(t("\(size(plan.storage)) for your files, up to \(size(plan.messageFiles)) per message", "\(size(plan.storage)) für deine Dateien, bis \(size(plan.messageFiles)) je Nachricht"))
                if let maximum = plan.maxFile, maximum < plan.storage { point(t("Up to " + size(maximum) + " per stored file", "Bis " + size(maximum) + " pro gespeicherter Datei")) }
                if let jobs = plan.jobs, jobs > 0 { point(t("Works on his own: up to \(jobs) jobs at fixed times", "Arbeitet selbstständig: bis zu \(jobs) Aufträge zu festen Zeiten")) }
                if plan.computer == true { point(t("A computer of his own: writes programs, tests ideas, creates Excel, Word and PDF files", "Eigener Computer: schreibt Programme, testet Ideen, erstellt Excel, Word und PDF")) }
                point(t("\(plan.atOnce) answers at the same time", "\(plan.atOnce) Antworten gleichzeitig"))
            }
            if isMine {
                if app.account?.renews != nil { Button(t("Manage subscription", "Abo verwalten")) { manages = true }.buttonStyle(.quietWide) }
            } else if let item {
                Button { buy(item) } label: { if busy == item.id { ProgressView() } else { Text(app.account?.isFree == false ? t("Switch to \(plan.title)", "Zu \(plan.title) wechseln") : t("Get \(plan.title)", "\(plan.title) holen")) } }
                    .buttonStyle(.actionWide).disabled(busy != nil || app.account == nil).accessibilityIdentifier("buy-\(plan.name)")
            } else {
                Text(t("The App Store does not offer this plan right now.", "Der App Store bietet diesen Plan gerade nicht an.")).font(.footnote).foregroundStyle(.muted)
            }
        }
        .padding(20).cardSurface(28)
    }

    private func point(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(.glowText).accessibilityHidden(true)
            Text(text).font(.subheadline)
        }
    }

    /// The App Store wants duration, renewal, terms and privacy beside the price.
    private var small: some View {
        VStack(spacing: 6) {
            Text(t("The subscription renews on its own until you cancel it, at the latest 24 hours before it ends. Your Apple Account is charged. You cancel in the settings of your iPhone or under “Manage subscription”. When a limit is reached, Lukas says when it goes on. Nothing extra is ever charged.",
                   "Das Abo verlängert sich von selbst, bis du es kündigst, spätestens 24 Stunden vor dem Ende. Bezahlt wird über deinen Apple Account. Kündigen kannst du in den Einstellungen deines iPhones oder unter „Abo verwalten“. Ist ein Limit erreicht, sagt dir Lukas, wann es weitergeht. Mehr als das Abo wird nie berechnet."))
                .font(.caption).foregroundStyle(.muted).multilineTextAlignment(.center)
            if app.offer?.storePolicy == nil, app.offer?.signIn.invite == true, app.account?.isFree == true {
                Button { asksForCode = true } label: { link(t("I have an invitation", "Ich habe eine Einladung")) }.buttonStyle(.plain).foregroundStyle(.glowText).disabled(busy != nil)
            }
            HStack(spacing: 4) {
                Button { restore() } label: { link(t("Restore purchases", "Käufe wiederherstellen")) }.disabled(busy != nil)
                Link(destination: Links.terms) { link(t("Terms", "Bedingungen")) }
                Link(destination: Links.privacy) { link(t("Privacy", "Datenschutz")) }
            }
            .buttonStyle(.plain).foregroundStyle(.glowText)
        }
    }
    private func link(_ text: String) -> some View { Text(text).font(.footnote.weight(.medium)).padding(.horizontal, 7).frame(minHeight: 44).contentShape(.rect) }
    private func size(_ bytes: Int) -> String { Int64(bytes).formatted(.byteCount(style: .memory).locale(AppLanguage.locale)) }

    private func load() async {
        isOffline = false
        do { try await app.loadOffer() } catch { isOffline = true; return }
        await app.shop.load(paid)
    }

    private func event(_ name: String) {
        guard let test = presentation?.trial, let cloud = app.cloud, let participant,
              app.account?.id == participant, !app.isLocked, !app.isSignedOut else { return }
        Task { _ = try? await cloud.workspace.record(test.trial, name) }
    }

    private func buy(_ item: Shop.Item) {
        guard let account = app.account?.id else { return }
        busy = item.id
        problem = nil
        event("checkout")
        app.diagnostics.record(.purchaseStarted)
        Task { show(await app.shop.buy(item, for: account, with: purchase)); busy = nil }
    }

    private func restore() {
        busy = "restore"
        problem = nil
        Task { show(await app.shop.restore(), restoring: true); busy = nil }
    }

    private func redeem() {
        guard let cloud = app.cloud else { return }
        busy = "invitation"
        problem = nil
        Task {
            do {
                try await cloud.redeem(invite: code)
                guard app.cloud === cloud else { busy = nil; return }
                await app.readAccount()
                guard app.cloud === cloud else { busy = nil; return }
                code = ""
                if let account = app.account, !account.isFree, account.guest == nil {
                    thanks = t("Welcome. \(account.title) is active.", "Willkommen. \(account.title) ist aktiv.")
                } else {
                    thanks = t("Invitation redeemed. Refresh your account.", "Einladung eingelöst. Bitte aktualisiere dein Konto.")
                }
            }
            catch { problem = SignInChoices.explain(error) }
            busy = nil
        }
    }

    private func show(_ result: Shop.Result, restoring: Bool = false) {
        if case .failed = result { showManagement = true } else { showManagement = false }
        if !restoring {
            switch result {
            case .bought: app.diagnostics.record(.purchaseCompleted)
            case .waiting: event("pending"); app.diagnostics.record(.purchasePending)
            case .cancelled: event("cancel"); app.diagnostics.record(.purchaseCancelled)
            case .failed: event("error"); app.diagnostics.record(.purchaseFailed)
            }
        }
        switch result {
        case .bought: thanks = t("Thank you. Your plan is active.", "Danke. Dein Plan ist aktiv.")
        case .waiting: problem = t("The purchase waits for a permission, for example from your family. The plan opens on its own afterwards.", "Der Kauf wartet auf eine Erlaubnis, zum Beispiel aus deiner Familie. Danach öffnet sich der Plan von selbst.")
        case .cancelled: break
        case .failed(let text): problem = text ?? t("Purchase not confirmed. Check your subscriptions before trying again.", "Kauf nicht bestätigt. Prüfe vor einem neuen Versuch deine Abos.")
        }
    }
}
