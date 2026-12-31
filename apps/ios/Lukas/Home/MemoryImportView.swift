// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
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
    @State private var draft: MemoryDraft?
    @State private var problem: String?
    @State private var receipt: String?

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
            } else if let draft {
                review(draft)
            } else {
                start
            }
        }
        .navigationTitle(t("Import memories", "Erinnerungen importieren"))
        .navigationBarTitleDisplayMode(.inline)
        .disabled(busy)
        .navigationBarBackButtonHidden(busy)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.plainText, UTType(filenameExtension: "md") ?? .plainText]) { result in
            guard case .success(let url) = result else {
                if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError { problem = fileError }
                return
            }
            read(url)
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
            Button(t("Open a text file", "Textdatei öffnen")) { picking = true }
        } header: {
            Text(t("Review the reply", "Antwort prüfen"))
        } footer: {
            Text(t("One fact per line, up to 300 lines. Use plain text or Markdown up to 120 KB. Preview stays on this iPhone. Leave out passwords, private numbers and instructions.",
                   "Eine Angabe pro Zeile, bis zu 300 Zeilen. Text oder Markdown bis 120 KB. Die Vorschau bleibt auf diesem iPhone. Lass Passwörter, vertrauliche Nummern und Anweisungen weg."))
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
            if busy { ProgressView() }
            Button(t("Discard preview", "Vorschau verwerfen"), role: .cancel) { draft = nil; problem = nil }
        } header: {
            Text(source.name ?? t("Another AI", "Andere KI"))
        } footer: {
            Text(t("Only selected entries are sent to Lukas. They may be shared with the model in later chats.",
                   "Nur ausgewählte Einträge gehen an Lukas. In späteren Chats kann das Modell sie erhalten."))
            if list.skipped > 0 {
                Text(t("Skipped \(list.skipped) lines, including headings, duplicates, sensitive or long entries. Keep each entry within 300 characters.",
                       "\(list.skipped) Zeilen ausgelassen, etwa Überschriften, Duplikate, sensible oder lange Angaben. Pro Eintrag sind bis zu 300 Zeichen möglich."))
            }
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

    private var fileError: String {
        t("Use a UTF-8 text file up to 120 KB.", "Wähle eine UTF-8-Textdatei mit höchstens 120 KB.")
    }

    private func read(_ url: URL) {
        busy = true
        Task {
            defer { busy = false }
            let text = await Task.detached(priority: .userInitiated) { () -> String? in
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
                defer { try? handle.close() }
                guard let data = try? handle.read(upToCount: MemoryDraft.byteLimit + 1),
                      data.count <= MemoryDraft.byteLimit else { return nil }
                return String(data: data, encoding: .utf8)
            }.value
            if let text { preview(text) } else { problem = fileError }
        }
    }

    private func preview(_ text: String) {
        problem = nil
        do { draft = try MemoryDraft(text) }
        catch MemoryDraft.Problem.question {
            problem = t("That is the question. Paste the reply instead.", "Das ist die Frage. Füge die Antwort der anderen KI ein.")
        } catch MemoryDraft.Problem.tooLarge {
            problem = t("Split the list into parts of up to 300 entries and 120 KB.", "Teile die Liste in Abschnitte mit höchstens 300 Einträgen und 120 KB auf.")
        } catch {
            problem = t("No usable entries. Try one short fact per line.", "Keine passenden Angaben gefunden. Versuche es mit einer kurzen Angabe pro Zeile.")
        }
    }

    private func save(_ list: MemoryDraft) {
        guard !busy, !list.chosen.isEmpty, (app.service as? HTTPLukas) === server, app.cloud === cloud else { return }
        busy = true
        problem = nil
        Task {
            defer { busy = false }
            do {
                let saved: Int
                if let cloud { saved = try await cloud.importMemories(list) }
                else { saved = try await server.importMemories(list, from: source) }
                receipt = t("New entries saved by Lukas: \(saved) of \(list.chosen.count).", "Neu bei Lukas gespeichert: \(saved) von \(list.chosen.count).")
                draft = nil
            } catch {
                problem = t("Save not confirmed. Check your memories before trying again.", "Speichern nicht bestätigt. Prüfe vor einem erneuten Versuch dein Gedächtnis bei Lukas.")
            }
        }
    }
}

