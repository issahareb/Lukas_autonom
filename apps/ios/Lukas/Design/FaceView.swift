// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Lukas' face, drawn from the same numbers as in the dashboard. Blinks, looks around while he
/// thinks and changes from one expression to the next.
struct FaceView: View {
    var expression: FaceExpression = .neutral
    var thinks = false
    var antenna: Color = Color(uiColor: UIColor(hex: 0xD2F36F))
    @State private var blink = 1.0
    @State private var gaze = CGSize.zero
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        GeometryReader { space in
            let unit = min(space.size.width, space.size.height) / 80
            ZStack(alignment: .topLeading) {
                part(4, 35, 8, 18, 4, shade(0xB9B8AC, 0x8F8E82))
                part(68, 35, 8, 18, 4, shade(0xB9B8AC, 0x8F8E82))
                Line(commands: PathCommand.parse("M42 18L47 9")).stroke(Color(uiColor: UIColor(hex: 0x8D8C80)), style: .init(lineWidth: 2.4 * unit, lineCap: .round))
                part(44, 4, 8, 8, 4, antenna)
                part(9, 17, 62, 51, 21, shade(0xF8F6EF, 0xD5D1C4))
                part(15, 27, 50, 33, 14, shade(0x2A2D28, 0x111311))
                features(unit).offset(x: gaze.width * unit, y: gaze.height * unit)
            }
            .frame(width: 80 * unit, height: 80 * unit)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .aspectRatio(1, contentMode: .fit)
        .animation(.spring(duration: 0.4), value: expression)
        .task(id: thinks) { await live() }
        .accessibilityHidden(true)
    }

    private func part(_ x: Double, _ y: Double, _ width: Double, _ height: Double, _ radius: Double, _ color: some ShapeStyle) -> some View {
        Block(x: x, y: y, width: width, height: height, radius: radius).fill(color)
    }

    /// Light from above gives the head a body.
    private func shade(_ top: UInt32, _ bottom: UInt32) -> LinearGradient {
        LinearGradient(colors: [Color(uiColor: UIColor(hex: top)), Color(uiColor: UIColor(hex: bottom))], startPoint: .top, endPoint: .bottom)
    }

    @ViewBuilder private func features(_ unit: Double) -> some View {
        let lime = Color(uiColor: UIColor(hex: 0xD2F36F))
        if expression.hasArcs {
            Line(commands: PathCommand.parse("M24 42Q29 34 34 42M46 42Q51 34 56 42"))
                .stroke(lime, style: .init(lineWidth: 3.2 * unit, lineCap: .round)).transition(.opacity)
        } else {
            Eye(x: 29, open: expression.eyes.left * blink).fill(lime)
            Eye(x: 51, open: expression.eyes.right * blink).fill(lime)
        }
        if !expression.brows.isEmpty {
            Line(commands: PathCommand.parse(expression.brows))
                .stroke(lime, style: .init(lineWidth: 1.8 * unit, lineCap: .round)).transition(.opacity)
        }
        Mouth(expression.mouth).fill(lime)
        Mouth(expression.mouth).stroke(lime, style: .init(lineWidth: 1.3 * unit, lineJoin: .round))
    }

    private func live() async {
        guard !still else { return }
        while !Task.isCancelled {
            if thinks {
                withAnimation(.easeInOut(duration: 0.5)) { gaze = CGSize(width: Double.random(in: -3...3), height: Double.random(in: -2.4...0.4)) }
                try? await Task.sleep(for: .seconds(Double.random(in: 0.8...1.5)))
            } else {
                withAnimation(.easeInOut(duration: 0.5)) { gaze = .zero }
                try? await Task.sleep(for: .seconds(Double.random(in: 2.6...5.2)))
            }
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.07)) { blink = 0.08 }
            try? await Task.sleep(for: .milliseconds(90))
            withAnimation(.easeOut(duration: 0.12)) { blink = 1 }
        }
    }
}

/// All shapes share the 80 × 80 grid of the original drawing.
private func grid(_ rect: CGRect) -> CGAffineTransform { CGAffineTransform(scaleX: rect.width / 80, y: rect.height / 80) }

private struct Block: Shape {
    var x, y, width, height, radius: Double
    func path(in rect: CGRect) -> Path {
        Path(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: radius, style: .continuous).applying(grid(rect))
    }
}

private struct Eye: Shape {
    var x: Double
    var open: Double
    var animatableData: Double { get { open } set { open = newValue } }
    func path(in rect: CGRect) -> Path {
        let height = max(1.2, 12 * open)
        return Path(roundedRect: CGRect(x: x - 4.5, y: 40 - height / 2, width: 9, height: height), cornerRadius: min(4.5, height / 2)).applying(grid(rect))
    }
}

private struct Line: Shape {
    var commands: [PathCommand]
    func path(in rect: CGRect) -> Path { Path(commands).applying(grid(rect)) }
}

/// Every mouth is one start point and two curves, so one can turn into the other.
private struct Mouth: Shape {
    var animatableData: Points
    init(_ path: String) {
        animatableData = Points(values: PathCommand.parse(path).flatMap { command -> [Double] in
            switch command {
            case .move(let x, let y), .line(let x, let y): [x, y]
            case .curve(let cx, let cy, let x, let y): [cx, cy, x, y]
            case .close: []
            }
        })
    }
    func path(in rect: CGRect) -> Path {
        let v = animatableData.values
        guard v.count == 10 else { return Path() }
        return Path([.move(x: v[0], y: v[1]), .curve(controlX: v[2], controlY: v[3], x: v[4], y: v[5]),
                     .curve(controlX: v[6], controlY: v[7], x: v[8], y: v[9]), .close]).applying(grid(rect))
    }
}

private struct Points: VectorArithmetic {
    var values: [Double]
    static var zero: Points { Points(values: []) }
    var magnitudeSquared: Double { values.reduce(0) { $0 + $1 * $1 } }
    mutating func scale(by factor: Double) { values = values.map { $0 * factor } }
    static func + (a: Points, b: Points) -> Points { combine(a, b, +) }
    static func - (a: Points, b: Points) -> Points { combine(a, b, -) }
    private static func combine(_ a: Points, _ b: Points, _ join: (Double, Double) -> Double) -> Points {
        Points(values: (0..<max(a.values.count, b.values.count)).map { join($0 < a.values.count ? a.values[$0] : 0, $0 < b.values.count ? b.values[$0] : 0) })
    }
}

private extension Path {
    init(_ commands: [PathCommand]) {
        self.init()
        for command in commands {
            switch command {
            case .move(let x, let y): move(to: CGPoint(x: x, y: y))
            case .line(let x, let y): addLine(to: CGPoint(x: x, y: y))
            case .curve(let cx, let cy, let x, let y): addQuadCurve(to: CGPoint(x: x, y: y), control: CGPoint(x: cx, y: cy))
            case .close: closeSubpath()
            }
        }
    }
}
