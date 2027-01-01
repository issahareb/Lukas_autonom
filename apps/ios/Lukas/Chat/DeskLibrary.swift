// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct DeskAction: Identifiable {
    let id: Int
    let op: String
    let title: String
    var through: Int = 0
    var label: String {
        switch op {
        case "lock": t("Lock chat", "Gespräch sperren")
        case "unlock": t("Remove lock", "Sperre aufheben")
        case "pin": t("Pin", "Anheften")
        case "unpin": t("Unpin", "Lösen")
        case "rename": t("Rename", "Umbenennen")
        case "archive": t("Archive", "Archivieren")
        case "restore": t("Restore", "Zurückholen")
        default: t("Branch here", "Ab hier verzweigen")
        }
    }
}

struct DeskCommands: View {
    let id: Int
    let title: String
    let pinned: Bool
    let archived: Bool
    let choose: (DeskAction) -> Void
    var body: some View {
        ForEach(archived ? ["restore","rename","lock"] : [pinned ? "unpin" : "pin","rename","archive","lock"], id: \.self) { op in
            let action = DeskAction(id: id, op: op, title: title)
            Button(action.label) { choose(action) }
        }
    }
}

struct DeskActionPage: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let cloud: LukasCloud
    let action: DeskAction
    @State private var value = ""
    @State private var repeatValue = ""
    @State private var busy = false
    @State private var failed = false
    var body: some View {
        NavigationStack {
            Form {
                if action.op == "rename" { TextField(t("Title","Titel"),text: $value) }
                else if action.op == "unlock" || action.op == "lock" {
                    SecureField(t("Passphrase", "Passwort"), text: $value)
                    if action.op == "lock" {
                        SecureField(t("Repeat", "Wiederholen"), text: $repeatValue)
                        Text(t("Use at least eight characters. No reset. The server hides this chat and its files until unlocked. Existing copies and learned information remain. End scheduled jobs first.",
                               "Mindestens acht Zeichen. Keine Wiederherstellung. Der Server verbirgt Gespräch und Dateien bis zum Entsperren. Frühere Kopien und Gelerntes bleiben. Beende zuerst geplante Aufgaben."))
                    } else { Text(t("Unlocking removes protection on all devices.", "Entsperren hebt den Schutz auf allen Geräten auf.")) }
                } else if action.op == "branch" {
                    Text(t("Copy the conversation text up to this point. No files, approvals or actions will be copied.", "Text bis hierher kopieren. Dateien, Freigaben und Aktionen bleiben im bisherigen Gespräch."))
                } else { Text(action.title) }
                if failed { Text(t("Check your entry and try again later.", "Bitte Eingabe prüfen und später erneut versuchen.")).foregroundStyle(.red) }
                Button(action.label) { apply() }.disabled(busy || (action.op == "lock" && (value.count < 8 || value != repeatValue)))
            }
            .navigationTitle(action.label)
            .toolbar { Button(t("Cancel","Abbrechen")) { dismiss() }.disabled(busy) }
        }
        .onAppear { if action.op == "rename" { value = action.title } }
        .interactiveDismissDisabled(busy)
    }

    private func apply() {
        busy = true
        Task {
            defer { busy = false; value = ""; repeatValue = "" }
            guard app.cloud === cloud else { return }
            do {
                let id = try await cloud.organize(action.id, action.op, value: value, through: action.through)
                guard app.cloud === cloud else { return }
                if ["lock","archive"].contains(action.op) {
                    app.conversations?.hide(id)
                    if app.chat?.conversationId == id { app.newChat() }
                    if action.op == "lock" { FileStore.shared.clear() }
                }
                if action.op == "branch" { app.open(id) }
                await app.conversations?.load()
                dismiss()
            } catch { failed = true }
        }
    }
}

