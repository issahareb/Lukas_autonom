// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// What Lukas and his agents work towards. What waits for the person stands on top.
struct GoalsView: View {
    @Environment(AppState.self) private var app
    @State private var edits: GoalForm.Subject?
    @State private var shown: Int?
    @State private var showsDone = false

    var body: some View {
        NavigationStack {
            ScrollView {
                if let model = app.goals {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if let problem = model.problem { ProblemNote(text: problem.words, action: (t("Try again", "Nochmal"), { Task { await model.load() } })) }
                        ForEach(model.open) { goal in card(goal, model) }
                        if !model.done.isEmpty {
                            DisclosureGroup(isExpanded: $showsDone) {
                                VStack(spacing: 12) { ForEach(model.done) { goal in card(goal, model) } }.padding(.top, 12)
                            } label: { Text(t("Finished (\(model.done.count))", "Abgeschlossen (\(model.done.count))")).font(.subheadline.weight(.semibold)).foregroundStyle(.muted) }
                                .padding(.horizontal, 6).padding(.top, 10).accessibilityIdentifier("finished-goals")
                        }
                    }
                    .padding(.horizontal, 18).padding(.bottom, 24)
                }
            }
            .solidTopEdge().floatingBottom {}
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("Goals", "Ziele"))
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { edits = .new } label: { Image(systemName: "plus") }
                        .accessibilityLabel(t("New goal", "Neues Ziel")).accessibilityIdentifier("new-goal")
                }
            }
            .overlay { if let model = app.goals { if model.isLoaded { if model.goals.isEmpty { empty } } else if model.problem == nil { ProgressView() } } }
            .refreshable { await app.goals?.load() }
            .sheet(item: $edits) { GoalForm(subject: $0) }
            .navigationDestination(item: $shown) { GoalPage(id: $0) }
        }
        // The list disappears when the detail page opens. Keep following the
        // run on the stack and interrupt the idle wait as soon as work starts.
        .task(id: app.tab == .goals ? app.goals?.refreshInterval : nil) {
            guard app.tab == .goals, let model = app.goals else { return }
            while !Task.isCancelled {
                await model.load()
                do { try await Task.sleep(for: model.refreshInterval) }
                catch { return }
            }
        }
    }

    private func card(_ goal: Goal, _ model: GoalsModel) -> some View {
        Button { shown = goal.id } label: { GoalCard(goal: goal, agent: model.name(of: goal.agent)) }
            .buttonStyle(.plain).accessibilityIdentifier("goal")
    }

    private var empty: some View {
        VStack(spacing: 16) {
            Portrait(expression: .curious, size: 124)
            Text(t("What are you working towards?", "Worauf arbeitest du hin?")).font(.title2.weight(.heavy)).multilineTextAlignment(.center)
            Text(t("Give me a goal and a rhythm. I or one of my agents keep working on it, and every report waits here.",
                   "Gib mir ein Ziel und einen Rhythmus. Ich oder einer meiner Agenten arbeitet daran, und jeder Bericht wartet hier."))
                .font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
            VStack(spacing: 10) {
                idea("chart.line.uptrend.xyaxis", t("Test trading strategies", "Handelsstrategien testen"),
                     t("Simulate strategies with past prices and check honestly whether they pay off. No real trades.", "Simuliere Strategien mit vergangenen Kursen und prüfe ehrlich, ob sie sich lohnen. Keine echten Geschäfte."), .daily("08:00"))
                idea("binoculars", t("Watch the competition", "Konkurrenz beobachten"),
                     t("Watch how companies like ours advertise, and report what is new and what we can learn from it.", "Beobachte, wie Unternehmen wie unseres werben, und berichte, was neu ist und was wir daraus lernen."), .weekly(1, "09:00"))
            }
            Button(t("Set a goal of my own", "Eigenes Ziel setzen")) { edits = .new }.buttonStyle(.action).padding(.top, 6)
        }
        .foregroundStyle(.ink).padding(.horizontal, 24)
    }

    /// The form opens filled in. Nothing starts before the person saves it.
    private func idea(_ symbol: String, _ title: String, _ about: String, _ plan: GoalPlan) -> some View {
        Button {
            var draft = GoalDraft()
            draft.title = title; draft.description = about; draft.plan = plan
            edits = .idea(draft)
        } label: {
            HStack(spacing: 12) {
                RowSymbol(name: symbol)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.subheadline.weight(.semibold))
                    Text(plan.words(language: AppLanguage.code)).font(.footnote).foregroundStyle(.muted)
                }
                Spacer(minLength: 0)
            }
            .padding(14).cardSurface().contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("goal-idea")
    }
}

