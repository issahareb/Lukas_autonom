// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI

/// The light behind the text bar. It rests until Lukas works, then slow waves run through it.
struct WorkLight: View {
    let works: Bool
    /// Nothing is drawn before Lukas works for the first time, so opening the app does not pay for it.
    @State private var isAwake = false
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.colorScheme) private var scheme
    /// Waves that lie over each other: height, length, speed, phase, strength.
    private static let waves: [(height: Double, length: Double, speed: Double, phase: Double, strength: Double)] = [
        (0.62, 1.35, 0.55, 0.0, 0.34), (0.50, 0.90, -0.80, 2.1, 0.30), (0.36, 1.10, 1.05, 4.2, 0.36),
    ]

    var body: some View {
        ZStack {
            Color.clear
            if isAwake {
                Group {
                    #if targetEnvironment(simulator)
                    waves(1.4)
                    #else
                    TimelineView(.animation(minimumInterval: 1 / 30, paused: !works || still)) { waves(still ? 1.4 : $0.date.timeIntervalSinceReferenceDate) }
                    #endif
                }
                .opacity(works ? 1 : 0).transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: works ? 0.7 : 1.4), value: works)
        .animation(.easeInOut(duration: 0.7), value: isAwake)
        .onChange(of: works, initial: true) { _, now in if now { isAwake = true } }
        .allowsHitTesting(false).accessibilityHidden(true)
    }

    private func waves(_ time: Double) -> some View {
        Canvas { context, size in
            context.addFilter(.blur(radius: 16))
            for wave in Self.waves {
                // Brighter and darker like a calm fire, each wave in its own time.
                let breath: Double = 0.78 + 0.16 * sin(time * 1.3 + wave.phase) + 0.06 * sin(time * 3.1 + wave.phase * 2)
                var path = Path()
                path.move(to: CGPoint(x: -40, y: size.height + 40))
                for step in stride(from: -40.0, through: Double(size.width) + 40, by: 12) {
                    let place: Double = step / Double(size.width) * 2 * Double.pi / wave.length + wave.phase
                    let swing: Double = sin(place + time * wave.speed) + 0.4 * sin(place * 1.9 - time * wave.speed * 0.7)
                    let height: Double = Double(size.height) * (1 - wave.height - 0.13 * swing)
                    path.addLine(to: CGPoint(x: step, y: height))
                }
                path.addLine(to: CGPoint(x: size.width + 40, y: size.height + 40))
                path.closeSubpath()
                let strength: Double = wave.strength * breath * (scheme == .dark ? 0.8 : 1)
                let color = Color.glow.opacity(strength)
                context.fill(path, with: .linearGradient(Gradient(colors: [color, color.opacity(0.25)]), startPoint: .zero, endPoint: CGPoint(x: 0, y: size.height)))
            }
        }
        // The waves fade out towards the text above them.
        .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.45)], startPoint: .top, endPoint: .bottom))
    }
}
