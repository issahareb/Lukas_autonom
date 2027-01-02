// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

extension ThinkingDepth {
    var name: String {
        switch self {
        case .low: t("Low", "Niedrig")
        case .medium: t("Medium", "Mittel")
        case .high: t("High", "Hoch")
        case .xhigh: t("Very high", "Sehr hoch")
        case .max: t("Maximum", "Maximum")
        }
    }
    var hint: String {
        switch self {
        case .low: t("Fast and inexpensive.", "Schnell und günstig.")
        case .medium: t("Balanced for everyday work.", "Ausgewogen für den Alltag.")
        case .high: t("For difficult tasks.", "Für schwierige Aufgaben.")
        case .xhigh: t("Takes noticeably longer and costs more.", "Dauert spürbar länger und kostet mehr.")
        case .max: t("The most thorough, slowest and most expensive.", "Am gründlichsten, langsamsten und teuersten.")
        }
    }
}

/// Which model answers and how long it thinks. "Auto" leaves both to Lukas.
struct ModelSheet: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let chat: ChatModel
    @State private var providers: [ModelProvider]?
    @State private var problem: String?
    @State private var search = ""
    @AppStorage("advancedModelSelection") private var advanced = false
    @State private var reload = 0
    @FocusState private var searching: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var lastTap: UUID?
    @Namespace private var space
    /// A provider with hundreds of models must not make the page slow.
    private static let perProvider = 40

    private var choice: ModelChoice { app.choice }
    private var all: [ModelProvider] { providers ?? [] }

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    depth
                    Text(t("Model", "Modell")).font(.headline).padding(.top, 14).accessibilityAddTraits(.isHeader)
                    row(nil, t("Auto", "Auto"), t("Lukas picks the best connected model for each task", "Lukas nimmt für jede Aufgabe das beste verbundene Modell"), "sparkles")
                        .accessibilityIdentifier("model-auto")
                    Toggle(t("Enable advanced model selection", "Erweiterte Modellauswahl aktivieren"), isOn: toggle)
                        .font(.subheadline.weight(.medium))
                        .tint(Color.glow)
                        .padding(.horizontal, 14).padding(.vertical, 10)
                        .cardSurface(20)
                        .accessibilityIdentifier("advanced-model-selection")
                    if advanced { catalog }
                }
                .padding(18)
            }
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("How Lukas thinks", "So denkt Lukas")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "Fertig")) { dismiss() }.accessibilityIdentifier("close-models") } }
        }
        .presentationDetents([.medium, .large]).presentationBackground(Color.paper).presentationCornerRadius(30)
        .task(id: advanced ? reload : nil) {
            guard advanced, providers == nil else { return }
            await load()
        }
        .sensoryFeedback(.selection, trigger: choice)
    }

    private var toggle: Binding<Bool> {
        Binding(get: { advanced }, set: { enabled in
            if !enabled {
                searching = false
                search = ""
                problem = nil
                providers = nil
                if choice.model != nil { choose(ModelChoice(depth: choice.depth)) }
            }
            advanced = enabled
        })
    }

    @ViewBuilder private var catalog: some View {
        if all.reduce(0, { $0 + $1.models.count }) > 8 { searchField }
        if let problem { ProblemNote(text: problem, action: (t("Try again", "Nochmal"), { reload += 1 })) }
        else if providers == nil { ProgressView().frame(maxWidth: .infinity).padding(24) }
        else if all.allSatisfy(\.models.isEmpty) {
            Text(t("Connect an AI provider in the dashboard to choose a model here.", "Verbinde im Dashboard einen KI-Anbieter, um hier ein Modell zu wählen.")).font(.subheadline).foregroundStyle(.muted)
        }
        ForEach(all.matching(search)) { provider in
            Text(provider.name).font(.footnote.weight(.semibold)).foregroundStyle(.muted).padding(.top, 8)
            ForEach(provider.models.prefix(Self.perProvider)) { model in
                row(model.id, model.name, model.depths.last.map { t("Thinking depth up to \($0.name)", "Denktiefe bis \($0.name)") } ?? t("No adjustable thinking depth", "Keine einstellbare Denktiefe"), "brain")
                    .accessibilityIdentifier("model-option-\(model.id)")
            }
            if provider.models.count > Self.perProvider {
                Text(t("\(provider.models.count - Self.perProvider) more. Search to find them.", "\(provider.models.count - Self.perProvider) weitere. Über die Suche findest du sie.")).font(.footnote).foregroundStyle(.muted)
            }
        }
    }

    private func load() async {
        problem = nil
        do {
            let found = try await chat.service.models()
            guard advanced, !Task.isCancelled else { return }
            withAnimation(still ? nil : .smooth(duration: 0.3)) { providers = found }
        } catch {
            guard advanced, !Task.isCancelled else { return }
            problem = t("The models could not be loaded.", "Die Modelle ließen sich nicht laden.")
        }
    }

    private func choose(_ new: ModelChoice) {
        withAnimation(still ? nil : .smooth(duration: 0.24)) { app.choice = new }
    }

    private var depth: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(t("Thinking depth", "Denktiefe")).font(.headline).accessibilityAddTraits(.isHeader)
            let depths = all.depths(for: choice.model)
            if depths.isEmpty {
                Text(t("This model has no adjustable thinking depth.", "Dieses Modell hat keine einstellbare Denktiefe.")).font(.subheadline).foregroundStyle(.muted)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 4) {
                        step(nil, "Auto")
                        ForEach(depths, id: \.self) { step($0, $0.name) }
                    }
                    .padding(5).background(Color.sunken, in: .capsule)
                }
                .scrollClipDisabled()
                Text(choice.depth?.hint ?? t("Lukas decides by task: brief for quick questions, deep for hard ones.", "Lukas entscheidet je Aufgabe: kurz bei schnellen Fragen, gründlich bei schweren."))
                    .font(.footnote).foregroundStyle(.muted).contentTransition(.opacity)
            }
            if advanced, let used = chat.lastUsed {
                let name = all.model(used.model)?.name ?? ModelChoice.shortName(used.model)
                let place: String? = used.ownServer ? t("on your own server", "auf deinem eigenen Server") : nil
                let parts: [String?] = [t("Last used: ", "Zuletzt benutzt: ") + name, used.depth?.name, place]
                Text(parts.compactMap { $0 }.joined(separator: " · "))
                    .font(.footnote).foregroundStyle(.muted)
            }
        }
    }

    private func step(_ depth: ThinkingDepth?, _ name: String) -> some View {
        let isChosen = choice.depth == depth
        return Button {
            lastTap = still ? nil : UUID()
            choose(ModelChoice(model: choice.model, depth: depth))
        } label: {
            Text(name).font(.subheadline.weight(isChosen ? .bold : .medium)).foregroundStyle(isChosen ? Color.onGlow : .ink)
                .padding(.horizontal, 15).frame(minHeight: 44)
                .background { if isChosen { Capsule().fill(Color.glow).matchedGeometryEffect(id: "depth", in: space) } }
                .overlay {
                    if !still, let depth, depth == .high || depth == .xhigh || depth == .max {
                        DepthFlare(level: depth, tap: isChosen ? lastTap : nil)
                            .allowsHitTesting(false).accessibilityHidden(true)
                    }
                }
                .contentShape(.capsule)
        }
        .buttonStyle(.plain).accessibilityAddTraits(isChosen ? .isSelected : []).accessibilityIdentifier("depth-\(depth?.rawValue ?? "auto")")
    }

    private func row(_ spec: String?, _ name: String, _ hint: String, _ symbol: String) -> some View {
        let isChosen = choice.model == spec
        return Button {
            lastTap = nil
            choose(all.choosing(spec, in: choice))
        } label: {
            HStack(spacing: 13) {
                RowSymbol(name: symbol, color: isChosen ? .onGlow : .glowText, surface: isChosen ? .glow : .glowSoft)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading)
                    Text(hint).font(.caption).foregroundStyle(.muted).multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
                if isChosen { Image(systemName: "checkmark").font(.subheadline.weight(.bold)).foregroundStyle(.glowText).transition(.scale.combined(with: .opacity)) }
            }
            .padding(.leading, 9).padding(.trailing, 16).padding(.vertical, 9).cardSurface(20).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(isChosen ? .isSelected : [])
    }

    private var searchField: some View {
        HStack(spacing: 9) {
            Image(systemName: "magnifyingglass").foregroundStyle(.muted)
            TextField(t("Search models", "Modelle suchen"), text: $search).focused($searching).autocorrectionDisabled().textInputAutocapitalization(.never)
        }
        .padding(.horizontal, 15).frame(minHeight: 46).background(Color.sunken, in: .capsule)
    }
}

