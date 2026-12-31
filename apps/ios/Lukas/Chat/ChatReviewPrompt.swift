// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import StoreKit
import SwiftUI

/// Keep StoreKit and its Message type out of the conversation view.
struct ChatReviewPrompt: ViewModifier {
    @Environment(AppState.self) private var app
    @Environment(\.requestReview) private var requestReview
    @Environment(\.scenePhase) private var phase
    @State private var scheduled: Int?

    let chat: ChatModel
    let quiet: Bool
    let waitingOnSkill: Bool

    private var eligible: Bool {
        guard quiet, phase == .active, app.chat === chat, chat.isInView,
              !app.isDemo, !app.isSignedOut, !app.isLocked, !app.isMeeting,
              !app.showsPlans, !app.showsChats, !app.showsTools, !app.asksForNews else { return false }
        if app.isHosted {
            guard let account = app.account, account.guest == nil else { return false }
        }
        return true
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: chat.confirmedAnswers) { before, after in
                let ready = app.reviewCadence.consider(from: before, to: after, eligible: eligible)
                scheduled = ready ? after : nil
            }
            .onChange(of: eligible) { _, allowed in
                if !allowed { scheduled = nil }
            }
            .onDisappear { scheduled = nil }
            .task(id: waitingOnSkill ? nil : scheduled) {
                // A simulator would show a development prompt during automated walks.
                #if !targetEnvironment(simulator)
                guard !waitingOnSkill, let answer = scheduled else { return }
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                guard !Task.isCancelled, scheduled == answer, chat.confirmedAnswers == answer,
                      !waitingOnSkill, eligible, let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
                      app.reviewCadence.claim(version: version) else { return }
                app.diagnostics.record(.reviewRequested)
                requestReview()
                #endif
            }
    }
}
