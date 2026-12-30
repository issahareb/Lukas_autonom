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
    @State private var cardHeight: CGFloat = 0

    private var space: BrainSpace? { app.brain.space }

    var body: some View {
        ZStack {
            if isReady {
                BrainCanvas(entry: entry, model: model, kit: kit, space: space, chosen: $chosen, area: area, covered: chosen == nil ? 0 : cardHeight, isLeaving: isLeaving) {
                    app.brain.hidesHead = true
                } arrived: { withAnimation(.smooth(duration: 0.5)) { isInside = true }; if kit == nil { searches = true } } left: {
                    app.brain.hidesHead = false
                    // The small head is back on the page before this one goes.
                    Task { try? await Task.sleep(for: .milliseconds(90)); app.brain.entry = nil }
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
        .sheet(isPresented: $searches) {
            if let space { BrainList(space: space) { choose($0); searches = false } }
        }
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
        .animation(.smooth(duration: 0.4), value: chosen).animation(.smooth(duration: 0.3), value: area)
    }

    @ViewBuilder private var lowerEnd: some View {
        if app.brain.failed {
            ProblemNote(text: t("Lukas' brain could not be loaded.", "Lukas’ Gehirn ließ sich nicht laden."), action: (t("Try again", "Nochmal"), { Task { await app.brain.load(app) } }))
        } else if let space {
            if space.nodes.allSatisfy(\.isSelf) {
                Text(t("Still empty. With every conversation something is added here.", "Noch leer. Mit jedem Gespräch kommt hier etwas dazu.")).font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center).padding(.bottom, 24)
            } else if let chosen, space.nodes.indices.contains(chosen) {
                card(space, chosen).id(chosen).transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
            } else { areas(space).transition(.move(edge: .bottom).combined(with: .opacity)) }
        }
    }

    private func areas(_ space: BrainSpace) -> some View {
        VStack(spacing: 14) {
            Text(t("Turn it, come closer, tap a cell", "Drehen, näher kommen, eine Zelle antippen")).font(.footnote).foregroundStyle(.muted)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Brain.Area.allCases, id: \.self) { one in
                        let count = space.nodes.count { $0.area == one && !$0.isSelf && !$0.isHub }
                        if count > 0 {
                            Button { area = area == one ? nil : one } label: {
                                HStack(spacing: 7) {
                                    Circle().fill(one.color).frame(width: 9, height: 9)
                                    Text(one.name).fontWeight(.semibold)
                                    Text(count.formatted(.number.locale(AppLanguage.locale))).foregroundStyle(.muted).monospacedDigit()
                                }
                                .font(.footnote).padding(.horizontal, 14).frame(height: 44)
                                .glass(.capsule, tint: area == one ? one.color.opacity(0.32) : nil, interactive: true)
                                .contentShape(.capsule)
                            }
                            .buttonStyle(.plain).accessibilityAddTraits(area == one ? .isSelected : [])
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.vertical, 4)
            }
            .padding(.horizontal, -16)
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
        .glass(.rect(cornerRadius: 28, style: .continuous))
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
        .accessibilityElement(children: .contain).accessibilityIdentifier("brain-card")
    }

    private func round(_ symbol: String, _ label: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(.body.weight(.semibold)).frame(width: 46, height: 46).glass(.circle, interactive: true).contentShape(.circle) }
            .buttonStyle(.plain).accessibilityLabel(label)
    }

    private var summary: String {
        guard let space else { return t("Lukas' brain is loading", "Lukas’ Gehirn wird geladen") }
        let cells = space.nodes.count { !$0.isSelf }.formatted(.number.locale(AppLanguage.locale)), links = space.links.count.formatted(.number.locale(AppLanguage.locale))
        return t("\(cells) thoughts, \(links) connections", "\(cells) Gedanken, \(links) Verbindungen")
    }

    private func choose(_ node: Int?) {
        area = nil
        chosen = node
    }

    private func leave() {
        guard isInside, !isLeaving else { return }
        chosen = nil
        withAnimation(.smooth(duration: 0.25)) { isLeaving = true }
    }
}

/// Everything as a list, to search in and for VoiceOver.
struct BrainList: View {
    let space: BrainSpace
    let choose: (Int) -> Void
    @State private var search = ""
    @Environment(\.dismiss) private var dismiss

    private var found: [Int] {
        let words = search.split(whereSeparator: \.isWhitespace)
        return space.nodes.indices.filter { number in
            let node = space.nodes[number]
            return !node.isSelf && words.allSatisfy { node.title.localizedStandardContains($0) || node.text.localizedStandardContains($0) }
        }
        .sorted { space.linksOf[$0].count > space.linksOf[$1].count }
    }

    var body: some View {
        NavigationStack {
            List(found, id: \.self) { number in
                Button { choose(number) } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Circle().fill(space.nodes[number].color).frame(width: 9, height: 9)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(space.nodes[number].title).font(.body.weight(.medium)).foregroundStyle(.ink).lineLimit(2)
                            Text(space.nodes[number].kindName).font(.footnote).foregroundStyle(.muted)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain).listRowBackground(Color.clear).listRowSeparatorTint(.line).accessibilityIdentifier("thought")
            }
            .listStyle(.plain).scrollContentBackground(.hidden).background(Color.paper)
            .overlay { if found.isEmpty { ContentUnavailableView.search(text: search) } }
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: t("What does Lukas know?", "Was weiß Lukas?"))
            .navigationTitle(t("Search in the brain", "Im Gehirn suchen")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "Fertig")) { dismiss() } } }
        }
        .presentationDetents([.medium, .large]).presentationBackground(Color.paper).preferredColorScheme(.dark)
    }
}