/// Only taps trigger the light. Loading a saved choice never starts an animation.
private struct DepthFlare: View {
    let level: ThinkingDepth
    let tap: UUID?

    var body: some View {
        let duration = level == .high ? 0.58 : level == .xhigh ? 0.82 : 1.05
        return Color.clear.keyframeAnimator(initialValue: 0.0, trigger: tap) { _, progress in
            if tap != nil, progress > 0, progress < 1 {
                DepthLights(level: level, progress: progress)
                    .opacity(min(1, progress * 10, (1 - progress) * 5))
            }
        } keyframes: { _ in
            KeyframeTrack {
                LinearKeyframe(0.0, duration: 0.01)
                LinearKeyframe(1.0, duration: duration)
            }
        }
    }
}

/// Pass values out of the keyframe closure. SwiftUI draws the view on the main actor.
private struct DepthLights: View {
    let level: ThinkingDepth
    let progress: Double

    nonisolated init(level: ThinkingDepth, progress: Double) {
        self.level = level
        self.progress = progress
    }

    var body: some View {
        let wave = level == .high ? progress : min(1, max(0, (progress - 0.14) * 1.5))
        let spin = 1 - pow(1 - progress, 2)
        return ZStack {
            if level != .xhigh {
                Capsule().stroke(Color.glow, lineWidth: 2)
                    .shadow(color: .glow, radius: 4)
                    .padding(-8 * wave)
                    .opacity(1 - wave)
            }
            if level != .high {
                let trail: [Color] = level == .max
                    ? [.glowText, .glow, .white, .glow, .glowText]
                    : [.clear, .clear, .glow, .glowText, .white, .clear]
                let colors = Array(repeating: trail, count: level == .max ? 3 : 2).flatMap { $0 }
                Capsule().stroke(AngularGradient(colors: colors, center: .center, angle: .degrees(360 * spin)), lineWidth: 3)
                    .shadow(color: .glow, radius: 3).padding(-1)
            }
            if level == .max { stars(progress) }
        }
    }

    private func stars(_ progress: Double) -> some View {
        GeometryReader { area in
            ForEach(0..<8, id: \.self) { i in
                let angle = CGFloat(i) * .pi / 4
                let phase = min(1, max(0, (progress - (i.isMultiple(of: 2) ? 0.19 : 0.12)) / 0.68))
                let radius = CGFloat(13 * phase)
                Image(systemName: "sparkle")
                    .font(.system(size: 12))
                    .foregroundStyle(Color.glowText)
                    .shadow(color: .glow, radius: 2)
                    .scaleEffect(sin(phase * .pi))
                    .position(x: area.size.width / 2 + (area.size.width / 2 + radius) * cos(angle),
                              y: area.size.height / 2 + (area.size.height / 2 + radius) * sin(angle))
            }
        }
    }
}
