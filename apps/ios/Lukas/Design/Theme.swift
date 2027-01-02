// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Observation
import SwiftUI

/// The colour Lukas wears. Every view that shows it is drawn again when it changes.
@Observable final class Look: @unchecked Sendable {
    static let shared = Look()
    // Written on the main thread only.
    private(set) var accent = Accent(Accent.limeHex)
    @MainActor func wear(_ hex: UInt32) { let new = Accent(hex); if new != accent { accent = new } }
}

/// The colours of the dashboard (lukas-ui/src/index.css), light and dark.
extension Color {
    private init(_ light: UInt32, _ dark: UInt32) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
    private static var worn: Accent { Look.shared.accent }
    static let paper = Color(0xF8F8F7, 0x08090A)
    static let card = Color(0xFFFFFF, 0x151618)
    static let sunken = Color(0xEEEEED, 0x202124)
    static let ink = Color(0x161719, 0xF5F5F4)
    static let muted = Color(0x606268, 0xABADB3)
    static let line = Color(0xDEDFE1, 0x2C2E31)
    /// The light of his eyes: lime or the colour somebody chose for him.
    static var glow: Color { Color(worn.glow, worn.glow) }
    static var glowSoft: Color { Color(worn.soft, worn.darkSoft) }
    static let onGlow = Color(0x1D1E1B, 0x14161B)
    /// The same colour where it has to be read.
    static var glowText: Color { Color(worn.text, worn.darkText) }
    /// Large surfaces he stands on.
    static var stage: Color { Color(worn.stage, worn.darkStage) }
    static var stageBright: Color { Color(worn.stageBright, worn.darkStageBright) }
    static var stageDeep: Color { Color(worn.stageDeep, worn.darkStageDeep) }
    static let onStage = Color(0x1D1E1B, 0xF1EFE9)
    /// The next step. Colour belongs to him, so the button has none.
    static let action = Color(0x17181A, 0xF6F6F5)
    static let onAction = Color(0xFFFFFF, 0x131416)
    static let bad = Color(0xA8321F, 0xF0998A)
    static let warn = Color(0x82560A, 0xE6BE6E)
    static let warnSoft = Color(0xFBF0D9, 0x38301D)
    /// The bulb of his antenna.
    static let spark = Color(0xFF6A3D, 0xFF6A3D)
    /// The rows of a chart, always in this order. Checked for colour blindness, light and dark, like chat-figure.css.
    static let series = [Color(0x257DE0, 0x338CED), Color(0xF47230, 0xE76624), Color(0x00B894, 0x00A888), Color(0xF2A600, 0xD28E05)]
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
    }
    /// Without transparency. A colour beyond sRGB goes to its edge.
    var hex: UInt32 {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        getRed(&red, green: &green, blue: &blue, alpha: nil)
        return [red, green, blue].reduce(0) { $0 << 8 | UInt32((min(1, max(0, $1)) * 255).rounded()) }
    }
}

extension ShapeStyle where Self == Color {
    static var paper: Color { .paper }
    static var card: Color { .card }
    static var sunken: Color { .sunken }
    static var ink: Color { .ink }
    static var muted: Color { .muted }
    static var line: Color { .line }
    static var glow: Color { .glow }
    static var glowSoft: Color { .glowSoft }
    static var onGlow: Color { .onGlow }
    static var glowText: Color { .glowText }
    static var stage: Color { .stage }
    static var onStage: Color { .onStage }
    static var action: Color { .action }
    static var onAction: Color { .onAction }
    static var bad: Color { .bad }
    static var warn: Color { .warn }
    static var warnSoft: Color { .warnSoft }
    static var spark: Color { .spark }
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

    func cardSurface(_ radius: CGFloat = 22) -> some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        return background(Color.card, in: shape)
            .overlay { shape.strokeBorder(Color.line.opacity(0.78), lineWidth: 0.6).allowsHitTesting(false) }
    }

    /// The same compact section label in a list, a sheet or the home feed.
    func sectionCaption() -> some View {
        font(.subheadline.weight(.semibold))
            .foregroundStyle(.muted).textCase(nil)
            .accessibilityAddTraits(.isHeader)
    }
}

private struct HighlightApprovalKey: EnvironmentKey {
    static let defaultValue = false
}
extension EnvironmentValues {
    var highlightApproval: Bool {
        get { self[HighlightApprovalKey.self] }
        set { self[HighlightApprovalKey.self] = newValue }
    }
}

