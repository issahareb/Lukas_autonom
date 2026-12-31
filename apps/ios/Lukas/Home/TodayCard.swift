// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Today in one dark panel, like an instrument: the same in light and dark, as in the dashboard.
struct TodayCard: View {
    @Environment(AppState.self) private var app
    private var currentUpgrade: (() -> Void)? {
        guard app.isHosted, let user = app.account, !user.isLoose, usage.credits.isEmpty else { return nil }
        if let upgrade { return { app.diagnostics.record(.plansUsage); upgrade() } }
        guard user.plan == "pro" else { return nil }
        return { app.diagnostics.record(.plansUsage); app.showsPlans = true }
    }
    let usage: UsageToday
    /// When this answer arrived, to turn the clock of the server into the one of the phone.
    let arrived: Date
    let enter: (UsageToday.Credit, Double) async -> Bool
    /// Set while a larger plan can be bought.
    var upgrade: (() -> Void)?
    @State private var asksFor: UsageToday.Credit?
    @State private var amount = ""
    @State private var notSaved = false

    private static let panel = Color(red: 0.059, green: 0.063, blue: 0.051)
    private static let tile = Color(red: 0.110, green: 0.114, blue: 0.094)
    private static let text = Color(red: 0.953, green: 0.949, blue: 0.918)
    private static let quiet = Color(red: 0.675, green: 0.678, blue: 0.635)
    private static var glow: Color { Color.glow }
    private static let red = Color(red: 1, green: 0.561, blue: 0.478)

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(t("Today", "Heute")).font(.headline).padding(.horizontal, 6).padding(.bottom, 2).accessibilityAddTraits(.isHeader)
            left
            spent
            TimelineView(.periodic(from: arrived, by: usage.running.isEmpty ? 60 : 1)) { running(at: $0.date) }
        }
        .padding(14)
        .foregroundStyle(Self.text)
        .background(Self.panel, in: .rect(cornerRadius: 32, style: .continuous))
        .accessibilityElement(children: .contain).accessibilityIdentifier("today")
        .alert(t("Balance at \(asksFor?.name ?? "")", "Guthaben bei \(asksFor?.name ?? "")"), isPresented: Binding(get: { asksFor != nil }, set: { if !$0 { asksFor = nil } })) {
            TextField(t("Amount in US dollars", "Betrag in US-Dollar"), text: $amount).keyboardType(.decimalPad)
            Button(t("Save", "Speichern")) { save() }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: { Text(t("You find it on the provider's website. From now on Lukas subtracts every call.", "Du findest es auf der Website des Anbieters. Ab jetzt zieht Lukas jeden Aufruf ab.")) }
        .alert(t("The balance was not saved.", "Das Guthaben wurde nicht gespeichert."), isPresented: $notSaved) {} message: {
            Text(t("Enter an amount such as 25 or 12.50 and check the connection.", "Gib einen Betrag wie 25 oder 12,50 ein und prüfe die Verbindung."))
        }
    }

    // MARK: Tiles

    @ViewBuilder private var left: some View {
        tile("key", usage.plan == nil ? t("Balance", "Guthaben") : "Lukas", badge: usage.plan?.name) {
            if let plan = usage.plan {
                if plan.month == nil && plan.session == nil && plan.week == nil {
                    note(t("You pay your AI provider directly. There is no limit for answers here.", "Du zahlst deinen KI-Anbieter direkt. Für Antworten gibt es hier keine Grenze."))
                }
                if let session = plan.session { window(t("Today", "Heute"), session) }
                if let week = plan.week { window(t("Week", "Woche"), week) }
                if let month = plan.month {
                    window(t("Month", "Monat"), month.window)
                    if plan.saving == true {
                        note(t("Used up. Short answers go on until the new month begins.", "Aufgebraucht. Kurze Antworten gehen weiter, bis der neue Monat beginnt."))
                    } else {
                        if let day = month.lastsUntil { note(t("Lasts until about \(self.day(day)) at this pace.", "Reicht bei diesem Tempo bis etwa \(self.day(day)).")) }
                        note(t("For demanding tasks. Ordinary questions go on after that.", "Für anspruchsvolle Aufgaben. Normale Fragen gehen auch danach weiter."))
                    }
                    if let searches = plan.searches { note(t("\(searches.left) of \(searches.total) web searches left", "\(searches.left) von \(searches.total) Websuchen übrig")) }
                }
                if let upgrade = currentUpgrade, let choice = WorkflowEntry.next(for: plan) {
                    if choice == .searches {
                        note(t("You can continue without web search.", "Du kannst ohne Websuche weitermachen."))
                    }
                    Button(choice == .pro ? t("Compare Pro", "Pro vergleichen") : t("Compare Max", "Max vergleichen"), action: upgrade).font(.subheadline.weight(.semibold)).foregroundStyle(Self.glow).buttonStyle(.plain)
                        .frame(minHeight: 44, alignment: .leading).contentShape(.rect).padding(.vertical, -8).accessibilityIdentifier("more-with-pro")
                }
            } else if usage.credits.isEmpty {
                note(t("No paid AI provider is connected. Your own models cost nothing here.", "Kein bezahlter KI-Anbieter verbunden. Eigene Modelle kosten hier nichts."))
            } else {
                ForEach(usage.credits) { credit in
                    if credit.id != usage.credits.first?.id { Rectangle().fill(.white.opacity(0.09)).frame(height: 1) }
                    account(credit)
                }
            }
        }
    }

    private func window(_ name: String, _ window: UsageToday.Window) -> some View {
        let now = usage.now.addingTimeInterval(Date.now.timeIntervalSince(arrived))
        return meter(name, detail: Label(UsageToday.rest(window.resetsAt.timeIntervalSince(now)), systemImage: "arrow.clockwise"), percent: window.leftPercent, mark: window.timeLeft(at: now))
    }

    @ViewBuilder private func account(_ credit: UsageToday.Credit) -> some View {
        if let left = credit.leftUsd, let percent = credit.leftPercent, let total = credit.totalUsd {
            meter(credit.name, detail: Text(money(left)), percent: percent)
            note(credit.basis == .provider ? t("of \(money(total)), limit of your key", "von \(money(total)), Limit deines Schlüssels")
                 : t("of \(money(total)) since \(day(credit.asOf)), calculated from list prices", "von \(money(total)) seit \(day(credit.asOf)), nach Listenpreisen berechnet"))
        } else {
            Text(credit.name).font(.subheadline.weight(.semibold))
            note(t("The provider does not tell the balance. Enter it once and Lukas subtracts every call.", "Der Anbieter verrät das Guthaben nicht. Trag es einmal ein, dann zieht Lukas jeden Aufruf ab."))
        }
        if credit.basis != .provider {
            Button(credit.basis == nil ? t("Enter balance", "Guthaben eintragen") : t("Balance topped up?", "Guthaben aufgeladen?")) { amount = ""; asksFor = credit }
                .font(.subheadline.weight(.semibold)).foregroundStyle(Self.glow).buttonStyle(.plain)
                .frame(minHeight: 44, alignment: .leading).contentShape(.rect).padding(.vertical, -8)
        }
    }

    private var spent: some View {
        tile("dollarsign.circle", t("Spending", "Ausgaben")) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(money(usage.today.usd)).font(.largeTitle.weight(.bold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1)
                Text(t("API value", "API-Wert")).font(.footnote).foregroundStyle(Self.quiet)
            }
            .accessibilityElement(children: .combine)
            if let cached = usage.today.cachedPercent { bar(cached, height: 5) }
            note([t("\(tokens(usage.today.tokens)) tokens", "\(tokens(usage.today.tokens)) Tokens"),
                  usage.today.cachedPercent.map { t("\(Int($0)) % from cache", "\(Int($0)) % aus dem Cache") }].compactMap(\.self).joined(separator: " · "))
            if let costs = usage.today.breakdown {
                DisclosureGroup(t("Cost breakdown", "Kosten aufschlüsseln")) {
                    note(t("Token estimate", "Geschätzte Tokenkosten") + " · " + money(costs.tokenUsd))
                    if costs.searches > 0 {
                        note(t("Metered web searches (\(costs.searches))", "Erfasste Websuchen (\(costs.searches))") + " · " + money(costs.searchUsd))
                    }
                    if costs.otherUsd > 0 {
                        note(t("Other amounts including older combined receipts", "Weitere Beträge inkl. älterer Sammelbelege") + " · " + money(costs.otherUsd))
                    }
                }
                .font(.subheadline).tint(Self.glow)
            }
            if usage.today.unpriced > 0 {
                note(t("Calls without a known price, not included: \(usage.today.unpriced)", "Aufrufe ohne bekannten Preis, nicht enthalten: \(usage.today.unpriced)"))
            }
        }
    }

    private func running(at date: Date) -> some View {
        tile("waveform.path.ecg", t("Now", "Jetzt")) {
            if usage.running.isEmpty { note(t("Nothing is running right now.", "Gerade läuft nichts.")) }
            ForEach(usage.running) { job in
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(source(job.source)).font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(UsageToday.clock(usage.now.timeIntervalSince(job.startedAt) + date.timeIntervalSince(arrived)))
                            .font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(Self.glow)
                    }
                    let facts = [job.model, job.outputTokens > 0 ? t("\(tokens(job.outputTokens)) written", "\(tokens(job.outputTokens)) geschrieben") : nil, job.usd > 0 ? money(job.usd) : nil]
                        .compactMap(\.self).joined(separator: " · ")
                    note(facts.isEmpty ? t("Just started", "Gerade gestartet") : facts)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    // MARK: Pieces

    private func tile(_ symbol: String, _ title: String, badge: String? = nil, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: symbol).foregroundStyle(Self.glow).accessibilityHidden(true)
                Text(title)
                Spacer(minLength: 0)
                if let badge {
                    Text(badge).font(.caption.weight(.semibold)).foregroundStyle(Self.glow)
                        .padding(.horizontal, 9).padding(.vertical, 3).background(Self.glow.opacity(0.15), in: .capsule)
                }
            }
            .font(.subheadline.weight(.semibold))
            content()
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(Self.tile, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private func note(_ text: String) -> some View {
        Text(text).font(.footnote).foregroundStyle(Self.quiet).fixedSize(horizontal: false, vertical: true)
    }

    private func meter(_ name: String, detail: some View, percent: Double, mark: Double? = nil) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(name).font(.subheadline.weight(.semibold))
                detail.font(.footnote).labelStyle(.titleAndIcon).monospacedDigit().foregroundStyle(Self.quiet)
                Spacer(minLength: 4)
                Text(t("\(Int(percent)) % left", "\(Int(percent)) % übrig")).font(.subheadline.weight(.bold)).monospacedDigit()
                    .foregroundStyle(percent < 10 ? Self.red : Self.text)
            }
            bar(percent, height: 9, mark: mark)
        }
        .accessibilityElement(children: .combine)
    }

    private func bar(_ percent: Double, height: CGFloat, mark: Double? = nil) -> some View {
        GeometryReader { space in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.13))
                Capsule().fill(percent < 10 && height > 5 ? Self.red : Self.glow).frame(width: max(percent > 0 ? height : 0, space.size.width * min(1, percent / 100)))
                if let mark { Rectangle().fill(.white).frame(width: 2).offset(x: (space.size.width - 2) * mark) }
            }
        }
        .frame(height: height).accessibilityHidden(true)
    }

    // MARK: Words

    private func save() {
        guard let credit = asksFor else { return }
        guard let usd = UsageToday.amount(amount) else { notSaved = true; return }
        Task { if await !enter(credit, usd) { notSaved = true } }
    }
    private func money(_ usd: Double) -> String {
        if usd > 0, usd < 0.01 { return "< " + money(0.01) }
        return usd.formatted(.currency(code: "USD").precision(.fractionLength(usd == usd.rounded() ? 0 : 2)).locale(AppLanguage.locale))
    }
    private func tokens(_ count: Int) -> String { count.formatted(.number.notation(.compactName).locale(AppLanguage.locale)) }
    private func day(_ date: Date?) -> String { date?.formatted(.dateTime.day().month(.wide).locale(AppLanguage.locale)) ?? "" }
    private func source(_ key: String) -> String {
        switch key {
        case "chat": "Chat"
        case "autonomie": t("Autonomous work", "Autonome Arbeit")
        case "telefon": t("Phone calls", "Telefonie")
        case "sprache": t("Voice chat", "Sprachchat")
        case "reflexion": t("Reflection", "Reflexion")
        case "studio": "Studio"
        default: t("Other work", "Andere Arbeit")
        }
    }
}
