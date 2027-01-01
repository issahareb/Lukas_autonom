// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import ImageIO
import UniformTypeIdentifiers
import CoreGraphics

/// One upload in flight, no backlog. Re-encode without metadata. Unchanged
/// scenes need only a periodic refresh. No audio or screenshots are saved here.
actor VideoEncoder {
    private var previous: [UInt8] = []
    private var previousSend: ContinuousClock.Instant?

    func encode(_ data: Data, detail: Bool = false) throws -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw PhoneProblem.picture }
        let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true, kCGImageSourceThumbnailMaxPixelSize:(detail ? 1440 : 864)]
        guard let frame = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw PhoneProblem.picture }
        var values = [UInt8](repeating: 0, count: 32*32)
        let drawn = values.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data:bytes.baseAddress, width:32, height:32, bitsPerComponent:8, bytesPerRow:32,
                                          space:CGColorSpaceCreateDeviceGray(), bitmapInfo:CGImageAlphaInfo.none.rawValue) else { return false }
            context.draw(frame, in:CGRect(x:0,y:0,width:32,height:32))
            return true
        }
        if !detail, drawn, previous.count == values.count, let previousSend, ContinuousClock.now - previousSend < .seconds(2) {
            var changed = 0
            for index in values.indices where abs(Int(values[index]) - Int(previous[index])) > 9 { changed += 1 }
            if changed < 6 { return nil }
        }
        for quality in (detail ? [0.86,0.7,0.54,0.38,0.22] : [0.58,0.36,0.2]) {
            let buffer = NSMutableData()
            guard let sink = CGImageDestinationCreateWithData(buffer, UTType.jpeg.identifier as CFString, 1, nil) else { break }
            CGImageDestinationAddImage(sink, frame, [kCGImageDestinationLossyCompressionQuality:quality] as CFDictionary)
            if CGImageDestinationFinalize(sink), buffer.length <= 96 * 1024 {
                previous = values
                previousSend = .now
                return buffer as Data
            }
        }
        if detail {
            previousSend = nil
            return try encode(data)
        }
        throw PhoneProblem.picture
    }
}

/// Only one receiver owns the ordered socket. A question may stay open while
/// frames continue to arrive. No automatic reconnect or replay of paid turns.
@MainActor final class VideoLink {
    private struct Reply: Decodable {
        let ready: Bool?
        let frame: Int?
        let turn: Int?
        let answer: String?
    }
    private let socket: URLSessionWebSocketTask
    private var receiver: Task<Void, Never>?
    private var closed = false
    private var ready = false
    private var waitingFrame: Int?
    private var waitingTurn: Int?
    private var answer: String?
    var uploading: Bool { waitingFrame != nil }

    init(_ socket: URLSessionWebSocketTask) { self.socket = socket }

    static func needsDetail(_ question: String) -> Bool {
        let text = question.lowercased()
        return ["was steht", "lies ", "vorlesen", "lesen", "kleingedruckt", "schrift", "fehlercode",
                "seriennummer", "übersetz", "genauer hin", "read ", "what does it say", "small print",
                "error code", "serial number", "translate", "ne yazıyor", "oku ", "yazı"].contains { text.contains($0) }
    }

    func connect() async throws {
        socket.maximumMessageSize = 64_000
        socket.resume()
        receiver = Task { [weak self, socket] in
            do {
                while !Task.isCancelled {
                    guard case let .string(raw) = try await socket.receive(), let self else { throw PhoneProblem.picture }
                    let message = try JSONDecoder().decode(Reply.self, from: Data(raw.utf8))
                    if message.ready == true && !ready {
                        ready = true
                    } else if let frame = message.frame, frame == waitingFrame {
                        waitingFrame = nil
                    } else if let turn = message.turn, turn == waitingTurn, let text = message.answer, !text.isEmpty {
                        answer = text
                        waitingTurn = nil
                    } else { throw PhoneProblem.picture }
                }
            } catch { self?.stop() }
        }
        try await waitFor(5) { ready }
    }

    private func waitFor(_ seconds: Int, _ done: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !done() {
            guard !closed, ContinuousClock.now < deadline else { throw PhoneProblem.picture }
            try await Task.sleep(for: .milliseconds(40))
        }
        try Task.checkCancellation()
        guard !closed else { throw PhoneProblem.picture }
    }

    func upload(_ jpeg: Data, sequence: Int) async throws {
        guard ready, !closed, !uploading else { throw PhoneProblem.picture }
        waitingFrame = sequence
        try await socket.send(.data(jpeg))
        try await waitFor(4) { !uploading }
    }

    func ask(turn: Int, question: String, detail: Bool) async throws -> String {
        guard ready, !closed, !uploading, waitingTurn == nil else { throw PhoneProblem.picture }
        waitingTurn = turn
        answer = nil
        let packet = try JSONSerialization.data(withJSONObject: ["turn": turn, "question": question, "detail": detail])
        try await socket.send(.string(String(decoding: packet, as: UTF8.self)))
        try await waitFor(60) { waitingTurn == nil }
        guard let answer else { throw PhoneProblem.picture }
        self.answer = nil
        return answer
    }

    func stop() {
        guard !closed else { return }
        closed = true
        receiver?.cancel()
        receiver = nil
        answer = nil
        socket.cancel(with: .goingAway, reason: nil)
    }
}
