// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// The server's half of a voice connection. Sound travels directly between phone and voice model.
public struct VoiceConnection: Codable, Equatable, Sendable {
    public var sdp: String
    public var sessionId: String
    /// Whoever has it may end the session.
    public var closeToken: String

    public init(sdp: String, sessionId: String, closeToken: String) { self.sdp = sdp; self.sessionId = sessionId; self.closeToken = closeToken }
}

/// What was said. It arrives in pieces, a pause begins a new line.
public struct VoiceTranscript: Equatable, Sendable {
    public struct Line: Equatable, Identifiable, Sendable {
        public let id: Int
        public let isMine: Bool
        public var text: String
        var start: Double
        var end: Double
    }
    public private(set) var lines: [Line] = []
    private var count = 0
    private var seen: Set<String> = []

    public init() {}

    public mutating func add(_ text: String, isMine: Bool, start: Double, end: Double, id: String? = nil) {
        guard !text.isEmpty, start.isFinite, end.isFinite else { return }
        if let id, !seen.insert(id).inserted { return }
        if let place = lines.lastIndex(where: { $0.isMine == isMine }), start >= lines[place].start, start - lines[place].end <= 750 {
            lines[place].text += text
            lines[place].end = max(lines[place].end, end)
        } else {
            count += 1
            let line = Line(id: count, isMine: isMine, text: text, start: start, end: end)
            // Both can speak at once, so a piece may arrive late.
            lines.insert(line, at: lines.lastIndex { $0.start <= start }.map { $0 + 1 } ?? 0)
        }
        if lines.count > 200 { lines.removeFirst(lines.count - 200) }
    }
}

public enum VoiceSignal: Equatable, Sendable {
    /// The phone's half of the connection.
    case offer(String)
    /// A message of the voice model, as JSON.
    case event(String)
    /// How loud both are right now, from 0 to 1.
    case level(mine: Double, his: Double)
    case noMicrophone
    case lost
}

/// Microphone, loudspeaker and the connection between them.
@MainActor public protocol VoiceWire: AnyObject {
    func start(_ signal: @escaping @MainActor (VoiceSignal) -> Void)
    func accept(_ sdp: String)
    func mute(_ isMuted: Bool)
    func stop()
}

/// One spoken conversation, from the first ring to the end.
@MainActor @Observable public final class VoiceModel {
    public enum Trouble: Equatable, Sendable {
        case microphone, lost, slow
        /// What the server or the voice model said.
        case refused(String?)
    }
    public enum Phase: Equatable, Sendable { case connecting, listening, speaking, ended, failed(Trouble) }

    public private(set) var phase = Phase.connecting
    public private(set) var transcript = VoiceTranscript()
    public var isMuted = false { didSet { if isMuted != oldValue { wire?.mute(isMuted) } } }
    /// For drawing, many times a second. Nobody observes them.
    @ObservationIgnored public private(set) var mine = 0.0
    @ObservationIgnored public private(set) var his = 0.0

    @ObservationIgnored private let open: @Sendable (String) async throws -> VoiceConnection
    @ObservationIgnored private let close: @Sendable (VoiceConnection) async -> Void
    @ObservationIgnored private var wire: (any VoiceWire)?
    @ObservationIgnored private var connection: VoiceConnection?
    @ObservationIgnored private var lastHeard: ContinuousClock.Instant?
    @ObservationIgnored private var patience: Task<Void, Never>?

    public convenience init(service: any LukasService, wire: any VoiceWire) {
        self.init(open: { try await service.openVoice($0) }, close: { await service.closeVoice($0) }, wire: wire)
    }
    init(open: @escaping @Sendable (String) async throws -> VoiceConnection, close: @escaping @Sendable (VoiceConnection) async -> Void, wire: any VoiceWire) {
        self.open = open
        self.close = close
        self.wire = wire
    }

    public var isOver: Bool { switch phase { case .ended, .failed: true; default: false } }

    public func start(patience limit: Duration = .seconds(45)) {
        guard patience == nil, !isOver else { return }
        patience = Task { [weak self] in
            try? await Task.sleep(for: limit)
            if !Task.isCancelled { self?.finish(.failed(.slow)) }
        }
        wire?.start { [weak self] in self?.hear($0) }
    }

    public func end() { finish(.ended) }

    private func hear(_ signal: VoiceSignal) {
        guard !isOver else { return }
        switch signal {
        case .offer(let sdp): Task { await connect(sdp) }
        case .event(let text): read(text)
        case .level(let mine, let his): measure(mine, his)
        case .noMicrophone: finish(.failed(.microphone))
        case .lost: finish(.failed(.lost))
        }
    }

    private func connect(_ sdp: String) async {
        guard connection == nil else { return }
        do {
            let connection = try await open(sdp)
            // Hung up while it was ringing. The session exists and costs money until somebody ends it.
            guard !isOver else { return await close(connection) }
            self.connection = connection
            wire?.accept(connection.sdp)
        } catch LukasError.server(status: _, message: let message) {
            finish(.failed(.refused(message)))
        } catch { finish(.failed(.lost)) }
    }

    private struct Event: Decodable {
        struct Trouble: Decodable { var message: String? }
        var type: String
        var event_id: String?
        var delta: String?
        var start_ms: Double?
        var end_ms: Double?
        var error: Trouble?
    }

    private func read(_ text: String) {
        guard let event = try? JSONDecoder().decode(Event.self, from: Data(text.utf8)) else { return }
        switch event.type {
        case "session.started":
            patience?.cancel()
            if phase == .connecting { phase = .listening }
        case "session.input_transcript.delta", "session.output_transcript.delta":
            guard let delta = event.delta, let start = event.start_ms, let end = event.end_ms else { return }
            transcript.add(delta, isMine: event.type.contains("input"), start: start, end: end, id: event.event_id)
        case "session.closed": finish(.ended)
        case "error": finish(.failed(.refused(event.error?.message.map { String($0.prefix(300)) })))
        default: break
        }
    }

    private func measure(_ mine: Double, _ his: Double) {
        self.mine = isMuted ? 0 : min(1, max(0, mine))
        self.his = min(1, max(0, his))
        guard phase == .listening || phase == .speaking else { return }
        let now = ContinuousClock.now
        if self.his > 0.03 { lastHeard = now }
        // The gap between two words does not end his turn.
        let speaks = lastHeard.map { now - $0 < .milliseconds(450) } ?? false
        let next = speaks ? Phase.speaking : .listening
        if next != phase { phase = next }
    }

    private func finish(_ phase: Phase) {
        guard !isOver else { return }
        self.phase = phase
        patience?.cancel()
        mine = 0
        his = 0
        wire?.stop()
        wire = nil
        if let connection { Task { [close] in await close(connection) } }
        connection = nil
    }
}
