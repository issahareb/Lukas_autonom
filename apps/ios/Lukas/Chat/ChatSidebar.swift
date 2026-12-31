// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The side bar: search, a new conversation, every conversation by age, and at the bottom the account with the settings.
/// It comes in from the left, where its button is. A finger to the right in the chat brings it too (ChatSwipe).
struct ChatSidebar: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var pull: CGFloat = 0

    var body: some View {
        GeometryReader { space in
            let width = SidePull.width(on: space.size.width), share = app.showsChats ? 1 + Double(pull) / width : app.chatsPull ?? 0
            ZStack(alignment: .leading) {
                if app.showsChats || app.chatsPull != nil {
                    Color.black.opacity(0.28 * share).ignoresSafeArea().contentShape(.rect).onTapGesture(perform: close)
                        .transition(.opacity)
                        .accessibilityLabel(t("Close conversations", "Gespräche schließen")).accessibilityAddTraits(.isButton).accessibilityIdentifier("close-conversations")
                    SidebarContent(close: close)
                        .frame(width: width)
                        .background {
                            UnevenRoundedRectangle(bottomTrailingRadius: 34, topTrailingRadius: 34, style: .continuous).fill(Color.paper)
                                .shadow(color: .black.opacity(0.16), radius: 30, x: 6).ignoresSafeArea()
                        }
                        .offset(x: (share - 1) * width)
                        .simultaneousGesture(DragGesture(minimumDistance: 18).onChanged { move in
                            // On a row the same finger deletes it.
                            if move.translation.width < 0, pull < 0 || (move.startLocation.x > width - 44 && -move.translation.width > abs(move.translation.height)) { pull = move.translation.width }
                        }.onEnded { move in
                            if pull < 0, move.predictedEndTranslation.width < width * -0.45 { close() } else { withAnimation(.smooth(duration: 0.25)) { pull = 0 } }
                        })
                        .transition(still ? .opacity : .move(edge: .leading))
                        .accessibilityAddTraits(.isModal).accessibilityAction(.escape, close)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
        .onChange(of: app.showsChats) { _, isOpen in if isOpen { pull = 0 } }
    }

    static func open(_ app: AppState) {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        withAnimation(.smooth(duration: 0.36)) { app.showsChats = true; app.chatsPull = nil }
    }

    private func close() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        withAnimation(.smooth(duration: 0.32)) { app.showsChats = false }
    }
}

/// The button that opens it. A dot says that an answer waits, a pulse that Lukas works somewhere else.
struct ChatsButton: View {
    @Environment(AppState.self) private var app
    var body: some View {
        let news = app.conversations?.news ?? 0
        let works = app.conversations?.rows.contains { $0.isRunning && $0.id != app.chat?.conversationId } == true
        Button { ChatSidebar.open(app) } label: {
            Image(systemName: "sidebar.left")
                .overlay(alignment: .topTrailing) {
                    if news > 0 { NewDot().offset(x: 5, y: -5) } else if works { WorkingDot().offset(x: 5, y: -5) }
                }
                .accessibilityLabel(t("Conversations", "Gespräche"))
                .accessibilityValue(news > 0 ? (news == 1 ? t("1 new answer", "1 neue Antwort") : t("\(news) new answers", "\(news) neue Antworten")) : works ? t("Lukas is working", "Lukas arbeitet") : "")
        }
        .accessibilityIdentifier("conversations")
    }
}

private struct SidebarContent: View {
    @Environment(AppState.self) private var app
    let close: () -> Void
    @State private var search = ""
    @State private var deleting: Conversation?
    @State private var shelf = false
    @State private var manage: DeskAction?
    @State private var section = "titles"

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "magnifyingglass").font(.subheadline.weight(.medium)).foregroundStyle(.muted).accessibilityHidden(true)
                TextField(t("Search", "Suchen"), text: $search).submitLabel(.search).autocorrectionDisabled().accessibilityIdentifier("search-conversations")
                if !search.isEmpty {
                    Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.muted).frame(width: 40, height: 40).contentShape(.rect) }
                        .padding(.trailing, -10).accessibilityLabel(t("Clear search", "Suche leeren"))
                }
            }
            .padding(.horizontal, 14).frame(height: 40).background(Color.sunken, in: .rect(cornerRadius: 13, style: .continuous))
            .padding(.horizontal, 16).padding(.top, 10)
            Button { app.newChat(); close() } label: {
                HStack(spacing: 12) {
                    Image(systemName: "square.and.pencil").font(.body.weight(.medium)).frame(width: 22).accessibilityHidden(true)
                    Text(t("New conversation", "Neues Gespräch")).font(.body.weight(.medium))
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 20).frame(height: 50).contentShape(.rect)
            }
            .padding(.top, 6).accessibilityIdentifier("new-chat")
            if let cloud = app.cloud, app.account?.guest == nil, app.account != nil {
                Button {
                    section = search.isEmpty ? "titles" : "messages"
                    shelf = true
                } label: {
                    Label(search.isEmpty ? t("Library and projects", "Bibliothek und Projekte") : t("Search all messages", "Alle Nachrichten durchsuchen"), systemImage: "books.vertical")
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 10)
                }
                .sheet(isPresented: $shelf) { DeskLibrary(cloud: cloud, initial: section, query: search, close: close).environment(app) }
                .sheet(item: $manage) { action in DeskActionPage(cloud: cloud, action: action).environment(app) }
            }
            list
            footer
        }
        .buttonStyle(.plain).foregroundStyle(.ink)
        .confirmationDialog(t("Delete this conversation?", "Dieses Gespräch löschen?"), isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { row in
            Button(t("Delete", "Löschen"), role: .destructive) { delete(row) }
        } message: { row in
            Text(t("“\(row.title)” and its files are deleted. This cannot be undone.", "„\(row.title)“ und die Dateien darin werden gelöscht. Das lässt sich nicht rückgängig machen."))
        }
    }

    @ViewBuilder private var list: some View {
        if let talks = app.conversations {
            let groups = talks.groups(search: search)
            List {
                if talks.failed {
                    ProblemNote(text: t("The conversations could not be loaded.", "Die Gespräche ließen sich nicht laden."), action: (t("Try again", "Nochmal"), { Task { await talks.load() } })).plainRow()
                }
                let favorites = groups.flatMap(\.rows).filter { $0.pinned == true }
                if !favorites.isEmpty {
                    Section(t("Pinned", "Angeheftet")) { ForEach(favorites) { row($0) } }
                }
                ForEach(groups.filter { $0.rows.contains(where: { $0.pinned != true }) }) { group in
                    Section {
                        ForEach(group.rows.filter { $0.pinned != true }) { row($0) }
                    } header: {
                        Text(name(group.period)).font(.caption.weight(.semibold)).foregroundStyle(.muted).textCase(nil)
                            .listRowInsets(EdgeInsets(top: 12, leading: 20, bottom: 4, trailing: 20))
                    }
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 44)
            .scrollDismissesKeyboard(.immediately)
            .animation(.smooth(duration: 0.3), value: groups.flatMap(\.rows).map(\.id))
            .overlay {
                if talks.isLoaded && talks.rows.isEmpty { ContentUnavailableView(t("No conversations yet", "Noch keine Gespräche"), systemImage: "bubble.left") }
                else if talks.isLoaded && groups.isEmpty { ContentUnavailableView.search(text: search) }
                else if !talks.isLoaded && !talks.failed { ProgressView() }
            }
            .refreshable { await talks.load() }
        } else { Spacer() }
    }

    private func row(_ row: Conversation) -> some View {
        let isOpen = app.chat?.conversationId == row.id
        return Button { app.open(row.id); close() } label: {
            HStack(spacing: 10) {
                Text(row.title).font(.body.weight(row.isUnread ? .semibold : .regular)).lineLimit(1)
                Spacer(minLength: 0)
                if row.isRunning { WorkingDot().padding(.trailing, 5) } else if row.isUnread { NewDot().padding(.trailing, 4) }
            }
            .padding(.horizontal, 12).frame(minHeight: 44)
            .background(isOpen ? Color.sunken : .clear, in: .rect(cornerRadius: 13, style: .continuous)).contentShape(.rect(cornerRadius: 13, style: .continuous))
        }
        .listRowInsets(EdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 8)).listRowBackground(Color.clear).listRowSeparator(.hidden)
        .accessibilityLabel(row.title).accessibilityValue(row.isRunning ? t("Lukas is working", "Lukas arbeitet") : row.isUnread ? t("New answer", "Neue Antwort") : "")
        .accessibilityAddTraits(isOpen ? .isSelected : []).accessibilityIdentifier("conversation")
        .swipeActions { Button(t("Delete", "Löschen"), role: .destructive) { deleting = row } }
        // A long press shows the end of the conversation, small.
        .contextMenu {
            if app.cloud != nil && app.account?.guest == nil && app.account != nil {
                DeskCommands(id: row.id, title: row.title, pinned: row.pinned == true, archived: false) { manage = $0 }
            }
            Button(t("Open", "Öffnen"), systemImage: "bubble.left") { app.open(row.id); close() }
            Button(t("Delete", "Löschen"), systemImage: "trash", role: .destructive) { deleting = row }
        } preview: { ChatPreview(row: row).environment(app).tint(.glowText) }
    }

    private var footer: some View {
        Button { app.tab = .settings; close() } label: {
            HStack(spacing: 12) {
                Image(uiImage: HeadPicture.of(.happy, Look.shared.accent)).resizable().frame(width: 34, height: 34).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(who.name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                    Text(who.note).font(.caption).foregroundStyle(.muted).lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "gearshape").font(.body.weight(.medium)).foregroundStyle(.muted).frame(width: 40, height: 40).accessibilityHidden(true)
            }
            .padding(.leading, 18).padding(.trailing, 12).padding(.vertical, 8).contentShape(.rect)
        }
        .overlay(alignment: .top) { Rectangle().fill(Color.line).frame(height: 0.5) }
        .accessibilityLabel(t("Settings", "Einstellungen")).accessibilityValue(who.name).accessibilityIdentifier("open-settings")
    }

    private var who: (name: String, note: String) {
        if app.isDemo { return ("Lukas", t("Demo with invented data", "Demo mit erfundenen Daten")) }
        if app.isHosted {
            let account = app.account, name = account?.name ?? "", mail = account?.email ?? ""
            return (!name.isEmpty ? name : !mail.isEmpty ? mail : account?.guest != nil ? t("Guest", "Gast") : t("My account", "Mein Konto"), account?.title ?? "")
        }
        return (t("My Lukas", "Mein Lukas"), app.address?.host ?? "")
    }

    private func name(_ period: ConversationsModel.Period) -> String {
        switch period {
        case .today: t("Today", "Heute")
        case .yesterday: t("Yesterday", "Gestern")
        case .week: t("Last 7 days", "Letzte 7 Tage")
        case .month: t("Last 30 days", "Letzte 30 Tage")
        case .older: t("Older", "Älter")
        }
    }

    private func delete(_ row: Conversation) {
        Task { if await app.conversations?.delete(row.id) == true, app.chat?.conversationId == row.id { app.newChat() } }
    }
}

