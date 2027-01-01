// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import PDFKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Reopen after onboarding, without submitting a new introduction or changing the profile.
struct MemoryImportLink: View {
    @Environment(AppState.self) private var app

    var body: some View {
        if let server = app.service as? HTTPLukas {
            NavigationLink {
                MemoryImportView(server: server, cloud: app.cloud).id(ObjectIdentifier(server))
            } label: {
                Label(t("Import memories", "Erinnerungen importieren"), systemImage: "square.and.arrow.down")
            }
            .accessibilityIdentifier("import-memories")
        }
    }
}

private struct MemoryImportView: View {
    let server: HTTPLukas
    let cloud: LukasCloud?
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var source = OtherAI.all[0]
    @State private var copied = false
    @State private var picking = false
    @State private var busy = false
    @State private var sent = 0
    @State private var draft: MemoryDraft?
    @State private var problem: String?
    @State private var receipt: String?
    /// Files and texts that hold something else.
    @State private var others: [Other] = []

    var body: some View {
        Form {
            if let problem { Section { ProblemNote(text: problem) } }
            if let receipt {
                Section {
                    Label(receipt, systemImage: "checkmark.circle")
                        .accessibilityIdentifier("memory-result")
                    Button(t("Import more", "Weitere importieren")) { self.receipt = nil; copied = false }
                    Button(t("Done", "Fertig")) { dismiss() }.accessibilityIdentifier("memory-done")
                }
            } else {
                if !others.isEmpty { notMemories }
                if let draft { review(draft) } else { start }
            }
        }
        .navigationTitle(t("Import memories", "Erinnerungen importieren"))
        .navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .navigationBarBackButtonHidden(busy)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.text, .json, .pdf, UTType(filenameExtension: "md") ?? .plainText], allowsMultipleSelection: true) { result in
            guard case .success(let files) = result else {
                if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError { problem = fileError }
                return
            }
            read(files)
        }
    }

    @ViewBuilder private var start: some View {
        Section {
            Picker(t("From", "Aus"), selection: Binding(get: { source.id }, set: { id in
                if let ai = OtherAI.all.first(where: { $0.id == id }) { source = ai }
            })) {
                ForEach(OtherAI.all) { ai in Text(ai.name ?? t("Another AI", "Andere KI")).tag(ai.id) }
            }
            .onChange(of: source) { copied = false; problem = nil }
            Button {
                UIPasteboard.general.setItems([[UTType.plainText.identifier: source.prompt(german: AppLanguage.code == "de")]],
                                              options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(600)])
                copied = true
            } label: {
                Label(copied ? t("Question copied", "Frage kopiert") : t("Copy question", "Frage kopieren"), systemImage: copied ? "checkmark" : "doc.on.doc")
            }
            if let page = source.page, let name = source.name {
                Link(t("Open \(name)", "\(name) öffnen"), destination: page)
            }
        } header: {
            Text(t("Ask another AI", "Andere KI fragen"))
        } footer: {
            Text(t("Send the question in the other app and copy its reply. If you have a list already, go straight to the next step.",
                   "Schick die Frage in der anderen App ab und kopiere ihre Antwort. Hast du schon eine Liste, kannst du direkt weitermachen."))
        }

        Section {
            #if DEBUG
            if let sample = UserDefaults.standard.string(forKey: "LukasPaste") {
                Button("Preview sample") { preview(sample.replacing("|", with: "\n")) }
                    .accessibilityIdentifier("memory-sample")
            }
            #endif
            PasteButton(payloadType: String.self) { parts in
                Task { @MainActor in preview(parts.joined(separator: "\n")) }
            }
            .buttonStyle(.borderless)
            Button(t("Open files", "Dateien öffnen")) { picking = true }
            if busy { ProgressView() }
        } header: {
            Text(t("Review the reply", "Antwort prüfen"))
        } footer: {
            Text(t("Import up to 10,000 entries at a time from one or more text, Markdown, JSON or PDF files. You can repeat this as often as you like. You choose what Lukas keeps. Until then it stays on this iPhone. Lines with passwords and card numbers are left out.",
                   "Du kannst beliebig oft bis zu 10.000 Einträge auf einmal importieren. Wähle eine oder mehrere Text-, Markdown-, JSON- oder PDF-Dateien. Du wählst aus, was Lukas behält. Bis dahin bleibt es auf diesem iPhone. Zeilen mit Passwörtern oder Kartennummern fallen weg."))
        }
    }

    @ViewBuilder private func review(_ list: MemoryDraft) -> some View {
        let count = list.chosen.count
        Section {
            Button(count == list.lines.count ? t("Deselect all", "Alle abwählen") : t("Select all", "Alle auswählen")) {
                draft?.chooseAll(count != list.lines.count)
            }
            Button(t("Save selected (\(count))", "Auswahl speichern (\(count))")) { save(list) }
                .disabled(count == 0).accessibilityIdentifier("memory-save")
            if busy { ProgressView(value: Double(sent), total: Double(max(1, count))) }
            Button(t("Discard preview", "Vorschau verwerfen"), role: .cancel) { draft = nil; problem = nil }
        } header: {
            Text(source.name ?? t("Another AI", "Andere KI"))
        } footer: {
            Text(t("Only selected entries are sent to Lukas. They may be shared with the model in later chats.",
                   "Nur ausgewählte Einträge gehen an Lukas. In späteren Chats kann das Modell sie erhalten."))
            if list.skipped > 0 {
                Text(t("Left out \(list.skipped) lines: headings, duplicates and what looks like a password.",
                       "\(list.skipped) Zeilen ausgelassen: Überschriften, Doppeltes und was nach einem Passwort aussieht."))
            }
        }
        if list.isCut {
            Section { Text(t("This preview shows the first 10,000 entries. Import the rest separately.", "Diese Vorschau zeigt die ersten 10.000 Einträge. Importiere den Rest separat.")).foregroundStyle(.muted) }
        }
        Section(t("Choose what Lukas should remember", "Was soll Lukas behalten?")) {
            ForEach(list.lines.indices, id: \.self) { i in
                Toggle(isOn: Binding(get: { list.chosen.contains(i) }, set: { draft?.choose(i, $0) })) {
                    Text(verbatim: list.lines[i]).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityIdentifier("memory-line-\(i)")
            }
        }
        if list.lines.count > 4 && count > 0 {
            Section {
                Button(t("Save selected (\(count))", "Auswahl speichern (\(count))")) { save(list) }
            }
        }
    }

    /// Says what it is and what helps instead. Nothing is thrown away, and whoever knows better can still look through it.
    @ViewBuilder private var notMemories: some View {
        ForEach(others) { other in
            Section {
                Label {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(other.name).font(.headline)
                        Text(other.explanation).font(.subheadline).foregroundStyle(.muted)
                    }
                } icon: { Image(systemName: other.symbol) }
                .accessibilityIdentifier("not-memories")
                if let file = other.file {
                    Button(t("Give it to Lukas in the chat", "Lukas im Chat geben")) { app.give(file, saying: other.question); dismiss() }
                        .accessibilityIdentifier("other-to-chat")
                }
                Button(t("Look through it for memories anyway", "Trotzdem nach Erinnerungen durchsehen")) {
                    others.removeAll { $0.id == other.id }
                    examine { [Piece(name: other.name, text: other.text, kind: .memories, file: nil)] }
                }
                Button(t("Remove", "Entfernen"), role: .cancel) { others.removeAll { $0.id == other.id } }
            }
        }
    }

    private var fileError: String {
        t("This file cannot be read. Text, Markdown, JSON and PDF up to 20 MB work.", "Diese Datei lässt sich nicht lesen. Es gehen Text, Markdown, JSON und PDF bis 20 MB.")
    }

    /// Several files at once: whoever kept notes for every project has one for each.
    private func read(_ files: [URL]) {
        guard !files.isEmpty else { return }
        examine {
            var pieces = [Piece](), size = 0
            for url in files {
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                size += (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
                guard size <= MemoryDraft.byteLimit else { throw MemoryDraft.Problem.tooLarge }
                guard let data = try? Data(contentsOf: url) else { throw Unreadable() }
                let isPDF = data.starts(with: Data("%PDF".utf8)), name = url.lastPathComponent
                guard let text = isPDF ? PDFDocument(data: data)?.string : MemoryDraft.text(in: data) else { throw Unreadable() }
                let type = isPDF ? "application/pdf" : url.pathExtension.lowercased() == "json" ? "application/json" : "text/plain"
                pieces.append(Piece(name: name, text: text, kind: isPDF ? TextKind(text, name: name) : TextKind(data: data, name: name),
                                    file: data.count <= 15_000_000 ? FileToSend(name: name, mimeType: type, data: data) : nil))
            }
            return pieces
        }
    }

    private func preview(_ text: String) {
        examine {
            let name = t("Pasted text", "Eingefügter Text")
            return [Piece(name: name, text: text, kind: OtherAI.isPrompt(String(text.prefix(20_000))) ? .memories : TextKind(text),
                          file: FileToSend(name: "text.txt", mimeType: "text/plain", data: Data(text.utf8)))]
        }
    }

    /// A big list takes a moment. The page stays awake meanwhile.
    private func examine(_ read: @escaping @Sendable () throws -> [Piece]) {
        guard !busy else { return }
        (busy, problem) = (true, nil)
        Task {
            defer { busy = false }
            do {
                let (found, rest) = try await Task.detached(priority: .userInitiated) {
                    let pieces = try read(), good = pieces.filter { $0.kind == .memories }
                    return (good.isEmpty ? nil : try MemoryDraft(good.map(\.text).joined(separator: "\n")), pieces.filter { $0.kind != .memories }.map(Other.init))
                }.value
                if let found { draft = found }
                others += rest
            } catch MemoryDraft.Problem.question {
                problem = t("That is the question. Paste the reply instead.", "Das ist die Frage. Füge die Antwort der anderen KI ein.")
            } catch MemoryDraft.Problem.tooLarge {
                problem = t("That is more than 20 MB. Take it in two steps.", "Das sind mehr als 20 MB. Nimm es in zwei Schritten.")
            } catch is Unreadable {
                problem = fileError
            } catch {
                problem = t("No usable entries. Try one short fact per line.", "Keine passenden Angaben gefunden. Versuche es mit einer kurzen Angabe pro Zeile.")
            }
        }
    }

    private func save(_ list: MemoryDraft) {
        guard !busy, !list.chosen.isEmpty, (app.service as? HTTPLukas) === server, app.cloud === cloud else { return }
        (busy, problem, sent) = (true, nil, 0)
        Task {
            defer { busy = false }
            do {
                let saved: Int
                if let cloud { saved = try await cloud.importMemories(list) { sent = $0 } }
                else { saved = try await server.importMemories(list, from: source) { sent = $0 } }
                let known = list.chosen.count - saved
                receipt = t("New entries saved by Lukas: \(saved) of \(list.chosen.count).", "Neu bei Lukas gespeichert: \(saved) von \(list.chosen.count).")
                    + (known > 0 ? t(" The remaining entries were duplicates or skipped.", " Die übrigen Einträge waren doppelt oder wurden übersprungen.") : "")
                draft = nil
            } catch {
                problem = t("Not everything arrived. Save again: nothing is kept twice.", "Es ist nicht alles angekommen. Speichere einfach noch einmal, doppelt behält Lukas nichts.")
            }
        }
    }
}