struct ActionButton: ButtonStyle {
    @Environment(\.highlightApproval) private var highlightApproval
    var wide = false
    var color: Color = .onAction
    @Environment(\.accessibilityReduceMotion) private var still
    var surface: Color = .action
    @Environment(\.isEnabled) private var isEnabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 22)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 50)
            .background(surface, in: .capsule)
            .overlay { if highlightApproval && isEnabled { ApprovalEdge(pending: true) } }
            .opacity(isEnabled ? (configuration.isPressed ? 0.75 : 1) : 0.45)
            .scaleEffect(configuration.isPressed && !still ? 0.985 : 1)
            .animation(still ? nil : .easeOut(duration: 0.14), value: configuration.isPressed)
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
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 50)
            .background(configuration.isPressed ? Color.sunken : .clear, in: .capsule)
            .overlay { Capsule().strokeBorder(Color.line) }
            .opacity(isEnabled ? 1 : 0.45)
    }
}

extension ButtonStyle where Self == ActionButton {
    static var action: ActionButton { ActionButton() }
    static var actionWide: ActionButton { ActionButton(wide: true) }
}
extension ButtonStyle where Self == QuietButton {
    static var quiet: QuietButton { QuietButton() }
    static var quietWide: QuietButton { QuietButton(wide: true) }
}

/// Lukas in his own light.
struct Portrait: View {
    var expression: FaceExpression = .happy
    let size: CGFloat
    var body: some View {
        HeadView(expression: expression, plays: true)
            .padding(size * 0.14).offset(y: size * 0.04)
            .frame(width: size, height: size)
            .background {
                Ellipse().fill(Color.glow.opacity(0.30))
                    .frame(width: size * 0.66, height: size * 0.09)
                    .blur(radius: size * 0.07).offset(y: size * 0.34)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
    }
}

/// Shared icon tile for cards and list rows.
struct RowSymbol: View {
    let name: String
    var color: Color = .glowText
    var surface: Color = .glowSoft
    var body: some View {
        Image(systemName: name).font(.body.weight(.medium)).foregroundStyle(color)
            .frame(width: 40, height: 40).background(surface, in: .rect(cornerRadius: 13, style: .continuous)).accessibilityHidden(true)
    }
}

/// Shared by the chat preview, the saved skill and the revision screen.
/// The symbol is decorative. VoiceOver reads the original step once.
struct SkillLines: View {
    let lines: [String]
    var trace = false

    var body: some View {
        VStack(alignment: .leading, spacing: trace ? 5 : 8) {
            ForEach(lines.indices, id: \.self) { index in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: trace ? "arrow.turn.down.right" : "circle.fill")
                        .font(trace ? .caption : .system(size: 5))
                        .baselineOffset(trace ? 0 : 3)
                        .foregroundStyle(trace ? Color.muted : Color.glowText)
                        .frame(width: trace ? 14 : 8)
                        .accessibilityHidden(true)
                    Text(lines[index]).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .font(trace ? .caption : .subheadline)
    }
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

extension View {
    /// Text that scrolls up ends at the bar. Without this it shines through the title.
    @ViewBuilder func solidTopEdge() -> some View {
        if #available(iOS 26, *) { scrollEdgeEffectStyle(.hard, for: .top) } else { self }
    }

    /// A short conversation starts at the top, a long one shows its end.
    @ViewBuilder func shortContentAtTop() -> some View {
        if #available(iOS 18, *) { defaultScrollAnchor(.top, for: .alignment) } else { self }
    }

    /// While the page follows an answer it glides to the end itself. The anchor would jump there first.
    @ViewBuilder func growing(smoothly: Bool) -> some View {
        if #available(iOS 18, *) { defaultScrollAnchor(smoothly ? nil : .bottom, for: .sizeChanges) } else { self }
    }

    /// Goes to the end whenever the page grows or the keyboard moves. Scrolling by hand stops it,
    /// and scrolling back to the end while Lukas still writes starts it again.
    @ViewBuilder func followingEnd(_ follows: Binding<Bool>, while writing: Bool, _ goToEnd: @escaping () -> Void) -> some View {
        if #available(iOS 18, *) {
            onScrollGeometryChange(for: CGSize.self) { CGSize(width: $0.containerSize.height - $0.contentInsets.bottom, height: $0.contentSize.height) } action: { _, _ in
                if follows.wrappedValue { goToEnd() }
            }
            .onScrollPhaseChange { _, phase, context in
                if phase == .interacting { follows.wrappedValue = false }
                let geometry = context.geometry
                let left = geometry.contentSize.height + geometry.contentInsets.bottom - geometry.contentOffset.y - geometry.containerSize.height
                if phase == .idle, writing, left < 40 { follows.wrappedValue = true }
            }
        } else { self }
    }
}

/// Device appearance follows iOS until a person selects a fixed theme.
enum Appearance: String {
    case system, light, dark

    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}
