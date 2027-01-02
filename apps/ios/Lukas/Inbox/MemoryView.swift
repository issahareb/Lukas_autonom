// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// What Lukas does on his own, or what he remembers about the person. Every line can go: then he stops doing it, and really does not know it any more.
struct MemoryView: View {
    enum Part { case jobs, facts }
    let part: Part
    @Environment(AppState.self) private var app
    @State private var facts: [LukasCloud.Fact] = []
    @State private var space = "personal"
    private var spaces: [String] { ["personal", "project", "document", "conversation", "diary", "company", "working", "unsorted", "all"] }

    private func title(_ key: String) -> String {
        switch key {
        case "personal": t("Personal facts", "Persönliches")
        case "project": t("Project context", "Projektkontext")
        case "document": t("Documents", "Dokumente")
        case "conversation": t("Conversation archive", "Gesprächsarchiv")
        case "diary": t("Journal", "Tagebuch")
        case "company": t("Company knowledge", "Firmenwissen")
        case "working": t("Working memory", "Arbeitsgedächtnis")
        case "unsorted": t("Unsorted", "Unsortiert")
        default: t("All spaces", "Alle Bereiche")
        }
    }

    @State private var olderThan: Int?
    @State private var loadingPage = false
    @State private var generation = 0
    @State private var isLoaded = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if let problem { ProblemNote(text: problem, action: (t("Try again", "Nochmal"), { Task { await load() } })) }
                    switch part {
                    case .jobs:
                        ForEach(app.jobs) { job in JobCard(job: job, resume: { resume(job) }) { delete(job) } }
                        if !app.jobs.isEmpty { firstJob.padding(.top, 6) }
                    case .facts:
                        if !facts.isEmpty {
                            Text(t("Lukas picks relevant memories for each conversation. Tell him if something changes.", "Lukas wählt passende Erinnerungen für jedes Gespräch aus. Sag ihm, wenn sich etwas ändert."))
                                .font(.subheadline).foregroundStyle(.muted).padding(.bottom, 4)
                        }
                        ForEach(facts) { row($0) }
                        if let olderThan {
                            Button(t("Show older memories", "Ältere Erinnerungen anzeigen")) {
                                Task { await page(before: olderThan) }
                            }.disabled(loadingPage)
                        }
                    }
                }
                .padding(.horizontal, 18).padding(.bottom, 24)
            }
            .solidTopEdge().floatingBottom {}
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(part == .jobs ? t("Jobs", "Aufträge") : t("Memory", "Gedächtnis"))
            .safeAreaInset(edge: .top, spacing: 0) {
                if part == .facts {
                    ScrollViewReader { reader in
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 8) {
                                ForEach(spaces, id: \.self) { key in
                                    Button { space = key; reader.scrollTo(key, anchor: .center) } label: {
                                        Text(title(key)).font(.subheadline.weight(.medium))
                                            .foregroundStyle(space == key ? Color.onAction : .ink)
                                            .padding(.horizontal, 16).frame(minHeight: 44)
                                            .background(space == key ? Color.action : .sunken, in: .capsule)
                                    }
                                    .buttonStyle(.plain).id(key)
                                    .accessibilityAddTraits(space == key ? .isSelected : [])
                                }
                            }.padding(.horizontal, 16)
                        }
                    }
                    .padding(.vertical, 8).background(Color.paper)
                    .accessibilityElement(children: .contain).accessibilityLabel(t("Storage area", "Ablagebereich"))
                    .onChange(of: space) { _, _ in
                        generation += 1
                        facts = []; olderThan = nil; problem = nil; isLoaded = false
                        Task { await page(before: nil) }
                    }
                }
            }
            .overlay {
                if !isLoaded && problem == nil { ProgressView() } else if isLoaded && problem == nil && (part == .jobs ? app.jobs.isEmpty : facts.isEmpty && olderThan == nil) {
                    if part == .facts && space != "personal" {
                        Text(t("No entries here yet.", "Hier gibt es noch keine Einträge.")).foregroundStyle(.muted)
                    } else { empty }
                }
            }
            .refreshable { await load() }
            // The page stays alive behind the others. Every visit shows the current state.
            .task(id: app.tab) { if app.tab == (part == .jobs ? .goals : .memory) { await load() } }
        }
    }

    private func row(_ fact: LukasCloud.Fact) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(fact.text).font(.body).textSelection(.enabled)
                if space == "all", let area = fact.contextSpace { Text(title(area)).font(.caption) }
                ForEach(fact.goalRefs ?? [], id: \.self) { id in
                    Text(t("Goal #\(id)", "Ziel #\(id)")).font(.caption).foregroundStyle(.glowText)
                }
                Text(fact.createdAt.short).font(.caption).foregroundStyle(.muted)
            }
            Spacer(minLength: 0)
            Button { forget(fact) } label: { Image(systemName: "trash").font(.subheadline).frame(width: 44, height: 44).contentShape(.rect) }
                .buttonStyle(.plain).foregroundStyle(.muted).padding(.vertical, -8).padding(.trailing, -8)
                .accessibilityLabel(t("Forget: \(fact.text)", "Vergessen: \(fact.text)"))
        }
        .padding(.horizontal, 4).padding(.vertical, 10)
        .overlay(alignment: .bottom) { Divider() }
    }

    private var empty: some View {
        VStack(spacing: 16) {
            Portrait(expression: .curious, size: 124)
            Text(part == .jobs ? t("What shall I do on my own?", "Was soll ich von allein erledigen?") : t("Tell me about you", "Erzähl mir von dir")).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
            Text(part == .facts ? t("Say in the chat what I should remember, for example your name or how you like your answers. It then appears here, and you can delete it.",
                                    "Sag mir im Chat, was ich mir merken soll, zum Beispiel deinen Namen oder wie du Antworten magst. Dann steht es hier, und du kannst es löschen.")
                 : app.account?.isFree == false ? t("Tell me in the chat what and when. I do it at that time, and the results wait here.", "Sag mir im Chat, was und wann. Ich erledige es dann, und die Ergebnisse warten hier.")
                 : t("With Pro I work at fixed times, for example on the news every morning.", "Mit Pro arbeite ich zu festen Zeiten, zum Beispiel jeden Morgen an den Neuigkeiten."))
                .font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
            if part == .jobs {
                if app.account?.isFree == false { firstJob.padding(.top, 10) }
                else { Button(t("See plans", "Pläne ansehen")) { app.showsPlans = true }.buttonStyle(.quiet).padding(.top, 6) }
            }
        }
        .foregroundStyle(.ink).padding(32)
    }

    /// Nobody plans what they do not know about. The sentence is ready, the person finishes and sends it.
    @ViewBuilder private var firstJob: some View {
        if app.account?.isFree == false {
            Button {
                app.open(nil)
                app.chat?.draft = t("Every morning at seven, look for news about ", "Such mir jeden Morgen um 7 Neuigkeiten über ")
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "clock").font(.subheadline.weight(.semibold)).foregroundStyle(.glowText)
                        .frame(width: 34, height: 34).background(Color.glowSoft, in: .circle).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t("Give me a job for every day", "Gib mir einen Auftrag für jeden Tag")).font(.subheadline.weight(.semibold))
                        Text(t("I do it on my own at the time you say.", "Ich erledige ihn selbst, zu deiner Uhrzeit.")).font(.footnote).foregroundStyle(.muted)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.up.right").font(.footnote.weight(.semibold)).foregroundStyle(.muted).accessibilityHidden(true)
                }
                .multilineTextAlignment(.leading).padding(18).cardSurface().contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityIdentifier("first-job")
        }
    }

    private func load() async {
        guard app.cloud != nil else { return }
        do {
            switch part {
            case .jobs: try await app.loadJobs()
            case .facts: await page(before: nil); return
            }
            isLoaded = true; problem = nil
        } catch is CancellationError {}
        catch { problem = SignInChoices.explain(error) }
    }

    private func page(before: Int?) async {
        guard let cloud = app.cloud else { return }
        if let before, loadingPage || before != olderThan { return }
        generation += 1
        let request = generation
        loadingPage = true
        defer { if generation == request { loadingPage = false } }
        do {
            let rows = try await cloud.memoryPage(before: before, space: space == "all" ? nil : space)
            guard request == generation, app.cloud === cloud, !Task.isCancelled else { return }
            // An older server may ignore the cursor and return the entire array.
            let page = rows.filter { fact in before.map { fact.id < $0 } ?? true }
            if before == nil { facts = page } else { facts.append(contentsOf: page) }
            olderThan = page.count == 100 ? page.last?.id : nil
            isLoaded = true
            problem = nil
        } catch is CancellationError {}
        catch { if request == generation, app.cloud === cloud { problem = SignInChoices.explain(error) } }
    }

    private func resume(_ job: LukasCloud.Job) {
        Task {
            do { try await app.resume(job) } catch { problem = SignInChoices.explain(error) }
        }
    }

    private func delete(_ job: LukasCloud.Job) {
        Task {
            do { try await app.delete(job) } catch { problem = SignInChoices.explain(error) }
        }
    }

    private func forget(_ fact: LukasCloud.Fact) {
        guard let cloud = app.cloud else { return }
        Task {
            do { try await cloud.forget(fact: fact.id); withAnimation(.snappy) { facts.removeAll { $0.id == fact.id } } }
            catch { problem = SignInChoices.explain(error) }
        }
    }
}

