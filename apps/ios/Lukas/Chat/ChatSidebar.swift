// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// History scrolls independently above the account, search and compose controls.
/// It comes in from the left, where its button is. A finger to the right in the chat brings it too (ChatSwipe).
struct ChatSidebar: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var pull: CGFloat = 0

    var body: some View {
        GeometryReader { space in
            let width = max(1, CGFloat(SidePull.width(on: space.size.width)))
            let share = app.showsChats ? max(0, 1 + pull / width) : CGFloat(app.chatsPull ?? 0)
            ZStack(alignment: .leading) {
                if app.showsChats || app.chatsPull != nil {
                    Color.black.opacity(0.28 * Double(share)).ignoresSafeArea().contentShape(.rect).onTapGesture(perform: close)
                        .transition(.opacity)
                        .accessibilityHidden(true)
                    SidebarContent(close: close)
                        .frame(width: width, height: space.size.height)
                        .background {
                            Color.paper.ignoresSafeArea()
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
            Image(systemName: "line.3.horizontal")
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
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var search = ""
    @State private var deleting: Conversation?
    @State private var shelf = false
    @State private var workbench = false
    @State private var manage: DeskAction?
    @State private var section = "titles"

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Chats").font(.system(.largeTitle, design: .default, weight: .black))
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button(action: close) {
                    Image(systemName: "xmark").font(.title2.weight(.medium))
                        .frame(width: 44, height: 44).contentShape(.circle)
                }
                .accessibilityLabel(t("Close conversations", "Gespräche schließen"))
                .accessibilityIdentifier("close-conversations")
            }
            .padding(.leading, 18).padding(.trailing, 10).padding(.vertical, 6)
            if let cloud = app.cloud, app.account?.guest == nil, app.account != nil, !app.isSignedOut {
                VStack(spacing: 0) {
                    if search.isEmpty && !searchFocused {
                        shortcut(t("Projects", "Projekte"), symbol: "folder", id: "sidebar-projects") {
                            section = "projects"
                            shelf = true
                        }
                    }
                    shortcut(search.isEmpty ? t("Library", "Bibliothek") : t("Search all messages", "Alle Nachrichten durchsuchen"),
                             symbol: search.isEmpty ? "books.vertical" : "text.magnifyingglass", id: "sidebar-library") {
                        section = search.isEmpty ? "titles" : "messages"
                        shelf = true
                    }
                }
                .sheet(isPresented: $shelf) {
                    DeskLibrary(cloud: cloud, initial: section, query: section == "projects" ? "" : search, close: close).environment(app)
                }
                .sheet(item: $manage) { action in DeskActionPage(cloud: cloud, action: action).environment(app) }
            } else if search.isEmpty && !searchFocused {
                if app.isDemo || app.isHosted || app.isSignedOut {
                    shortcut(t("Workspace", "Arbeitsplatz"), symbol: "laptopcomputer", id: "sidebar-workspace") {
                        workbench = true
                    }
                    .disabled(app.chat?.isUploading == true)
                    .sheet(isPresented: $workbench) { WorkbenchView(book: app.workbench) }
                } else {
                    shortcut(t("Projects", "Projekte"), symbol: "folder", id: "sidebar-projects") {
                        app.open(.code)
                        close()
                    }
                }
            }
            list
            if !searchFocused { footer }
            searchBar.layoutPriority(1)
        }
        .buttonStyle(.plain).foregroundStyle(.ink)
        .confirmationDialog(t("Delete this conversation?", "Dieses Gespräch löschen?"), isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible, presenting: deleting) { row in
            Button(t("Delete", "Löschen"), role: .destructive) { delete(row) }
        } message: { row in
            Text(t("“\(row.title)” and its files are deleted. This cannot be undone.", "„\(row.title)“ und die Dateien darin werden gelöscht. Das lässt sich nicht rückgängig machen."))
        }
    }

    private func shortcut(_ title: String, symbol: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: symbol).foregroundStyle(.glowText).frame(width: 24).accessibilityHidden(true)
                Text(title).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                Image(systemName: "chevron.forward").font(.caption.weight(.semibold))
                    .foregroundStyle(.muted).accessibilityHidden(true)
            }
            .font(.subheadline.weight(.medium)).padding(.horizontal, 20)
            .frame(minHeight: 44).contentShape(.rect)
        }
        .accessibilityIdentifier(id)
    }

    @FocusState private var searchFocused: Bool

    private var searchBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 9) {
                Image(systemName: "magnifyingglass").font(.subheadline.weight(.medium))
                    .foregroundStyle(.muted).accessibilityHidden(true)
                TextField(t("Search chats", "Chats suchen"), text: $search).focused($searchFocused)
                    .submitLabel(.search).autocorrectionDisabled().accessibilityIdentifier("search-conversations")
                if !search.isEmpty {
                    Button { search = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.muted)
                            .frame(width: 44, height: 44).contentShape(.rect)
                    }
                    .padding(.leading, -8).padding(.trailing, -10)
                    .accessibilityLabel(t("Clear search", "Suche leeren"))
                }
            }
            .padding(.horizontal, 14).frame(minHeight: 52).background(Color.card, in: .capsule)
            Button { app.newChat(); close() } label: {
                Image(systemName: "square.and.pencil").font(.title3.weight(.medium))
                    .foregroundStyle(.black).frame(width: 54, height: 54)
                    .background(Color.glow, in: .circle).contentShape(.circle)
            }
            .accessibilityLabel(t("New chat", "Neuer Chat")).accessibilityIdentifier("new-chat")
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .overlay(alignment: .top) { Divider().padding(.horizontal, 16) }
    }

    private func heading(_ title: String, pinned: Bool = false) -> some View {
        HStack(spacing: 6) {
            if pinned { Image(systemName: "pin.fill").accessibilityHidden(true) }
            Text(title)
        }
        .font(.subheadline.weight(.bold)).foregroundStyle(.muted).textCase(nil)
        .listRowInsets(EdgeInsets(top: 8, leading: 22, bottom: 4, trailing: 22))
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
                    Section { ForEach(favorites) { row($0) } } header: {
                        heading(t("Pinned", "Angeheftet"), pinned: true)
                    }
                }
                ForEach(groups.filter { $0.rows.contains(where: { $0.pinned != true }) }) { group in
                    Section {
                        ForEach(group.rows.filter { $0.pinned != true }) { row($0) }
                    } header: {
                        heading(name(group.period))
                    }
                }
            }
            .listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 44)
            .listSectionSpacing(6)
            .scrollDismissesKeyboard(.immediately)
            .animation(still ? nil : .smooth(duration: 0.24), value: groups.flatMap(\.rows).map(\.id))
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
                Text(row.title).font(.body.weight(row.isUnread || isOpen ? .bold : .semibold))
                    .foregroundStyle(isOpen ? Color.black : Color.ink)
                    .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if row.pinned == true {
                    Image(systemName: "pin.fill").foregroundStyle(Color.glowText).accessibilityHidden(true)
                }
                if row.isRunning { WorkingDot().padding(.trailing, 5) } else if row.isUnread { NewDot().padding(.trailing, 4) }
            }
            .padding(.horizontal, 16).frame(minHeight: 54)
            .background(isOpen ? Color.glowSoft : Color.card, in: .rect(cornerRadius: 16, style: .continuous))
            .contentShape(.rect)
        }
        .listRowInsets(EdgeInsets(top: 3, leading: 14, bottom: 3, trailing: 14)).listRowBackground(Color.clear).listRowSeparator(.hidden)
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
                if let name = app.account?.name, !name.isEmpty, !name.contains("@") {
                    Text(name.split(whereSeparator: { $0.isWhitespace }).prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased())
                        .font(.headline.weight(.bold)).lineLimit(1).minimumScaleFactor(0.6)
                        .foregroundStyle(.ink).frame(width: 44, height: 44)
                        .background(Color.glowSoft, in: .circle).accessibilityHidden(true)
                } else {
                    Image(uiImage: HeadPicture.of(.happy, Look.shared.accent)).resizable()
                        .frame(width: 32, height: 32).padding(5).background(Color.sunken, in: .circle)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 1) {
                    Text(who.name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                    if !who.note.isEmpty { Text(who.note).font(.caption).foregroundStyle(.muted).lineLimit(1) }
                }
                Spacer(minLength: 0)
                Image(systemName: "gearshape").font(.body.weight(.medium)).foregroundStyle(.muted).frame(width: 40, height: 40).accessibilityHidden(true)
            }
            .padding(.leading, 16).padding(.trailing, 12).padding(.vertical, 12).contentShape(.rect)
        }
        .overlay(alignment: .top) { Rectangle().fill(Color.line).frame(height: 0.5).padding(.horizontal, 16) }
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
                                    .padding(.horizontal, 13).padding(.vertical, 9).background(Color.sunken, in: .rect(cornerRadius: 18, style: .continuous))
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
