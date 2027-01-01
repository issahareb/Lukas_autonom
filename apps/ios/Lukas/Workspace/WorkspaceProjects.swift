// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct DeskProjects: View {
    let model: DeskModel
    @State private var title = ""
    @State private var target = 3
    @State private var code = ""
    var body: some View {
        Form {
            Section(t("Projects","Projekte")) {
                ForEach(model.value?.projects ?? []) { p in
                    NavigationLink(p.title) { ProjectPage(model:model,id:p.id) }
                }
            }
            Section(t("Shared goal","Gemeinsames Ziel")) {
                TextField(t("Project name","Projektname"),text:$title)
                Stepper(t("\(target) completed tasks","\(target) erledigte Aufgaben"),value:$target,in:1...200)
                Button(t("Create","Anlegen")) {
                    model.send(.project,"create",["title":title,"target":target]) { title = "" }
                }.disabled(title.isEmpty || title.utf16.count > 100)
            }
            Section(t("Join by invitation","Mit Einladung beitreten")) {
                TextField(t("One-time code","Einmalcode"),text:$code).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button(t("Join","Beitreten")) { model.send(.project,"join",["code":code]) { code = "" } }
                    .disabled(UUID(uuidString:code)==nil)
                Text(t("Project members share tasks and notes only. Your chats and memory stay private.",
                       "Mitglieder teilen Aufgaben und Notizen. Chats und Gedächtnis bleiben privat.")).font(.footnote)
            }
        }.navigationTitle(t("Projects","Projekte"))
    }
}
struct ProjectPage: View {
    let model: DeskModel
    let id: UUID
    @Environment(\.dismiss) private var dismiss
    @State private var task = ""
    @State private var edit = ""
    @State private var base: Int?
    @State private var remove = false
    private var current: DeskState.Project? { model.value?.projects.first { $0.id == id } }
    var body: some View {
        Form {
            if let p = current {
                let count = p.tasks.filter(\.done).count
                Section {
                    ProgressView(value:min(1,Double(count)/Double(p.target))) {
                        Label("\(count) / \(p.target)",systemImage:count>=p.target ? "trophy.fill" : "flag")
                    }
                    ForEach(p.tasks) { item in
                        Button { change("toggle",p,["task":item.id.uuidString]) } label: {
                            Label(item.text,systemImage:item.done ? "checkmark.circle.fill":"circle")
                        }
                    }
                    TextField(t("Add a task","Aufgabe ergänzen"),text:$task)
                    Button(t("Add","Hinzufügen")) { change("task",p,["text":task]) { task = "" } }.disabled(task.isEmpty)
                }
                Section(t("Shared notes","Gemeinsame Notizen")) {
                    if let base {
                        TextEditor(text:$edit).frame(minHeight:120)
                        if base != p.version {
                            Text(t("A newer version exists. Your draft is still here.", "Es gibt eine neue Version. Dein Entwurf ist noch hier."))
                            Text(p.notes).textSelection(.enabled)
                            Button(t("Use latest as base","Aktuelle Fassung als Grundlage wählen")) { self.base = p.version }
                        }
                        Button(t("Save","Speichern")) { change("notes",p,["text":edit]) { self.base = nil } }
                            .disabled(base != p.version || edit.utf16.count > 12000)
                        Button(t("Discard draft","Entwurf verwerfen")) { self.base = nil }
                    } else {
                        Text(p.notes).textSelection(.enabled)
                        Button(t("Edit","Bearbeiten")) { edit = p.notes; base = p.version }
                    }
                }
                if p.owner {
                    Section(t("Members","Mitglieder")) {
                        ForEach(p.members,id:\.self) { key in
                            Button(t("Remove member \(key.uuidString.prefix(6))","Mitglied \(key.uuidString.prefix(6)) entfernen"),role:.destructive) {
                                change("remove",p,["member":key.uuidString])
                            }
                        }
                        if let token = p.invite {
                            ShareLink(item:token.uuidString) { Label(t("Share single-use code · 24 h","Einmalcode teilen · 24 Std."),systemImage:"person.badge.plus") }
                            Button(t("Revoke code","Code widerrufen")) { change("revoke",p) }
                        } else { Button(t("Invite someone","Jemanden einladen")) { change("invite",p) } }
                    }
                }
                Button(p.owner ? t("Delete project","Projekt löschen") : t("Leave","Verlassen"),role:.destructive) { remove = true }
                    .confirmationDialog(t("Confirm this change?","Änderung bestätigen?"),isPresented:$remove) {
                        Button(t("Confirm","Bestätigen"),role:.destructive) { change(p.owner ? "destroy" : "leave",p) { dismiss() } }
                    }
            }
        }
        .navigationTitle(current?.title ?? "").refreshable { await model.reload() }
    }
    private func change(_ action:String,_ p:DeskState.Project,_ data:[String:Any]=[:],then:@escaping @MainActor ()->Void = {}) {
        model.send(.project,action,data.merging(["version":p.version,"id":p.id.uuidString]) { _,new in new },then:then)
    }
}

struct ResultLinks: View {
    let model: DeskModel
    @State private var title = ""
    @State private var text = ""
    @State private var confirm = false
    var body: some View {
        Form {
            Section(t("Select content","Inhalt wählen")) {
                Button(t("Last answer","Letzte Antwort")) { prepare(false) }
                Button(t("Full conversation","Ganzes Gespräch")) { prepare(true) }
                Text(t("Only saved message text. No attachments or tool logs. Remove private details before sharing.",
                       "Nur gespeicherter Nachrichtentext. Keine Anhänge oder Werkzeugprotokolle. Entferne private Details vor dem Teilen.")).font(.footnote)
                TextField(t("Title","Titel"),text:$title)
                TextEditor(text:$text).frame(minHeight:200)
                Text("\(text.utf16.count) / 120000").font(.caption)
                Button(t("Create link","Link erstellen")) { confirm = true }
                    .disabled(text.isEmpty || text.utf16.count>120000 || title.isEmpty || title.utf16.count>90)
                    .confirmationDialog(t("Anyone with the link can read and copy this snapshot for 30 days.",
                                           "Jeder mit dem Link kann diese Fassung 30 Tage lesen und kopieren."),isPresented:$confirm,titleVisibility:.visible) {
                        Button(t("Share this version","Diese Fassung freigeben")) {
                            model.send(.library,"share",["confirmed":true,"text":text,"title":title]) { text=""; title="" }
                        }
                    }
            }
            ForEach(model.value?.links ?? []) { link in
                Section(link.title) {
                    let url = model.cloud.address.url.appendingPathComponent("result").appendingPathComponent(link.id.uuidString.lowercased())
                    ShareLink(item:url)
                    Text(link.expires,style:.date)
                    Button(t("Revoke access","Zugriff widerrufen"),role:.destructive) { model.send(.library,"unshare",["id":link.id.uuidString]) }
                }
            }
        }.navigationTitle(t("Share results","Ergebnisse teilen"))
    }
    private func prepare(_ all:Bool) {
        guard model.current, let chat = model.app.chat, !chat.isBusy, !chat.isLoading else { return }
        title = chat.title.isEmpty ? "L.U.K.A.S." : chat.title
        text = DeskLogic.share(chat.messages,all:all,german:AppLanguage.code=="de")
    }
}
