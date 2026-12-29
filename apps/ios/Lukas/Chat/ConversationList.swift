// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct ConversationList: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var rows: [Conversation] = []
    @State private var isLoaded = false
    @State private var failed = false
    @State private var search = ""
    @State private var deleting: Conversation?

    private var found: [Conversation] {
        let text = search.trimmingCharacters(in: .whitespaces)
        return text.isEmpty ? rows : rows.filter { $0.title.localizedCaseInsensitiveContains(text) }
    }

    var body: some View {
        NavigationStack {
            List {
                if failed { ProblemNote(text: t("The conversations could not be loaded.", "Die Gespräche ließen sich nicht laden."), action: (t("Try again", "Nochmal"), { Task { await load() } })).plainRow() }
                ForEach(found) { row in
                    Button { app.open(row.id); dismiss() } label: {
                        HStack(spacing: 13) {
                            RowSymbol(name: app.chat?.conversationId == row.id ? "bubble.left.fill" : "bubble.left")
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title).lineLimit(2).foregroundStyle(.ink).fontWeight(app.chat?.conversationId == row.id ? .semibold : .medium)
                                Text(row.createdAt.short).font(.footnote).foregroundStyle(.muted)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.vertical, 5).contentShape(.rect)
                    }
                    .buttonStyle(.plain).listRowBackground(Color.clear).listRowSeparatorTint(.line)
                    .accessibilityIdentifier("conversation")
                    .swipeActions { Button(t("Delete", "Löschen"), role: .destructive) { deleting = row } }
                    .contextMenu { Button(t("Delete", "Löschen"), systemImage: "trash", role: .destructive) { deleting = row } }
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(Color.paper).solidTopEdge()
            .overlay {
                if isLoaded && rows.isEmpty { ContentUnavailableView(t("No conversations yet", "Noch keine Gespräche"), systemImage: "bubble.left") }
                else if isLoaded && found.isEmpty { ContentUnavailableView.search(text: search) }
                else if !isLoaded && !failed { ProgressView() }
            }
            .searchable(text: $search, prompt: t("Search conversations", "Gespräche durchsuchen"))
            .navigationTitle(t("Conversations", "Gespräche")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "Fertig")) { dismiss() } } }
            .refreshable { await load() }
        }
        .task { await load() }
        .confirmationDialog(t("Delete this conversation?", "Dieses Gespräch löschen?"), isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { row in
            Button(t("Delete", "Löschen"), role: .destructive) { delete(row) }
        } message: { row in
            Text(t("“\(row.title)” and its files are deleted from your server. This cannot be undone.", "„\(row.title)“ und die Dateien darin werden auf deinem Server gelöscht. Das lässt sich nicht rückgängig machen."))
        }
    }

    private func load() async {
        guard let service = app.service else { return }
        do { rows = try await service.conversations(); failed = false; isLoaded = true } catch { failed = true }
    }

    private func delete(_ row: Conversation) {
        guard let service = app.service else { return }
        Task {
            do {
                try await service.deleteConversation(row.id)
                rows.removeAll { $0.id == row.id }
                if app.chat?.conversationId == row.id { app.newChat() }
            } catch { failed = true }
        }
    }
}

extension View {
    func plainRow() -> some View {
        listRowInsets(EdgeInsets(top: 7, leading: 18, bottom: 7, trailing: 18)).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}
