// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
@preconcurrency import AVFoundation
import CoreImage
import ReplayKit
import SwiftUI

// All capture session and sample buffer access stays on this serial queue.
final class QuestionCamera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
    private let queue = DispatchQueue(label: "digital.hareb.lukas.voice.camera")
    private let session = AVCaptureSession()
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var next = ContinuousClock.now
    private var show: (@MainActor @Sendable (Data?) -> Void)?

    func start(_ display: @escaping @MainActor @Sendable (Data?) -> Void) {
        queue.async { [self] in
            if session.inputs.isEmpty {
                session.automaticallyConfiguresApplicationAudioSession = false
                guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
                      let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else {
                    Task { @MainActor in display(nil) }
                    return
                }
                session.addInput(input)
                let output = AVCaptureVideoDataOutput()
                output.alwaysDiscardsLateVideoFrames = true
                output.setSampleBufferDelegate(self, queue: queue)
                guard session.canAddOutput(output) else {
                    session.removeInput(input)
                    Task { @MainActor in display(nil) }
                    return
                }
                session.addOutput(output)
                if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
            }
            show = display
            session.startRunning()
            if !session.isRunning { Task { @MainActor in display(nil) } }
        }
    }
    func stop() {
        queue.async { [self] in show = nil; if session.isRunning { session.stopRunning() } }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput sample: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let show, ContinuousClock.now >= next, let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
        next = .now + .milliseconds(180)
        let image = CIImage(cvPixelBuffer: buffer).oriented(.right)
        let data = context.jpegRepresentation(of: image, colorSpace: CGColorSpaceCreateDeviceRGB(), options: [:])
        Task { @MainActor in show(data) }
    }
}

struct VoiceBroadcastButton: UIViewRepresentable {
    func makeUIView(context: Context) -> RPSystemBroadcastPickerView {
        let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 52, height: 52))
        picker.preferredExtension = "digital.hareb.lukas.VoiceScreen"
        picker.showsMicrophoneButton = false
        return picker
    }
    func updateUIView(_ uiView: RPSystemBroadcastPickerView, context: Context) {}
}

// A one-use ticket fixes the capture mode for the entire broadcast.
@MainActor final class ScreenQuestion {
    private let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.digital.hareb.lukas.voice")?.appendingPathComponent("Library/Caches/Question", isDirectory: true)
    private var token: UUID?
    private var folder: URL? { guard let token else { return nil }; return root?.appendingPathComponent(token.uuidString) }
    func arm(live: Bool) throws {
        clear()
        guard let root else { throw PhoneProblem.picture }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        let id = UUID()
        token = id
        let child = root.appendingPathComponent(id.uuidString)
        try FileManager.default.createDirectory(at: child, withIntermediateDirectories: false)
        if live { try renew() }
        try Data("\(id.uuidString) \(Date.now.timeIntervalSince1970) \(live ? "live" : "still")".utf8).write(to: root.appendingPathComponent("ticket"), options: [.atomic, .completeFileProtection])
    }
    func renew() throws {
        guard let folder else { throw PhoneProblem.picture }
        try Data(String(Date.now.timeIntervalSince1970).utf8).write(to: folder.appendingPathComponent("lease"), options: [.atomic, .completeFileProtection])
    }
    func requestDetail() throws {
        guard let folder else { throw PhoneProblem.picture }
        try Data(String(Date.now.timeIntervalSince1970).utf8).write(
            to: folder.appendingPathComponent("detail"), options: [.atomic, .completeFileProtection])
    }
    func current(detail: Bool = false) throws -> Data? {
        guard let folder else { throw PhoneProblem.picture }
        let url = folder.appendingPathComponent(detail ? "sharp" : "live")
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let data = try Data(contentsOf: url)
        if detail { try? FileManager.default.removeItem(at: url) }
        guard let split = data.firstIndex(of: 10), split < 30,
              let stamp = Double(String(decoding: data.prefix(upTo: split), as: UTF8.self)),
              abs(Date.now.timeIntervalSince1970 - stamp) < 2.5 else { throw PhoneProblem.picture }
        return Data(data.dropFirst(split + 1))
    }
    func frame() async throws -> Data {
        guard let folder else { throw PhoneProblem.picture }
        defer { clear() }
        try Data(String(Date.now.timeIntervalSince1970).utf8).write(to: folder.appendingPathComponent("request"), options: [.atomic, .completeFileProtection])
        for _ in 0..<40 {
            try await Task.sleep(for: .milliseconds(100))
            if let data = try? Data(contentsOf: folder.appendingPathComponent("frame.jpg")), data.count < 4_000_000, UIImage(data: data) != nil { return data }
        }
        throw PhoneProblem.picture
    }
    func clear() {
        guard let root, token != nil else { return }
        try? FileManager.default.removeItem(at: root)
        token = nil
    }
    static func removeExpiredData() {
        let screen = ScreenQuestion()
        if let root = screen.root { try? FileManager.default.removeItem(at: root) }
    }
}