private struct Unreadable: Error {}

private struct Piece: Sendable { let name: String, text: String, kind: TextKind, file: FileToSend? }

private struct Other: Identifiable, Sendable {
    let id = UUID()
    let name: String, text: String, kind: TextKind, file: FileToSend?
    init(_ piece: Piece) { (name, text, kind, file) = (piece.name, piece.text, piece.kind, piece.kind == .chats ? nil : piece.file) }

    var symbol: String {
        switch kind {
        case .instructions: "list.bullet.clipboard"
        case .chats: "bubble.left.and.bubble.right"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .memories, .document: "doc.text"
        }
    }
    var explanation: String {
        switch kind {
        case .instructions: t("These are instructions for an AI, not memories of you. In the chat Lukas can explain them, or work by them from now on.",
                              "Das ist eine Anweisung für eine KI, keine Erinnerung an dich. Im Chat kann Lukas sie dir erklären oder ab jetzt danach arbeiten.")
        case .chats: t("These are whole conversations, not a list of memories. Copy the question below, send it in the other app and bring its reply.",
                       "Das sind ganze Gespräche, keine Liste mit Erinnerungen. Kopiere unten die Frage, schick sie in der anderen App ab und nimm die Antwort.")
        case .code: t("This is code or data, not memories of you. In the chat Lukas can read it.", "Das ist Programmcode oder eine Datendatei, keine Erinnerung an dich. Im Chat kann Lukas sie lesen.")
        case .memories, .document: t("This is a document, not memories of you. In the chat Lukas can read and summarise it.", "Das ist ein Dokument, keine Erinnerung an dich. Im Chat kann Lukas es lesen und zusammenfassen.")
        }
    }
    var question: String {
        kind == .instructions
            ? t("Here are instructions I use for an AI. Tell me briefly what they say, and ask me whether you should work by them.",
                "Hier ist eine Anweisung, die ich für eine KI benutze. Sag mir kurz, was darin steht, und frag mich, ob du danach arbeiten sollst.")
            : t("Read this file and tell me briefly what is in it.", "Lies diese Datei und sag mir kurz, was darin steht.")
    }
}
