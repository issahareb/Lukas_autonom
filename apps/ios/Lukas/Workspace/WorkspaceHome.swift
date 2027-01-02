// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit
import Observation

@MainActor @Observable
final class DeskModel {
    let cloud: LukasCloud
    let account: UUID
    let app: AppState
    var value: DeskState?
    var skills: [LukasCloud.Skill] = []
    var busy = false
    var issue: String?
    var exit: () -> Void = {}
    var current: Bool { app.cloud === cloud && app.account?.id == account && !app.isSignedOut && !app.isLocked }
    var owner: Bool { app.account?.owner == true }
    init(_ cloud: LukasCloud, account: UUID, app: AppState) { self.cloud = cloud; self.account = account; self.app = app }

    func reload() async {
        guard current else { return }
        do {
            async let state = cloud.workspace.read()
            async let list = cloud.skills()
            let (new, mine) = try await (state, list)
            guard current else { return }
            value = new; skills = mine
        } catch { issue = SignInChoices.explain(error) }
    }
    func send(_ group: WorkspaceAPI.Group, _ action: String, _ fields: [String:Any] = [:], then: @escaping @MainActor () -> Void = {}) {
        guard current, !busy else { return }
        var body = fields; body["action"] = action
        guard JSONSerialization.isValidJSONObject(body), let payload = try? JSONSerialization.data(withJSONObject: body) else {
            issue = t("Incomplete details", "Unvollständige Angaben"); return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await cloud.workspace.update(group, payload: payload)
                guard current else { return }
                then()
                await reload()
            } catch let error as LukasError {
                if case .server(status: 409, message: _) = error {
                    await reload()
                    issue = t("This version is no longer available. Review the current version before trying again.",
                              "Diese Version ist nicht mehr verfügbar. Sieh dir vor dem nächsten Versuch den aktuellen Stand an.")
                } else { issue = SignInChoices.explain(error) }
            } catch { issue = SignInChoices.explain(error) }
        }
    }
    func prepare(_ draft: String) {
        guard current, let chat = app.chat, WorkflowEntry.canStart(chat) else {
            issue = t("Finish the current task or save your draft first.", "Beende erst den Auftrag oder sichere deinen Entwurf."); return
        }
        exit(); app.newChat(); app.chat?.draft = draft
    }
}

struct WorkspaceEntry: View {
    @Environment(AppState.self) private var app
    let account: UUID
    let cloud: LukasCloud
    @State private var show = false
    @State private var start: DeskStart?
    @State private var lastRead: Date?
    @State private var hint = false
    @State private var unavailable = false
    @State private var dismissed = false
    var body: some View {
        Button { show = true } label: {
            HStack(spacing: 5) {
                Image(systemName: "rectangle.3.group")
                if app.chat?.conversationId == nil {
                    if app.chat?.showsBento != true { Text(startTitle).font(.subheadline.weight(.semibold)).lineLimit(1) }
                    if let n = start?.waiting, n > 0 { Text("\(n)").font(.caption.bold()).foregroundStyle(.glowText) }
                }
            }
        }
        .accessibilityLabel(t("Today and projects", "Heute und Projekte"))
        .accessibilityIdentifier("open-workspace")
        .disabled(unavailable).opacity(unavailable ? 0 : 1).accessibilityHidden(unavailable)
        .sheet(isPresented: $show, onDismiss: { Task { await read(force: true) } }) {
            if app.account?.id == account && app.cloud === cloud && !app.isLocked && !app.isSignedOut {
                DeskHome(cloud: cloud, user: account, app: app).id(account)
            }
        }
        .popover(isPresented: $hint) {
            VStack(alignment: .leading, spacing: 10) {
                Text(t("Want more room for your work?", "Mehr Spielraum für deine Aufgaben?")).font(.headline)
                Button(t("Compare plans", "Tarife vergleichen")) { hint = false; app.showsPlans = true }
                Button(t("Not now", "Jetzt nicht")) {
                    hint = false; dismissed = true
                    if let test = start?.trial { Task { _ = try? await cloud.workspace.record(test.trial, "dismiss") } }
                }
            }.padding().presentationCompactAdaptation(.popover)
        }
        .task(id: signal) { await read() }
        .onChange(of: calm) { _, isCalm in if !isCalm { hint=false } }
    }

