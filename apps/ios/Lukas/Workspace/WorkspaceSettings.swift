// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit

/// Load the private workspace only after opening the corresponding setting.
struct WorkspacePreferencePage: View {
    @State private var model: DeskModel
    let topic: DeskPreferences.Topic

    init(cloud: LukasCloud, account: UUID, app: AppState, topic: DeskPreferences.Topic) {
        _model = State(initialValue: DeskModel(cloud, account: account, app: app))
        self.topic = topic
    }

    private var sameAccount: Bool {
        model.app.cloud === model.cloud && model.app.account?.id == model.account && !model.app.isSignedOut
    }

    var body: some View {
        Group {
            if sameAccount, model.value != nil {
                DeskPreferences(model: model, topic: topic)
                    .scrollContentBackground(.hidden).background(Color.paper).floatingBottom {}
                    .disabled(model.busy || !model.current)
                    .opacity(model.current ? 1 : 0)
                    .accessibilityHidden(!model.current)
                    .overlay { if model.busy { ProgressView().padding().background(.regularMaterial, in: Capsule()) } }
                    .alert(topic.title, isPresented: Binding(get: { model.issue != nil }, set: { if !$0 { model.issue = nil } })) {
                        Button("OK") { model.issue = nil }
                    } message: { Text(model.issue ?? "") }
            } else if let issue = model.issue {
                ProblemNote(text: issue, action: (t("Try again", "Erneut versuchen"), { model.issue = nil }))
                    .padding()
            } else {
                ProgressView()
                    .task(id: model.current) {
                        guard model.current else { return }
                        do {
                            let state = try await model.cloud.workspace.read()
                            guard model.current, !Task.isCancelled else { return }
                            model.value = state
                        } catch {
                            guard model.current, !Task.isCancelled else { return }
                            model.issue = SignInChoices.explain(error)
                        }
                    }
            }
        }
        .navigationTitle(topic.title).navigationBarTitleDisplayMode(.inline)
    }
}

struct DeskPreferences: View {
    enum Topic {
        case creator, interests, research, results
        var title: String {
            switch self {
            case .creator: t("Creator profile", "Erstellerprofil")
            case .interests: t("Interests & focus", "Interessen & Schwerpunkt")
            case .research: t("Product research", "Produktverbesserung")
            case .results: t("Experiment results", "A/B-Auswertung")
            }
        }
    }

    let model: DeskModel
    var topic: Topic? = nil
    @State private var nickname = ""
    @State private var focus = ""
    @State private var topics = ""

    var body: some View {
        Form {
            if let state = model.value {
                if topic == nil || topic == .creator { creator }
                if topic == nil || topic == .interests { interests }
                if topic == nil || topic == .research { research(state) }
                if model.owner && (topic == nil || topic == .results) { operatorTools(state) }
            }
        }
        .navigationTitle(topic?.title ?? t("Preferences", "Einstellungen"))
        .onAppear {
            if let options = model.value?.settings {
                nickname = options.nickname
                focus = options.focus
                topics = options.topics
            }
        }
    }

    private var creator: some View {
        Section(t("Creator profile", "Erstellerprofil")) {
            TextField(t("Public alias", "Öffentlicher Anzeigename"), text: $nickname)
            Text(t("Only your alias and approved listings are shown. Clear the name to hide the profile.",
                   "Nur dein Anzeigename und freigegebene Angebote sind sichtbar. Zum Ausblenden den Namen leeren.")).font(.footnote)
            Button(t("Save profile", "Profil speichern")) { model.send(.options, "profile", ["nickname": nickname]) }
                .disabled(nickname == model.value?.settings.nickname)
        }
    }

    private var interests: some View {
        Section(t("Interests", "Interessen")) {
            Picker(t("Focus", "Schwerpunkt"), selection: $focus) {
                Text(t("General", "Allgemein")).tag("")
                Text("Code").tag("code")
                Text("Video").tag("video")
                Text(t("Organisation", "Organisation")).tag("organize")
                Text(t("Analysis", "Analyse")).tag("analysis")
            }
            TextField(t("Topics, separated by commas", "Themen mit Komma trennen"), text: $topics)
            Button(t("Apply", "Übernehmen")) { model.send(.options, "interests", ["focus": focus, "topics": topics]) }
                .disabled(focus == model.value?.settings.focus && topics == model.value?.settings.topics)
        }
    }

    private func research(_ state: DeskState) -> some View {
        Section(t("Product research", "Produktverbesserung")) {
            consent("research", state.settings.research, t("Participate in plan comparisons", "An Tarifvergleichen teilnehmen"))
            Text(t("Same prices. The server records the variant and actions such as viewing or starting checkout. It compares usage, costs and purchases for 30 days. Withdraw to erase your experiment history. No chat text is sent for this.",
                   "Gleiche Preise. Der Server speichert Variante und Ereignisse wie Ansicht und Kaufbeginn. Für 30 Tage werden Nutzung, Kosten und Käufe verglichen. Ausschalten löscht deine Versuchsdaten. Dafür werden keine Chattexte gesendet.")).font(.footnote)
        }
    }

    private func consent(_ key:String,_ current:Bool,_ label:String)->some View {
        Toggle(label,isOn:Binding(get:{current},set:{ value in
            model.send(.options,"consent",["key":key,"on":value,"language":AppLanguage.code])
        }))
    }
    @ViewBuilder private func operatorTools(_ state:DeskState)->some View {
        Section(t("Experiment results","A/B-Auswertung")) {
            ForEach(state.metrics.indices,id:\.self) { i in
                let m=state.metrics[i]
                DisclosureGroup(m.trial + " · " + m.arm) {
                    LabeledContent(t("Assigned","Zugewiesen"),value:String(m.assigned))
                    LabeledContent(t("Views / checkout starts","Ansichten / Kaufstarts"),value:"\(m.views) / \(m.checkouts)")
                    LabeledContent(t("Day 7","Tag 7"),value:ratio(m.day7,m.eligible7))
                    LabeledContent(t("Subscribers by day 30","Abos bis Tag 30"),value:ratio(m.buyers,m.eligible30))
                    LabeledContent(t("Renewal off now","Verlängerung jetzt aus"),value:String(m.nonrenewing))
                    if let price=m.meanUSD { LabeledContent(t("Cost per account · 30 days","Kosten je Konto · 30 Tage"),value:price.formatted(.currency(code:"USD"))) }
                }
            }
            Text(t("Completed periods only. Renewal off is not an expired subscription. No automatic winner.",
                   "Nur abgeschlossene Zeiträume. Eine deaktivierte Verlängerung ist kein abgelaufenes Abo. Keine automatische Gewinnerwahl.")).font(.caption)
        }
    }
    private func ratio(_ count:Int,_ total:Int)->String {
        total==0 ? "–" : "\(count)/\(total) · "+(Double(count)/Double(total)).formatted(.percent.precision(.fractionLength(1)))
    }
}
