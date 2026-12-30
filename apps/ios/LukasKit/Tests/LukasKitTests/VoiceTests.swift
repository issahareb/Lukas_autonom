// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor private final class TestWire: VoiceWire {
    var signal: (@MainActor (VoiceSignal) -> Void)?
    var accepted: [String] = [], muted: [Bool] = [], stops = 0
    func start(_ signal: @escaping @MainActor (VoiceSignal) -> Void) { self.signal = signal }
    func accept(_ sdp: String) { accepted.append(sdp) }
    func mute(_ isMuted: Bool) { muted.append(isMuted) }
    func stop() { stops += 1 }
    func event(_ json: String) { signal?(.event(json)) }
}

/// Only the voice part of a server.
private actor Exchange {
    var closed: [String] = []
    let pause: Duration, refusal: LukasError?
    init(pause: Duration = .zero, refusal: LukasError? = nil) { self.pause = pause; self.refusal = refusal }
    func open(_ sdp: String) async throws -> VoiceConnection {
        try? await Task.sleep(for: pause)
        if let refusal { throw refusal }
        return VoiceConnection(sdp: "answer to " + sdp, sessionId: "s1", closeToken: "c")
    }
    func close(_ connection: VoiceConnection) { closed.append(connection.sessionId) }
}

@MainActor @Suite struct Voice {
    private func model(_ exchange: Exchange = Exchange()) -> (VoiceModel, TestWire) {
        let wire = TestWire()
        return (VoiceModel(open: { try await exchange.open($0) }, close: { await exchange.close($0) }, wire: wire), wire)
    }
    private func until(_ condition: () async -> Bool) async {
        for _ in 0..<400 { if await condition() { return }; try? await Task.sleep(for: .milliseconds(5)) }
    }

    @Test func aConversationFromTheFirstRingToTheEnd() async {
        let exchange = Exchange(), (voice, wire) = model(exchange)
        voice.start()
        #expect(voice.phase == .connecting)
        wire.signal?(.offer("v=0"))
        await until { !wire.accepted.isEmpty }
        #expect(wire.accepted == ["answer to v=0"])
        wire.event(#"{"type":"session.started"}"#)
        #expect(voice.phase == .listening)
        wire.signal?(.level(mine: 0, his: 0.4))
        #expect(voice.phase == .speaking && voice.his == 0.4)
        wire.signal?(.level(mine: 0, his: 0))
        #expect(voice.phase == .speaking, "a gap between two words is no end")
        try? await Task.sleep(for: .milliseconds(500))
        wire.signal?(.level(mine: 0.2, his: 0))
        #expect(voice.phase == .listening && voice.mine == 0.2)
        voice.isMuted = true
        wire.signal?(.level(mine: 0.2, his: 0))
        #expect(wire.muted == [true] && voice.mine == 0)
        voice.end()
        voice.end()
        #expect(voice.phase == .ended && wire.stops == 1)
        await until { await !exchange.closed.isEmpty }
        #expect(await exchange.closed == ["s1"], "the paid session ends, once")
        wire.event(#"{"type":"session.started"}"#)
        #expect(voice.phase == .ended)
    }

    /// The server has opened a session that nobody wants any more.
    @Test func hangingUpWhileItRingsEndsTheSession() async {
        let exchange = Exchange(pause: .milliseconds(60)), (voice, wire) = model(exchange)
        voice.start()
        wire.signal?(.offer("v=0"))
        try? await Task.sleep(for: .milliseconds(10))
        voice.end()
        await until { await !exchange.closed.isEmpty }
        #expect(await exchange.closed == ["s1"])
        #expect(wire.accepted.isEmpty && voice.phase == .ended)
    }

    @Test func everyTroubleHasItsReason() async {
        let (refused, wire) = model(Exchange(refusal: .server(status: 502, message: "No voice today")))
        refused.start()
        wire.signal?(.offer("v=0"))
        await until { refused.isOver }
        #expect(refused.phase == .failed(.refused("No voice today")) && wire.stops == 1)

        let (silent, other) = model()
        silent.start()
        other.signal?(.noMicrophone)
        #expect(silent.phase == .failed(.microphone))

        let (slow, _) = model()
        slow.start(patience: .milliseconds(20))
        await until { slow.isOver }
        #expect(slow.phase == .failed(.slow))

        let (broken, third) = model()
        broken.start()
        third.event(#"{"type":"error","error":{"message":"Too long"}}"#)
        #expect(broken.phase == .failed(.refused("Too long")))
    }

    @Test func piecesBecomeLines() {
        var text = VoiceTranscript()
        text.add("Was ist ", isMine: true, start: 0, end: 300, id: "1")
        text.add("offen?", isMine: true, start: 320, end: 700, id: "2")
        text.add("offen?", isMine: true, start: 320, end: 700, id: "2")
        text.add("Zwei Dinge.", isMine: false, start: 1500, end: 2200)
        text.add("Gut.", isMine: true, start: 3500, end: 3800)
        text.add("Mhm", isMine: false, start: 400, end: 500)
        text.add("", isMine: false, start: 5000, end: 5100)
        text.add("x", isMine: false, start: .nan, end: 1)
        #expect(text.lines.map(\.text) == ["Was ist offen?", "Mhm", "Zwei Dinge.", "Gut."])
        #expect(text.lines.map(\.isMine) == [true, false, false, true])
        #expect(Set(text.lines.map(\.id)).count == 4)
    }

    @Test(arguments: ["de", "en"]) func theDemoSpeaksWithoutAServer(_ language: String) async {
        let voice = VoiceModel(service: DemoLukas(language: language, pace: 0), wire: DemoVoice(language: language, pace: 0))
        voice.start()
        await until { voice.transcript.lines.count == 5 && voice.transcript.lines.last?.text.contains(language == "de" ? "melde ich mich" : "ten to three") == true }
        #expect(voice.transcript.lines.map(\.isMine) == [false, true, false, true, false])
        voice.end()
        #expect(voice.phase == .ended)
    }
}
