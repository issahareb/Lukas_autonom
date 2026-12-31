// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// One chosen colour becomes everything that is Lukas: his eyes, his light, the tinted surfaces and the
/// links. Any colour may be chosen. Its hue stays, its lightness moves where it has to: his eyes shine
/// on black glass, and links stay readable on light and dark. The dashboard does the same sums
/// (lukas-ui/src/lib/accent.ts); accent-cases.json holds both to the same results.
public struct Accent: Equatable, Sendable, Codable {
    public var glow: UInt32
    public var soft, text, stage, stageBright, stageDeep: UInt32
    public var darkSoft, darkText, darkStage, darkStageBright, darkStageDeep: UInt32

    public static let iceHex: UInt32 = 0xA9C4FF
    public static let limeHex: UInt32 = 0xC8F04A
    /// The original blue artwork is also available as an explicit choice.
    public static let ice = Accent(glow: iceHex, soft: 0xEAF0FF, text: 0x3A5BC7, stage: 0xD6E2FF, stageBright: 0xF4F7FF, stageDeep: 0xB9CEFF,
                                   darkSoft: 0x232A3B, darkText: 0xB4CBFF, darkStage: 0x222A3E, darkStageBright: 0x3A4766, darkStageDeep: 0x171C2A)

    private init(glow: UInt32, soft: UInt32, text: UInt32, stage: UInt32, stageBright: UInt32, stageDeep: UInt32,
                 darkSoft: UInt32, darkText: UInt32, darkStage: UInt32, darkStageBright: UInt32, darkStageDeep: UInt32) {
        self.glow = glow; self.soft = soft; self.text = text; self.stage = stage; self.stageBright = stageBright; self.stageDeep = stageDeep
        self.darkSoft = darkSoft; self.darkText = darkText; self.darkStage = darkStage; self.darkStageBright = darkStageBright; self.darkStageDeep = darkStageDeep
    }

    public init(_ hex: UInt32) {
        guard hex != Self.iceHex else { self = .ice; return }
        let (lightness, chroma, hue) = Self.seen(hex)
        let eyes = min(0.95, max(0.76, lightness))
        func tint(_ l: Double, _ share: Double, _ most: Double) -> UInt32 { Self.shown(l, min(chroma * share, most), hue) }
        let soft = tint(0.955, 0.25, 0.03), darkSoft = tint(0.285, 0.35, 0.035)
        var written = min(lightness, 0.56), text = tint(written, 1.9, 0.17)
        while Self.contrast(text, soft) < 4.8 { written -= 0.01; text = tint(written, 1.9, 0.17) }
        var read = max(eyes, 0.8), darkText = tint(read, 1, 0.12)
        while Self.contrast(darkText, darkSoft) < 7 { read += 0.01; darkText = tint(read, 1, 0.12) }
        self.init(glow: Self.shown(eyes, chroma, hue), soft: soft, text: text, stage: tint(0.905, 0.5, 0.055), stageBright: tint(0.975, 0.15, 0.015), stageDeep: tint(0.85, 0.8, 0.08),
                  darkSoft: darkSoft, darkText: darkText, darkStage: tint(0.285, 0.4, 0.04), darkStageBright: tint(0.4, 0.55, 0.055), darkStageDeep: tint(0.23, 0.28, 0.028))
    }

    // MARK: As text, "#a9c4ff"

    public static func hex(_ text: String?) -> UInt32? {
        guard let text, text.utf8.count == 7, text.first == "#", text.dropFirst().allSatisfy(\.isHexDigit) else { return nil }
        return UInt32(text.dropFirst(), radix: 16)
    }
    public static func text(_ hex: UInt32) -> String { "#" + String(repeating: "0", count: 6 - String(hex, radix: 16).count) + String(hex, radix: 16) }

    // MARK: Colour as the eye sees it (OKLCH)

