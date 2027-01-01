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
    var current: Bool { app.cloud === cloud && app.account?.id == account && !app.isSignedOut && !app.isLocked }
    var owner: Bool { app.account?.owner == true }
    init(_ cloud: LukasCloud, account: UUID, app: AppState) { self.cloud = cloud; self.account = account; self.app = app }

    func reload() async {
        guard current else { return }
        do {
            let new = try await cloud.workspace.read()
            guard current else { return }
            let mine = try await cloud.skills()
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
}

struct WorkspaceEntry: View {
    @Environment(AppState.self) private var app
    let account: UUID
    let cloud: LukasCloud
    @State private var show = false
    @State private var start: DeskStart?
    @State private var hint = false
    @State private var unavailable = false
    @State private var dismissed = false
    var body: some View {
        Button { show = true } label: {
            HStack(spacing: 5) {
                Image(systemName: "square.grid.2x2")
                if app.chat?.conversationId == nil {
                    Text(startTitle).font(.subheadline.weight(.semibold)).lineLimit(1)
                    if let n = start?.waiting, n > 0 { Text("\(n)").font(.caption.bold()).foregroundStyle(.glowText) }
                }
            }
        }
        .accessibilityLabel(t("Projects and skills", "Projekte und Skills"))
        .disabled(unavailable).opacity(unavailable ? 0 : 1).accessibilityHidden(unavailable)
        .sheet(isPresented: $show, onDismiss: { Task { await read() } }) {
            if app.account?.id == account && app.cloud === cloud && !app.isLocked {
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

    private var startTitle: String { t("Projects","Projekte") }
    private var signal: String {
        "\(app.tab == .chat)-\(app.chat?.isBusy == true)-\(app.chat?.ratings.values.filter { $0 }.count ?? 0)-\(app.isLocked)"
    }
    private var calm: Bool {
        app.account?.id == account && app.cloud === cloud && !app.isSignedOut && app.tab == .chat && !app.isLocked && !app.showsPlans &&
        !app.asksForNews && !app.isMeeting && !app.showsChats && !show && !dismissed &&
        app.newProviders.isEmpty && (app.chat.map { WorkflowEntry.canStart($0) } ?? false)
    }
    private func read() async {
        guard !unavailable, app.tab == .chat, !app.isSignedOut, !app.isLocked, app.chat?.isBusy != true else { hint = false; return }
        try? await Task.sleep(for: .seconds(1))
        guard !Task.isCancelled else { return }
        let state: DeskStart
        do { state = try await cloud.workspace.start() }
        catch LukasError.server(status: 404,message: _) { unavailable=true; return }
        catch { return }
        guard !Task.isCancelled, app.cloud === cloud, app.account?.id == account else { return }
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

                    Section {
                        NavigationLink { DeskProjects(model: model) } label: { Label(t("Shared projects", "Gemeinsame Projekte"), systemImage:"person.2") }
                        NavigationLink { ResultLinks(model: model) } label: { Label(t("Share results", "Ergebnisse teilen"),systemImage:"square.and.arrow.up") }
                        NavigationLink { SkillStore(model:model) } label: { Label(t("Skill marketplace", "Skill-Marktplatz"),systemImage:"storefront") }
                        NavigationLink { DeskPreferences(model:model) } label: { Label(t("Profile and plan comparisons", "Profil und Tarifvergleiche"),systemImage:"slider.horizontal.3") }
                    }
                    if model.app.account?.isFree == true {
                        Button(t("Compare premium features", "Premiumfunktionen vergleichen")) {
                            if let test = state.trial, test.trial == "timing-v1", test.arm == "premium" {
                                Task { _ = try? await model.cloud.workspace.record(test.trial,"hint") }
                            }
                            dismiss()
                            Task {
                                try? await Task.sleep(for:.milliseconds(450))
                                if model.current { model.app.showsPlans = true }
                            }
                        }
                    }
                } else if model.issue == nil { ProgressView() }
                Button(t("Reload", "Aktualisieren")) { Task { await model.reload() } }
            }
            .navigationTitle(t("Workspace", "Arbeitsbereich"))
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button(t("Close", "Schließen")) { dismiss() } } }
            .refreshable { await model.reload() }
        }
        .disabled(model.busy)
        .overlay { if model.busy { ProgressView().padding().background(.regularMaterial,in:Capsule()) } }
        .task { await model.reload() }
        .onChange(of:model.current) { _,current in if !current { dismiss() } }
        .alert(t("Workspace", "Arbeitsbereich"), isPresented: Binding(get:{ model.issue != nil },set:{ if !$0 { model.issue = nil } })) {
            Button("OK") { model.issue = nil }
        } message: { Text(model.issue ?? "") }
    }
}
