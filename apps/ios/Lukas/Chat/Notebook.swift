// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import PDFKit
import UniformTypeIdentifiers

/// These requests use the account's normal budget, but never the normal conversation or skill endpoints.
struct Notebook: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let cloud: LukasCloud
    let mode: String
    var id = 0
    @State private var book = LukasCloud.ProjectBook()
    @State private var lines: [String] = []
    @State private var draft = ""
    @State private var error = false
    @State private var dirty = false
    @State private var loaded = false
    @State private var confirmDelete = false
    @State private var pick = false
    @State private var work: Task<Void,Never>?
    @State private var card = 0
    @State private var showBack = false
    private var project: Bool { mode == "project" }
    private var study: Bool { mode == "study" }
    private var title: String {
        if project { return book.title.isEmpty ? t("Project","Projekt") : book.title }
        return study ? t("Study","Lernen") : t("Temporary chat","Temporäres Gespräch")
    }
    var body: some View {
        List {
            if project && loaded { projectForm }
            else if !project {
                Text(t("This conversation stays out of history and memory. Each question goes to your configured model and uses your allowance. No tools. Closing discards this session.",
                       "Dieses Gespräch bleibt außerhalb von Verlauf und Gedächtnis. Jede Frage geht an das eingerichtete Modell und verbraucht Kontingent. Keine Werkzeuge. Beim Schließen wird die Sitzung verworfen.")).font(.footnote)
            }
            if study && lines.count >= 2 {
                Section(t("Study cards","Lernkarten")) {
                    Text(lines[card * 2 + (showBack ? 1 : 0)])
                    Button(t("Flip card","Umdrehen")) { showBack.toggle() }
                    Button(t("Next card","Nächste Karte")) { card = (card + 1) % (lines.count / 2); showBack = false }
                }
            }
            if error {
                Text(t("Check access, limits and project version. Reload before retrying a change.", "Zugriff, Limits und Projektversion prüfen. Vor einer erneuten Änderung neu laden.")).foregroundStyle(.red)
                if project && (id > 0 || book.id > 0) {
                    Button(t("Discard edits and reload","Änderungen verwerfen und neu laden")) { fetch() }
                }
            }
            let history = project ? book.history : lines
            ForEach(history.indices, id:\.self) { i in
                VStack(alignment:.leading, spacing:5) {
                    Text(i.isMultiple(of:2) ? t("You","Du") : "Lukas").font(.caption.bold()).foregroundStyle(.secondary)
                    MarkdownView(text:history[i]).textSelection(.enabled)
                }
            }
            if work != nil { ProgressView() }
        }
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge:.bottom) {
            HStack {
                TextField(t("Question","Frage"),text:$draft,axis:.vertical).lineLimit(1...4)
                Button { ask() } label: { Image(systemName:"arrow.up.circle.fill").font(.title) }
                    .accessibilityLabel(t("Send","Senden"))
                    .disabled(draft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || draft.utf16.count > 4000)
            }.padding().background(.regularMaterial)
              .disabled(work != nil || project && (!loaded || dirty || book.id == 0))
        }
        .onAppear { if !loaded && work == nil { fetch() } }
        .onDisappear { work?.cancel(); work = nil; draft = ""; lines = []; card = 0; showBack = false }
        .onChange(of: app.isLocked) { _, locked in if locked { work?.cancel(); dismiss() } }
        .onChange(of: app.cloud.map { ObjectIdentifier($0) }) { _,_ in work?.cancel(); dismiss() }
        .fileImporter(isPresented:$pick, allowedContentTypes:[.plainText,.pdf]) { result in
            guard case .success(let url) = result else { return }
            perform {
                let source = try await Task.detached { try Self.read(url) }.value
                try Task.checkCancellation()
                let next = book.sources + "\n" + url.lastPathComponent + "\n" + source
                guard next.utf16.count <= 24000 else { throw CocoaError(.fileReadTooLarge) }
                book.sources = next
                dirty = true
            }
        }
        .confirmationDialog(t("Delete this project and its history?","Projekt und Verlauf löschen?"),isPresented:$confirmDelete) {
            Button(t("Delete","Löschen"),role:.destructive) { perform { try await cloud.deleteBook(book); dismiss() } }
        }
    }

    private func field(_ key: WritableKeyPath<LukasCloud.ProjectBook,String>) -> Binding<String> {
        Binding(get:{book[keyPath:key]},set:{book[keyPath:key] = $0; dirty = true})
    }
    private var projectForm: some View {
        Section {
            TextField(t("Title","Titel"),text:field(\.title))
            TextField(t("Instructions","Anweisungen"),text:field(\.instructions),axis:.vertical)
            TextField(t("Project knowledge","Projektwissen"),text:field(\.sources),axis:.vertical).lineLimit(2...8)
            Button(t("Add PDF text or text file","PDF-Text oder Textdatei hinzufügen")) { pick = true }
            Button(t("Save project","Projekt speichern")) {
                perform { book = try await cloud.saveBook(book); dirty = false }
            }.disabled(book.title.isEmpty || book.title.utf16.count > 120 || book.instructions.utf16.count > 2400 || book.sources.utf16.count > 24000)
            if book.id > 0 { Button(t("Delete project","Projekt löschen"),role:.destructive) { confirmDelete = true } }
        } header: {
            Text(t("Project-only memory","Eigenes Projektgedächtnis"))
        } footer: {
            Text(t("Only this project’s sources, instructions and recent turns inform replies. The last 30 exchanges are saved. Review imported text before saving. Up to 24,000 source characters.",
                   "Nur Quellen, Anweisungen und jüngste Beiträge dieses Projekts fließen ein. Die letzten 30 Frage-Antwort-Paare werden gespeichert. Importierten Text vor dem Speichern prüfen. Bis zu 24.000 Zeichen für Quellen."))
        }.disabled(work != nil)
    }

    private func fetch() {
        guard project && (book.id > 0 || id > 0) else { loaded = true; return }
        perform { book = try await cloud.book(book.id > 0 ? book.id : id); dirty = false; loaded = true }
    }
    private func ask() {
        guard app.cloud === cloud, app.account?.aiAllowed != false, app.newProviders.isEmpty, !app.isLocked else { error = true; return }
        let question = draft
        perform {
            let response = try await cloud.deskQuestion(mode:mode,text:question,book:book,history:lines)
            try Task.checkCancellation()
            guard app.cloud === cloud else { return }
            if let updated = response.book { book = updated }
            else { lines.append(contentsOf:[question,response.answer]); if lines.count > 60 { lines.removeFirst(2); card = 0 } }
            draft = ""
        }
    }

    private func perform(_ job: @escaping @MainActor () async throws -> Void) {
        guard work == nil, app.cloud === cloud else { return }
        error = false
        work = Task { @MainActor in
            defer { work = nil }
            do { try await job() } catch { if !Task.isCancelled { self.error = true } }
        }
    }

    nonisolated private static func read(_ url: URL) throws -> String {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        guard let size = try url.resourceValues(forKeys:[.fileSizeKey]).fileSize, size <= 10_000_000 else { throw CocoaError(.fileReadTooLarge) }
        let data = try Data(contentsOf:url)
        let text = url.pathExtension.lowercased() == "pdf" ? PDFDocument(data:data)?.string : String(data:data,encoding:.utf8)
        guard let text, !text.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        return text
    }
}