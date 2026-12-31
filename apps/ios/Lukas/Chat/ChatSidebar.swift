// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The side bar: search, a new conversation, every conversation by age, and at the bottom the account with the settings.
/// It comes in from the right, where its button is.
struct ChatSidebar: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var pull: CGFloat = 0

    var body: some View {
        GeometryReader { space in
            let width = min(space.size.width * 0.86, 360)
            ZStack(alignment: .trailing) {
                if app.showsChats {
                    Color.black.opacity(0.28 * Double(1 - pull / width)).ignoresSafeArea().contentShape(.rect).onTapGesture(perform: close)
                        .transition(.opacity)
                        .accessibilityLabel(t("Close conversations", "Gespräche schließen")).accessibilityAddTraits(.isButton).accessibilityIdentifier("close-conversations")
                    SidebarContent(close: close)
                        .frame(width: width)
                        .background {
                            UnevenRoundedRectangle(topLeadingRadius: 34, bottomLeadingRadius: 34, style: .continuous).fill(Color.paper)
                                .shadow(color: .black.opacity(0.18), radius: 30, x: -6).ignoresSafeArea()
                        }
                        .offset(x: pull)
                        .simultaneousGesture(DragGesture(minimumDistance: 18).onChanged { move in
                            if move.translation.width > 0, move.translation.width > abs(move.translation.height) || pull > 0 { pull = move.translation.width }
                        }.onEnded { move in
                            if pull > 0, move.predictedEndTranslation.width > width * 0.45 { close() } else { withAnimation(.smooth(duration: 0.25)) { pull = 0 } }
                        })
                        .transition(still ? .opacity : .move(edge: .trailing))
                        .accessibilityAddTraits(.isModal).accessibilityAction(.escape, close)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .trailing)
        }
        .onChange(of: app.showsChats) { _, isOpen in if isOpen { pull = 0 } }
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
        Button {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            withAnimation(.smooth(duration: 0.36)) { app.showsChats = true }
        } label: {
            Image(systemName: "sidebar.right")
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

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.muted).accessibilityHidden(true)
                    TextField(t("Search", "Suchen"), text: $search).submitLabel(.search).autocorrectionDisabled().accessibilityIdentifier("search-conversations")
                    if !search.isEmpty {
                        Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.muted) }.accessibilityLabel(t("Clear search", "Suche leeren"))
                    }
                }
                .padding(.horizontal, 14).frame(height: 44).background(Color.sunken, in: .capsule)
                Button { app.newChat(); close() } label: {
                    Image(systemName: "square.and.pencil").font(.body.weight(.semibold)).foregroundStyle(.onAction).frame(width: 44, height: 44).background(Color.action, in: .circle)
                }
                .accessibilityLabel(t("New conversation", "Neues Gespräch")).accessibilityIdentifier("new-chat")
            }
            .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 6)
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
                ForEach(groups) { group in
                    Section {
                        ForEach(group.rows) { row($0) }
                    } header: { Text(name(group.period)).font(.footnote.weight(.semibold)).foregroundStyle(.muted).textCase(nil) }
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
                Text(row.title).font(.subheadline.weight(isOpen || row.isUnread ? .semibold : .regular)).lineLimit(1)
                Spacer(minLength: 0)
                if row.isRunning { WorkingDot().padding(.trailing, 5) } else if row.isUnread { NewDot().padding(.trailing, 4) }
            }
            .padding(.horizontal, 12).frame(minHeight: 42)
            .background(isOpen ? Color.glowSoft : .clear, in: .capsule).contentShape(.capsule)
        }
        .listRowInsets(EdgeInsets(top: 1, leading: 8, bottom: 1, trailing: 8)).listRowBackground(Color.clear).listRowSeparator(.hidden)
        .accessibilityLabel(row.title).accessibilityValue(row.isRunning ? t("Lukas is working", "Lukas arbeitet") : row.isUnread ? t("New answer", "Neue Antwort") : "")
        .accessibilityAddTraits(isOpen ? .isSelected : []).accessibilityIdentifier("conversation")
        .swipeActions { Button(t("Delete", "Löschen"), role: .destructive) { deleting = row } }
        .contextMenu { Button(t("Delete", "Löschen"), systemImage: "trash", role: .destructive) { deleting = row } }
    }

    private var footer: some View {
        Button { app.tab = .settings; close() } label: {
            HStack(spacing: 12) {
                HeadView(expression: .happy).frame(width: 32, height: 32).frame(width: 40, height: 40).background(Color.stage, in: .circle).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(who.name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                    Text(who.note).font(.caption).foregroundStyle(.muted).lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "gearshape").font(.body.weight(.medium)).frame(width: 40, height: 40).accessibilityHidden(true)
            }
            .padding(6).background(Color.sunken, in: .capsule).contentShape(.capsule)
        }
        .padding(.horizontal, 14).padding(.top, 8).padding(.bottom, 10)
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

extension View {
    func plainRow() -> some View {
        listRowInsets(EdgeInsets(top: 7, leading: 18, bottom: 7, trailing: 18)).listRowBackground(Color.clear).listRowSeparator(.hidden)
    }
}
