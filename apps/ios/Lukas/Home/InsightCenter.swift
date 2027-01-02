// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import Charts
#if canImport(FoundationModels)
import FoundationModels
#endif

private typealias Report = LukasCloud.Insights
private func fraction(_ count: Int, _ total: Int) -> String {
    guard total > 0 else { return "–" }
    return "\(count)/\(total) · " + (Double(count) / Double(total)).formatted(.percent.precision(.fractionLength(1)))
}
private func seconds(_ ms: Double?) -> String {
    guard let ms else { return "–" }
    return (ms/1000).formatted(.number.precision(.fractionLength(1))) + " s"
}
private func money(_ x: Double?, _ code: String = "EUR") -> String {
    x?.formatted(.currency(code: code).precision(.fractionLength(2...4))) ?? "–"
}
private func captionFor(_ key: String) -> String {
    let labels = ["home":"Start","chats":"Seitenleiste","chat":"Chat","inbox":"Posteingang","memory":"Gedächtnis",
        "goals":"Ziele","settings":"Einstellungen","private":"Geschützter Bereich","tools":"Werkzeuge",
        "voice":"Sprache","plans":"Tarife","skills":"Skills","setup":"Einrichtung","started":"Anfrage gesendet",
        "leftWhileBusy":"Während Bearbeitung verlassen","stopRequested":"Stopp angefordert",
        "answerSaved":"Antwort gespeichert","unconfirmed":"Ergebnis offen","suggestion":"Vorschlag gewählt",
        "failed":"Fehler","reconnecting":"Neu verbunden","uploaded":"Upload fertig","uploadStarted":"Upload gestartet",
        "uploadFailed":"Upload fehlgeschlagen","approvalFailed":"Freigabe fehlgeschlagen","end":"Stopp der Aufzeichnung",
        "background":"Hintergrund / Sperre","open":"Start der Aufzeichnung","screen":"Bereich gewechselt",
        "purchaseStarted":"Kauf gestartet","purchaseCancelled":"Kauf abgebrochen","purchaseCompleted":"Kauf abgeschlossen",
        "purchasePending":"Kauf ausstehend","purchaseFailed":"Kauffehler","plansClosed":"Tarife geschlossen",
        "plansLimit":"Tarife bei Limit","plansUsage":"Tarife bei Verbrauch","plansAccount":"Tarife im Konto",
        "plansTip":"Tarifhinweis","templateStarted":"Vorlage gestartet","templateOpened":"Vorlage geöffnet",
        "templateCopied":"Vorlage kopiert","workflowSaved":"Skill gespeichert","workflowOffered":"Skill vorgeschlagen",
        "reviewRequested":"Bewertung angefragt","tap":"Berührung","billingMonth":"Monatlich","billingYear":"Jährlich"]
    return t(key, labels[key] ?? key)
}