private struct GoalCard: View {
    let goal: Goal
    let agent: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(goal.title).font(.headline).multilineTextAlignment(.leading)
                    if !goal.progress.isEmpty { Text(goal.progress).font(.subheadline).foregroundStyle(.muted).lineLimit(2).multilineTextAlignment(.leading) }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.muted).padding(.top, 5).accessibilityHidden(true)
            }
            HStack(spacing: 8) {
                GoalMark(goal: goal)
                Text(verbatim: [agent, goal.plan?.words(language: AppLanguage.code)].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.muted).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18).cardSurface().contentShape(.rect(cornerRadius: 24, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

/// One word on how the goal is doing.
private struct GoalMark: View {
    let goal: Goal
    var body: some View {
        HStack(spacing: 6) {
            if goal.isRunning { ProgressView().controlSize(.mini) }
            Text(word).font(.caption.weight(.semibold))
        }
        .foregroundStyle(goal.needsDecision ? .warn : goal.isActive || goal.isRunning ? .glowText : .muted)
        .padding(.horizontal, 10).padding(.vertical, 5)
        .background(goal.needsDecision ? Color.warnSoft : goal.isActive || goal.isRunning ? .glowSoft : .sunken, in: .capsule)
    }
    private var word: String {
        if goal.isRunning { return t("Working", "Arbeitet") }
        if goal.needsDecision { return t("Reached?", "Erreicht?") }
        switch goal.status {
        case "active": return t("Active", "Aktiv")
        case "paused": return t("Paused", "Pausiert")
        case "completed": return t("Reached", "Erreicht")
        default: return t("Ended", "Beendet")
        }
    }
}

/// One goal: what counts, what waits for a decision and every report.
private struct GoalPage: View {
    let id: Int
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var edits: GoalForm.Subject?
    @State private var asks = false
    @State private var waits = false

    var body: some View {
        ScrollView {
            if let model = app.goals, let goal = model.goals.first(where: { $0.id == id }) {
                VStack(alignment: .leading, spacing: 16) {
                    if let problem = model.problem { ProblemNote(text: problem.words) }
                    head(goal, model)
                    if goal.needsDecision { decision(goal, model) }
                    else if !goal.isDone { actions(goal, model) }
                    reports(goal, model)
                }
                .padding(.horizontal, 18).padding(.bottom, 24).disabled(waits)
            }
        }
        .solidTopEdge().floatingBottom {}
        .background(Color.paper).foregroundStyle(.ink)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button { edits = app.goals?.goals.first { $0.id == id }.map(GoalForm.Subject.goal) } label: { Label(t("Edit", "Bearbeiten"), systemImage: "pencil") }
                    Button(role: .destructive) { asks = true } label: { Label(t("Delete", "Löschen"), systemImage: "trash") }
                } label: { Image(systemName: "ellipsis") }
                    .accessibilityLabel(t("More", "Mehr")).accessibilityIdentifier("goal-menu")
            }
        }
        .confirmationDialog(t("Delete this goal and its reports?", "Dieses Ziel mit seinen Berichten löschen?"), isPresented: $asks, titleVisibility: .visible) {
            Button(t("Delete", "Löschen"), role: .destructive) { act { if await $0.delete(id) { dismiss() } } }
        }
        .sheet(item: $edits) { GoalForm(subject: $0) }
        .task(id: app.goals?.goals.first { $0.id == id }?.lastRun) { await app.goals?.loadReports(of: id) }
    }

    private func head(_ goal: Goal, _ model: GoalsModel) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            GoalMark(goal: goal)
            Text(goal.title).font(.title2.weight(.heavy))
            if !goal.description.isEmpty, goal.description != goal.title { Text(goal.description).font(.body).foregroundStyle(.muted) }
            VStack(alignment: .leading, spacing: 8) {
                line("person", model.name(of: goal.agent))
                if let plan = goal.plan { line("clock", [plan.words(language: AppLanguage.code), goal.nextRun.map { t("next \($0.next)", "nächstes Mal \($0.next)") }].compactMap { $0 }.joined(separator: ", ")) }
                if let done = goal.doneWhen, !done.isEmpty { line("flag", t("Reached when: \(done)", "Erreicht, wenn: \(done)")) }
            }
            .padding(.top, 4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    private func line(_ symbol: String, _ text: String) -> some View {
        Label { Text(text) } icon: { Image(systemName: symbol).foregroundStyle(.glowText).frame(width: 20) }.font(.subheadline)
    }

    private func decision(_ goal: Goal, _ model: GoalsModel) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(t("\(model.name(of: goal.agent)) says the goal is reached", "\(model.name(of: goal.agent)) meldet: Ziel erreicht")).font(.headline)
            Text(goal.evidence ?? "").font(.subheadline)
            Button(t("Yes, reached", "Ja, erreicht")) { act { await $0.step(.complete, id) } }.buttonStyle(.actionWide).accessibilityIdentifier("goal-reached")
            Button(t("Not yet, keep going", "Noch nicht, weitermachen")) { act { await $0.step(.resume, id) } }.buttonStyle(.quietWide).accessibilityIdentifier("goal-continue")
        }
        .padding(18).background(Color.warnSoft, in: .rect(cornerRadius: 24, style: .continuous))
    }

    private func actions(_ goal: Goal, _ model: GoalsModel) -> some View {
        HStack(spacing: 10) {
            Button { act { await $0.run(id) } } label: { Label(goal.isRunning ? t("Working", "Arbeitet") : t("Work on it now", "Jetzt daran arbeiten"), systemImage: "play.fill") }
                .buttonStyle(.actionWide).disabled(goal.isRunning).accessibilityIdentifier("run-goal")
            Button(goal.isActive ? t("Pause", "Pausieren") : t("Resume", "Fortsetzen")) { act { await $0.step(goal.isActive ? .pause : .resume, id) } }
                .buttonStyle(.quiet).accessibilityIdentifier("pause-goal")
        }
    }

    private func reports(_ goal: Goal, _ model: GoalsModel) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(t("Reports", "Berichte")).font(.headline).padding(.top, 8)
            if let reports = model.reports[id] {
                if reports.isEmpty { Text(t("None yet. The first one appears after the first run.", "Noch keine. Der erste erscheint nach dem ersten Lauf.")).font(.subheadline).foregroundStyle(.muted) }
                ForEach(reports) { report in
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 8) {
                            if !report.worked { Image(systemName: "exclamationmark.circle").foregroundStyle(.warn) }
                            Text(verbatim: model.name(of: report.agent)).font(.subheadline.weight(.semibold))
                            Spacer(minLength: 0)
                            Text(report.createdAt.short).font(.caption).foregroundStyle(.muted)
                        }
                        MarkdownView(text: report.text)
                    }
                    .padding(18).cardSurface()
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("goal-report")
                }
            } else if model.problem == nil { ProgressView().frame(maxWidth: .infinity) }
        }
    }

    private func act(_ work: @escaping (GoalsModel) async -> Void) {
        guard let model = app.goals, !waits else { return }
        waits = true
        Task { await work(model); waits = false }
    }
}

