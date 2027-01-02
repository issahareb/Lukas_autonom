// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
@preconcurrency import AVFoundation
import Foundation
import Observation
@preconcurrency import Speech
import UIKit
import MediaPlayer

// The tap is never main-actor isolated. Audio is accepted only during a listening turn.
private final class AudioGate: @unchecked Sendable {
    private let lock = NSLock()
    private var current: SFSpeechAudioBufferRecognitionRequest?
    func use(_ value: SFSpeechAudioBufferRecognitionRequest?) {
        lock.lock()
        let old = current
        current = value
        lock.unlock()
        old?.endAudio()
    }
    func tap(_ buffer: AVAudioPCMBuffer, _ time: AVAudioTime) {
        lock.lock()
        defer { lock.unlock() }
        current?.append(buffer)
    }
}

private func recognize(_ recognizer: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest,
                       update: @escaping @MainActor @Sendable (String?, Bool, Bool) -> Void) -> SFSpeechRecognitionTask {
    recognizer.recognitionTask(with: request) { result, error in
        let text = result?.bestTranscription.formattedString
        let done = result?.isFinal == true
        let failed = error != nil
        Task { @MainActor in update(text, done, failed) }
    }
}

@MainActor
final class PhoneInput {
    private let gate = AudioGate()
    private let engine = AVAudioEngine()
    private var task: SFSpeechRecognitionTask?
    private var installed = false
    private var ownsAudio = false
    private var recognizer: SFSpeechRecognizer?
    private var generation = UUID()
    private var stopHandle: Any?
    private var pauseHandle: Any?
    private var stopWasEnabled = false
    private var pauseWasEnabled = false

    func prepare(stop: @escaping @MainActor @Sendable () -> Void) async throws {
        guard let device = SFSpeechRecognizer(locale: AppLanguage.locale), device.supportsOnDeviceRecognition else {
            throw PhoneProblem.local
        }
        let status: SFSpeechRecognizerAuthorizationStatus = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard !Task.isCancelled, status == .authorized, await AVAudioApplication.requestRecordPermission() else {
            throw PhoneProblem.permission
        }
        try Task.checkCancellation()
        guard UIApplication.shared.applicationState == .active else { throw PhoneProblem.permission }
        recognizer = device
        let audio = AVAudioSession.sharedInstance()
        try audio.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP, .defaultToSpeaker])
        try audio.setActive(true)
        ownsAudio = true
        let node = engine.inputNode
        let format = node.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw PhoneProblem.local }
        node.installTap(onBus: 0, bufferSize: 1024, format: format, block: gate.tap)
        installed = true
        engine.prepare()
        try engine.start()
        let command = MPRemoteCommandCenter.shared().stopCommand
        stopWasEnabled = command.isEnabled
        command.isEnabled = true
        let pause = MPRemoteCommandCenter.shared().pauseCommand
        pauseWasEnabled = pause.isEnabled
        pause.isEnabled = true
        pauseHandle = pause.addTarget { _ in
            Task { @MainActor in stop() }
            return .success
        }
        stopHandle = command.addTarget { _ in
            Task { @MainActor in stop() }
            return .success
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
            MPMediaItemPropertyTitle: "L.U.K.A.S.", MPNowPlayingInfoPropertyIsLiveStream: true,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0
        ]
    }

    func listen(_ update: @escaping @MainActor @Sendable (String?, Bool, Bool) -> Void) throws {
        guard engine.isRunning, let recognizer, recognizer.isAvailable, recognizer.supportsOnDeviceRecognition else {
            throw PhoneProblem.local
        }
        quiet()
        let id = generation
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        task = recognize(recognizer, request) { [weak self] text, final, failed in
            guard self?.generation == id else { return }
            update(text, final, failed)
        }
        gate.use(request)
    }

    func quiet() {
        generation = UUID()
        gate.use(nil)
        task?.cancel()
        task = nil
    }

    func end() {
        quiet()
        if installed { engine.inputNode.removeTap(onBus: 0); installed = false }
        engine.stop()
        if let pauseHandle {
            MPRemoteCommandCenter.shared().pauseCommand.removeTarget(pauseHandle)
            MPRemoteCommandCenter.shared().pauseCommand.isEnabled = pauseWasEnabled
            self.pauseHandle = nil
        }
        if let stopHandle {
            MPRemoteCommandCenter.shared().stopCommand.isEnabled = stopWasEnabled
            MPRemoteCommandCenter.shared().stopCommand.removeTarget(stopHandle)
            self.stopHandle = nil
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        }
        if ownsAudio {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            ownsAudio = false
        }
    }
}

enum PhoneProblem: Error { case local, permission, stopped, timeout, chat, approval, picture }

enum ReadingPace: String {
    case slow, normal, fast

    var rate: Float {
        switch self {
        case .slow: AVSpeechUtteranceDefaultSpeechRate * 0.8
        case .normal: AVSpeechUtteranceDefaultSpeechRate
        case .fast: AVSpeechUtteranceDefaultSpeechRate * 1.2
        }
    }
}

@MainActor @Observable
final class AnswerReader {
    static let shared = AnswerReader()
    private let synth = AVSpeechSynthesizer()
    private(set) var current: Int?
    private var monitor: Task<Void, Never>?
    private var ownsAudio = false
    private var generation = UUID()
    var paused = false
    func toggle(id: Int, text: String) {
        if current == id {
            if paused { if synth.continueSpeaking() { paused = false } }
            else if synth.pauseSpeaking(at: .immediate) { paused = true }
            return
        }
        stop()
        let audio = AVAudioSession.sharedInstance()
        do {
            try audio.setCategory(.playback, mode: .spokenAudio)
            try audio.setActive(true)
        } catch { return }
        ownsAudio = true
        let token = generation
        current = id
        monitor = Task { [weak self] in
            guard let self else { return }
            try? await speak(text)
            if token == generation { stop() }
        }
    }
    func speak(_ text: String) async throws {
        try Task.checkCancellation()
        let speech = AVSpeechUtterance(string: text)
        speech.voice = AVSpeechSynthesisVoice(language: AppLanguage.code == "de" ? "de-DE" : "en-GB")
        let speed = UserDefaults.standard.string(forKey: "readingPace") ?? ""
        speech.rate = (ReadingPace(rawValue: speed) ?? .normal).rate
        synth.speak(speech)
        repeat {
            try await Task.sleep(for: .milliseconds(100))
        } while synth.isSpeaking || synth.isPaused
    }
    func stop() {
        generation = UUID()
        monitor?.cancel()
        monitor = nil
        synth.stopSpeaking(at: .immediate)
        current = nil
        paused = false
        if ownsAudio {
            try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            ownsAudio = false
        }
    }
}