struct InsightCenter: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let days: Int
    @State private var report: Report?
    @State private var failed = false
    @State private var generation = UUID()
    private var allowed: Bool { app.cloud === cloud && app.account?.owner == true && !app.isLocked && !app.isSignedOut }
    var body: some View {
        List {
            if allowed {
                NavigationLink { JourneyList(cloud: cloud, days: days, person: nil) } label: {
                    Label(t("Sessions and replay", "Sitzungen und Replay"), systemImage: "play.rectangle")
                }
                if failed { Button(t("Retry", "Neu laden")) { Task { await load() } } }
                else if let r = report {
                    activity(r)
                    InsightAnalysis(report: r).id(generation)
                    usage(r)
                    QualityPanel(report: r)
                    PoolPanel(report: r)
                    if let product = r.product { ProductPanel(results:product) }
                    experiments(r)
                } else { ProgressView() }
            }
        }
        .navigationTitle(t("Insights", "Analysezentrum"))
        .privacySensitive()
        .task(id: allowed) { if allowed { await load() } else { report = nil } }
        .refreshable { await load() }
    }
    private func load() async {
        let id = UUID()
        generation = id
        failed = false
        report = nil
        do {
            let r = try await cloud.insights(days: days)
            if allowed && generation == id && !Task.isCancelled { report = r }
        } catch { if generation == id && !Task.isCancelled { failed = true } }
    }
    @ViewBuilder private func activity(_ r: Report) -> some View {
        let c = r.cohort
        Section(t("Active chat accounts", "Aktive Chatkonten")) {
            HStack {
                metric("24 h", r.active.daily)
                metric(t("7 days","7 Tage"), r.active.weekly)
                metric(t("30 days","30 Tage"), r.active.monthly)
            }
            Text(t("At least one interactive request. Opening the app alone does not count.",
                   "Mindestens eine aktive Anfrage. Reines Öffnen zählt hier nicht.")).font(.caption)
        }
        Section(t("New accounts · 90 days", "Neue Konten · 90 Tage")) {
            LabeledContent(t("Registered","Registriert"),value:String(c.accounts))
            LabeledContent(t("Day 1","Tag 1"),value:fraction(c.d1,c.n1))
            LabeledContent(t("Day 7","Tag 7"),value:fraction(c.d7,c.n7))
            LabeledContent(t("Day 30","Tag 30"),value:fraction(c.d30,c.n30))
            LabeledContent(t("Paid within 30 days","Abo binnen 30 Tagen"),value:fraction(c.converted,c.eligible))
            Text(t("Return after first-day activity. Only complete windows count.",
                   "Rückkehr nach Aktivität am ersten Tag. Nur vollständige Beobachtungsfenster zählen.")).font(.caption)
        }
    }
    private func metric(_ label: String, _ value: Int) -> some View {
        VStack(alignment:.leading) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value.formatted()).font(.title2.bold().monospacedDigit())
        }.frame(maxWidth:.infinity,alignment:.leading)
    }
    @ViewBuilder private func usage(_ r: Report) -> some View {
        let x = r.total
        Section(t("Shared sessions · up to \(min(30,days)) days","Geteilte Sitzungen · bis \(min(30,days)) Tage")) {
            HStack {
                metric(t("Live","Live"), x.live)
                metric(t("Sessions","Sitzungen"), x.sessions)
                metric("Replays", x.replays)
            }
            LabeledContent(t("Participants","Teilnehmende"), value:String(x.people))
            LabeledContent(t("Mean time shared","Ø erfasste Dauer"),value:seconds(x.sessions > 0 ? x.duration : nil))
            LabeledContent(t("Sent a request","Anfrage gestellt"), value:fraction(x.asked,x.sessions))
            LabeledContent(t("Answer after a request","Danach Antwort gespeichert"), value:fraction(x.answered,x.asked))
            LabeledContent(t("Left while busy","Chat bei laufendem Auftrag verlassen"), value:String(x.leftBusy))
            LabeledContent(t("Stop requested","Stopp gedrückt"), value:String(x.stopped))
            LabeledContent(t("Session with error","Sitzung mit Fehler"), value:String(x.failed))
            LabeledContent(t("End unknown","Ende unbekannt"), value:String(x.incomplete))
            Text(t("Live at refresh means a ping within 45 s. Leaving a screen does not imply cancellation. Only voluntary sessions appear here.",
                   "Live beim Laden bedeutet ein Signal in den letzten 45 s. Ein Wechsel ist kein Abbruch. Hier zählen nur freiwillig geteilte Sitzungen.")).font(.caption)
        }
        if !r.waits.isEmpty {
            Section(t("Time to first outcome","Zeit bis zum ersten Ereignis")) {
                ForEach(r.waits,id:\.bucket) { w in
                    let label = [0:"< 2 s", 2:"2 – < 8 s", 8:"8 – < 30 s", 30:"≥ 30 s"][w.bucket] ?? t("Unknown","Unbekannt")
                    DisclosureGroup(label + " · " + String(w.n)) {
                        LabeledContent(t("Chat left","Chat verlassen"), value:String(w.departed))
                        LabeledContent(t("Background / lock","Hintergrund / Sperre"), value:String(w.background))
                        LabeledContent(t("Stop","Stopp"), value:String(w.stopped))
                        LabeledContent(t("Reply saved","Antwort gespeichert"), value:String(w.saved))
                        LabeledContent(t("Failed","Fehler"), value:String(w.failed))
                        LabeledContent(t("Other or open","Sonstige oder offen"), value:String(w.n-w.departed-w.background-w.stopped-w.saved-w.failed))
                    }
                }
                Text(t("First signal after sending. A later result may still arrive.",
                       "Erstes Signal nach dem Senden. Ein Ergebnis kann später eintreffen.")).font(.caption)
            }
        }
        if !r.screens.isEmpty {
            Section(t("Views and exits","Bereiche und Ausstiege")) {
                Chart(r.screens,id:\.screen) { s in
                    BarMark(x:.value("s",s.duration/1000),y:.value("Screen",captionFor(s.screen)))
                }.frame(height:CGFloat(max(120,r.screens.count * 30)))
                Text(t("Recorded foreground time in seconds","Erfasste Vordergrundzeit in Sekunden")).font(.caption)
                ForEach(r.screens,id:\.screen) { s in
                    DisclosureGroup(captionFor(s.screen) + " · " + seconds(s.duration / Double(max(1,s.visits)))) {
                        LabeledContent(t("Visits","Besuche"),value:String(s.visits))
                        LabeledContent(t("Background / sessions","Hintergrund / Sitzungen"),value:fraction(s.exits,s.sessions))
                        LabeledContent(t("Live","Live"),value:String(s.live))
                    }
                }
            }
            Section(t("Most common transitions","Häufigste Wechsel")) {
                ForEach(r.paths.indices,id:\.self) { i in
                    let p = r.paths[i]
                    LabeledContent(captionFor(p.source)+" → "+captionFor(p.destination),value:String(p.n))
                }
            }
            Section(t("Functions · events / accounts","Funktionen · Ereignisse / Konten")) {
                ForEach(r.actions,id:\.label) { a in
                    LabeledContent(captionFor(a.label),value:"\(a.n) / \(a.people)")
                }
            }
            Section(t("iPhone versions","iPhone-Versionen")) {
                ForEach(r.versions,id:\.build) { v in
                    DisclosureGroup("Build \(v.build) · \(v.sessions)") {
                        LabeledContent(t("With reply","Mit Antwort"),value:fraction(v.answered,v.sessions))
                        LabeledContent(t("With chat error","Mit Chatfehler"),value:fraction(v.failed,v.sessions))
                    }
                }
            }
        }
        Section(t("Taps on marked controls","Tipps auf markierte Elemente")) {
            if r.heat.isEmpty { Text(t("No shared taps yet.","Noch keine geteilten Tippbereiche.")) }
            else { TapMap(cells:r.heat) }
        }
    }
    @ViewBuilder private func experiments(_ r: Report) -> some View {
        Section(t("Plan comparisons · 30-day cohorts","Tarifvergleiche · 30-Tage-Gruppen")) {
            LabeledContent(t("Active","Aktiv"),value:r.trial.isEmpty ? t("Off","Aus") : r.trial)
            ForEach(r.experiments.indices,id:\.self) { i in
                let a = r.experiments[i]
                DisclosureGroup(a.trial + " · " + a.arm) {
                    LabeledContent(t("Assigned","Zugewiesen"),value:String(a.assigned))
                    LabeledContent(t("Views / checkouts","Ansichten / Kaufstarts"),value:"\(a.views) / \(a.checkouts)")
                    LabeledContent(t("Return on day 7","Rückkehr an Tag 7"),value:fraction(a.day7,a.eligible7))
                    LabeledContent(t("Paid by day 30","Kauf bis Tag 30"),value:fraction(a.buyers,a.eligible30))
                    LabeledContent(t("Renewal off","Verlängerung aus"),value:String(a.nonrenewing))
                    LabeledContent(t("Mean cost","Ø Kosten"),value:money(a.meanUSD,"USD"))
                }
            }
        }
    }
}

