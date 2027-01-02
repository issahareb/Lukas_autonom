// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

/// This card lives in the same conversation as the question, including after relaunch.
struct CloudTaskCard: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    let chat: ChatModel
    let task: CloudPlanTask
    @State private var checking = false

    private var visible: Bool {
        phase == .active && UIApplication.shared.applicationState == .active &&
        !app.isLocked && !app.isSignedOut && app.chat === chat && chat.cloudTask === task &&
        app.tab == .chat && !app.showsChats && !app.showsTools
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(t("ChatGPT plan · Lukas Cloud", "ChatGPT-Abo · Lukas-Cloud"), systemImage: "cloud")
                .font(.subheadline.weight(.semibold))
            Text(task.progress.isEmpty
                 ? t("Waiting for confirmation. Keep Lukas open.", "Warte auf Bestätigung. Lass Lukas geöffnet.")
                 : task.progress)
                .font(.footnote).foregroundStyle(.muted)
            if let warning = task.warning { Text(warning).font(.footnote).foregroundStyle(.warn) }
            if let item = task.action {
                Divider()
                Text(t("Review this action", "Diese Aktion prüfen")).font(.headline)
                Text(verbatim: item.text).font(.footnote.monospaced()).textSelection(.enabled)
                HStack {
                    Button(t("Allow once", "Einmal erlauben")) { choose(item, allow: true) }
                        .buttonStyle(.borderedProminent).accessibilityIdentifier("cloud-plan-approve")
                    Button(t("Decline", "Ablehnen"), role: .destructive) { choose(item, allow: false) }
                        .buttonStyle(.bordered).accessibilityIdentifier("cloud-plan-deny")
                }
                .disabled(checking || task.deciding || !visible)
            }
        }
        .padding(14).cardSurface(20).privacySensitive()
        .opacity(visible ? 1 : 0).allowsHitTesting(visible).accessibilityHidden(!visible)
    }

    private func choose(_ item: PlanAction, allow: Bool) {
        guard visible, !checking, item == task.action else { return }
        checking = true
        Task { @MainActor in
            defer { checking = false }
            if allow, app.confirmsWithFaceID {
                guard await AppState.isOwner(t("Confirm this action", "Diese Aktion bestätigen")) else { return }
            }
            guard visible, item == task.action else { return }
            await task.decide(item, approved: allow)
        }
    }
}