/// The end of a conversation as it looks inside, only small. It appears under the finger that rests on a row.
private struct ChatPreview: View {
    @Environment(AppState.self) private var app
    let row: Conversation
    @State private var messages: [Message]?
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(row.title).font(.headline).lineLimit(1).padding(.horizontal, 18).padding(.vertical, 14).frame(maxWidth: .infinity, alignment: .leading)
            Divider()
            Color.clear.overlay(alignment: .bottom) {
                if let messages, !messages.isEmpty {
                    VStack(alignment: .leading, spacing: 16) {
                        ForEach(messages) { message in
                            if message.role == .user {
                                Text(Clarification.answers(in: message.content)?.joined(separator: "\n") ?? message.content).lineLimit(6)
                                    .padding(.horizontal, 13).padding(.vertical, 9).background(Color.glowSoft, in: .rect(cornerRadius: 18, style: .continuous))
                                    .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 40)
                            } else { MarkdownView(text: message.content) }
                        }
                        if row.isRunning { Text(t("Lukas is working", "Lukas arbeitet")).foregroundStyle(.muted) }
                    }
                    .font(.footnote).dynamicTypeSize(...DynamicTypeSize.small).padding(18)
                    .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                }
            }
            .overlay {
                if failed { Text(t("The preview could not be loaded.", "Die Vorschau ließ sich nicht laden.")).font(.footnote).foregroundStyle(.muted) }
                else if messages == nil { ProgressView() }
                else if messages?.isEmpty == true { Text(t("Nothing in here yet.", "Hier steht noch nichts.")).font(.footnote).foregroundStyle(.muted) }
            }
            .clipped()
        }
        .foregroundStyle(.ink).frame(width: 330, height: 430).background(Color.paper)
        .task {
            messages = await app.conversations?.peek(row)
            failed = messages == nil
        }
    }
}

extension View {
    func plainRow() -> some View {
        listRowInsets(EdgeInsets(top: 7, leading: 18, bottom: 7, trailing: 18)).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}