private struct QualityPanel: View {
    let report: Report
    var body: some View {
        Section(t("Answers and routing","Antworten und Modellwahl")) {
            ForEach(report.quality.indices,id:\.self) { i in
                let q = report.quality[i]
                DisclosureGroup(title(q) + " · \(q.requests)") {
                    LabeledContent(t("Saved","Gespeichert"),value:fraction(q.saved,q.requests))
                    LabeledContent(t("Error / stop / limit","Fehler / Stopp / Limit"),value:"\(q.failed) / \(q.stopped) / \(q.limited)")
                    LabeledContent(t("Helpful / rated","Hilfreich / bewertet"),value:fraction(q.positive,q.positive + q.negative))
                    LabeledContent(t("First text · median","Erster Text · Median"),value:seconds(q.firstMs))
                    LabeledContent(t("Total · 90th percentile","Gesamt · 90. Perzentil"),value:seconds(q.p90))
                    LabeledContent(t("Attempts / changes","Versuche / Modellwechsel"),value:"\(q.attempts) / \(q.switches)")
                    LabeledContent(t("Model / tool errors","Modell- / Werkzeugfehler"),value:"\(q.modelErrors) / \(q.toolErrors)")
                    LabeledContent(t("Approx. per saved reply","Ca. je gespeicherter Antwort"),value:money(q.perSaved,"USD"))
                }
            }
            Text(t("Interactive turns since measurement began. A saved reply may not solve the task. Routes include helper attempts. Estimates are diagnostic only.",
                   "Interaktive Anfragen seit Messbeginn. Eine gespeicherte Antwort belegt keine Lösung. Modellwechsel schließen Helfer ein. Kostennäherungen dienen nur der Diagnose.")).font(.caption)
        }
    }
    private func title(_ q: Report.Quality) -> String {
        switch q.dimension {
        case "reset": return q.label == "true" ? t("After reset","Nach Reset") : t("No active reset","Ohne aktiven Reset")
        case "version": return "Server · " + (q.label.isEmpty ? "–" : q.label)
        case "all": return t("All requests","Alle Anfragen")
        default: return q.label
        }
    }
}

private struct PoolPanel: View {
    let report: Report
    var body: some View {
        let p = report.pool
        Section(t("Shared budget · current UTC month","Mischkalkulation · laufender UTC-Monat")) {
            LabeledContent(t("Mode","Modus"),value:p.mode)
            if p.mode != "off" {
                LabeledContent(t("Funding accounts","Finanzierende Konten"),value:String(p.customers ?? 0))
                LabeledContent(t("Target per account","Ziel je Konto"),value:money(p.targetEUR))
                LabeledContent(t("Booked per paid month","Gebucht je bezahltem Monat"),value:money(p.bookedPerPaidMonthEUR))
                LabeledContent(t("Booked","Gebucht"),value:money(p.bookedEUR))
                LabeledContent(t("Estimated","Geschätzt"),value:money(p.estimatedEUR))
                LabeledContent(t("Reserved","Reserviert"),value:money(p.held))
                LabeledContent(t("Buffer","Puffer"),value:money(p.bufferEUR))
                LabeledContent(t("Remaining","Verfügbar"),value:money(p.left))
                LabeledContent(t("Unfunded","Ungedeckt"),value:money(p.unfundedEUR))
                LabeledContent(t("Over target","Über Ziel"),value:money(p.overTargetEUR))
            }
            DisclosureGroup(t("Journal breakdown · USD","Aufschlüsselung des Journals · USD")) {
                ForEach(report.costs.indices,id:\.self) { i in
                    let c = report.costs[i]
                    VStack(alignment:.leading) {
                        Text(c.activity + " · " + c.bucket).font(.headline)
                        LabeledContent(t("Booked","Gebucht"),value:money(c.booked,"USD"))
                        LabeledContent(t("Estimated","Geschätzt"),value:money(c.estimated,"USD"))
                        LabeledContent(t("Pending","Offen"),value:money(c.pending,"USD"))
                    }
                }
            }
            Text(t("Includes separate computer charges in the breakdown. Do not add these rows to the pool.",
                   "Die Aufschlüsselung enthält auch separat finanzierte Rechner. Beträge nicht zum Pool addieren.")).font(.caption)
        }
    }
}

private struct TapMap: View {
    let cells: [Report.Cell]
    @State private var screen = "home"
    var body: some View {
        let visible = cells.filter { $0.screen == screen }
        let peak = max(1,visible.map(\.n).max() ?? 1)
        Picker(t("Screen","Bereich"),selection:$screen) {
            Text(t("Home","Start")).tag("home")
            Text("Chat").tag("chat")
        }.pickerStyle(.segmented)
        Canvas { context,size in
            for cell in visible {
                let w = size.width/12, h = size.height/24
                let rect = CGRect(x:CGFloat(cell.x)*w,y:CGFloat(cell.y)*h,width:w,height:h)
                context.fill(Path(roundedRect:rect.insetBy(dx:0.6,dy:0.6),cornerRadius:3),
                             with:.color(.orange.opacity(0.2 + 0.8*Double(cell.n)/Double(peak))))
            }
        }
        .aspectRatio(0.5,contentMode:.fit).frame(maxHeight:320)
        .background(.secondary.opacity(0.09),in:RoundedRectangle(cornerRadius:12))
        .frame(maxWidth:.infinity)
        Text(t("Taps","Tipps")+" · \(visible.reduce(0){$0+$1.n})  ·  "+t("Peak","Maximum")+" \(visible.map(\.n).max() ?? 0)").font(.caption)
    }
}

// Fit regularized logistic regression on grouped data. Every row represents
// n accounts with the same day-zero flags. No individual score or identifier.
private enum ReturnModel {
    static func fit(_ rows: [Report.Pattern]) -> [Double]? {
        let total = rows.reduce(0) { $0 + $1.n }, back = rows.reduce(0) { $0 + $1.back }
        guard total >= 30, min(back,total-back) >= 5, rows.allSatisfy({ $0.features.count == 7 }) else { return nil }
        var weights = [Double](repeating: 0, count: 8)
        weights[0] = log(Double(back)/Double(total-back))
        for _ in 0..<160 {
            var gradient = [Double](repeating: 0, count: 8)
            for row in rows {
                let features = [1] + row.features
                var score = 0.0
                for j in weights.indices { score += weights[j] * Double(features[j]) }
                let residual = Double(row.back) - Double(row.n)/(1+exp(-score))
                for j in weights.indices { gradient[j] += residual * Double(features[j]) }
            }
            for j in weights.indices {
                weights[j] += 0.45 * (gradient[j]/Double(total) - (j == 0 ? 0 : 0.04 * weights[j]))
            }
        }
        return Array(weights.dropFirst())
    }
}

