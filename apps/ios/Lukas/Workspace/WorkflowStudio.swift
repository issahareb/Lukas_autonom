// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

private func stepTitle(_ kind:String) -> String {
    switch kind {
    case "branch": t("If input contains", "Wenn die Eingabe enthält")
    case "skill": "Skill"
    case "calendar": t("Calendar","Kalender")
    case "mail": "E-Mail"
    case "web": t("Web search","Websuche")
    case "table": t("Spreadsheet","Tabelle")
    case "video": "Video"
    case "code": "Code"
    case "translate": t("Translate","Übersetzen")
    case "files": t("Files","Dateien")
    case "report": t("Report","Bericht")
    case "reminder": t("Reminder","Erinnerung")
    default: t("Instruction","Anweisung")
    }
}

struct FlowLibrary: View {
    let model: DeskModel
    @State private var filter = ""
    var body: some View {
        List {
            Section(t("My workflows","Meine Abläufe")) {
                NavigationLink { FlowPage(model:model,source:nil) } label: { Label(t("Build a workflow","Ablauf erstellen"),systemImage:"plus.circle") }
                ForEach((model.value?.flows ?? []).filter(\.mine)) { flow in
                    NavigationLink(flow.title) { FlowPage(model:model,source:flow) }
                }
            }
            Section(t("Integration catalogue","Integrationskatalog")) {
                Text(t("Combine tasks as a chat draft. Available services depend on the connected server. Every action still needs its usual approval.",
                       "Kombiniere Aufgaben als Chatentwurf. Welche Dienste verfügbar sind, hängt vom verbundenen Server ab. Alle bisherigen Freigaben bleiben nötig.")).font(.footnote)
                ForEach(Array(DeskLogic.kinds.dropFirst(3)),id:\.self) { kind in
                    NavigationLink(stepTitle(kind)) { FlowPage(model:model,source:nil,first:kind) }
                }
            }
            Section(t("Developer portal","Entwicklerportal")) {
                NavigationLink(t("Import JSON","JSON importieren")) { FlowPage(model:model,source:nil,importing:true) }
                Text(t("Share a workflow from its preview. Submit integrations without secrets or credentials.",
                       "Teile einen Ablauf über seine Vorschau. Reiche Integrationen ohne Geheimnisse und Zugangsdaten ein.")).font(.footnote)
                ForEach((model.value?.flows ?? []).filter { !$0.mine && ($0.published=="listed" || model.owner) &&
                    (filter.isEmpty || $0.title.localizedCaseInsensitiveContains(filter)) }) { flow in
                    NavigationLink { FlowPage(model:model,source:flow) } label: {
                        VStack(alignment:.leading) {
                            Text(flow.title)
                            if let author=flow.author,!author.isEmpty { Text(author).font(.caption) }
                            if flow.published=="pending" || flow.reports>0 { Text(t("Review","Prüfen")).font(.caption) }
                        }
                    }
                }
            }
        }.navigationTitle(t("Workflows","Abläufe")).searchable(text:$filter)
    }
}

struct FlowPage: View {
    let model: DeskModel
    let source: DeskState.Flow?
    @Environment(\.dismiss) private var dismiss
    @State private var graph: [DeskState.Node]
    @State private var title: String
    @State private var input = ""
    @State private var raw = ""
    @State private var importing: Bool
    @State private var publish = false
    @State private var deletion = false

    init(model: DeskModel,source: DeskState.Flow?,first:String="draft",importing:Bool=false) {
        self.model=model; self.source=source
        _graph = State(initialValue: source?.graph ?? [.init(kind:first)])
        _title = State(initialValue: source?.title ?? "")
        _importing = State(initialValue: importing)
    }
    private var valid: Bool { DeskLogic.preview(graph,input:input) != nil }
    private var original: Bool { source?.graph == graph && source?.title == title }
    private var draft: String {
        guard let route = DeskLogic.preview(graph,input:input), !route.isEmpty else { return "" }
        let requested = route.first(where: { $0.kind=="skill" })?.text
        // Explicit selection is by local title. Never grant a downloaded step auto-use.
        let local = model.skills.first { !$0.imported && $0.title==requested }
        let prefix: [String] = source?.mine==true && original ? (local.map { ["/skill "+$0.title] } ?? []) : []
        return (prefix + [input] + route.enumerated().map { index,node in
            "\(index+1). \(stepTitle(node.kind)) · " + node.text.replacingOccurrences(of:"{{input}}",with:input)
        }).joined(separator:"\n")
    }
    private var json: String {
        guard let data=try? JSONEncoder().encode(graph) else { return "" }
        return String(decoding:data,as:UTF8.self)
    }

