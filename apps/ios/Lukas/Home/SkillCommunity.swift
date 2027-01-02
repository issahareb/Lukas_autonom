// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct ReferralPage: View {
    let cloud: LukasCloud
    @State private var status: LukasCloud.Referral?
    @State private var code = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var accepting = false

    var body: some View {
        Form {
            Section {
                Text(t("For every new paid subscription you both get 5% more Instant allowance for up to 30 days. Up to three active bonuses. No cash value.",
                       "Für jedes neue bezahlte Abo bekommt ihr beide bis zu 30 Tage lang 5 % mehr Instant-Kontingent. Maximal drei aktive Boni. Keine Auszahlung."))
                Text(t("Existing limits and the shared budget still apply. The bonus ends if the subscription expires or is refunded.",
                       "Tarifgrenzen und gemeinsames Budget gelten weiter. Bei Ablauf oder Erstattung endet der Bonus.")).font(.footnote)
                if let status {
                    LabeledContent(t("Active bonuses", "Aktive Boni"), value: "\(status.active) / 3")
                    if let id = status.code {
                        Text(id.uuidString).font(.caption.monospaced()).textSelection(.enabled)
                        if let end = status.expiresAt { Text(end, style: .date) }
                        ShareLink(item: t("Try L.U.K.A.S. Enter this referral code in Skills within 7 days, before subscribing. We both get an Instant bonus if you subscribe within 30 days.",
                                          "Probier L.U.K.A.S. aus. Gib diesen Empfehlungscode unter Skills innerhalb von 7 Tagen vor dem Abo ein. Wenn du binnen 30 Tagen ein Abo kaufst, bekommen wir beide einen Instant-Bonus.") + "\n" + id.uuidString) {
                            Label(t("Share code", "Code teilen"), systemImage: "square.and.arrow.up")
                        }
                        Button(t("Disable code", "Code deaktivieren"), role: .destructive) { change("revoke") }
                    } else {
                        Button(t("Create code for 30 days", "Code für 30 Tage erstellen")) { change("issue") }
                    }
                }
            }
            if status?.accepted == false {
                Section(t("Have a code?", "Code erhalten?")) {
                    TextField(t("Referral code", "Empfehlungscode"), text: $code)
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                    Text(t("For new accounts in their first seven days, before a purchase. One code per account. The inviter can see the bonus count.",
                           "Für neue Konten in den ersten sieben Tagen vor dem Kauf. Ein Code pro Konto. Der Einladende sieht die Anzahl der Boni.")).font(.footnote)
                    Button(t("Apply code", "Code einlösen")) { accepting = true }.disabled(parsed == nil)
                }
            } else if status?.accepted == true { Text(t("Code linked", "Code verknüpft")) }
            if let problem { Text(problem).foregroundStyle(.red) }
        }
        .navigationTitle(t("Referrals", "Empfehlungen"))
        .disabled(busy).task { await load() }
        .confirmationDialog(t("Use this referral?", "Diese Empfehlung übernehmen?"), isPresented: $accepting) {
            Button(t("Confirm code", "Code bestätigen")) { change("accept") }
        }
    }

    private var parsed: UUID? { UUID(uuidString: code.trimmingCharacters(in: .whitespacesAndNewlines)) }
    private func change(_ action: String) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await cloud.recommend(action, code: parsed); code = ""; await load() }
            catch { problem = t("Code expired, invalid or not eligible.", "Code abgelaufen, ungültig oder nicht für dieses Konto verfügbar.") }
        }
    }
    private func load() async {
        do { status = try await cloud.referrals(); problem = nil }
        catch { problem = SignInChoices.explain(error) }
    }
}

struct RevisionPage: View {
    @Environment(\.dismiss) private var dismiss
    let cloud: LukasCloud
    let item: LukasCloud.Skill
    let changed: @MainActor () async throws -> Void
    @State private var versions: [LukasCloud.Revision] = []
    @State private var restore: LukasCloud.Revision?
    @State private var confirming = false
    @State private var evolving = false
    @State private var busy = false
    @State private var problem: String?
    @AppStorage("automaticSkillDrafts") private var automatic = true