private struct InsightAnalysis: View {
    let report: Report
    @State private var narrative: String?
    @State private var busy = false
    private var labels: [String] {
        [t("Saved reply","Gespeicherte Antwort"), t("Error, stop or limit","Fehler, Stopp oder Limit"),
         t("Wait ≥ 8 s","Wartezeit ≥ 8 s"), t("Model change","Modellwechsel"),t("Tool error","Werkzeugfehler"),
         t("Saved within 10 min","Antwort in ersten 10 Min."),t("Second request","Zweite Anfrage")]
    }
    var body: some View {
        Section(t("Local AI analysis","Lokale KI-Auswertung")) {
            let count = report.patterns.reduce(0) { $0 + $1.n }
            Text(t("Day 7 return · \(count) eligible accounts","Rückkehr an Tag 7 · \(count) auswertbare Konten")).font(.headline)
            if let coefficients = ReturnModel.fit(report.patterns) {
                ForEach(coefficients.indices.sorted { abs(coefficients[$0]) > abs(coefficients[$1]) }, id:\.self) { i in
                    let group = report.patterns.filter { $0.features[i] == 1 }
                    let n = group.reduce(0) { $0 + $1.n }
                    let back = group.reduce(0) { $0 + $1.back }
                    let totalBack = report.patterns.reduce(0) { $0 + $1.back }
                    if min(n,count-n) >= 5 {
                        VStack(alignment:.leading,spacing:4) {
                            Label(labels[i],systemImage:coefficients[i] >= 0 ? "arrow.up.right" : "arrow.down.right")
                            Text(t("With","Mit")+" "+fraction(back,n)+" · "+t("Without","Ohne")+" "+fraction(totalBack-back,count-n))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Text(t("Arrows show adjusted associations, ratios show observed returns. These are exploratory signals, not causes.",
                       "Pfeile zeigen den Zusammenhang im Modell, Quoten die beobachtete Rückkehr. Das sind Hinweise, keine Ursachen.")).font(.caption)
            } else {
                Text(t("Not enough data for a trend. Requires 30 mature accounts with at least 5 in each outcome group.",
                       "Noch zu wenig Daten für einen Trend. Ab 30 auswertbaren Konten mit je mindestens 5 Rückkehrern und Nichtrückkehrern.")).font(.footnote)
            }
            #if canImport(FoundationModels)
            if #available(iOS 26.0, *), case .available = SystemLanguageModel.default.availability {
                Button {
                    Task { await summarize() }
                } label: { Label(t("Explain results locally","Ergebnisse lokal erklären"),systemImage:"sparkles") }
                .disabled(busy || (count == 0 && report.total.sessions == 0 && report.quality.allSatisfy { $0.requests == 0 }))
                if busy { ProgressView() }
                if let narrative { Text(narrative).textSelection(.enabled) }
            } else {
                Text(t("The optional local summary needs Apple Intelligence.","Die zusätzliche Textauswertung benötigt Apple Intelligence.")).font(.caption)
            }
            #endif
        }
    }

    #if canImport(FoundationModels)
    @available(iOS 26.0, *)
    private func summarize() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let x = report.total, c = report.cohort, p = report.pool
        var facts = [
            "D1=\(c.d1)/\(c.n1), D7=\(c.d7)/\(c.n7), D30=\(c.d30)/\(c.n30), paid=\(c.converted)/\(c.eligible)",
            "Shared sessions=\(x.sessions), asked=\(x.asked), answer later=\(x.answered), left busy=\(x.leftBusy), stop requested=\(x.stopped), incomplete=\(x.incomplete)"
        ]
        if let q = report.quality.first(where: { $0.dimension == "all" }) {
            facts.append("Requests=\(q.requests), saved=\(q.saved), failed=\(q.failed), limited=\(q.limited), tool errors=\(q.toolErrors), switches=\(q.switches), positive=\(q.positive), negative=\(q.negative), first text median=\(seconds(q.firstMs))")
        }
        if p.mode != "off" { facts.append("UTC month paid month cost=\(money(p.bookedPerPaidMonthEUR)), target=\(money(p.targetEUR)), remaining=\(money(p.left)), unfunded=\(money(p.unfundedEUR))") }
        for g in report.product?.groups ?? [] where !g.tester && g.mature > 0 {
            facts.append("Voluntary \(g.trial) \(g.arm), 24h accounts=\(g.mature), eligible UI seen=\(g.exposed), \(g.outcome), saved=\(g.saved)/\(g.requests), D7=\(g.d7)/\(g.n7), average paid charges booked=\(money(g.booked,"USD")). Descriptive only, no winner.")
        }
        for wait in report.waits {
            facts.append("First outcome after seconds bucket lower bound \(wait.bucket), -1 unknown: n=\(wait.n), left=\(wait.departed), stopped=\(wait.stopped), background=\(wait.background), saved=\(wait.saved)")
        }
        for item in report.screens { facts.append("\(item.screen) exits=\(item.exits)/\(item.sessions)") }
        let session = LanguageModelSession(instructions: t(
            "Use only these aggregate metrics. State one observation, an uncertainty and a test. No causal claims. A saved reply is not a solved task. Never treat missing data as zero.",
            "Antworte kurz auf Deutsch. Nutze nur die aggregierten Messwerte. Nenne eine Beobachtung, eine Unsicherheit und einen Test. Keine Kausalbehauptungen. Eine gespeicherte Antwort belegt keinen Erfolg. Fehlende Daten sind keine Nullwerte."))
        do { narrative = try await session.respond(to: facts.joined(separator:"\n")).content }
        catch { narrative = t("Local summary unavailable.","Lokale Zusammenfassung derzeit nicht verfügbar.") }
    }
    #endif
}

struct JourneyList: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let days: Int
    let person: UUID?
    @State private var items: [LukasCloud.Journey] = []
    @State private var next: UUID?
    @State private var busy = false
    @State private var failed = false
    private var allowed: Bool { app.cloud === cloud && app.account?.owner == true && !app.isLocked && !app.isSignedOut }
    var body: some View {
        List {
            if allowed {
                if busy { ProgressView() }
                if failed { Button(t("Retry","Neu laden")) { Task { await load(nil) } } }
                if items.isEmpty && !busy && !failed {
                    Text(t("No sessions shared in this period.","In diesem Zeitraum wurden keine Sitzungen geteilt."))
                }
                ForEach(items) { entry in
                    NavigationLink { SessionPlayer(cloud:cloud,entry:entry) } label: {
                        VStack(alignment:.leading,spacing:4) {
                            Label(entry.started.formatted(date:.abbreviated,time:.shortened),
                                  systemImage:entry.replay ? "play.rectangle" : "list.bullet")
                            Text(String(entry.person.uuidString.prefix(8)) + " · Build \(entry.build) · " + seconds(Double(entry.elapsed)))
                                .font(.caption.monospacedDigit())
                            Text((entry.live ? "Live" : entry.closed ? t("Closed","Beendet") : t("Incomplete","Unvollständig")) +
                                 " · " + captionFor(entry.screen) + " · \(entry.resets) Resets")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                if let next { Button(t("More","Weitere")) { Task { await load(next) } }.disabled(busy) }
            }
        }
        .navigationTitle(t("Shared sessions","Geteilte Sitzungen"))
        .privacySensitive()
        .task(id:allowed) { if allowed { await load(nil) } else { items = []; next = nil } }
        .refreshable { await load(nil) }
    }
    private func load(_ before: UUID?) async {
        guard !busy, allowed else { return }
        busy = true
        failed = false
        defer { busy = false }
        do {
            let page = try await cloud.journeys(days:days,account:person,before:before)
            guard allowed, !Task.isCancelled else { return }
            items = (before == nil ? [] : items) + page.items
            next = page.next
        } catch { if !Task.isCancelled { failed = true; items = []; next = nil } }
    }
}

private struct SessionPlayer: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    let cloud: LukasCloud
    let entry: LukasCloud.Journey
    @State private var events: [LukasCloud.JourneyEvent] = []
    @State private var at = 0.0
    @State private var playing = false
    @State private var speed = 1.0
    @State private var failed = false
    @State private var loading = false
    @State private var visible = false
    private var allowed: Bool {
        visible && phase == .active && app.cloud === cloud && app.account?.owner == true && !app.isLocked && !app.isSignedOut
    }
    private var end: Double { Double(max(1,events.last?.ms ?? 0)) }
    @State private var actions: [LukasCloud.JourneyEvent] = []
    var body: some View {
        List {
            if allowed {
                if failed { Text(t("Replay unavailable.","Sitzung nicht verfügbar.")) }
                if loading { ProgressView() }
                if !events.isEmpty {
                    if entry.replay {
                        Section {
                            ReplayFrame(events:events, time:Int(at))
                            Slider(value:$at,in:0...end,onEditingChanged:{ if $0 { playing = false } })
                            HStack {
                                Button {
                                    if at >= end { at = 0 }
                                    playing.toggle()
                                } label: {
                                    Label(playing ? t("Pause","Pause") : t("Play","Start"),
                                          systemImage:playing ? "pause.fill":"play.fill")
                                }.buttonStyle(.borderless)
                                Spacer()
                                Text(seconds(at)+" / "+seconds(end)).font(.caption.monospacedDigit())
                                Picker(t("Speed","Tempo"),selection:$speed) {
                                    ForEach([1.0,2.0,4.0,8.0],id:\.self) { Text("\(Int($0))×").tag($0) }
                                }.labelsHidden().pickerStyle(.menu)
                            }
                        } footer: {
                            Text(t("Masked layout. Unmarked screens show only their category. Pull to refresh a live session.",
                                   "Maskierte Darstellung. Andere Bereiche zeigen nur ihre Kategorie. Zum Aktualisieren einer laufenden Sitzung nach unten ziehen."))
                        }
                    }
                    Section(t("Timeline","Zeitlicher Ablauf")) {
                        ForEach(actions,id:\.seq) { e in
                            Button {
                                playing = false
                                at = Double(e.ms)
                            } label: {
                                LabeledContent(captionFor(e.screen) + " · " + captionFor(e.kind),value:seconds(Double(e.ms)))
                            }.disabled(!entry.replay)
                        }
                    }
                }
            }
        }
        .privacySensitive()
        .navigationTitle(entry.replay ? "Session Replay" : t("Events","Ereignisse"))
        .onAppear { visible = true }
        .onDisappear { visible = false; playing = false; events = []; actions = [] }
        .task(id:allowed) {
            if allowed { await load() }
            else { events = []; actions = []; playing = false }
        }
        .refreshable { await load() }
        .task(id:playing) {
            guard playing else { return }
            var last = ContinuousClock.now
            while playing && allowed && !Task.isCancelled {
                do { try await Task.sleep(for:.milliseconds(75)) } catch { return }
                let now = ContinuousClock.now
                let d = last.duration(to:now).components
                last = now
                at = min(end,at + (Double(d.seconds)*1000 + Double(d.attoseconds)/1e15)*speed)
                if at >= end { playing = false }
            }
        }
    }
    private func load() async {
        guard allowed, !loading else { return }
        loading = true
        failed = false
        playing = false
        defer { loading = false }
        do {
            var n = 0
            var loaded: [LukasCloud.JourneyEvent] = []
            repeat {
                let r = try await cloud.timeline(entry.id,after:n)
                guard allowed, !Task.isCancelled else { return }
                loaded.append(contentsOf:r.items)
                guard let next = r.next, next > n else { break }
                n = next
            } while true
            events = loaded
            actions = loaded.filter { !["tick","layout","tap"].contains($0.kind) }
            at = min(at,end)
            failed = events.isEmpty
        } catch { if !Task.isCancelled { failed = true; events = []; actions = [] } }
    }
}

private struct ReplayFrame: View {
    let events: [LukasCloud.JourneyEvent]
    let time: Int
    var body: some View {
        let index = boundary()
        let recent = events[..<index].reversed()
        let screen = recent.first?.screen ?? "private"
        let frame = recent.first { $0.kind == "layout" || $0.screen != screen || $0.kind == "screen" }
        let touch = recent.prefix { time - $0.ms < 600 && $0.screen == screen }.first { $0.kind == "tap" }
        VStack(spacing:8) {
            Text(captionFor(screen)).font(.headline)
            Canvas { ctx,size in
                let colors: [Color] = [.mint,.blue,.orange,.indigo,.secondary,.gray]
                for b in (frame?.screen == screen ? frame?.boxes : nil) ?? [] where b.count == 5 {
                    let rect = CGRect(x:size.width*CGFloat(b[1])/100,y:size.height*CGFloat(b[2])/100,
                                      width:size.width*CGFloat(b[3])/100,height:size.height*CGFloat(b[4])/100)
                    let color = colors.indices.contains(b[0]) ? colors[b[0]] : Color.gray
                    ctx.fill(Path(roundedRect:rect,cornerRadius:8),with:.color(color.opacity(0.42)))
                }
                if let touch, let x = touch.x, let y = touch.y {
                    let p = CGPoint(x:(CGFloat(x)+0.5)*size.width/12,y:(CGFloat(y)+0.5)*size.height/24)
                    ctx.fill(Path(ellipseIn:CGRect(x:p.x-10,y:p.y-10,width:20,height:20)),with:.color(.red))
                }
            }
            .aspectRatio(0.48,contentMode:.fit).frame(maxHeight:340)
            .background(.secondary.opacity(0.09),in:RoundedRectangle(cornerRadius:20))
            .overlay {
                if frame?.screen != screen || frame?.boxes?.isEmpty != false {
                    Image(systemName:"hand.raised.fill").foregroundStyle(.secondary)
                }
            }
            Text(captionFor(recent.first { !["layout","tick"].contains($0.kind) }?.kind ?? "open"))
                .font(.caption)
        }.frame(maxWidth:.infinity)
    }
    private func boundary() -> Int {
        var lo = 0, hi = events.count
        while lo < hi {
            let mid = (lo + hi) / 2
            if events[mid].ms <= time { lo = mid + 1 } else { hi = mid }
        }
        return lo
    }
}

private extension LukasCloud.ProductGroups.Group {
    var outcome: String {
        switch ProductTest(rawValue:trial) {
        case .setup: "First saved reply within ten minutes=\(quick)/\(mature)"
        case .progress: "Stopped requests=\(stopped)/\(requests)"
        case .followup: "Continued within ten minutes=\(followed)/\(previews)"
        case nil: ""
        }
    }
}

private struct ProductPanel: View {
    let results: LukasCloud.ProductGroups

    var body: some View {
        Section {
            LabeledContent(t("Active","Aktiv"),value:ProductTest(rawValue:results.active)?.name ?? t("Off","Aus"))
            if let budget = results.budget {
                LabeledContent(t("Paid pool · monthly average","Bezahlter Pool · Monatsmittel"),
                               value:money(budget.targetEUR))
                LabeledContent(t("Usable / buffer","Nutzbar / Puffer"),
                               value:money(budget.ordinaryEUR) + " / " + money(budget.bufferEUR))
                LabeledContent(t("Pool status","Poolstatus"),value:poolLabel(budget.state))
            }
            ForEach(results.comparisons ?? [], id:\.trial) { item in
                if let test = ProductTest(rawValue:item.trial) {
                    comparison(item, test)
                }
            }
            if results.groups.isEmpty {
                Text(t("No participants in the past 90 days.","Keine Teilnahmen in den letzten 90 Tagen."))
                    .foregroundStyle(.secondary)
            }
            ForEach(results.groups.indices,id:\.self) { i in
                let g = results.groups[i]
                if !g.tester, let test = ProductTest(rawValue:g.trial) {
                    DisclosureGroup {
                        LabeledContent(t("Assigned","Zugeteilt"),value:String(g.assigned))
                        LabeledContent(t("24 h complete","24 h vollständig"),value:String(g.mature))
                        LabeledContent(t("Reached the UI","Ansicht erreicht"),value:fraction(g.exposed,g.mature))
                        actions(test,g)
                        quality(g)
                    } label: {
                        VStack(alignment:.leading,spacing:4) {
                            Text(test.name + " · " + g.arm)
                                .font(.headline)
                            Text(variant(test,g.arm)).font(.caption).foregroundStyle(.secondary)
                            switch test {
                            case .setup:
                                metric(t("Reply in 10 min","Antwort in 10 Min."),g.quick,g.mature)
                            case .progress:
                                metric(t("Stopped","Gestoppt"),g.stopped,g.requests)
                            case .followup:
                                metric(t("Continued in 10 min","Weiter in 10 Min."),g.followed,g.previews)
                            }
                        }.padding(.vertical,4)
                    }
                }
            }
        } header: {
            Text(t("App A/B tests · 90 days","A/B-Tests der App · 90 Tage"))
        } footer: {
            Text(t("First 24 hours after joining. Day 1 and day 7 each require a complete follow-up day. Invites and test accounts are excluded. Review resets and safety manually. Stop for privacy or critical incidents or any unintended send. No automatic rollout.",
                   "Erste 24 Stunden ab Teilnahme. Für Tag 1 und Tag 7 zählt jeweils ein vollständiger Folgetag. Einladungen und Testzugänge sind ausgeschlossen. Resets und Sicherheit manuell prüfen. Bei Datenschutzvorfall, kritischem Fehler oder unbeabsichtigtem Versand sofort stoppen. Keine automatische Übernahme."))
        }
    }

    private func poolLabel(_ state:String) -> String {
        switch state {
        case "ok": t("Within budget","Im Rahmen")
        case "blocked": t("Budget or risk warning","Budget- oder Risikowarnung")
        default: t("Unconfirmed","Nicht bestätigt")
        }
    }

    private func status(_ state:String) -> String {
        switch state {
        case "locked": t("Previous study pending","Vorgänger offen")
        case "planned": t("Planned","Geplant")
        case "waiting": t("Waiting for sample and D7","Stichprobe oder D7 offen")
        case "followup": t("Enrollment closed · awaiting D7","Aufnahme beendet · D7 offen")
        case "descriptive": t("Descriptive only","Nur beschreibend")
        case "archived": t("Study ended · archive","Beendet · Archiv")
        case "incomplete": t("Interrupted","Vorzeitig abgebrochen")
        case "cost": t("Budget warning","Budgetwarnung")
        case "worse": t("Worse outcome","Verschlechterung")
        case "review": t("Review data and risks","Daten und Risiken prüfen")
        case "candidate": t("Ready for manual review","Zur Entscheidung vorlegen")
        default: t("No clear benefit","Kein klarer Vorteil")
        }
    }

    private func points(_ value:Double?) -> String {
        guard let value else { return "–" }
        return value.formatted(.number.precision(.fractionLength(1)).sign(strategy:.always())) + t(" pp"," Pp.")
    }

    private typealias Comparison = LukasCloud.ProductGroups.Comparison
    private func comparison(_ item:Comparison, _ test:ProductTest) -> some View {
        DisclosureGroup {
            if item.state == "archived" {
                if let summary = item.archive {
                    LabeledContent(t("At least","Mindestens"), value:String(summary.atLeast))
                    LabeledContent(t("Rounded difference","Gerundete Differenz"),value:points(summary.delta))
                    Text(t("Rounded to 5 percentage points. No decision from archived data.",
                           "Auf 5 Prozentpunkte gerundet. Keine Entscheidung anhand der Archivwerte.")).font(.caption)
                } else {
                    Text(t("No releasable group result.","Kein ausreichend abgesichertes Gruppenergebnis."))
                }
            } else {
                sample(item)
                costs(item)
                safeguards(item)
                if item.state != "locked" && item.state != "planned" {
                    ProductExplanation(item:item, name:test.name, status:status(item.state),
                                       pool:results.budget?.state ?? "unknown")
                }
            }
        } label: {
            VStack(alignment:.leading,spacing:4) {
                Text(test.name + " · " + t("Goal ","Ziel ") + String(item.perArm * 2)).font(.headline)
                Text(status(item.state)).font(.subheadline)
            }
        }
    }

    @ViewBuilder private func sample(_ item:Comparison) -> some View {
        let arms = results.groups.filter { !$0.tester && $0.trial == item.trial }
        let mature = item.n ?? arms.reduce(0) { $0 + $1.n7 }
        let assigned = item.assigned ?? arms.reduce(0) { $0 + $1.assigned }
        LabeledContent(t("Assigned / goal","Zugeteilt / Ziel"),value:"\(assigned) / \(item.perArm * 2)")
        LabeledContent(t("D7 complete","D7 vollständig"),value:"\(mature) / \(assigned)")
        if let next = item.next {
            LabeledContent(t("Next look per arm","Nächste Auswertung je Gruppe"),value:String(next / 2))
        }
        if item.sealed == true {
            Text(t("Closed. The next study still requires manual selection.",
                   "Abgeschlossen. Der nächste Versuch muss separat ausgewählt werden.")).font(.caption)
        }
        LabeledContent(t("Minimum / goal · B − A","Minimum / Ziel · B − A"),
                       value:points(item.minimum) + " / " + points(item.goal))
        LabeledContent(t("Observed · B − A","Beobachtet · B − A"),value:points(item.delta))
        if let i = item.interval, let confidence = item.confidence, let size = item.lookSize {
            LabeledContent(t("Decision sample","Entscheidungsstichprobe"),value:String(size))
            LabeledContent(t("Effect","Effekt"),value:points(i.delta))
            LabeledContent(confidence.formatted(.number.precision(.fractionLength(0...1))) + t("% interval","-%-Intervall"),
                           value:points(i.lower) + " … " + points(i.upper))
        }
    }

    @ViewBuilder private func costs(_ item:Comparison) -> some View {
        Text(t("Additional paid usage · first 24 h · B − A","Bezahlte Mehrnutzung · erste 24 h · B − A")).font(.caption)
        LabeledContent(t("Per account / cap","Je Konto / Grenze"),
                       value:money(item.cost?.perAccountUSD,"USD") + " / " + money(item.capUSD,"USD"))
        LabeledContent(t("B total / cap","B gesamt / Grenze"),
                       value:money(item.cost?.totalUSD,"USD") + " / " + money(item.totalCapUSD,"USD"))
        if item.cost?.exceeded == true { Text(t("Cost limit exceeded","Kostengrenze überschritten")).foregroundStyle(.orange) }
        if item.cost?.pending == true { Text(t("Includes estimates or holds","Enthält Schätzungen oder Reservierungen")).font(.caption) }
    }

    @ViewBuilder private func safeguards(_ item:Comparison) -> some View {
        Text(t("B − A / warning threshold","B − A / Warnschwelle")).font(.caption)
        guardRow("D1","d1",item.changes?.d1,item.limits.d1,item)
        guardRow("D7","d7",item.changes?.d7,item.limits.d7,item)
        guardRow(t("Errors / limits","Fehler / Limits"),"errors",item.changes?.errors,item.limits.errors,item)
        guardRow(t("Helpful","Hilfreich"),"ratings",item.changes?.ratings,item.limits.ratings,item)
    }

    private func guardRow(_ label:String,_ key:String,_ actual:Double?,_ limit:Double?,_ item:Comparison) -> some View {
        let flagged = item.warnings.contains(key) || item.warnings.contains(key+"Missing")
        return LabeledContent(label) {
            if flagged { Image(systemName:"exclamationmark.triangle").foregroundStyle(.orange) }
            Text(points(actual) + " / " + points(limit))
        }
    }

    private func metric(_ title:String,_ n:Int,_ total:Int) -> some View {
        Text(title + " · " + fraction(n,total)).font(.subheadline).monospacedDigit()
    }

    private func variant(_ test:ProductTest,_ arm:String) -> String {
        switch test {
        case .setup: arm == "A" ? t("Standard setup","Bisherige Einrichtung") : t("Draft the first task immediately","Erste Aufgabe sofort entwerfen")
        case .progress: arm == "A" ? t("Current status","Bisheriger Status") : t("Status, time and completed steps","Status, Zeit und erledigte Schritte")
        case .followup: arm == "A" ? t("Suggestion on focus","Vorschlag im Textfeld") : t("Also visible before focus","Auch vor dem Antippen sichtbar")
        }
    }

    @ViewBuilder private func actions(_ test:ProductTest,_ g:LukasCloud.ProductGroups.Group) -> some View {
        switch test {
        case .setup:
            if g.arm == "B" {
                LabeledContent(t("Opened draft","Entwurf geöffnet"),value:fraction(g.used,g.mature))
            }
            Text(t("First saved answer within 10 minutes of joining.","Erste gespeicherte Antwort binnen 10 Minuten ab Teilnahme.")).font(.caption)
        case .progress:
            LabeledContent(t("Stop tapped","Stopp angetippt"),value:fraction(g.cancellations,g.mature))
            LabeledContent(t("Left while waiting","Beim Warten verlassen"),value:fraction(g.departed,g.mature))
            Text(t("Stops per request. Leaving the view is counted separately per account.","Stopps je Anfrage. Das Verlassen der Ansicht zählt separat je Konto.")).font(.caption)
        case .followup:
            LabeledContent(t("Suggestion shown","Vorschlag gesehen"),value:fraction(g.visible,g.mature))
            LabeledContent(t("Inserted","Übernommen"),value:fraction(g.used,g.mature))
            if g.arm == "B" { LabeledContent(t("Hidden","Ausgeblendet"),value:fraction(g.dismissed,g.mature)) }
            Text(t("Next user message in the same chat per answer with a suggestion. The wording can differ.",
                   "Nächste Nutzernachricht im selben Chat je Antwort mit Vorschlag. Der Wortlaut kann abweichen.")).font(.caption)
        }
    }

    @ViewBuilder private func quality(_ g:LukasCloud.ProductGroups.Group) -> some View {
        LabeledContent(t("Accounts with request","Konten mit Anfrage"),value:fraction(g.activated,g.mature))
        LabeledContent(t("Accounts with reply","Konten mit Antwort"),value:fraction(g.answered,g.mature))
        LabeledContent(t("Saved replies","Gespeicherte Antworten"),value:fraction(g.saved,g.requests))
        LabeledContent(t("Error or limit","Fehler oder Limit"),value:fraction(g.failed,g.requests))
        LabeledContent(t("Helpful / rated","Hilfreich / bewertet"),value:fraction(g.positive,g.rated))
        LabeledContent(t("Active reset","Aktiver Reset"),value:fraction(g.resets,g.mature))
        LabeledContent(t("Day 1","Tag 1"),value:fraction(g.d1,g.n1))
        LabeledContent(t("Day 7","Tag 7"),value:fraction(g.d7,g.n7))
        Text(t("Paid usage per account · 24 h","Bezahlte Nutzung je Konto · 24 h")).font(.caption).foregroundStyle(.secondary)
        LabeledContent(t("Booked","Gebucht"),value:money(g.booked,"USD"))
        LabeledContent(t("Estimated","Geschätzt"),value:money(g.estimated,"USD"))
        LabeledContent(t("Held","Reserviert"),value:money(g.held,"USD"))
    }
}


private struct ProductExplanation: View {
    let item: LukasCloud.ProductGroups.Comparison
    let name, status, pool: String
    @State private var busy = false
    @State private var answer: String?
    @State private var source: String?

    private var guidance: String {
        if item.state == "incomplete" { return t("Interrupted. Keep A.","Abgebrochen. A beibehalten.") }
        if item.sealed == true {
            switch item.state {
            case "candidate":
                return t("Review safety, costs and actual task completion before adopting B.",
                         "Vor Übernahme von B Sicherheit, Kosten und Aufgabenerfolg prüfen.")
            case "worse":
                return t("The primary outcome deteriorated. Keep A.","Die Hauptkennzahl hat sich verschlechtert. A beibehalten.")
            case "cost", "review":
                return t("Resolve the warnings before deciding. Keep A for now.",
                         "Erst die Warnungen klären. Bis dahin A beibehalten.")
            default:
                return t("No supported winner. Keep A. Any new sample requires a separate study.",
                         "Kein abgesicherter Gewinner. A beibehalten. Weitere Daten erfordern einen neuen Versuch.")
            }
        }
        if item.closed == true {
            return t("Do not recruit more. Wait for D7 for everyone already enrolled.",
                     "Keine weiteren Konten aufnehmen. D7 aller Teilnehmer abwarten.")
        }
        switch item.tier {
        case "observe": return t("Observe friction only. More data needed.","Nur Nutzungshürden beobachten. Mehr Daten erforderlich.")
        case "trend": return t("Early trend only. Wait for at least 50 contributing accounts per arm.",
                               "Erste Tendenz. Mindestens 50 beitragende Konten je Gruppe abwarten.")
        default: return t("Continue to the next scheduled look. No decision from live rates.",
                          "Bis zur nächsten geplanten Auswertung fortfahren. Keine Entscheidung aus laufenden Quoten.")
        }
    }

    private var economics: String {
        guard let cost = item.cost else { return t("Costs unavailable.","Kostenvergleich offen.") }
        let label = cost.perAccountUSD < 0 ? t("B costs less","B kostet weniger") :
            cost.perAccountUSD > 0 ? t("A costs less","A kostet weniger") : t("Equal cost","Kosten gleich")
        let qualifier = cost.pending ? t(" · provisional"," · vorläufig") : ""
        return label + t(" per account in the first 24 h"," je Konto in den ersten 24 Stunden") + qualifier
    }

    private var facts: String {
        let count = "\(item.n ?? 0)/\(item.assigned ?? 0)"
        let safety = item.warnings.joined(separator:",")
        let interval = item.interval.map { "\($0.lower)...\($0.upper)" } ?? "unavailable"
        let difference = item.delta.map { String($0) } ?? "unavailable"
        let level = item.confidence.map { String($0) } ?? "unavailable"
        let costs = item.cost.map { "USD B-A=\($0.perAccountUSD), exceeded=\($0.exceeded), pending=\($0.pending)" } ?? "unknown"
        return """
        \(name) · \(status). D7/assigned \(count), goal \(item.perArm * 2).
        Directional target B-A \(item.goal) pp. Observed B-A \(difference) pp.
        Decision sample \(item.lookSize ?? 0), interval \(interval) pp, level \(level)%.
        \(economics). \(costs). Pool \(pool). Warnings \(safety).
        \(guidance)
        """
    }

    var body: some View {
        VStack(alignment:.leading,spacing:6) {
            Text(guidance)
            Text(economics).foregroundStyle(.secondary)
            #if canImport(FoundationModels)
            if #available(iOS 26.0, *), case .available = SystemLanguageModel.default.availability {
                Button {
                    let snapshot = facts
                    Task { await explain(snapshot) }
                } label: {
                    Label(t("Explain this comparison on device","Vergleich lokal erklären"),systemImage:"sparkles")
                }.disabled(busy)
                if busy { ProgressView() }
                if let answer, source == facts { Text(answer).textSelection(.enabled) }
            }
            #endif
        }.font(.footnote)
    }

    #if canImport(FoundationModels)
    @MainActor @available(iOS 26.0, *)
    private func explain(_ snapshot:String) async {
        guard !busy else { return }
        busy = true
        answer = nil
        defer { busy = false }
        let session = LanguageModelSession(instructions:t(
            "Explain the supplied study status in three short sentences. Cover uncertainty, first-day cost and whether more participants help. Follow the given guidance. No new decision, causal claim, rollout, extrapolation or invented data.",
            "Erkläre den vorgegebenen Status in drei kurzen Sätzen. Nenne Unsicherheit, Kosten am ersten Tag und ob weitere Teilnehmer helfen. Halte dich an die angegebene Empfehlung. Keine eigene Entscheidung, Kausalbehauptung, Freigabe, Hochrechnung oder erfundene Daten."))
        do { answer = try await session.respond(to:snapshot).content }
        catch { answer = t("Local explanation unavailable.","Lokale Erklärung derzeit nicht verfügbar.") }
        source = snapshot
    }
    #endif
}
