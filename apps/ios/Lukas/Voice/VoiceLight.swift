// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Two lights for two voices: his runs in rings around his head, that of the person rises from below.
struct VoiceLight: View {
    let voice: VoiceModel
    /// Where his head is, in this view.
    let head: CGRect
    @State private var ear = Ear()
    @Environment(\.accessibilityReduceMotion) private var still

    /// Follows the voices softly: quick to rise, slow to fall.
    @MainActor private final class Ear {
        private(set) var his = 0.0, mine = 0.0
        private var last: Date?
        func listen(_ voice: VoiceModel, at now: Date) {
            let time = min(0.1, now.timeIntervalSince(last ?? now))
            last = now
            func follow(_ value: inout Double, _ goal: Double) { value += (goal - value) * (1 - exp(-time * (goal > value ? 16 : 4))) }
            follow(&his, voice.his)
            follow(&mine, voice.mine)
        }
    }

    private static let rings: [(size: Double, waves: Double, speed: Double, phase: Double, width: Double, strength: Double)] = [
        (0.98, 3, 0.7, 0.0, 30, 0.40), (1.08, 4, -0.55, 1.7, 16, 0.42), (1.18, 5, 0.45, 3.1, 7, 0.38), (1.30, 3, -0.35, 4.6, 2.5, 0.5),
    ]

    #if targetEnvironment(simulator)
    private static let step = 0.5
    #else
    private static let step = 1.0 / 30
    #endif

    var body: some View {
        TimelineView(.animation(minimumInterval: Self.step, paused: voice.isOver)) { moment in
            let time = still ? 1.4 : moment.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 10_000)
            let (his, mine) = levels(moment.date)
            Canvas { context, size in
                halo(&context, time, his)
                floor(&context, size, time, mine)
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    private func levels(_ now: Date) -> (Double, Double) { ear.listen(voice, at: now); return (ear.his, ear.mine) }

    private func halo(_ context: inout GraphicsContext, _ time: Double, _ level: Double) {
        let middle = CGPoint(x: head.midX, y: head.midY), base = Double(head.width) / 2
        let glow = CGRect(x: middle.x - base * 1.9, y: middle.y - base * 1.9, width: base * 3.8, height: base * 3.8)
        context.fill(Path(ellipseIn: glow), with: .radialGradient(Gradient(colors: [Color.glow.opacity(0.26 + 0.34 * level), Color.glow.opacity(0)]),
                                                                  center: middle, startRadius: base * 0.35, endRadius: base * 1.9))
        for (number, ring) in Self.rings.enumerated() {
            let breath: Double = 0.012 * sin(time * 0.9 + ring.phase)
            let swing: Double = base * (0.012 + 0.10 * level)
            let radius: Double = base * (ring.size + breath + 0.10 * level * (1 + Double(number) * 0.5))
            var path = Path()
            for step in 0...90 {
                let angle: Double = Double(step) / 90 * 2 * Double.pi
                let wave: Double = sin(angle * ring.waves + time * ring.speed * 2.4 + ring.phase) + 0.5 * sin(angle * (ring.waves + 2) - time * ring.speed * 3.1)
                let away: Double = radius + swing * wave
                let point = CGPoint(x: Double(middle.x) + cos(angle) * away, y: Double(middle.y) + sin(angle) * away)
                if step == 0 { path.move(to: point) } else { path.addLine(to: point) }
            }
            path.closeSubpath()
            var layer = context
            layer.blendMode = .plusLighter
            layer.addFilter(.blur(radius: ring.width * 0.45))
            layer.stroke(path, with: .color(Color.glow.opacity(ring.strength * (0.3 + 0.7 * level))), lineWidth: ring.width * (0.5 + 0.7 * level))
        }
    }

    private func floor(_ context: inout GraphicsContext, _ size: CGSize, _ time: Double, _ level: Double) {
        guard level > 0.004 else { return }
        var layer = context
        layer.blendMode = .plusLighter
        layer.addFilter(.blur(radius: 18))
        for number in 0..<3 {
            let own = Double(number), direction: Double = number == 1 ? -1 : 1
            let height: Double = Double(size.height) * (0.05 + 0.20 * level) * (1 - own * 0.2)
            var path = Path()
            path.move(to: CGPoint(x: -40, y: size.height + 40))
            for step in stride(from: -40.0, through: Double(size.width) + 40, by: 12) {
                let place: Double = step / Double(size.width) * 2 * Double.pi * (0.8 + own * 0.35)
                let swing: Double = sin(place + direction * time * (1.1 + own * 0.4) + own * 2)
                path.addLine(to: CGPoint(x: step, y: Double(size.height) - height * (1 + 0.32 * swing)))
            }
            path.addLine(to: CGPoint(x: size.width + 40, y: size.height + 40))
            path.closeSubpath()
            layer.fill(path, with: .color(Color.voiceOfYours.opacity(0.10 + 0.22 * level)))
        }
    }
}

extension Color {
    /// The cream of his shell, for the voice of the person.
    static let voiceOfYours = Color(uiColor: UIColor(hex: 0xFFE9C9))
}