    var body: some View {
        List {
            Section {
                if item.scope == "private" {
                    Button(item.evolve == true ? t("Stop automatic updates", "Automatik ausschalten")
                           : t("Allow private improvements", "Private Verbesserungen erlauben")) {
                        if item.evolve == true { change("disable-evolution") } else { evolving = true }
                    }.disabled(!automatic && item.evolve != true)
                    Text(t("Requires skill suggestions. Only for results that used this version. Sharing or restoring pauses updates. No new tool permissions.",
                           "Erfordert Skill-Vorschläge. Nur bei Ergebnissen mit dieser Version. Teilen oder Wiederherstellen pausiert die Automatik. Keine neuen Werkzeugrechte.")).font(.footnote)
                }
                Text(t("Up to 20 older versions. Restoring also restores your private note, disables links and keeps existing copies independent.",
                       "Bis zu 20 frühere Versionen. Beim Wiederherstellen wird auch die alte private Notiz übernommen. Links erlöschen. Fremde Kopien bleiben unabhängig.")).font(.footnote)
            }
            ForEach(versions) { version in
                DisclosureGroup("V\(version.revision) · " + version.savedAt.formatted(date: .abbreviated, time: .shortened)) {
                    SkillLines(lines: version.steps)
                    Button(t("Restore privately", "Privat wiederherstellen")) { restore = version; confirming = true }
                }
            }
            if let problem { Text(problem).foregroundStyle(.red) }
        }
        .disabled(busy).navigationTitle(t("Versions", "Versionen"))
        .task {
            guard let id = UUID(uuidString: item.id) else { return }
            do { versions = try await cloud.history(id) } catch { problem = SignInChoices.explain(error) }
        }
        .confirmationDialog(t("Save future improvements without asking?", "Künftige Verbesserungen ohne Nachfrage speichern?"), isPresented: $evolving) {
            Button(t("Allow for this skill only", "Nur für diesen Skill erlauben")) { change("enable-evolution") }
        }
        .confirmationDialog(t("Replace this version and revoke its links?", "Version ersetzen und Links widerrufen?"), isPresented: $confirming) {
            Button(t("Restore", "Wiederherstellen")) { if let restore { change("restore-private", number: restore.revision) } }
        }
    }
    private func change(_ action: String, number: Int = 0) {
        guard !busy, let id = UUID(uuidString: item.id) else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await cloud.revision(id, action: action, number: number); try await changed(); dismiss() }
            catch { problem = SignInChoices.explain(error) }
        }
    }
}