    private var startTitle: String {
        if let n=start?.waiting,n>0 { return t("Results","Ergebnisse") }
        if (app.conversations?.news ?? 0)>0 { return t("Continue","Weiter") }
        if let next=app.jobs.compactMap(\.nextAt).filter({ $0 > .now && Calendar.current.isDateInToday($0) }).min() {
            return t("Today ","Heute ") + next.formatted(date:.omitted,time:.shortened)
        }
        switch start?.settings.focus {
        case "code": return t("Coding today","Code heute")
        case "video": return t("Studio today","Studio heute")
        case "organize": return t("My day","Mein Tag")
        default: return t("Today","Heute")
        }
    }

    private var signal: String {
        "\(app.tab == .chat)-\(app.chat?.isBusy == true)-\(app.chat?.ratings.values.filter { $0 }.count ?? 0)-\(app.isLocked)"
    }
    private var calm: Bool {
        app.account?.id == account && app.cloud === cloud && app.tab == .chat && !app.isLocked && !app.showsPlans &&
        !app.asksForNews && !app.isMeeting && !app.showsChats && !show && !dismissed &&
        app.newProviders.isEmpty && (app.chat.map { WorkflowEntry.canStart($0) } ?? false)
    }
    private func read(force: Bool = false) async {
        guard app.tab == .chat, !app.isLocked, app.chat?.isBusy != true else { hint = false; return }
        guard app.account?.id == account, app.cloud === cloud, !app.isSignedOut else { return }
        // Chat state changes often. Avoid polling after every message.
        if !force, let lastRead, Date.now.timeIntervalSince(lastRead) < 60 { return }
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled else { return }
        let state: DeskStart
        do { state = try await cloud.workspace.start() }
        catch LukasError.server(status: 404,message: _) { unavailable=true; return }
        catch { return }
        guard !Task.isCancelled, app.account?.id == account, app.cloud === cloud,
              !app.isLocked, !app.isSignedOut else { return }
        lastRead = .now
        unavailable=false
        start = state
        guard let test = state.trial, test.trial == "timing-v1", !test.hinted, calm, app.account?.isFree == true else { return }
        var eligible = test.arm == "welcome" || (test.arm == "success" && test.success)
        if test.arm == "usage", let usage = try? await app.service?.usage(since: Calendar.current.startOfDay(for: .now)), let p = usage.plan {
            eligible = [p.month?.leftPercent, p.week?.leftPercent, p.session?.leftPercent].compactMap { $0 }.contains { $0 <= 20 }
        }
        // The premium arm uses an explicit request in the workspace.
        guard eligible, calm, !Task.isCancelled else { return }
        try? await Task.sleep(for: .seconds(6))
        guard !Task.isCancelled, calm, (try? await cloud.workspace.record(test.trial, "hint")) == true, calm else { return }
        hint = true
    }
}

