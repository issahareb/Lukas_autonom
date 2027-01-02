// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Inside Lukas' head: every point is something he knows, every line a connection he has made.
struct BrainPage: View {
    @Environment(AppState.self) private var app
    let entry: BrainModel.Entry
    @State private var model: HeadModel?
    @State private var kit: BrainKit?
    @State private var isReady = false
    @State private var isInside = false
    @State private var isLeaving = false
    @State private var chosen: Int?
    @State private var area: Brain.Area?
    @State private var searches = false
    @State private var listHeight = BrainList.low
    /// The list went down by itself because fingers came closer. Then it comes back by itself too.
    @State private var steppedAside = false
    @State private var raised = false
    @State private var cardHeight: CGFloat = 0

    private var space: BrainSpace? { app.brain.space }
    private var showsList: Bool { isInside && !isLeaving && chosen == nil && (space?.thoughtCount ?? 0) > 0 }

    var body: some View {
        ZStack {
            if isReady {
                BrainCanvas(entry: entry, model: model, kit: kit, space: space, chosen: $chosen, area: area, covered: chosen != nil ? cardHeight : showsList && listHeight != BrainList.tucked ? 96 : 0,
                            reading: showsList && raised, obscured: showsList && listHeight == .large,
                            isLeaving: isLeaving) {
                    app.brain.hidesHead = true
                } arrived: { withAnimation(.smooth(duration: 0.5)) { isInside = true }; if kit == nil { listHeight = .large } } left: {
                    app.brain.hidesHead = false
                    // The small head is back on the page before this one goes.
                    Task { try? await Task.sleep(for: .milliseconds(90)); app.brain.entry = nil }
                } zoomed: { isClose in
                    if isClose, listHeight != BrainList.tucked, listHeight != .large { listHeight = BrainList.tucked; steppedAside = true }
                    if !isClose, steppedAside { listHeight = BrainList.low; steppedAside = false }
                }
                .ignoresSafeArea()
                // The pictures are described by the card and the list.
                .accessibilityElement().accessibilityLabel(summary).accessibilityHidden(!isInside)
            }
            if isInside && !isLeaving { controls.transition(.opacity) }
        }
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, leave)
        .task {
            model = await HeadModel.shared.value
            kit = await BrainKit.shared.value
            isReady = true
            await app.brain.load(app)
        }
        // It steps aside for the card of one thought and is back when that is closed.
        .sheet(isPresented: .constant(showsList)) {
            if let space {
                BrainList(space: space, area: $area, height: $listHeight, searches: $searches) { choose($0) }
                    // Cross the threshold once per drag, never publish continuous height to the canvas.
                    .onGeometryChange(for: Bool.self) { $0.size.height > 136 } action: { raised = $0 }
                    .onDisappear { raised = false }
            }
        }
        // Pulled up by hand, it belongs to the hand again.
        .onChange(of: listHeight) { _, height in if height != BrainList.tucked { steppedAside = false } }
        .sensoryFeedback(.selection, trigger: chosen)
    }

    private var controls: some View {
        VStack(spacing: 0) {
            HStack(alignment: .top) {
                round("xmark", t("Close", "Schließen"), leave).accessibilityIdentifier("leave-brain")
                Spacer(minLength: 8)
                VStack(spacing: 2) {
                    Text(t("Lukas' brain", "Lukas’ Gehirn")).font(.headline)
                    if let space, !space.nodes.isEmpty { Text(summary).font(.caption).foregroundStyle(.muted).multilineTextAlignment(.center) }
                }
                .padding(.top, 5).accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                round("magnifyingglass", t("Search in the brain", "Im Gehirn suchen")) { searches = true }
                    .opacity(space == nil ? 0 : 1).disabled(space == nil).accessibilityIdentifier("search-brain")
            }
            Spacer()
            lowerEnd
        }
        .foregroundStyle(.ink).padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 10)
        // Title and buttons stay readable whatever shines behind them.
        .background(alignment: .top) {
            LinearGradient(colors: [Color(uiColor: UIColor(hex: 0x0A0B09)).opacity(0.86), Color(uiColor: UIColor(hex: 0x0A0B09)).opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 150).ignoresSafeArea().allowsHitTesting(false)
        }
        .animation(.smooth(duration: 0.4), value: chosen).animation(.smooth(duration: 0.3), value: area)
    }

    @ViewBuilder private var lowerEnd: some View {
        if app.brain.failed {
            ProblemNote(text: t("Lukas' brain could not be loaded.", "Lukas’ Gehirn ließ sich nicht laden."), action: (t("Try again", "Nochmal"), { Task { await app.brain.load(app) } }))
        } else if let space {
            if space.thoughtCount == 0 {
                Text(t("Still empty. With every conversation something is added here.", "Noch leer. Mit jedem Gespräch kommt hier etwas dazu.")).font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center).padding(.bottom, 24)
            } else if let chosen, space.nodes.indices.contains(chosen) {
                card(space, chosen).id(chosen).transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
            }
        }
    }

    private func card(_ space: BrainSpace, _ number: Int) -> some View {
        let node = space.nodes[number], near = Array(space.neighbours(of: number).prefix(12))
        return VStack(alignment: .leading, spacing: 11) {
            HStack(spacing: 8) {
                Circle().fill(node.color).frame(width: 10, height: 10)
                Text(node.kindName).font(.footnote.weight(.semibold)).foregroundStyle(.muted)
                Spacer()
                Button { choose(nil) } label: { Image(systemName: "xmark").font(.footnote.weight(.bold)).frame(width: 44, height: 44).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(.muted).padding(-12).accessibilityLabel(t("Back to the whole brain", "Zurück zum ganzen Gehirn"))
            }
            Text(node.title).font(.headline)
            if !node.text.isEmpty && node.text != node.title {
                let text = Text(node.text).font(.subheadline).foregroundStyle(.muted).frame(maxWidth: .infinity, alignment: .leading)
                ViewThatFits(in: .vertical) { text; ScrollView { text } }.frame(maxHeight: 130)
            }
            if !near.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(near, id: \.self) { other in
                            Button { choose(other) } label: {
                                HStack(spacing: 6) {
                                    Circle().fill(space.nodes[other].color).frame(width: 7, height: 7)
                                    Text(space.nodes[other].title).lineLimit(1).frame(maxWidth: 170)
                                }
                                .fixedSize().font(.footnote.weight(.medium)).padding(.horizontal, 12).frame(height: 40).background(.white.opacity(0.1), in: .capsule)
                            }
                            .buttonStyle(.plain).accessibilityLabel(t("Go to \(space.nodes[other].title)", "Zu \(space.nodes[other].title)"))
                        }
                    }
                    .padding(.horizontal, 18)
                }
                .padding(.horizontal, -18)
            }
        }
        .padding(18).frame(maxWidth: .infinity, alignment: .leading)
        .background(BrainList.ground, in: .rect(cornerRadius: 28, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 28, style: .continuous).strokeBorder(.white.opacity(0.1)) }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
        .accessibilityElement(children: .contain).accessibilityIdentifier("brain-card")
    }

    private func round(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(.body.weight(.semibold)).frame(width: 46, height: 46)
            // Not glass: that would have to be calculated anew for every picture of the brain behind it.
            .background(Color(uiColor: UIColor(hex: 0x24261F)).opacity(0.9), in: .circle).overlay { Circle().strokeBorder(.white.opacity(0.14)) }.contentShape(.circle) }
            .buttonStyle(.plain).accessibilityLabel(label)
    }

    private var summary: String {
        guard let space else { return t("Lukas' brain is loading", "Lukas’ Gehirn wird geladen") }
        let cells = space.thoughtCount.formatted(.number.locale(AppLanguage.locale)), links = space.links.count.formatted(.number.locale(AppLanguage.locale))
        return t("\(cells) thoughts, \(links) connections", "\(cells) Gedanken, \(links) Verbindungen")
    }

    private func choose(_ node: Int?) {
        area = nil
        steppedAside = false
        listHeight = BrainList.low
        chosen = node
    }

    private func leave() {
        guard isInside, !isLeaving else { return }
        chosen = nil
        withAnimation(.smooth(duration: 0.25)) { isLeaving = true }
    }
}

