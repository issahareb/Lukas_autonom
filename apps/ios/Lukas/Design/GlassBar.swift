// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The bar at the bottom: home, what Lukas works towards, and everything else behind the tools.
/// One tile of glass that floats over the content. A drop of his light marks the open page and flows to the next one.
struct GlassBar: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var space
    @State private var isTyping = false

    var body: some View {
        Group {
            if !isTyping {
                HStack(spacing: 4) {
                    item(0, t("Home", "Start"), "house.fill", "tab-home", isNew: app.tab != .chat && (app.conversations?.news ?? 0) > 0) { app.goHome() }
                    // The hosted Lukas has jobs instead of goals. Finished ones count, and goals that wait for a decision.
                    item(1, app.isHosted ? t("Jobs", "Aufträge") : t("Goals", "Ziele"), app.isHosted ? "clock.fill" : "target", "tab-goals", count: app.isHosted ? app.news : app.goals?.decisions ?? 0) { app.tab = .goals }
                    item(2, app.showsTools ? t("Close tools", "Schließen") : t("Tools", "Werkzeuge"), app.showsTools ? "xmark" : "square.grid.2x2.fill", "tab-tools", count: app.showsTools ? 0 : app.waiting) {
                        withAnimation(reduceMotion ? .easeInOut(duration: 0.2) : .spring(duration: 0.42, bounce: 0.2)) { app.showsTools.toggle() }
                    }
                }
                .padding(5)
                .glassTile(.capsule)
                .padding(.horizontal, 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .accessibilityElement(children: .contain).accessibilityAddTraits(.isTabBar)
            }
        }
        // The keyboard takes the place of the bar.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in withAnimation(.smooth(duration: 0.25)) { isTyping = true } }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in withAnimation(.smooth(duration: 0.25)) { isTyping = false } }
    }

    private func item(_ place: Int, _ title: String, _ symbol: String, _ name: String, count: Int = 0, isNew: Bool = false, _ action: @escaping () -> Void) -> some View {
        let isOpen = app.tab.place == place
        return Button(action: action) {
            VStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: 19, weight: .semibold)).frame(height: 23).contentTransition(.symbolEffect(.replace))
                    .overlay(alignment: .topTrailing) {
                        if count > 0 { CountBadge(count: count).offset(x: 13, y: -6) } else if isNew { NewDot().offset(x: 7, y: -3) }
                    }
                Text(title).font(.caption2.weight(isOpen ? .bold : .semibold)).lineLimit(1)
            }
            .foregroundStyle(isOpen ? Color.onGlow : .ink)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background { if isOpen { drop.matchedGeometryEffect(id: "open", in: space) } }
            .contentShape(.capsule)
        }
        .buttonStyle(.plain)
        .animation(reduceMotion ? nil : .bouncy(duration: 0.42, extraBounce: 0.06), value: app.tab)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .accessibilityLabel(title).accessibilityValue(count > 0 ? t("\(count) waiting", "\(count) offen") : isNew ? t("New answer", "Neue Antwort") : "")
        .accessibilityAddTraits(isOpen ? .isSelected : []).accessibilityIdentifier(name)
        .accessibilityShowsLargeContentViewer { Label(title, systemImage: symbol) }
    }

    /// His colour with light from above, like a drop on the glass.
    private var drop: some View {
        Capsule()
            .fill(LinearGradient(colors: [.glow.opacity(0.82), .glow], startPoint: .top, endPoint: .bottom))
            .overlay { Capsule().strokeBorder(LinearGradient(colors: [.white.opacity(0.85), .white.opacity(0.08)], startPoint: .top, endPoint: .bottom)) }
            .shadow(color: .glow.opacity(0.22), radius: 7, y: 2)
    }
}

/// An answer nobody has read yet.
struct NewDot: View {
    var body: some View { Circle().fill(Color.spark).frame(width: 9, height: 9) }
}

/// Lukas is working here right now.
struct WorkingDot: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var isWide = false
    var body: some View {
        Circle().fill(Color.glowText).frame(width: 8, height: 8)
            .background { Circle().fill(Color.glow).scaleEffect(isWide ? 2.6 : 1).opacity(isWide ? 0 : 0.8) }
            .scaleEffect(isWide || still ? 1 : 0.8)
            .onAppear { if !still { withAnimation(.easeOut(duration: 1.3).repeatForever(autoreverses: false)) { isWide = true } } }
    }
}

extension View {
    /// Glass with an edge that catches the light, so that it is visible on a white page too.
    func glassTile(_ shape: some InsettableShape) -> some View {
        glass(shape, tint: .glow.opacity(0.08), interactive: true)
            .overlay {
                shape.strokeBorder(LinearGradient(stops: [.init(color: .white.opacity(0.95), location: 0), .init(color: .white.opacity(0.15), location: 0.45), .init(color: .glow.opacity(0.4), location: 1)],
                                                  startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.2).allowsHitTesting(false)
            }
    }

    /// What floats at the bottom of a page, over a soft light the glass can bend. Text fades out before it reaches the edge.
    func floatingBottom(works: Bool = false, @ViewBuilder _ content: () -> some View) -> some View {
        safeAreaInset(edge: .bottom, spacing: 0) {
            // The bar itself lies over all pages. This keeps its place free.
            VStack(spacing: 8) { content(); GlassBar().hidden() }
                .padding(.bottom, 2)
                .background(alignment: .bottom) {
                    LinearGradient(stops: [.init(color: .glowSoft.opacity(0), location: 0), .init(color: .glowSoft.opacity(0.35), location: 0.55), .init(color: .glow.opacity(0.13), location: 1)],
                                   startPoint: .top, endPoint: .bottom)
                        .background(LinearGradient(stops: [.init(color: .paper.opacity(0), location: 0), .init(color: .paper.opacity(0.9), location: 0.62), .init(color: .paper, location: 1)],
                                                   startPoint: .top, endPoint: .bottom))
                        .overlay { WorkLight(works: works) }
                        .padding(.top, -34).ignoresSafeArea(edges: .bottom).allowsHitTesting(false)
                }
        }
    }
}