struct DeskLibrary: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let cloud: LukasCloud
    let close: () -> Void
    @State private var mode: String
    @State private var query: String
    @State private var rows: [LukasCloud.DeskItem] = []
    @State private var files: [ChatFile] = []
    @State private var manage: DeskAction?
    @State private var busy = false
    @State private var failed = false
    @State private var more = false
    @State private var request = UUID()
    @State private var selectedFile: ChatFile?
    @State private var work: Task<Void,Never>?
    init(cloud: LukasCloud, initial: String, query: String, close: @escaping () -> Void) {
        self.cloud = cloud
        self.close = close
        _mode = State(initialValue: initial)
        _query = State(initialValue: query)
    }
    var body: some View {
        NavigationStack {
            List {
                Picker(t("Section","Bereich"), selection: $mode) {
                    Text(t("All chats","Alle Gespräche")).tag("titles")
                    Text(t("Messages","Nachrichten")).tag("messages")
                    Text(t("Files","Dateien")).tag("files")
                    Text(t("Archive","Archiv")).tag("archive")
                    Text(t("Locked","Gesperrt")).tag("locked")
                    Text(t("Projects","Projekte")).tag("projects")
                }
                if mode != "locked" && mode != "projects" {
                    TextField(t("Search","Suchen"), text: $query).submitLabel(.search)
                }
                if mode == "titles" || mode == "projects" {
                    NavigationLink(t("Temporary chat","Temporäres Gespräch")) { Notebook(cloud: cloud, mode: "temporary") }
                    NavigationLink(t("Study and practice","Lernen und Üben")) { Notebook(cloud: cloud, mode: "study") }
                    NavigationLink(t("New project","Neues Projekt")) { Notebook(cloud: cloud, mode: "project") }
                }
                if failed { Button(t("Try again","Erneut versuchen")) { Task { await load() } }.foregroundStyle(.red) }
                if busy { ProgressView() }
                ForEach(rows) { item in
                    if mode == "projects" {
                        NavigationLink(item.title) { Notebook(cloud: cloud, mode: "project", id: item.id) }
                    } else if mode == "locked" {
                        Button(t("Unlock chat #","Gespräch entsperren #") + String(item.id)) {
                            manage = DeskAction(id:item.id, op:"unlock", title:"")
                        }
                    } else if let conversation = item.conversation {
                        NavigationLink {
                            SearchContext(cloud: cloud, conversation: conversation, hit: item.id, title: item.title) {
                                guard app.cloud === cloud, !app.isLocked, !app.isSignedOut else { return }
                                app.open(conversation, matching: item.id)
                                dismiss()
                                close()
                            }
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(item.title).font(.headline)
                                if let excerpt = item.excerpt { Text(excerpt).font(.subheadline).foregroundStyle(.secondary) }
                            }
                        }
                    } else {
                        HStack {
                            Button {
                                guard app.cloud === cloud, !app.isLocked, !app.isSignedOut else { return }
                                app.open(item.id)
                                dismiss()
                                close()
                            } label: {
                                Text(item.title).font(.headline)
                            }.buttonStyle(.plain)
                            Spacer()
                            Menu {
                                DeskCommands(id:item.id,title:item.title,pinned:item.pinned == true,archived:item.archived == true) { manage = $0 }
                            } label: { Image(systemName: "ellipsis.circle") }
                        }
                    }
                }
                ForEach(files) { file in
                    Button { selectedFile = file } label: { Label(file.filename,systemImage:"paperclip") }
                }
                if more { Button(t("Load more","Mehr laden")) { Task { await load(next:true) } }.disabled(busy) }
                if rows.isEmpty && files.isEmpty && !busy && !failed {
                    Text(mode == "messages" && query.isEmpty ? t("Enter a phrase","Suchbegriff eingeben") : t("No entries","Keine Einträge")).foregroundStyle(.secondary)
                }
            }
            .navigationTitle(t("Library","Bibliothek"))
            .toolbar { Button(t("Close","Schließen")) { dismiss() } }
            .task(id: [mode,query]) { await load() }
            .sheet(item: $manage, onDismiss: { Task { await load() } }) { action in
                DeskActionPage(cloud:cloud, action:action).environment(app)
            }
            .confirmationDialog(t("Attach to the current chat?","An den aktuellen Chat anhängen?"),
                isPresented: Binding(get:{selectedFile != nil}, set:{if !$0 { selectedFile = nil }}),presenting:selectedFile) { file in
                Button(t("Attach copy","Kopie anhängen")) { attach(file) }
            }
        }
        .onChange(of: app.isLocked) { _, locked in if locked { work?.cancel(); dismiss() } }
        .onChange(of: app.cloud.map { ObjectIdentifier($0) }) { _,_ in work?.cancel(); dismiss() }
        .onChange(of: app.isSignedOut) { _, expired in if expired { work?.cancel(); dismiss() } }
        .onDisappear { work?.cancel() }
    }

    private func attach(_ file: ChatFile) {
        guard let chat = app.chat, app.cloud === cloud, !chat.isBusy, !chat.isUploading, chat.pending.count < 5 else { failed = true; return }
        busy = true
        work = Task {
            defer { busy = false }
            do {
                let data = try await chat.service.content(of:file)
                guard !Task.isCancelled, app.chat === chat, app.cloud === cloud, !chat.isBusy, !chat.isUploading, chat.pending.count < 5 else { return }
                let count = chat.pending.count
                await chat.attach([FileToSend(name:file.filename,mimeType:file.mimeType,data:data)])
                guard chat.pending.count > count else { failed = true; return }
                dismiss()
                close()
            } catch { failed = true }
        }
    }

    private func load(next: Bool = false) async {
        let key = UUID()
        request = key
        if !next { files = []; rows = []; more = false }
        let cursor = next ? files.last?.id ?? rows.last?.id ?? 0 : 0
        busy = true
        failed = false
        defer { if request == key { busy = false } }
        do {
            try await Task.sleep(for:.milliseconds(280))
            guard request == key, app.cloud === cloud else { return }
            if mode == "files" {
                let chunk = try await cloud.libraryFiles(query:query,before:cursor)
                guard request == key else { return }
                files += chunk
                more = chunk.count == 50
            } else {
                if mode == "messages" && query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty { return }
                let chunk: [LukasCloud.DeskItem]
                if mode == "projects" { chunk = try await cloud.books() }
                else { chunk = try await cloud.find(mode, query:query,before:cursor) }
                guard request == key else { return }
                rows += chunk
                more = mode != "projects" && chunk.count == 50
            }
        } catch { if request == key && !Task.isCancelled { failed = true } }
    }
}


