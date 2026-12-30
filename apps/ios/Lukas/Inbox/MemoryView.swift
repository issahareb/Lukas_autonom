// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// What Lukas remembers about the person. Every line can go, and then he really does not know it any more.
struct MemoryView: View {
    @Environment(AppState.self) private var app
    @State private var facts: [LukasCloud.Fact] = []
    @State private var isLoaded = false
    @State private var problem: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    if let problem { ProblemNote(text: problem, action: (t("Try again", "Nochmal"), { Task { await load() } })) }
                    if !facts.isEmpty {
                        Text(t("Lukas uses this in every conversation. To change something, just tell him.", "Das nutzt Lukas in jedem Gespräch. Willst du etwas ändern, sag es ihm einfach."))
                            .font(.subheadline).foregroundStyle(.muted).padding(.bottom, 4)
                    }
                    ForEach(facts) { row($0) }
                }
                .padding(.horizontal, 18).padding(.bottom, 24)
            }
            .solidTopEdge().floatingBottom {}
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("Memory", "Gedächtnis"))
            .overlay {
                if !isLoaded && problem == nil { ProgressView() } else if isLoaded && facts.isEmpty && problem == nil { empty }
            }
            .refreshable { await load() }
            // The page stays alive behind the others. Every visit shows the current state.
            .task(id: app.tab) { if app.tab == .inbox { await load() } }
        }
    }

    private func row(_ fact: LukasCloud.Fact) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(fact.text).font(.subheadline.weight(.medium)).textSelection(.enabled)
                Text(fact.createdAt.short).font(.caption).foregroundStyle(.muted)
            }
            Spacer(minLength: 0)
            Button { forget(fact) } label: { Image(systemName: "trash").font(.subheadline).frame(width: 44, height: 44).contentShape(.rect) }
                .buttonStyle(.plain).foregroundStyle(.muted).padding(.vertical, -8).padding(.trailing, -8)
                .accessibilityLabel(t("Forget: \(fact.text)", "Vergessen: \(fact.text)"))
        }
        .padding(18).cardSurface()
    }

    private var empty: some View {
        VStack(spacing: 16) {
            Portrait(expression: .curious, size: 124)
            Text(t("Tell me about you", "Erzähl mir von dir")).font(.title2.weight(.heavy))
            Text(t("Say in the chat what I should remember, for example your name or how you like your answers. It then appears here, and you can delete it.",
                   "Sag mir im Chat, was ich mir merken soll, zum Beispiel deinen Namen oder wie du Antworten magst. Dann steht es hier, und du kannst es löschen."))
                .font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
        }
        .foregroundStyle(.ink).padding(32)
    }

    private func load() async {
        guard let cloud = app.cloud else { return }
        do { facts = try await cloud.facts(); isLoaded = true; problem = nil }
        catch is CancellationError {}
        catch { problem = SignInChoices.explain(error) }
    }

    private func forget(_ fact: LukasCloud.Fact) {
        guard let cloud = app.cloud else { return }
        Task {
            do { try await cloud.forget(fact: fact.id); withAnimation(.snappy) { facts.removeAll { $0.id == fact.id } } }
            catch { problem = SignInChoices.explain(error) }
        }
    }
}
