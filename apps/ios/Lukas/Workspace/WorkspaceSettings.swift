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
                }
                if model.owner { operatorTools() }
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
    @ViewBuilder private func operatorTools()->some View {
        Section(t("Post news","Neuigkeit veröffentlichen")) {
            TextField(t("Topic","Thema"),text:$topic)
            TextField(t("Headline","Titel"),text:$headline)
            TextField(t("Text","Text"),text:$summary,axis:.vertical)
            Button(t("Publish in feed","Im Feed veröffentlichen")) {
                model.send(.library,"publishNews",["title":headline,"summary":summary,"topic":topic]) { headline="";summary="";topic="" }
            }.disabled(topic.isEmpty || headline.isEmpty || summary.isEmpty)
        }
    }
}