    private static func parts(_ hex: UInt32) -> [Double] {
        [16, 8, 0].map { shift in
            let v = Double(hex >> UInt32(shift) & 0xFF) / 255
            return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
    }

    private static func seen(_ hex: UInt32) -> (Double, Double, Double) {
        let c = parts(hex), r = c[0], g = c[1], b = c[2]
        let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
        let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
        let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
        let x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
        return (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, hypot(x, y), atan2(y, x))
    }

    private static func light(_ lightness: Double, _ chroma: Double, _ hue: Double) -> [Double] {
        let x = chroma * cos(hue), y = chroma * sin(hue)
        let l = pow(lightness + 0.3963377774 * x + 0.2158037573 * y, 3)
        let m = pow(lightness - 0.1055613458 * x - 0.0638541728 * y, 3)
        let s = pow(lightness - 0.0894841775 * x - 1.291485548 * y, 3)
        let red = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
        let green = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
        let blue = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
        return [red, green, blue]
    }

    /// The nearest colour a screen can show: the same hue and lightness, less strong if need be.
    private static func shown(_ lightness: Double, _ chroma: Double, _ hue: Double) -> UInt32 {
        func fits(_ c: Double) -> Bool { light(lightness, c, hue).allSatisfy { $0 >= -0.0001 && $0 <= 1.0001 } }
        var strong = chroma
        if !fits(strong) {
            var low = 0.0, high = chroma
            for _ in 0..<16 { let middle = (low + high) / 2; if fits(middle) { low = middle } else { high = middle } }
            strong = low
        }
        return light(lightness, strong, hue).reduce(0) { all, part in
            let v = min(1, max(0, part)), e = v <= 0.0031308 ? v * 12.92 : 1.055 * pow(v, 1 / 2.4) - 0.055
            return all << 8 | UInt32((255 * e).rounded())
        }
    }

    /// The contrast of WCAG, 1 to 21.
    public static func contrast(_ a: UInt32, _ b: UInt32) -> Double {
        func bright(_ hex: UInt32) -> Double { let c = parts(hex); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] + 0.05 }
        return max(bright(a), bright(b)) / min(bright(a), bright(b))
    }

    // MARK: Pictures

    /// Recolours his light in a drawn picture (RGBA, 8 bits each). Only ice blue is bluer than it is red:
    /// the shell, the glass and the orange of the antenna stay exactly as they are.
    public func recolour(_ pixels: UnsafeMutableBufferPointer<UInt8>) {
        guard glow != Self.iceHex else { return }
        let ice = Self.bytes(Self.iceHex), own = Self.bytes(glow), span = ice[2] - ice[0]
        for at in stride(from: 0, to: pixels.count - 3, by: 4) where pixels[at + 2] > pixels[at] {
            let share = min(1, (Double(pixels[at + 2]) - Double(pixels[at])) / span)
            for part in 0..<3 { pixels[at + part] = UInt8(min(255, max(0, (Double(pixels[at + part]) + share * (own[part] - ice[part])).rounded()))) }
        }
    }
    private static func bytes(_ hex: UInt32) -> [Double] { [16, 8, 0].map { Double(hex >> UInt32($0) & 0xFF) } }
}

extension Accent {
    /// iOS accepts only icon names compiled into the app. A nil name restores the primary icon.
    public enum Icon: String, CaseIterable, Sendable {
        case lime = "AppIcon", ice = "AppIconIce", mint = "AppIconMint", honey = "AppIconHoney"
        case coral = "AppIconCoral", rose = "AppIconRose", lilac = "AppIconLilac", white = "AppIconWhite"

        public var alternateName: String? { self == .lime ? nil : rawValue }

        public var hex: UInt32 {
            switch self {
            case .lime: Accent.limeHex
            case .ice: Accent.iceHex
            case .mint: 0xA8E6C3
            case .honey: 0xFFD27A
            case .coral: 0xFF9E8A
            case .rose: 0xFFB0D0
            case .lilac: 0xCDB4FF
            case .white: 0xF2F2EE
            }
        }

        public static func matching(_ hex: UInt32) -> Self {
            if let exact = allCases.first(where: { $0.hex == hex }) { return exact }
            // Compare the visible eye colours in OKLab, including across the hue boundary.
            let (l, c, h) = Accent.seen(Accent(hex).glow)
            if c < 0.02 { return .white }
            func distance(_ icon: Self) -> Double {
                let (light, chroma, hue) = Accent.seen(icon.hex)
                let dx = c * cos(h) - chroma * cos(hue)
                let dy = c * sin(h) - chroma * sin(hue)
                return (l - light) * (l - light) + dx * dx + dy * dy
            }
            return allCases.min { distance($0) < distance($1) } ?? .lime
        }
    }
}