struct CommunityDesk: View {
    let cloud: LukasCloud
    @State private var queue: [LukasCloud.Submission] = []
    @State private var figures: LukasCloud.Outcomes?
    @State private var suspending: LukasCloud.Submission?
    @State private var confirm = false
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        List {
            if let problem { Text(problem).foregroundStyle(.red) }
            Section(t("Review queue", "Zur Prüfung")) {
                if queue.isEmpty { Text(t("No open submissions", "Keine offenen Einreichungen")) }
                ForEach(queue) { item in
                    DisclosureGroup(item.title) {
                        if !item.reasons.isEmpty { Text(item.reasons.joined(separator: " · ")).foregroundStyle(.orange) }
                        SkillLines(lines: item.steps)
                        Button(t("Approve", "Freigeben")) { decide(item, "approve") }
                        Button(t("Remove access", "Zugriff entfernen"), role: .destructive) { decide(item, "remove") }
                        Button(t("Suspend sharing", "Teilen sperren"), role: .destructive) { suspending = item; confirm = true }
                    }.buttonStyle(.borderless)
                }
            }
            if let figures { statistics(figures) }
        }
        .navigationTitle(t("Operator", "Betreiber")).disabled(busy)
        .task { await load() }.refreshable { await load() }
        .confirmationDialog(t("Revoke all links and suspend this creator?", "Alle Links widerrufen und diesen Anbieter sperren?"), isPresented: $confirm) {
            Button(t("Suspend", "Sperren"), role: .destructive) { if let suspending { decide(suspending, "suspend") } }
        }
    }

    @ViewBuilder private func statistics(_ stats: LukasCloud.Outcomes) -> some View {
        let c = stats.cohort
        Section(t("New accounts · 90 days", "Neue Konten · 90 Tage")) {
            LabeledContent(t("Registered", "Registriert"), value: String(c.accounts))
            LabeledContent(t("Day 1", "Tag 1"), value: ratio(c.d1, c.n1))
            LabeledContent(t("Day 7", "Tag 7"), value: ratio(c.d7, c.n7))
            LabeledContent(t("Day 30", "Tag 30"), value: ratio(c.d30, c.n30))
            LabeledContent(t("Subscription by day 30", "Abo binnen 30 Tagen"), value: ratio(c.converted, c.eligible))
            Text(t("Return means another request after starting on day 0. Only complete windows count. Purchases require verified production receipts. Missing history can lower counts.",
                   "Wiederkehr bedeutet eine erneute Anfrage nach Nutzung am ersten Tag. Nur vollständige Zeiträume zählen. Abos brauchen bestätigte Produktionsbelege. Fehlende Historie kann die Zahlen senken.")).font(.caption)
        }
        Section(t("Shared subscription budget", "Gemeinsames Abo-Budget")) {
            let p = stats.pool
            LabeledContent(t("Mode", "Modus"), value: modeTitle(p))
            if p.mode == "off" {
                Text(t("Check the server mode and the approved USD per EUR rate. Individual limits still apply.",
                       "Servermodus und freigegebenen USD-Kurs pro Euro prüfen. Einzelgrenzen gelten weiter.")).font(.caption)
            } else if p.waitingForBuyer == true {
                Text(t("Only the configured test budget is available before the first verified purchase.",
                       "Bis zum ersten bestätigten Kauf steht nur das eingerichtete Testbudget zur Verfügung.")).font(.caption)
                if let value = p.prelaunchLeftEUR { LabeledContent(t("Test budget left", "Testbudget übrig"), value: value.formatted(.currency(code:"EUR"))) }
            } else if p.legacyBlocked == true {
                Text(t("Verify existing subscriptions before launch.", "Bestehende Abos vor dem Start abgleichen.")).foregroundStyle(.red)
            } else if p.mode == "enforce", p.customers == 0 {
                Text(t("No active subscribers. New paid reservations are blocked.", "Keine aktiven Abos. Neue kostenpflichtige Reservierungen sind gesperrt.")).foregroundStyle(.red)
            }
            if let value = p.serviceBoundEUR { LabeledContent(t("Committed to subscription periods","Gebunden im Abo-Zeitraum"), value: value.formatted(.currency(code:"EUR"))) }
            if let value = p.unfundedEUR, value > 0 { LabeledContent(t("Unfunded charges","Ungedeckte Kosten"), value: value.formatted(.currency(code:"EUR"))).foregroundStyle(.red) }
            if let value = p.riskReductionEUR, value > 0 { LabeledContent(t("Reduction for risk","Kürzung für Risiken"), value: value.formatted(.currency(code:"EUR"))) }
            if let rate = p.serviceRate ?? p.rateUSDPerEUR { LabeledContent("USD / EUR", value: rate.formatted()) }
            if let target = p.targetEUR { LabeledContent(t("Target per subscriber","Ziel je Abo"), value: target.formatted(.currency(code:"EUR"))) }
            if let total = p.spendableEUR { LabeledContent(t("Total spendable","Nutzbares Budget"), value: total.formatted(.currency(code:"EUR"))) }
            if let buffer = p.bufferEUR { LabeledContent(t("Planned buffer","Geplanter Puffer"), value: buffer.formatted(.currency(code:"EUR"))) }
            if let over = p.overSpendableEUR, over > 0, p.mode == "enforce" {
                LabeledContent(t("Above budget","Über Budget"), value: over.formatted(.currency(code:"EUR"))).foregroundStyle(.red)
            }
            if let n = p.expectedExits, n > 0 { LabeledContent(t("Ending this month","Auslaufende Abos im Monat"), value: String(n)) }
            if let value = p.riskEUR, value > 0 { LabeledContent(t("Additional exposure","Zusatzrisiko"), value: value.formatted(.currency(code:"EUR"))) }
            if let value = p.overTargetEUR, value > 0 { LabeledContent(t("Above €8 target","Über dem 8-€-Ziel"), value: value.formatted(.currency(code:"EUR"))).foregroundStyle(.red) }
            if let n = p.customers { LabeledContent(t("Paying accounts", "Zahlende Konten"), value: String(n)) }
            if let avg = p.average { LabeledContent(t("UTC month per current payer", "UTC-Monat je aktuellem Zahler"), value: avg.formatted(.currency(code: "EUR"))) }
            if let held = p.held { LabeledContent(t("Reserved this UTC month", "Reserviert im UTC-Monat"), value: held.formatted(.currency(code: "EUR"))) }
            if let left = p.left { LabeledContent(t("Available", "Verfügbar"), value: left.formatted(.currency(code: "EUR"))) }
        }
        if stats.pool.mode != "off" {
            Section(t("Reconciliation","Kostenabgleich")) {
                let p = stats.pool
                if let value = p.bookedEUR { LabeledContent(t("Booked","Gebucht"), value: value.formatted(.currency(code:"EUR"))) }
                if let value = p.estimatedEUR { LabeledContent(t("Estimated","Geschätzt"), value: value.formatted(.currency(code:"EUR"))) }
                if let value = p.priorOpenEUR { LabeledContent(t("Open from prior months","Offen aus Vormonaten"), value: value.formatted(.currency(code:"EUR"))) }
                if let value = p.bookedPerPaidMonthEUR { LabeledContent(t("Booked per paid month to date","Gebucht je bisherigem Kundenmonat"), value: value.formatted(.currency(code:"EUR"))) }
                if let n = p.conflicts { LabeledContent(t("Conflicting receipts","Widersprüchliche Belege"), value: String(n)) }
                if let n = p.meterGaps { LabeledContent(t("Missing readings","Fehlende Messungen"), value: String(n)) }
            }
        }
        if let credits = stats.pool.modal {
            ModalCreditsSection(cloud: cloud, credits: credits) { await load() }
        }
        if let costs = stats.costs {
            Section(t("Metered costs · UTC month", "Erfasste Kosten · UTC-Monat")) {
                if costs.isEmpty { Text(t("No paid entries yet.", "Noch keine kostenpflichtigen Einträge.")) }
                ForEach(costs) { line in PoolCostRow(line: line) }
                Text(t("USD ledger. Each charge belongs to one category. External costs appear only after reconciliation.",
                       "USD-Abrechnung. Jede Buchung zählt einmal. Externe Kosten erscheinen erst nach dem Abgleich.")).font(.caption)
            }
        }
    }
    private func modeTitle(_ p: LukasCloud.Outcomes.Pool) -> String {
        if p.legacyBlocked == true { return t("Receipt required","Kaufbeleg erforderlich") }
        if p.waitingForBuyer == true { return t("Waiting for first subscriber", "Wartet auf erstes Abo") }
        if p.automatic == true && p.activated == false && p.mode == "enforce" { return t("Ready for first paid request","Bereit für erste kostenpflichtige Anfrage") }
        switch p.mode {
        case "enforce": return p.automatic == true ? t("Active · automatic", "Aktiv · automatisch") : t("Active", "Aktiv")
        case "shadow": return t("Observe only", "Nur beobachten")
        case "off": return t("Off", "Aus")
        default: return p.mode
        }
    }
    private func ratio(_ a: Int, _ b: Int) -> String {
        b == 0 ? "–" : "\(a)/\(b) · " + (Double(a)/Double(b)).formatted(.percent.precision(.fractionLength(1)))
    }
    private func load() async {
        problem = nil
        do { queue = try await cloud.submissions(); figures = try await cloud.outcomes() }
        catch { problem = SignInChoices.explain(error) }
    }
    private func decide(_ item: LukasCloud.Submission, _ action: String) {
        guard !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { try await cloud.review(item.token, action: action); await load() }
            catch { problem = SignInChoices.explain(error) }
        }
    }
}

