// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct WelcomeView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 0) {
                    hero(face: min(250, space.size.height * 0.32))
                    choices
                }
                .frame(minHeight: space.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .foregroundStyle(.ink)
    }

    private func hero(face: CGFloat) -> some View {
        VStack(spacing: 0) {
            Spacer(minLength: 12)
            HeadView(expression: .happy, plays: true).frame(width: face, height: face)
            Text("L.U.K.A.S.").font(.system(.largeTitle, weight: .black)).accessibilityLabel("Lukas").padding(.top, 14)
            Text(isHosted ? t("Your personal assistant. He writes, calculates, plans, looks things up and remembers what matters to you.",
                              "Dein persönlicher Assistent. Er schreibt, rechnet, plant, schlägt nach und merkt sich, was dir wichtig ist.")
                          : t("Your own assistant on your own server. Chat with it, decide what it may do, and stop it at any time.",
                              "Dein eigener Assistent auf deinem eigenen Server. Schreib mit ihm, entscheide, was er darf, und halte ihn jederzeit an."))
                .multilineTextAlignment(.center).padding(.top, 10)
            Spacer(minLength: 30)
        }
        .foregroundStyle(.onLime).padding(.horizontal, 30).frame(maxWidth: .infinity, maxHeight: .infinity)
        // Reaches up behind the status bar, also when the page is pulled down.
        .background { UnevenRoundedRectangle(bottomLeadingRadius: 44, bottomTrailingRadius: 44, style: .continuous).fill(Color.lime).padding(.top, -600) }
    }

    private var isHosted: Bool { AppState.hosted != nil }

    @ViewBuilder private var choices: some View {
        if isHosted {
            VStack(spacing: 10) {
                SignInChoices()
                HStack(spacing: 6) {
                    Button { app.startDemo() } label: { small(t("Look around first", "Erst umsehen")) }.accessibilityIdentifier("demo")
                    Button { app.isConnecting = true } label: { small(t("My own server", "Eigener Server")) }.accessibilityIdentifier("connect")
                    Link(destination: Links.privacy) { small(t("Privacy", "Datenschutz")) }
                }
                .buttonStyle(.plain).foregroundStyle(.olive)
            }
            .padding(.horizontal, 24).padding(.top, 24).padding(.bottom, 6)
        } else { ownServer }
    }

    private var ownServer: some View {
        VStack(spacing: 12) {
            Button(t("Connect my Lukas", "Meinen Lukas verbinden")) { app.isConnecting = true }
                .buttonStyle(.inkWide).accessibilityIdentifier("connect")
            Button(t("Look around first", "Erst umsehen")) { app.startDemo() }
                .buttonStyle(.quietWide).accessibilityIdentifier("demo")
            Text(t("The demo works without a server. Its data is invented.", "Die Demo läuft ohne Server. Ihre Daten sind erfunden."))
                .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.center).padding(.top, 2)
            HStack(spacing: 6) {
                Link(destination: Links.setup) { small(t("Set up a server", "Server einrichten")) }
                Link(destination: Links.privacy) { small(t("Privacy", "Datenschutz")) }
            }
        }
        .padding(.horizontal, 24).padding(.top, 26).padding(.bottom, 6)
    }

    /// Small text, but large enough to hit.
    private func small(_ text: String) -> some View {
        Text(text).font(.footnote.weight(.medium)).padding(.horizontal, 10).frame(minHeight: 44).contentShape(.rect)
    }
}

enum Links {
    static let setup = URL(string: "https://github.com/issahareb/Lukas_autonom#readme")!
    static let source = URL(string: "https://github.com/issahareb/Lukas_autonom")!
    static let privacy = URL(string: "https://hareb.digital/lukas-app/datenschutz")!
    /// Apple's standard terms for apps. The App Store asks for them beside every subscription.
    static let terms = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
    static let support = URL(string: "https://hareb.digital/lukas-app")!
    static let mail = "kontakt@hareb.digital"
}