struct DeskHome: View {
    @Environment(\.dismiss) private var dismiss
    @State private var model: DeskModel
    init(cloud: LukasCloud, user: UUID, app: AppState) {
        _model = State(initialValue: DeskModel(cloud, account: user, app: app))
    }
    var body: some View {
        NavigationStack {
            List {
                if let state = model.value {
                    overview(state)
                    Section {
                        NavigationLink { DeskProjects(model: model) } label: { Label(t("Shared projects", "Gemeinsame Projekte"), systemImage:"person.2") }
                        NavigationLink { ResultLinks(model: model) } label: { Label(t("Share results", "Ergebnisse teilen"),systemImage:"square.and.arrow.up") }
                        NavigationLink { FlowLibrary(model:model) } label: { Label(t("Workflows & integrations", "Abläufe & Integrationen"), systemImage:"point.3.connected.trianglepath.dotted") }
                        NavigationLink { SkillStore(model:model) } label: { Label(t("Skill marketplace", "Skill-Marktplatz"),systemImage:"storefront") }
                        NavigationLink { DeskMemoryOptions(model:model) } label: { Label(t("Memory & skills","Gedächtnis & Skills"),systemImage:"brain") }
                        NavigationLink { DeskPreferences(model:model) } label: { Label(t("Knowledge & preferences", "Wissen & Einstellungen"),systemImage:"slider.horizontal.3") }
                    }
                    discovery(state)
                } else if model.issue == nil { ProgressView() }
                Button(t("Reload", "Aktualisieren")) { Task { await model.reload() } }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .listSectionSpacing(16).tint(.glowText)
            .navigationTitle(t("Today", "Heute"))
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button(t("Close", "Schließen")) { dismiss() } } }
            .refreshable { await model.reload() }
        }
        .disabled(model.busy)
        .overlay { if model.busy { ProgressView().padding().background(.regularMaterial,in:Capsule()) } }
        .task { model.exit = { [dismiss] in dismiss() }; await model.reload() }
        .onChange(of:model.current) { _,current in if !current { dismiss() } }
        .alert(t("Workspace", "Arbeitsbereich"), isPresented: Binding(get:{ model.issue != nil },set:{ if !$0 { model.issue = nil } })) {
            Button("OK") { model.issue = nil }
        } message: { Text(model.issue ?? "") }
    }
    @ViewBuilder private func overview(_ state: DeskState) -> some View {
        let streak = DeskLogic.streak(state.days)
        let active = Set(state.days.map { Calendar.current.startOfDay(for:$0) }).count
        let milestone = [3,7,14,30,60,100,180,365].first(where: { $0 > active }) ?? 366
        Section {
            HStack {
                HeadView(expression: streak >= 3 ? .delighted : .happy,plays: true).frame(width:68,height:68)
                VStack(alignment:.leading,spacing:4) {
                    Text(t("\(streak) days in a row","\(streak) Tage in Folge")).font(.headline)
                    Text(t("\(active) active days · next goal \(milestone)", "\(active) aktive Tage · nächstes Ziel \(milestone)")).font(.caption)
                    ProgressView(value:min(1,Double(active)/Double(milestone)))
                }
            }
            if active >= 3 { Label(active >= 30 ? t("Routine expert","Routine-Profi") : t("Good start","Guter Start"),systemImage:"medal.fill") }
            if model.skills.contains(where: { ($0.confirmed ?? 0) > 0 }) { Label(t("Workflow builder","Ablauf-Profi"),systemImage:"seal.fill") }
            let jobs = model.app.jobs.filter { $0.news > 0 || $0.nextAt.map { Calendar.current.isDateInToday($0) } == true }
            ForEach(jobs.prefix(4)) { job in
                Button { guard job.conversationId != nil else { return }; dismiss(); model.app.open(job) } label: {
                    Label(job.title,systemImage:job.news > 0 ? "envelope.badge" : "clock")
                }.disabled(job.conversationId == nil)
            }
            ForEach(state.projects.prefix(3)) { p in
                NavigationLink { ProjectPage(model:model,id:p.id) } label: { Text("\(p.title) · \(p.tasks.filter(\.done).count)/\(p.target)") }
            }
            if let last = model.app.conversations?.rows.filter(\.isUnread).max(by: { $0.lastDate < $1.lastDate }) {
                Button { dismiss(); model.app.open(last.id) } label: { Label(last.title,systemImage:"text.bubble") }
            }
            if let item = model.skills.filter({ ($0.confirmed ?? 0)>0 }).max(by:{ ($0.confirmed ?? 0)<($1.confirmed ?? 0) }) {
                Button { model.prepare("/skill " + item.title + "\n") } label: { Label(item.title,systemImage:"repeat") }
            }
            if model.app.account?.isFree == true {
                Button(t("Compare premium features", "Premiumfunktionen vergleichen")) {
                    if let exp = state.trial, exp.trial=="timing-v1", exp.arm=="premium" {
                        Task { _ = try? await model.cloud.workspace.record(exp.trial,"hint") }
                    }
                    dismiss()
                    Task { try? await Task.sleep(for:.milliseconds(450)); if model.current { model.app.showsPlans = true } }
                }
            }
        }
    }
    @ViewBuilder private func discovery(_ s: DeskState) -> some View {
        let topics = s.settings.topics.split(separator:",").map { $0.trimmingCharacters(in:.whitespaces) }.filter { !$0.isEmpty }
        let match: (String) -> Bool = { text in topics.isEmpty || topics.contains { text.localizedCaseInsensitiveContains($0) } }
        Section(t("For you", "Für dich")) {
            if model.owner {
                NavigationLink { DeskNewsEditor(model:model) } label: {
                    Label(t("Post news","Neuigkeit veröffentlichen"),systemImage:"square.and.pencil")
                }
            }
            ForEach(s.feed.filter { match($0.topic+" "+$0.title) }.prefix(8)) { story in
                DisclosureGroup(story.title) {
                    Text(story.summary)
                    Text(story.posted,style:.date).font(.caption)
                    if model.owner { Button(t("Remove","Entfernen"),role:.destructive) { model.send(.library,"deleteNews",["id":story.id.uuidString]) } }
                }
            }
            ForEach(s.offers.filter { !$0.mine && !$0.hidden && !$0.withdrawn && $0.state=="listed" && match($0.title+" "+$0.summary) }.prefix(5),id:\.edition) { item in
                NavigationLink { ListingDetails(model:model,edition:item.edition) } label: { Label(item.title,systemImage:"sparkles") }
            }
            Text(t("Choose topics in preferences to personalise this feed.", "Wähle Themen in den Einstellungen für deinen persönlichen Feed.")).font(.footnote)
        }
    }
}
