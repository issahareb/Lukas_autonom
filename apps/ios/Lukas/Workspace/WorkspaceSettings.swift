// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit

struct DeskPreferences: View {
    let model: DeskModel
    @State private var nickname = ""
    @State private var focus = ""
    @State private var topics = ""
    @State private var headline = ""
    @State private var summary = ""
    @State private var topic = ""
    @State private var forget: UUID?
    @State private var deleting = false

    var body: some View {
        Form {
            if let state=model.value {
                Section(t("Creator profile","Erstellerprofil")) {
                    TextField(t("Public alias","Öffentlicher Anzeigename"),text:$nickname)
                    Text(t("Only your alias and approved listings are shown. Clear the name to hide the profile.",
                           "Nur dein Anzeigename und freigegebene Angebote sind sichtbar. Zum Ausblenden den Namen leeren.")).font(.footnote)
                    Button(t("Save profile","Profil speichern")) { model.send(.options,"profile",["nickname":nickname]) }
                }
                Section(t("Interests","Interessen")) {
                    Picker(t("Focus","Schwerpunkt"),selection:$focus) {
                        Text(t("General","Allgemein")).tag("")
                        Text("Code").tag("code")
                        Text("Video").tag("video")
                        Text(t("Organisation","Organisation")).tag("organize")
                        Text(t("Analysis","Analyse")).tag("analysis")
                    }
                    TextField(t("Topics, separated by commas","Themen mit Komma trennen"),text:$topics)
                    Button(t("Apply","Übernehmen")) { model.send(.options,"interests",["focus":focus,"topics":topics]) }
                }
                Section(t("Memory","Gedächtnis")) {
                    consent("upkeep",state.settings.upkeep,t("Archive exact duplicates","Exakte Duplikate archivieren"))
                    Text(t("Keeps the newest identical fact. Recover duplicates here for 30 days. Restoring pauses automatic cleanup.",
                           "Die neueste identische Erinnerung bleibt. Du kannst Duplikate 30 Tage zurückholen. Wiederherstellen pausiert das Aufräumen.")).font(.footnote)
                    ForEach(state.archive) { fact in
                        DisclosureGroup(fact.text) {
                            Button(t("Restore","Wiederherstellen")) { model.send(.library,"restoreFact",["id":fact.id.uuidString]) }
                            Button(t("Delete permanently","Endgültig löschen"),role:.destructive) { forget=fact.id; deleting=true }
                        }
                    }
                    consent("background",state.settings.background,t("Improve skills in the background","Skills im Hintergrund verbessern"))
                    Text(t("Only private skills you enabled individually. Recent chats may be sent to your model and count against your allowance.",
                           "Nur für einzeln aktivierte private Skills. Aktuelle Chats können an dein Modell gehen und dein Kontingent belasten.")).font(.footnote)
                }
                Section(t("Product research","Produktverbesserung")) {
                    consent("research",state.settings.research,t("Participate in plan comparisons","An Tarifvergleichen teilnehmen"))
                    Text(t("Same prices. The server records the variant and actions such as viewing or starting checkout. It compares usage, costs and purchases for 30 days. Withdraw to erase your experiment history. No chat text is sent for this.",
                           "Gleiche Preise. Der Server speichert Variante und Ereignisse wie Ansicht und Kaufbeginn. Für 30 Tage werden Nutzung, Kosten und Käufe verglichen. Ausschalten löscht deine Versuchsdaten. Dafür werden keine Chattexte gesendet.")).font(.footnote)
                }
                if model.owner { operatorTools(state) }
            }
        }
        .navigationTitle(t("Preferences","Einstellungen"))
        .onAppear {
            if let o=model.value?.settings { nickname=o.nickname;focus=o.focus;topics=o.topics }
        }
        .confirmationDialog(t("Delete permanently?","Endgültig löschen?"),isPresented:$deleting) {
            Button(t("Delete","Löschen"),role:.destructive) { if let forget { model.send(.library,"forgetFact",["id":forget.uuidString]) } }
        }
    }

    private func consent(_ key:String,_ current:Bool,_ label:String)->some View {
        Toggle(label,isOn:Binding(get:{current},set:{ value in
            model.send(.options,"consent",["key":key,"on":value,"language":AppLanguage.code])
        }))
    }
    @ViewBuilder private func operatorTools(_ state:DeskState)->some View {
        Section(t("Post news","Neuigkeit veröffentlichen")) {
            TextField(t("Topic","Thema"),text:$topic)
            TextField(t("Headline","Titel"),text:$headline)
            TextField(t("Text","Text"),text:$summary,axis:.vertical)
            Button(t("Publish in feed","Im Feed veröffentlichen")) {
                model.send(.library,"publishNews",["title":headline,"summary":summary,"topic":topic]) { headline="";summary="";topic="" }
            }.disabled(topic.isEmpty || headline.isEmpty || summary.isEmpty)
        }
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