/// What he knows, sorted by categories. It lies below the brain and comes up over it while one scrolls.
struct BrainList: View {
    let space: BrainSpace
    @Binding var area: Brain.Area?
    @Binding var height: PresentationDetent
    @Binding var searches: Bool
    let choose: (Int) -> Void
    @State private var search = ""
    @State private var results: [BrainGroup]?
    private var groups: [BrainGroup] { results ?? space.listGroups }
    @FocusState private var isTyping: Bool

    /// Only the handle, the search, and all of it.
    static let tucked = PresentationDetent.height(20), low = PresentationDetent.height(84)
    static let ground = Color(uiColor: UIColor(hex: 0x1C1D1A))

    var body: some View {
        VStack(spacing: 0) {
            field.padding(.horizontal, 16).padding(.top, 24)
            areas.padding(.vertical, 10)
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0, pinnedViews: .sectionHeaders) {
                    ForEach(groups) { group in
                        Section { ForEach(group.members, id: \.self) { row($0) } } header: { heading(group) }
                    }
                }
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .overlay { if groups.isEmpty { ContentUnavailableView.search(text: search) } }
        }
        .foregroundStyle(.ink)
        .opacity(height == Self.tucked ? 0 : 1).accessibilityHidden(height == Self.tucked)
        .overlay(alignment: .top) {
            if height == Self.tucked {
                Button { height = Self.low } label: { Color.clear.frame(maxWidth: .infinity).frame(height: 54).contentShape(.rect) }
                    .buttonStyle(.plain).accessibilityLabel(t("Show what Lukas knows", "Zeigen, was Lukas weiß")).accessibilityIdentifier("brain-list-up")
            }
        }
        .task(id: Question(search: search, area: area)) {
            let space = space, area = area, search = search
            if area == nil && search.isEmpty { results = nil; return }
            if !search.isEmpty { try? await Task.sleep(for: .milliseconds(180)) }
            guard !Task.isCancelled else { return }
            let work = Task.detached(priority: .userInitiated) { space.groups(in: area, matching: search) }
            let found = await withTaskCancellationHandler { await work.value } onCancel: { work.cancel() }
            guard !Task.isCancelled else { return }
            results = found
        }
        .onChange(of: isTyping) { _, typing in if typing { height = .large } }
        .onChange(of: searches, initial: true) { _, wanted in if wanted { searches = false; height = .large; isTyping = true } }
        .presentationDetents([Self.tucked, Self.low, .medium, .large], selection: $height)
        .presentationBackgroundInteraction(.enabled(upThrough: .medium)).presentationContentInteraction(height == .medium || height == .large ? .scrolls : .resizes)
        .presentationDragIndicator(.visible).presentationCornerRadius(28).presentationBackground(Self.ground)
        .interactiveDismissDisabled().preferredColorScheme(.dark)
    }
    private struct Question: Equatable { let search: String; let area: Brain.Area? }

    private var field: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.subheadline.weight(.semibold)).foregroundStyle(.muted).accessibilityHidden(true)
            TextField(t("What does Lukas know?", "Was weiß Lukas?"), text: $search).focused($isTyping).submitLabel(.search).autocorrectionDisabled().accessibilityIdentifier("brain-search")
            if !search.isEmpty {
                Button { search = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.muted).frame(width: 44, height: 44).contentShape(.rect) }
                    .buttonStyle(.plain).padding(.trailing, -10).accessibilityLabel(t("Clear search", "Suche leeren"))
            }
        }
        .padding(.horizontal, 15).frame(height: 46).background(.white.opacity(0.09), in: .capsule)
    }

    private var areas: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Brain.Area.allCases, id: \.self) { one in
                    let count = space.areaCounts[one, default: 0]
                    if count > 0 {
                        Button { withAnimation(.smooth(duration: 0.3)) { area = area == one ? nil : one } } label: {
                            HStack(spacing: 7) {
                                Circle().fill(one.color).frame(width: 9, height: 9)
                                Text(one.name).fontWeight(.semibold)
                                Text(count.formatted(.number.locale(AppLanguage.locale))).foregroundStyle(.muted).monospacedDigit()
                            }
                            .font(.footnote).padding(.horizontal, 14).frame(height: 40)
                            .background(area == one ? one.color.opacity(0.3) : .white.opacity(0.07), in: .capsule)
                            .contentShape(.capsule)
                        }
                        .buttonStyle(.plain).accessibilityAddTraits(area == one ? .isSelected : [])
                    }
                }
            }
            .padding(.horizontal, 16)
        }
    }

    private func heading(_ group: BrainGroup) -> some View {
        HStack(spacing: 9) {
            Circle().fill(group.area.color).frame(width: 9, height: 9)
            Text(group.hub.map { space.nodes[$0].title } ?? group.area.name).font(.subheadline.weight(.bold)).lineLimit(1)
            Text(group.members.count.formatted(.number.locale(AppLanguage.locale))).font(.footnote).foregroundStyle(.muted).monospacedDigit()
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 20).padding(.top, 14).padding(.bottom, 8)
        .background(Self.ground)
        .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
    }

    private func row(_ number: Int) -> some View {
        let node = space.nodes[number]
        return Button { isTyping = false; choose(number) } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(node.title).font(.body.weight(.medium)).lineLimit(2)
                if !node.text.isEmpty && node.text != node.title { Text(node.text).font(.footnote).foregroundStyle(.muted).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading).padding(.leading, 38).padding(.trailing, 20).padding(.vertical, 9).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("thought")
    }
}
