// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

extension AppState {
    /// An independent device profile exists before Lukas sign-in. A hosted
    /// profile is not usable until the account has actually been resolved.
    var directProfile: String? {
        if service == nil { return DirectPlanProof.digest("standalone.v1") }
        guard !isDemo, let cloud, let account else { return nil }
        return DirectPlanProof.digest("hosted.v1\0" + cloud.address.url.absoluteString + "\0" + account.id.uuidString)
    }

    var directPlanScope: String? { isSignedOut ? nil : directProfile }
}

/// A single owner across welcome, settings and composer prevents concurrent
/// sheets rotating a grant or overwriting another copy of the local journal.
@MainActor @Observable
final class DirectPlanBridge {
    private(set) var owner: UUID?
    private(set) var presented: DirectPlan?
    private var opening: Task<Void, Never>?

    var selected: Bool { presented?.selected == true }

    func match(_ app: AppState) {
        if presented?.scope != app.directPlanScope { close() }
        guard app.isHosted, let scope = app.directPlanScope, presented == nil,
              DirectPlan.wasSelected(scope) else { return }
        presented = DirectPlan(app: app, scope: scope)
    }

    func open(app: AppState, source: UUID) {
        guard owner == nil, opening == nil, !app.isLocked, let scope = app.directPlanScope else { return }
        opening = Task { @MainActor in
            defer { if !Task.isCancelled { opening = nil } }
            if app.service == nil {
                let restored: Bool
                do { restored = try DirectPlanAuth(scope: scope).status() != nil }
                catch { restored = true }
                if restored {
                    guard await AppState.isOwner(t("Open your private chat", "Deinen privaten Chat öffnen")) else { return }
                }
            }
            guard !Task.isCancelled, owner == nil, !app.isLocked, app.directPlanScope == scope else { return }
            if let presented, presented.scope != scope { return }
            if presented == nil { presented = DirectPlan(app: app, scope: scope) }
            owner = source
        }
    }

    func dismiss(_ source: UUID) {
        guard owner == source else { return }
        owner = nil
        // Dismissing a payment selector never creates, replaces or clears a chat.
        if presented?.busy == true || (presented?.localChat != nil && presented?.running == false) { close() }
    }

    func close() {
        opening?.cancel()
        opening = nil
        let session = presented
        presented = nil
        owner = nil
        session?.close()
    }

    func forget(_ scope: String?) {
        close()
        guard let scope else { return }
        DirectPlan.clearSelection(scope)
        DirectPlanAuth.forget(scope: scope)
        try? DirectPlanStore(scope: scope).erase()
    }
}

struct DirectPlanEntry: View {
    @Environment(AppState.self) private var app
    @State private var source = UUID()
    var compact = false

    var body: some View {
        let bridge = app.directPlan
        let remote = bridge.selected && bridge.presented?.useCloud == true
        let title = remote ? t("ChatGPT plan in Lukas Cloud", "ChatGPT-Abo in der Lukas-Cloud") :
            (bridge.selected ? t("ChatGPT plan", "ChatGPT-Abo") : t("Lukas allowance", "Lukas-Kontingent"))
        Button { bridge.open(app: app, source: source) } label: {
            if compact {
                HStack(spacing: 3) {
                    Text(bridge.selected ? "ChatGPT" : "Lukas")
                    Image(systemName: remote ? "cloud.fill" : "chevron.down").font(.caption2)
                }
                .font(.caption.weight(.semibold)).foregroundStyle(.glowText)
                .lineLimit(1).minimumScaleFactor(0.7)
                .frame(width: 78, height: 32).background(Color.glow.opacity(0.12), in: Capsule())
                .frame(height: 44).contentShape(.rect)
            } else {
                HStack(spacing: 12) {
                    RowSymbol(name: app.isHosted ? "arrow.left.arrow.right" : "iphone")
                    VStack(alignment: .leading, spacing: 3) {
                        Text(app.isHosted ? t("Chat usage", "Chat-Abrechnung") : t("Use your ChatGPT plan", "ChatGPT-Abo nutzen"))
                            .font(.headline)
                        Text(app.isHosted ? title : t("On this iPhone, no server of your own", "Auf diesem iPhone, ohne eigenen Server"))
                            .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(.muted)
                }
                .padding(12).cardSurface(20).contentShape(.rect)
            }
        }
        .buttonStyle(.plain)
        .disabled(app.directPlanScope == nil || app.isLocked || bridge.owner != nil)
        .accessibilityLabel(app.isHosted ? t("Change chat usage. ", "Chat-Abrechnung wechseln. ") + title :
                            t("Use your ChatGPT plan on this iPhone", "ChatGPT-Abo auf diesem iPhone nutzen"))
        .accessibilityIdentifier("direct-plan-entry")
        .sheet(item: Binding(get: { bridge.owner == source ? bridge.presented : nil }, set: { value in
            if value == nil { bridge.dismiss(source) }
        })) { session in
            DirectPlanView(plan: session)
                .environment(app)
                .id(session.id)
                .onDisappear {
                    if bridge.presented === session { bridge.dismiss(source) }
                }
        }
    }
}