private struct SearchContext: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    let cloud: LukasCloud
    let conversation: Int
    let hit: Int
    let title: String
    let openChat: () -> Void
    @State private var lines: [LukasCloud.DeskLine] = []
    @State private var failed = false
    @State private var retry = UUID()

    var body: some View {
        ScrollViewReader { reader in
            List {
                if failed {
                    Button(t("Reload context","Kontext neu laden")) { retry = UUID() }
                } else if lines.isEmpty {
                    ProgressView()
                }
                ForEach(lines) { line in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text(line.role == "user" ? t("You","Du") : "Lukas").font(.caption.bold())
                            if line.id == hit {
                                Label(t("Match","Treffer"), systemImage:"magnifyingglass").font(.caption).foregroundStyle(.tint)
                            }
                        }
                        Text(verbatim: line.content).textSelection(.enabled)
                    }
                    .id(line.id)
                    .listRowBackground(line.id == hit ? Color.accentColor.opacity(0.10) : Color.clear)
                }
            }
            .task(id: retry) {
                guard phase == .active, app.cloud === cloud, !app.isLocked, !app.isSignedOut else { return }
                failed = false
                do {
                    let result = try await cloud.context(conversation: conversation, hit: hit)
                    guard !Task.isCancelled, phase == .active, app.cloud === cloud,
                          !app.isLocked, !app.isSignedOut else { return }
                    lines = result
                    await Task.yield()
                    if !Task.isCancelled { reader.scrollTo(hit, anchor: .top) }
                } catch { if !Task.isCancelled { failed = true } }
            }
            .onChange(of: phase) { _, _ in lines.removeAll(); retry = UUID() }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                Button(t("Open chat","Chat öffnen"), action: openChat).disabled(lines.isEmpty)
            }
        }
    }
}