private struct PoolCostRow: View {
    let line: LukasCloud.Outcomes.Cost
    private var name: String {
        switch line.activity {
        case "computer": return t("Computer","Rechner")
        case "fees": return t("Provider fees","Anbietergebühren")
        case "infrastructure": return t("Infrastructure","Infrastruktur")
        case "ai": return t("AI models","KI-Modelle")
        case "video": return t("Live camera and screen", "Livekamera und Bildschirm")
        case "edit": return t("Image editing", "Bildbearbeitung")
        case "background": return t("Background tasks", "Hintergrundaufgaben")
        case "search": return t("Search", "Suche")
        default: return t("Other usage", "Sonstige Nutzung")
        }
    }
    private var bucket: String {
        switch line.bucket {
        case "instant": return "Instant"
        case "strong": return t("Advanced", "Leistungsstark")
        case "search": return t("Search", "Suche")
        case "reserve": return "Reserve"
        default: return t("Other", "Sonstiges")
        }
    }
    private func money(_ value: Double) -> String {
        value.formatted(.currency(code: "USD").precision(.fractionLength(2...6)))
    }
    var body: some View {
        DisclosureGroup {
            LabeledContent(t("Booked", "Gebucht"), value: money(line.booked))
            LabeledContent(t("Estimated", "Geschätzt"), value: money(line.estimated))
            LabeledContent(t("Reserved", "Reserviert"), value: money(line.pending))
            if line.fresh + line.cached + line.output > 0 {
                LabeledContent(t("New input tokens", "Neue Eingabetokens"), value: line.fresh.formatted())
                LabeledContent(t("Cached input tokens", "Eingabetokens aus Cache"), value: line.cached.formatted())
                LabeledContent(t("Output tokens", "Ausgabetokens"), value: line.output.formatted())
            }
        } label: {
            LabeledContent(name + " · " + bucket, value: money(line.booked + line.estimated + line.pending))
        }
    }
}

