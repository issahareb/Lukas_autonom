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

    func open(app: AppState, source: UUID, draft: String) {
        guard owner == nil, opening == nil, !app.isLocked, let scope = app.directPlanScope else { return }
        opening = Task { @MainActor in
            defer { if !Task.isCancelled { opening = nil } }
            // Returning to a standalone chat must never expose an existing
            // profile simply by signing out of a different Lukas account.
            if app.service == nil {
                let restored: Bool
                do { restored = try DirectPlanAuth(scope: scope).status() != nil }
                catch { restored = true }
                if restored {
                    guard await AppState.isOwner(t("Open your private ChatGPT chat", "Deinen privaten ChatGPT-Chat öffnen")) else { return }
                }
            }
            guard !Task.isCancelled, owner == nil, !app.isLocked, app.directPlanScope == scope else { return }
            if let presented, presented.scope != scope { return }
            owner = source
            if presented != nil { return }
            presented = DirectPlan(app: app, scope: scope, draft: draft)
        }
    }

    func dismiss(_ source: UUID) {
        guard owner == source else { return }
        if presented?.mayContinue == true { owner = nil }
        else { close() }
    }

    func completed(_ plan: DirectPlan) {
        if owner == nil && presented === plan { close() }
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
        DirectPlanAuth.forget(scope: scope)
        try? DirectPlanStore(scope: scope).erase()
    }
}

struct DirectPlanEntry: View {
    @Environment(AppState.self) private var app
    @State private var source = UUID()
    var compact = false
    var draft = ""

    var body: some View {
        let bridge = app.directPlan
        Button { bridge.open(app: app, source: source, draft: draft) } label: {
            if compact {
                Text(bridge.presented?.running == true ? "ChatGPT …" : "ChatGPT").font(.caption.weight(.semibold))
                    .foregroundStyle(.glowText).lineLimit(1).minimumScaleFactor(0.7)
                    .frame(width: 68, height: 32).background(Color.glow.opacity(0.12), in: Capsule())
                    .frame(height: 44).contentShape(.rect)
            } else {
                HStack(spacing: 12) {
                    RowSymbol(name: "iphone")
                    VStack(alignment: .leading, spacing: 3) {
                        Text(bridge.presented?.running == true
                             ? t("ChatGPT task running", "ChatGPT-Auftrag läuft")
                             : t("Use your ChatGPT plan", "ChatGPT-Abo nutzen")).font(.headline)
                        Text(t("Directly on this iPhone, no server of your own", "Direkt auf diesem iPhone, ohne eigenen Server"))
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
        .accessibilityLabel(t("Use your ChatGPT plan on this iPhone", "ChatGPT-Abo auf diesem iPhone nutzen"))
        .accessibilityIdentifier("direct-plan-entry")
        .sheet(item: Binding(get: { bridge.owner == source ? bridge.presented : nil }, set: { value in
            if value == nil { bridge.dismiss(source) }
        })) { session in
            DirectPlanView(plan: session, draft: session.initialDraft)
                .environment(app)
                .id(session.id)
                .onDisappear {
                    if bridge.presented === session { bridge.dismiss(source) }
                }
        }
    }
}
