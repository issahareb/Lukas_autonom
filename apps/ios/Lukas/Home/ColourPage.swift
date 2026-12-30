// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Which colour Lukas wears. He stands above it and changes with every tap.
struct ColourPage: View {
    @Environment(AppState.self) private var app
    @State private var face = FaceExpression.happy
    @State private var calm: Task<Void, Never>?

    /// The dashboard offers the same ones (accent-setting.tsx).
    private static var choices: [(hex: UInt32, name: String)] {
        [(Accent.iceHex, t("Ice blue", "Eisblau")), (0xA8E6C3, t("Mint", "Mint")), (0xC8F04A, t("Lime", "Limette")), (0xFFD27A, t("Honey", "Honig")),
         (0xFF9E8A, t("Coral", "Koralle")), (0xFFB0D0, t("Rose", "Rose")), (0xCDB4FF, t("Lilac", "Flieder")), (0xF2F2EE, t("White", "Weiß"))]
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 26) {
                HeadView(expression: face, plays: true).frame(width: 190, height: 190)
                    .padding(.vertical, 26).frame(maxWidth: .infinity)
                    .background(Color.stage, in: .rect(cornerRadius: 32, style: .continuous))
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 18) {
                    ForEach(Self.choices, id: \.hex) { choice in tile(choice.hex, choice.name) }
                }
                ColorPicker(t("Your own colour", "Eigene Farbe"), selection: own, supportsOpacity: false)
                    .fontWeight(.medium).padding(.horizontal, 18).frame(minHeight: 56)
                    .background(Color.sunken, in: .rect(cornerRadius: 22, style: .continuous))
                Text(app.isHosted || app.isDemo
                     ? t("Very dark colours are lightened so that his eyes stay visible. The choice is kept on this iPhone.", "Sehr dunkle Farben werden aufgehellt, damit seine Augen sichtbar bleiben. Die Wahl bleibt auf diesem iPhone.")
                     : t("Very dark colours are lightened so that his eyes stay visible. Your dashboard takes on the colour too.", "Sehr dunkle Farben werden aufgehellt, damit seine Augen sichtbar bleiben. Dein Dashboard übernimmt die Farbe."))
                    .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.center)
            }
            .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 32)
            .animation(.smooth(duration: 0.35), value: app.colour)
        }
        .background(Color.paper).solidTopEdge().floatingBottom {}
        .navigationTitle(t("Lukas’ colour", "Lukas’ Farbe")).navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.selection, trigger: app.colour)
        .onDisappear { calm?.cancel() }
    }

    private func tile(_ hex: UInt32, _ name: String) -> some View {
        let isWorn = app.colour == hex
        return Button {
            app.choose(colour: hex)
            face = .delighted
            calm?.cancel()
            calm = Task { try? await Task.sleep(for: .seconds(1.4)); if !Task.isCancelled { face = .happy } }
        } label: {
            VStack(spacing: 8) {
                Circle().fill(Color(uiColor: UIColor(hex: hex))).frame(width: 50, height: 50)
                    .overlay { Circle().strokeBorder(.black.opacity(0.1)) }
                    .overlay { if isWorn { Image(systemName: "checkmark").font(.headline.weight(.bold)).foregroundStyle(.black.opacity(0.8)).transition(.scale.combined(with: .opacity)) } }
                    .padding(5)
                    .overlay { Circle().strokeBorder(isWorn ? Color.ink : .clear, lineWidth: 2.5) }
                Text(name).font(.footnote.weight(isWorn ? .semibold : .regular)).foregroundStyle(.ink).lineLimit(1).minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore).accessibilityLabel(name).accessibilityAddTraits(isWorn ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("colour-\(name)")
    }

    private var own: Binding<Color> {
        Binding { Color(uiColor: UIColor(hex: app.colour)) } set: { app.choose(colour: UIColor($0).hex) }
    }
}