private struct ModalCreditsSection: View {
    let cloud: LukasCloud
    let credits: LukasCloud.Outcomes.ComputeCredits
    let refresh: () async -> Void
    @State private var running = false
    @State private var confirm = false
    @State private var score: LukasCloud.ModalScore?
    @State private var failed = false

    private func usd(_ micros: Int) -> String {
        (Double(micros) / 1_000_000).formatted(.currency(code: "USD").precision(.fractionLength(2...4)))
    }
    private func title(_ operation: String) -> String {
        switch operation {
        case "background": return t("Background", "Hintergrund")
        case "whisper": return "Whisper"
        case "embed": return t("Memory", "Gedächtnis")
        case "ocr": return t("Text recognition", "Texterkennung")
        case "benchmark": return "Benchmark"
        default: return operation
        }
    }

    var body: some View {
        Section {
            if !credits.active { Text(t("Paused", "Pausiert")).foregroundStyle(.secondary) }
            LabeledContent(t("Monthly limit", "Monatslimit"), value: usd(credits.allowanceMicros))
            LabeledContent(t("Reserved", "Gebunden"), value: usd(credits.boundMicros))
            LabeledContent(t("Remaining local budget", "Lokal noch verfügbar"), value: usd(credits.leftMicros))
            ForEach(credits.byOperation) { line in
                LabeledContent(title(line.operation), value: usd(line.boundMicros))
                Text(t("\(line.completed) finished, \(line.pending) pending, \(line.unknown) unconfirmed",
                       "\(line.completed) abgeschlossen, \(line.pending) offen, \(line.unknown) unbestätigt")).font(.caption)
            }
            if let score = score ?? credits.lastBenchmark {
                Text(score.model).font(.caption)
                LabeledContent(t("Last run", "Letzter Lauf"), value: "\(score.correct)/\(score.total) · \(score.elapsedMs) ms")
                Text(score.comparison.model).font(.caption)
                LabeledContent(t("Comparison", "Vergleich"), value: "\(score.comparison.correct)/\(score.comparison.total) · \(score.comparison.elapsedMs) ms")
            }
            if failed { Text(t("No confirmed result. No automatic retry.", "Kein bestätigtes Ergebnis. Keine automatische Wiederholung.")).foregroundStyle(.orange) }
            Button { confirm = true } label: {
                if running { ProgressView() }
                else { Text(t("Run model benchmark", "Modell-Benchmark starten")) }
            }
            .disabled(!credits.canBenchmark || running)
            .confirmationDialog(t("Use free Modal credits for seven synthetic examples per model?", "Modal-Gratisguthaben für sieben synthetische Beispiele je Modell verwenden?"), isPresented: $confirm, titleVisibility: .visible) {
                Button(t("Start", "Starten")) { run() }
                Button(t("Cancel", "Abbrechen"), role: .cancel) {}
            }
        } header: { Text(t("Modal · compute credits", "Modal · Gratisguthaben")) }
        footer: {
            Text(t("The local limit resets automatically on the first day of each month at 00:00 UTC. Reservations are estimates. Modal may have less credit available.",
                   "Das lokale Limit erneuert sich automatisch am Monatsersten um 00:00 UTC. Reservierungen sind Schätzungen. Bei Modal kann weniger Guthaben verfügbar sein."))
        }
    }

    private func run() {
        guard !running, credits.canBenchmark else { return }
        running = true
        failed = false
        score = nil
        let requestID = UUID()
        Task {
            defer { running = false }
            do { score = try await cloud.modalBenchmark(requestID: requestID) }
            catch { failed = true }
            await refresh()
        }
    }
}
