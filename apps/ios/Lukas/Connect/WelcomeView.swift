// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct WelcomeView: View {
    @Environment(AppState.self) private var app

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 24)
            FaceView(expression: .happy).frame(maxWidth: 190)
            Text("L.U.K.A.S.").font(.largeTitle.bold()).padding(.top, 26)
            Text(t("Your own assistant on your own server. Chat with it, decide what it may do, and stop it at any time.",
                   "Dein eigener Assistent auf deinem eigenen Server. Schreib mit ihm, entscheide, was er darf, und halte ihn jederzeit an."))
                .multilineTextAlignment(.center).foregroundStyle(.muted).padding(.top, 10).padding(.horizontal, 8)
            Spacer(minLength: 24)
            VStack(spacing: 12) {
                Button(t("Connect my Lukas", "Meinen Lukas verbinden")) { app.isConnecting = true }
                    .buttonStyle(.limeWide).accessibilityIdentifier("connect")
                Button(t("Look around first", "Erst umsehen")) { app.startDemo() }
                    .buttonStyle(.quietWide).accessibilityIdentifier("demo")
                Text(t("The demo works without a server. Its data is invented.", "Die Demo läuft ohne Server. Ihre Daten sind erfunden."))
                    .font(.footnote).foregroundStyle(.muted).padding(.top, 2)
                HStack(spacing: 18) {
                    Link(t("Set up a server", "Server einrichten"), destination: Links.setup)
                    Link(t("Privacy", "Datenschutz"), destination: Links.privacy)
                }
                .font(.footnote.weight(.medium)).padding(.top, 8)
            }
        }
        .padding(.horizontal, 26).padding(.bottom, 18)
        .foregroundStyle(.ink)
    }
}

enum Links {
    static let setup = URL(string: "https://github.com/issahareb/Lukas_autonom#readme")!
    static let source = URL(string: "https://github.com/issahareb/Lukas_autonom")!
    static let privacy = URL(string: "https://hareb.digital/lukas-app/datenschutz")!
    static let support = URL(string: "https://hareb.digital/lukas-app")!
    static let mail = "kontakt@hareb.digital"
}