    var body: some View {
        Form {
            if importing {
                Section("JSON") {
                    TextEditor(text:$raw).frame(minHeight:120)
                    Button(t("Load as draft","Als Entwurf laden")) {
                        guard raw.utf8.count<=64000, let parsed=try? JSONDecoder().decode([DeskState.Node].self,from:Data(raw.utf8)),
                              DeskLogic.preview(parsed,input:"") != nil else {
                            model.issue=t("Invalid graph or backward jump.","Ungültiger Ablauf oder Rücksprung."); return
                        }
                        graph=parsed; importing=false
                    }
                }
            }
            Section { TextField(t("Name","Name"),text:$title) }
            ForEach(graph.indices,id:\.self) { i in
                Section {
                    node(i)
                } header: {
                    Label("\(i+1) · "+stepTitle(graph[i].kind),systemImage:graph[i].kind=="branch" ? "arrow.triangle.branch" : "arrow.down.circle")
                }
            }
            Section {
                Button(t("Add step","Schritt hinzufügen")) { graph.append(.init(jump:graph.count+2)) }.disabled(graph.count>=30)
                Text(t("Insert {{input}} for the value below. Check branch numbers after reordering.", "Mit {{input}} setzt du den Wert unten ein. Prüfe nach dem Verschieben die Sprungziele.")).font(.footnote)
                TextField(t("Example input","Beispieleingabe"),text:$input,axis:.vertical)
                Text(draft).textSelection(.enabled)
                Button(t("Prepare in chat","Im Chat vorbereiten")) { model.prepare(draft) }
                    .disabled(draft.isEmpty || draft.utf16.count>30000)
                Button(source?.mine==true ? t("Save privately","Privat speichern") : t("Save a private copy","Private Kopie speichern")) { save() }
                    .disabled(!valid || title.isEmpty || title.utf16.count>80)
                ShareLink(item:json) { Label(t("Export steps as JSON","Schritte als JSON exportieren"),systemImage:"square.and.arrow.up") }
            }
            if let source { controls(source) }
        }.navigationTitle(t("Workflow","Ablauf"))
    }
    @ViewBuilder private func node(_ i:Int) -> some View {
        if i < graph.count {
            Picker(t("Step","Schritt"),selection:$graph[i].kind) {
                ForEach(DeskLogic.kinds,id:\.self) { Text(stepTitle($0)).tag($0) }
            }
            if graph[i].kind=="skill" {
                Menu(t("Choose a skill","Skill wählen")) {
                    ForEach(model.skills) { item in Button(item.title) { graph[i].text=item.title } }
                }
            }
            TextField(t("Instruction or term","Anweisung oder Begriff"),text:$graph[i].text,axis:.vertical)
            if graph[i].kind=="branch" {
                Stepper(t("Otherwise go to step \(graph[i].jump)","Sonst weiter bei Schritt \(graph[i].jump)"),
                        value:$graph[i].jump,in:(i+2)...(graph.count+1))
                Text(t("Match → next step. A target past the last step ends the workflow.",
                       "Treffer → nächster Schritt. Ein Ziel hinter dem letzten Schritt beendet den Ablauf.")).font(.caption)
            }
            HStack {
                Button(t("Up","Hoch")) { graph.swapAt(i,i-1); normalize() }.disabled(i==0)
                Spacer()
                Button(t("Remove","Entfernen"),role:.destructive) { graph.remove(at:i);normalize() }.disabled(graph.count==1)
            }.buttonStyle(.borderless)
        }
    }
    private func normalize() {
        for i in graph.indices { graph[i].jump=min(graph.count+1,max(i+2,graph[i].jump)) }
    }
    private func save() {
        guard let payload=try? JSONSerialization.jsonObject(with:Data(json.utf8)) else { return }
        var body:[String:Any]=["title":title,"graph":payload]
        if let source,source.mine { body["id"]=source.id.uuidString; body["version"]=source.version }
        model.send(.library,"flow",body) { dismiss() }
    }
    @ViewBuilder private func controls(_ f: DeskState.Flow) -> some View {
        Section {
            if f.mine {
                if f.published=="private" {
                    Button(t("Submit for review","Zur Prüfung einreichen")) { publish=true }.disabled(!original)
                        .confirmationDialog(t("Publish these steps after review? Remove all personal information first.",
                                              "Schritte nach Freigabe veröffentlichen? Entferne zuerst alle persönlichen Angaben."),isPresented:$publish,titleVisibility:.visible) {
                            Button(t("Submit","Einreichen")) { decide("submitFlow",f) }
                        }
                } else { Button(t("Withdraw","Zurückziehen")) { decide("withdrawFlow",f) } }
                Button(t("Delete","Löschen"),role:.destructive) { deletion=true }
                    .confirmationDialog(t("Delete this workflow?","Ablauf löschen?"),isPresented:$deletion) {
                        Button(t("Delete","Löschen"),role:.destructive) { decide("eraseFlow",f) }
                    }
            } else {
                if model.owner {
                    Button(t("Approve","Freigeben")) { decide("allowFlow",f) }.disabled(!original)
                    Button(t("Remove listing","Eintrag entfernen")) { decide("rejectFlow",f) }
                }
                if f.published=="listed" {
                    Button(t("Report","Melden")) { decide("flagFlow",f) }
                    Button(t("Block creator","Anbieter blockieren"),role:.destructive) { decide("blockFlow",f) }
                }
            }
        }
    }
    private func decide(_ action:String,_ f:DeskState.Flow) {
        model.send(.library,action,["id":f.id.uuidString,"version":f.version]) { dismiss() }
    }
}
