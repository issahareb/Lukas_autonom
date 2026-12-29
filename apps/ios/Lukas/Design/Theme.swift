// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI

/// The colours of the dashboard (lukas-ui/src/index.css), light and dark.
extension Color {
    private init(_ light: UInt32, _ dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
    static let paper = Color(0xFEFEFC, 0x171815)
    static let card = Color(0xFFFFFF, 0x1F211C)
    static let sunken = Color(0xF3F3EE, 0x262822)
    static let ink = Color(0x1D1E1B, 0xECEBE3)
    static let muted = Color(0x575950, 0xA8AA9C)
    static let line = Color(0xE3E4DB, 0x33362E)
    static let lime = Color(0xD2F36F, 0xCBEC6B)
    static let limeSoft = Color(0xEFF9D3, 0x2A3318)
    static let onLime = Color(0x1D1E1B, 0x1D1E1B)
    static let olive = Color(0x4F642B, 0xB9D872)
    static let bad = Color(0xA8321F, 0xF0998A)
    static let warn = Color(0x82560A, 0xE6BE6E)
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
}

extension ShapeStyle where Self == Color {
    static var paper: Color { .paper }
    static var card: Color { .card }
    static var sunken: Color { .sunken }
    static var ink: Color { .ink }
    static var muted: Color { .muted }
    static var line: Color { .line }
    static var lime: Color { .lime }
    static var limeSoft: Color { .limeSoft }
    static var onLime: Color { .onLime }
    static var olive: Color { .olive }
    static var bad: Color { .bad }
    static var warn: Color { .warn }
}

extension View {
    /// Liquid glass where the system has it, a quiet material before that.
    @ViewBuilder func glass(_ shape: some Shape, tint: Color? = nil, interactive: Bool = false) -> some View {
        if #available(iOS 26, *) {
            glassEffect(.regular.tint(tint).interactive(interactive), in: shape)
        } else {
            background((tint ?? .card).opacity(tint == nil ? 0.55 : 0.85), in: shape)
                .background(.ultraThinMaterial, in: shape)
                .overlay { shape.stroke(Color.line, lineWidth: 0.5) }
                .shadow(color: .black.opacity(0.08), radius: 14, y: 5)
        }
    }

    func cardSurface(_ radius: CGFloat = 24) -> some View {
        background(Color.card, in: .rect(cornerRadius: radius, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color.line) }
    }
}

struct LimeButton: ButtonStyle {
    var wide = false
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(.onLime)
            .padding(.horizontal, 22)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 48)
            .background(Color.lime, in: .capsule)
            .opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.snappy(duration: 0.18), value: configuration.isPressed)
    }
}

struct QuietButton: ButtonStyle {
    var wide = false
    var color: Color = .ink
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(color)
            .padding(.horizontal, 20)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 48)
            .background(configuration.isPressed ? Color.sunken : .clear, in: .capsule)
            .overlay { Capsule().strokeBorder(Color.line) }
            .opacity(isEnabled ? 1 : 0.45)
    }
}

extension ButtonStyle where Self == LimeButton {
    static var lime: LimeButton { LimeButton() }
    static var limeWide: LimeButton { LimeButton(wide: true) }
}
extension ButtonStyle where Self == QuietButton {
    static var quiet: QuietButton { QuietButton() }
    static var quietWide: QuietButton { QuietButton(wide: true) }
}

/// One calm line for a problem, with a way on.
struct ProblemNote: View {
    let text: String
    var action: (title: String, run: () -> Void)?
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "exclamationmark.circle").foregroundStyle(.warn)
            Text(text).font(.subheadline).foregroundStyle(.ink).frame(maxWidth: .infinity, alignment: .leading)
            if let action { Button(action.title, action: action.run).font(.subheadline.weight(.semibold)) }
        }
        .padding(14)
        .background(Color.sunken, in: .rect(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
