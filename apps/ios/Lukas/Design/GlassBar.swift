// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The bar at the bottom: one tile of glass that floats over the content.
/// A drop of his light marks the open page and flows to the next one.
struct GlassBar: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var space
    @State private var isTyping = false

    var body: some View {
        Group {
            if !isTyping {
                HStack(spacing: 4) {
                    item(.chat, "Chat", "bubble.left.fill", "tab-chat")
                    // The hosted Lukas does nothing outside, so nothing waits for a yes there. What counts are finished jobs.
                    if app.isHosted { item(.inbox, t("Memory", "Gedächtnis"), "brain.fill", "tab-memory", count: app.news) }
                    else { item(.inbox, t("Inbox", "Posteingang"), "tray.fill", "tab-inbox", count: app.inbox?.count ?? 0) }
                    item(.lukas, "Lukas", "slider.horizontal.3", "tab-lukas")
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

    private func item(_ tab: AppState.Tab, _ title: String, _ symbol: String, _ name: String, count: Int = 0) -> some View {
        let isOpen = app.tab == tab
        return Button { app.tab = tab } label: {
            VStack(spacing: 3) {
                Image(systemName: symbol).font(.system(size: 19, weight: .semibold)).frame(height: 23)
                    .overlay(alignment: .topTrailing) { if count > 0 { badge(count) } }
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
        .accessibilityLabel(title).accessibilityValue(count > 0 ? t("\(count) waiting", "\(count) offen") : "")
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

    private func badge(_ count: Int) -> some View {
        Text(count > 99 ? "99+" : "\(count)").font(.system(size: 11, weight: .bold)).monospacedDigit().foregroundStyle(.onGlow)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Color.spark, in: .capsule).offset(x: 13, y: -6)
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
