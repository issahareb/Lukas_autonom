// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// The spoken conversation of the demo: written beforehand, without microphone, sound or server.
@MainActor public final class DemoVoice: VoiceWire {
    private let script: [(isMine: Bool, text: String)]
    private let pace: Double
    private var signal: (@MainActor (VoiceSignal) -> Void)?
    private var play: Task<Void, Never>?
    private var clock = 0.0

    /// `pace` 1 is the speed of speech, 0 plays at once.
    public init(language: String, pace: Double = 1) {
        self.pace = pace
        script = language == "de" ? [
            (false, "Hey, schön dich zu hören. Was steht an?"),
            (true, "Was ist heute noch offen?"),
            (false, "Zwei Dinge. Das Angebot für Café Morgenrot ist fertig und wartet auf dein Ja. Und um 15 Uhr rufst du Herrn Brandt zurück."),
            (true, "Erinner mich zehn Minuten vorher."),
            (false, "Mach ich. Um zehn vor drei melde ich mich."),
        ] : [
            (false, "Hey, good to hear you. What's on your mind?"),
            (true, "What is still open today?"),
            (false, "Two things. The quote for Café Morgenrot is done and waits for your yes. And at three you call Mr Brandt back."),
            (true, "Remind me ten minutes before."),
            (false, "Will do. You'll hear from me at ten to three."),
        ]
    }

    public func start(_ signal: @escaping @MainActor (VoiceSignal) -> Void) {
        self.signal = signal
        signal(.offer("demo"))
    }

    public func accept(_ sdp: String) {
        play = Task { [weak self] in await self?.run() }
    }

    public func mute(_ isMuted: Bool) {}
    public func stop() { play?.cancel(); signal = nil }

    private func pause(_ seconds: Double) async {
        clock += seconds * 1000
        if pace > 0 { try? await Task.sleep(for: .seconds(seconds * pace)) } else { await Task.yield() }
    }

    private func run() async {
        await pause(0.9)
        send(["type": "session.started"])
        for turn in script {
            await pause(0.8)
            for word in turn.text.split(separator: " ", omittingEmptySubsequences: false) {
                guard !Task.isCancelled else { return }
                let length = 0.12 + Double(word.count) * 0.045, start = clock
                send(["type": turn.isMine ? "session.input_transcript.delta" : "session.output_transcript.delta",
                      "delta": word + " ", "start_ms": start, "end_ms": start + length * 1000])
                // A word swells and falls, like one that is really spoken.
                for step in 1...4 {
                    let loud = 0.25 + 0.55 * sin(Double(step) / 5 * .pi) * (0.7 + 0.3 * sin(clock / 170))
                    signal?(.level(mine: turn.isMine ? loud : 0, his: turn.isMine ? 0 : loud))
                    await pause(length / 4)
                }
            }
            signal?(.level(mine: 0, his: 0))
            await pause(0.5)
            signal?(.level(mine: 0, his: 0))
        }
    }

    private func send(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event) else { return }
        signal?(.event(String(decoding: data, as: UTF8.self)))
    }
}