/// One job: when it runs, how it went, and the way to its results.
private struct JobCard: View {
    @Environment(AppState.self) private var app
    let job: LukasCloud.Job
    let resume: () -> Void
    let delete: () -> Void
    @State private var asks = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            card
            if job.state == "paused" {
                Button(t("Switch on again", "Wieder einschalten"), action: resume).buttonStyle(.quietWide)
                    .accessibilityLabel(t("Switch on again: \(job.title)", "Wieder einschalten: \(job.title)")).accessibilityIdentifier("resume-job")
            }
        }
        .padding(18).cardSurface()
    }

    private var card: some View {
        HStack(alignment: .top, spacing: 12) {
            if job.conversationId == nil { about } else {
                Button { app.open(job) } label: { about.contentShape(.rect) }.buttonStyle(.plain)
                    .accessibilityHint(t("Opens the results", "Öffnet die Ergebnisse"))
            }
            Button { asks = true } label: { Image(systemName: "trash").font(.subheadline).frame(width: 44, height: 44).contentShape(.rect) }
                .buttonStyle(.plain).foregroundStyle(.muted).padding(.vertical, -8).padding(.trailing, -8)
                .accessibilityLabel(t("Delete job: \(job.title)", "Auftrag löschen: \(job.title)")).accessibilityIdentifier("delete-job")
                .confirmationDialog(t("Delete this job?", "Diesen Auftrag löschen?"), isPresented: $asks, titleVisibility: .visible) {
                    Button(t("Delete", "Löschen"), role: .destructive, action: delete).accessibilityIdentifier("delete-job-now")
                } message: { Text(t("Lukas stops doing it. The results so far stay in your conversations.", "Lukas erledigt ihn dann nicht mehr. Die bisherigen Ergebnisse bleiben in deinen Gesprächen.")) }
        }
    }

    private var about: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: job.nextAt == nil && job.state.isEmpty ? "checkmark" : "clock").font(.subheadline.weight(.semibold)).foregroundStyle(.glowText)
                .frame(width: 34, height: 34).background(Color.glowSoft, in: .circle).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(job.title).font(.subheadline.weight(.semibold))
                Text(job.rhythm(AppLanguage.code)).font(.footnote).foregroundStyle(.muted)
                if let note { Text(note).font(.footnote).foregroundStyle(.muted) }
                if job.news > 0 {
                    Text(job.news == 1 ? t("New result", "Neues Ergebnis") : t("\(job.news) new results", "\(job.news) neue Ergebnisse"))
                        .font(.footnote.weight(.semibold)).foregroundStyle(.onGlow).padding(.horizontal, 10).padding(.vertical, 4).background(Color.glow, in: .capsule).padding(.top, 2)
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }

    /// Only what somebody has to know. A job that simply runs needs no words.
    private var note: String? {
        switch job.state {
        case "failed": t("The last time it did not work.", "Beim letzten Mal hat es nicht geklappt.")
        case "missed": t("Left out the last time, because Lukas could not be reached for a while.", "Beim letzten Mal ausgelassen, weil Lukas eine Weile nicht erreichbar war.")
        case "paused": t("Paused. Check it, then switch it on again.", "Pausiert. Prüfe ihn und schalte ihn dann wieder ein.")
        case "budget": t("Paused: this month's share for jobs is used up.", "Pausiert: Der Anteil für Aufträge ist für diesen Monat aufgebraucht.")
        case "plan": t("Paused: jobs come with Pro.", "Pausiert: Aufträge gehören zu Pro.")
        case "asleep": t("Paused, because the last results were not opened. Open them and it goes on.", "Pausiert, weil die letzten Ergebnisse nicht geöffnet wurden. Öffne sie, dann geht es weiter.")
        default: job.nextAt == nil ? t("Done", "Erledigt") : nil
        }
    }
}
