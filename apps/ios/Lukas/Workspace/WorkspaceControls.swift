// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit

struct DeskMemoryOptions: View {
    let model: DeskModel
    @State private var removal: UUID?

    var body: some View {
        Form {
            if model.current, let state = model.value {
                Section(t("Memory","Gedächtnis")) {
                    consent("upkeep",state.settings.upkeep,t("Archive exact duplicates","Exakte Duplikate archivieren"))
                    Text(t("Keeps the newest identical fact. Recover duplicates here for 30 days. Restoring pauses automatic cleanup.",
                           "Die neueste identische Erinnerung bleibt. Du kannst Duplikate 30 Tage zurückholen. Wiederherstellen pausiert das Aufräumen.")).font(.footnote)
                    ForEach(state.archive) { fact in
                        DisclosureGroup {
                            Button(t("Restore","Wiederherstellen")) {
                                model.send(.library,"restoreFact",["id":fact.id.uuidString])
                            }
                            Button(t("Delete permanently","Endgültig löschen"),role:.destructive) { removal=fact.id }
                        } label: { Text(fact.text).privacySensitive() }
                    }
                }
                Section(t("Skills","Skills")) {
                    consent("background",state.settings.background,t("Improve skills in the background","Skills im Hintergrund verbessern"))
                    Text(t("Only private skills you enabled individually. Recent chats may be sent to your model and count against your allowance.",
                           "Nur für einzeln aktivierte private Skills. Aktuelle Chats können an dein Modell gehen und dein Kontingent belasten.")).font(.footnote)
                }
            }
        }
        .navigationTitle(t("Memory & skills","Gedächtnis & Skills"))
        .disabled(model.busy || !model.current)
        .onChange(of:model.current) { _,current in if !current { removal=nil } }
        .confirmationDialog(t("Delete permanently?","Endgültig löschen?"),
            isPresented:Binding(get:{ removal != nil },set:{ if !$0 { removal=nil } }),presenting:removal) { id in
            Button(t("Delete","Löschen"),role:.destructive) {
                guard model.current,model.value?.archive.contains(where:{ $0.id == id }) == true else { return }
                model.send(.library,"forgetFact",["id":id.uuidString])
            }
            Button(t("Cancel","Abbrechen"),role:.cancel) {}
        }
    }

    private func consent(_ key:String,_ current:Bool,_ label:String)->some View {
        Toggle(label,isOn:Binding(get:{current},set:{ value in
            model.send(.options,"consent",["key":key,"on":value,"language":AppLanguage.code])
        }))
    }
}

struct DeskNewsEditor: View {
    let model: DeskModel
    @Environment(\.dismiss) private var dismiss
    @State private var headline = ""
    @State private var summary = ""
    @State private var topic = ""
    @State private var confirm = false

    private func valid(_ value:String, _ max:Int) -> Bool {
        !value.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty && value.utf16.count <= max && !value.contains("\0")
    }
    private var ready: Bool {
        model.current && model.owner && !model.busy && valid(topic,60) && valid(headline,100) && valid(summary,900)
    }
    var body: some View {
        Form {
            if model.current && model.owner {
                Section(t("Post news","Neuigkeit veröffentlichen")) {
                    TextField(t("Topic","Thema"),text:$topic)
                    TextField(t("Headline","Titel"),text:$headline)
                    TextField(t("Text","Text"),text:$summary,axis:.vertical)
                    Button(t("Publish in feed","Im Feed veröffentlichen")) { confirm=true }.disabled(!ready)
                }
            }
        }
        .navigationTitle(t("News","Neuigkeiten"))
        .disabled(model.busy)
        .confirmationDialog(t("Publish this post for all users?","Beitrag für alle Nutzer veröffentlichen?"),isPresented:$confirm) {
            Button(t("Publish","Veröffentlichen")) {
                guard ready else { return }
                model.send(.library,"publishNews",["title":headline,"summary":summary,"topic":topic]) { dismiss() }
            }
            Button(t("Cancel","Abbrechen"),role:.cancel) {}
        } message: { Text(headline) }
    }
}