/// Create or change: title, what counts, who works on it and how often.
struct GoalForm: View {
    enum Subject: Identifiable {
        case new, idea(GoalDraft), goal(Goal)
        /// 0: does not exist yet.
        var id: Int { if case .goal(let goal) = self { goal.id } else { 0 } }
    }
    private enum Rhythm: Hashable, CaseIterable { case none, daily, workdays, weekly, hours }

    let subject: Subject
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var draft = GoalDraft()
    @State private var rhythm = Rhythm.none
    @State private var time = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now
    @State private var day = 1
    @State private var hours = 6
    /// A plan the form cannot show, such as several days. It stays unless somebody picks another one.
    @State private var original: GoalPlan?
    @State private var changedPlan = false
    @State private var waits = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(t("Goal", "Ziel"), text: $draft.title, axis: .vertical).lineLimit(1...3).accessibilityIdentifier("goal-title")
                    TextField(t("More about it (optional)", "Mehr dazu (freiwillig)"), text: $draft.description, axis: .vertical).lineLimit(2...6)
                    TextField(t("Reached when … (optional)", "Erreicht, wenn … (freiwillig)"), text: $draft.doneWhen, axis: .vertical).lineLimit(1...3)
                }
                .listRowBackground(Color.card)
                Section {
                    Picker(t("Who works on it", "Wer daran arbeitet"), selection: $draft.agent) {
                        Text(verbatim: "Lukas").tag(String?.none)
                        ForEach(app.goals?.agents ?? []) { Text(verbatim: $0.name).tag(String?.some($0.id)) }
                    }
                    Picker(t("How often", "Wie oft"), selection: $rhythm) {
                        Text(t("Only when I start it", "Nur wenn ich es starte")).tag(Rhythm.none)
                        Text(t("Daily", "Täglich")).tag(Rhythm.daily)
                        Text(t("On weekdays", "Werktags")).tag(Rhythm.workdays)
                        Text(t("Weekly", "Wöchentlich")).tag(Rhythm.weekly)
                        Text(t("Every few hours", "Alle paar Stunden")).tag(Rhythm.hours)
                    }
                    .accessibilityIdentifier("goal-rhythm")
                    if rhythm == .weekly {
                        Picker(t("Day", "Tag"), selection: $day) { ForEach(1...7, id: \.self) { Text(verbatim: Self.weekday($0)).tag($0) } }
                    }
                    if rhythm == .hours { Stepper(t("Every \(hours) hours", "Alle \(hours) Stunden"), value: $hours, in: 1...24) }
                    else if rhythm != .none { DatePicker(t("Time", "Uhrzeit"), selection: $time, displayedComponents: .hourAndMinute) }
                } footer: {
                    Text(t("Every run uses your budget for work on its own. Lukas asks before anything leaves the house.", "Jeder Lauf nutzt dein Budget für selbstständige Arbeit. Bevor etwas das Haus verlässt, fragt Lukas dich."))
                }
                .listRowBackground(Color.card)
                if let problem = app.goals?.problem { ProblemNote(text: problem.words).listRowBackground(Color.clear).listRowInsets(EdgeInsets()) }
            }
            .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(subject.id == 0 ? t("New goal", "Neues Ziel") : t("Edit goal", "Ziel bearbeiten")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(t("Save", "Speichern"), action: save).disabled(!draft.isComplete || waits).accessibilityIdentifier("save-goal")
                }
            }
        }
        .onAppear(perform: fill)
        .onChange(of: rhythm) { changedPlan = true }.onChange(of: time) { changedPlan = true }
        .onChange(of: day) { changedPlan = true }.onChange(of: hours) { changedPlan = true }
    }

    static func weekday(_ day: Int) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = Locale(identifier: AppLanguage.code)
        return calendar.standaloneWeekdaySymbols[day % 7]
    }

    private func fill() {
        switch subject {
        case .new: return
        case .idea(let idea): draft = idea
        case .goal(let goal): draft = GoalDraft(goal)
        }
        original = draft.plan
        guard let plan = draft.plan else { return }
        let parts = (plan.zeit ?? "").split(separator: ":").compactMap { Int($0) }
        if parts.count == 2 { time = Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: .now) ?? time }
        switch plan.art {
        case .daily: rhythm = .daily
        case .workdays: rhythm = .workdays
        case .weekly: rhythm = .weekly; day = plan.tage?.first ?? 1
        case .interval: rhythm = .hours; hours = min(24, max(1, (plan.minuten ?? 360) / 60))
        }
        // Filling in the fields was not a change by the person.
        Task { changedPlan = false }
    }

    private var plan: GoalPlan? {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: time)
        let clock = String(format: "%02d:%02d", parts.hour ?? 9, parts.minute ?? 0)
        switch rhythm {
        case .none: return nil
        case .daily: return .daily(clock)
        case .workdays: return .workdays(clock)
        case .weekly: return .weekly(day, clock)
        case .hours: return .every(minutes: hours * 60)
        }
    }

    private func save() {
        guard let model = app.goals, !waits else { return }
        waits = true
        draft.plan = changedPlan ? plan : original
        Task {
            if await model.save(draft, as: subject.id == 0 ? nil : subject.id) { dismiss() }
            waits = false
        }
    }
}

private extension LukasError {
    var words: String {
        switch self {
        case .unauthorized: t("The access code no longer works.", "Der Zugangscode gilt nicht mehr.")
        case .server(status: _, message: let message?): message
        case .server(status: 404, message: _): t("This Lukas does not know this yet. Update your server.", "Dieser Lukas kennt das noch nicht. Aktualisiere deinen Server.")
        default: t("Lukas cannot be reached.", "Lukas ist nicht erreichbar.")
        }
    }
}
