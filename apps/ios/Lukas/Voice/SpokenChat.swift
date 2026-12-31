// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AVFoundation
import LukasKit
import SwiftUI

@MainActor @Observable
final class SpokenChat {
    enum Phase { case ready, starting, listening, review, waiting, reading, stopped }
    enum Source { case microphone, camera, screen }
    private(set) var phase = Phase.ready
    private(set) var source = Source.microphone
    var useBackground = false
    var question = ""
    var answer = ""
    var notice: String?
    private(set) var picture: Data?
    private var frameAt = ContinuousClock.now
    private(set) var reviewApproved = false
    private let input = PhoneInput()
    private let reader = AnswerReader()
    private let camera = QuestionCamera()
    private let screen = ScreenQuestion()
    private var run: Task<Void, Never>?
    private var limit: Task<Void, Never>?
    private var backgroundDeadline: ContinuousClock.Instant?
    private var revision = UUID()
    private var lastChange = ContinuousClock.now
    private var final = false
    private var failed = false
    private weak var activeChat: ChatModel?
    private var sent = false
    var running: Bool { run != nil }

    func choose(_ next: Source) {
        guard !running else { return }
        screen.clear()
        source = next
        notice = nil
        if next == .camera { useBackground = false }
        if next == .screen { useBackground = true }
    }
    func approve() {
        guard phase == .review, picture != nil, UIApplication.shared.applicationState == .active else { return }
        reviewApproved = true
    }
    func interruptReading() {
        if phase == .reading { reader.stop() }
    }
    func scene(_ now: ScenePhase, app: AppState) {
        if now == .background {
            guard running else { return }
            if !useBackground || app.locksWithFaceID || source == .camera || phase == .starting {
                stop(t("Conversation stopped in the background.", "Gespräch im Hintergrund beendet."))
                return
            }
            backgroundDeadline = .now + .seconds(300)
        } else if now == .active {
            if let deadline = backgroundDeadline, ContinuousClock.now >= deadline { stop() }
            backgroundDeadline = nil
        }
    }

    private func allowed(_ app: AppState, _ chat: ChatModel) -> Bool {
        guard app.chat === chat, !app.isDemo, !app.isSignedOut, !app.isLocked,
              app.service != nil, app.newProviders.isEmpty, app.voice == nil,
              !app.isHosted || (app.account != nil && app.account?.guest != 0 && app.account?.aiAllowed != false) else { return false }
        if let deadline = backgroundDeadline {
            return SpokenTurn.permitsBackground(consent: useBackground, appLock: app.locksWithFaceID, camera: source == .camera,
                                                elapsed: ContinuousClock.now - (deadline - .seconds(300)))
        }
        if UIApplication.shared.applicationState == .background {
            return useBackground && !app.locksWithFaceID && source != .camera
        }
        return true
    }

    private func idle(_ chat: ChatModel) -> Bool {
        !chat.isBusy && !chat.isLoading && !chat.isUploading && chat.draft.isEmpty &&
        chat.pending.isEmpty && chat.about == nil && chat.waiting.isEmpty &&
        chat.openApprovals.isEmpty && chat.clarification == nil && chat.handover == nil
    }

    func start(_ app: AppState, chat: ChatModel) {
        guard !running, allowed(app, chat), idle(chat), UIApplication.shared.applicationState == .active else {
            notice = t("Finish the current chat action or clear your draft first.", "Schließe zuerst die aktuelle Aktion ab oder leere den Entwurf.")
            return
        }
        if app.locksWithFaceID { useBackground = false }
        if app.locksWithFaceID && source == .screen {
            notice = t("App lock blocks screen sharing across apps.", "Die App-Sperre blockiert die Freigabe über App-Grenzen.")
            return
        }
        AnswerReader.shared.stop()
        notice = nil
        question = ""
        answer = ""
        phase = .starting
        activeChat = chat
        let key = UUID()
        revision = key
        run = Task { [weak self] in
            guard let self, revision == key else { return }
            do {
                try await input.prepare { [weak self] in
                    if self?.revision == key { self?.stop() }
                }
                try Task.checkCancellation()
                if source == .camera {
                    guard await AVCaptureDevice.requestAccess(for: .video) else { throw PhoneProblem.permission }
                    try Task.checkCancellation()
                    guard UIApplication.shared.applicationState == .active else { throw PhoneProblem.stopped }
                    camera.start { [weak self] frame in
                        guard let self, revision == key, source == .camera, phase != .review else { return }
                        guard let frame else { return stop(t("No camera available.", "Keine Kamera verfügbar.")) }
                        picture = frame
                        frameAt = .now
                    }
                } else if source == .screen {
                    try screen.arm()
                }
                limit = Task { [weak self] in
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .milliseconds(500))
                        guard let self, revision == key else { return }
                        if !allowed(app, chat) { stop(); return }
                    }
                }
                while revision == key {
                    guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
                    try await listen()
                    try Task.checkCancellation()
                    guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
                    if SpokenTurn.isStop(question) { throw PhoneProblem.stopped }
                    if source != .microphone {
                        try await review()
                        try Task.checkCancellation()
                    }
                    try await send(app, chat: chat, key: key)
                }
            } catch {
                guard revision == key else { return }
                switch error as? PhoneProblem {
                case .local: stop(t("On-device speech recognition is unavailable for this language.", "Lokale Spracherkennung ist für diese Sprache nicht verfügbar."))
                case .permission: stop(t("Check permissions in Settings and try again.", "Prüfe die Berechtigungen in den Einstellungen."))
                case .timeout: stop(t("Voice session timed out.", "Sprachgespräch wegen Zeitüberschreitung beendet."))
                case .approval: stop(t("Continue in the chat. No approvals were given.", "Bitte im Chat fortfahren. Es wurde nichts freigegeben."))
                case .picture: stop(t("No current image. Please start sharing again.", "Kein aktuelles Bild. Bitte Freigabe erneut starten."))
                case .stopped: stop()
                default: stop(t("Conversation interrupted. Check the chat before retrying.", "Gespräch unterbrochen. Prüfe vor dem nächsten Versuch den Chat."))
                }
            }
        }
    }

    private func listen() async throws {
        phase = .listening
        question = ""
        lastChange = .now
        final = false
        failed = false
        let start = ContinuousClock.now
        try input.listen { [weak self] text, complete, error in
            guard let self, phase == .listening else { return }
            if let value = text?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty, value != question {
                question = value
                lastChange = .now
            }
            final = complete
            failed = error && !complete
        }
        defer { input.quiet() }
        while true {
            try await Task.sleep(for: .milliseconds(100))
            if failed { throw PhoneProblem.chat }
            if !question.isEmpty && (final || ContinuousClock.now - lastChange >= .milliseconds(1500)) { return }
            if final || ContinuousClock.now - start > .seconds(50) ||
               (question.isEmpty && ContinuousClock.now - start > .seconds(30)) { throw PhoneProblem.timeout }
        }
    }

    private func review() async throws {
        phase = .review
        reviewApproved = false
        if source == .screen {
            let frame = try await screen.frame()
            try Task.checkCancellation()
            picture = frame
        } else {
            camera.stop()
            guard picture != nil, ContinuousClock.now - frameAt < .seconds(2) else { throw PhoneProblem.picture }
        }
        let deadline = ContinuousClock.now + .seconds(60)
        while !reviewApproved {
            try await Task.sleep(for: .milliseconds(120))
            if ContinuousClock.now > deadline { throw PhoneProblem.timeout }
        }
        guard UIApplication.shared.applicationState == .active else { throw PhoneProblem.stopped }
    }

    private func send(_ app: AppState, chat: ChatModel, key: UUID) async throws {
        guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
        let previous = chat.messages.map(\.id).max() ?? 0
        let text = question
        phase = .waiting
        if let picture {
            guard reviewApproved, chat.mayAsk() else { throw PhoneProblem.picture }
            self.picture = nil
            let name = UUID().uuidString + ".jpg"
            await chat.attach([FileToSend(name: name, mimeType: "image/jpeg", data: picture)])
            guard let file = chat.pending.first(where: { $0.filename == name }) else {
                throw PhoneProblem.picture
            }
            guard !Task.isCancelled, revision == key, chat.pending.count == 1, allowed(app, chat), chat.draft.isEmpty,
                  !chat.isBusy, !chat.isLoading, chat.about == nil, chat.waiting.isEmpty,
                  chat.openApprovals.isEmpty, chat.clarification == nil, chat.handover == nil else {
                await chat.detach(file)
                throw PhoneProblem.stopped
            }
            source = .microphone
        }
        try Task.checkCancellation()
        chat.draft = text
        chat.send()
        guard chat.isBusy else { throw PhoneProblem.chat }
        sent = true
        let deadline = ContinuousClock.now + .seconds(120)
        while chat.isBusy || chat.isLoading {
            try await Task.sleep(for: .milliseconds(180))
            guard allowed(app, chat) else { throw PhoneProblem.stopped }
            if ContinuousClock.now > deadline { throw PhoneProblem.timeout }
        }
        sent = false
        guard allowed(app, chat), chat.problem == nil, idle(chat) else { throw PhoneProblem.approval }
        guard let reply = SpokenTurn.answer(chat.messages, after: previous, question: text) else { throw PhoneProblem.chat }
        answer = reply
        phase = .reading
        try await reader.speak(answer)
        try await Task.sleep(for: .milliseconds(300))
    }

    func stop(_ message: String? = nil) {
        revision = UUID()
        run?.cancel()
        run = nil
        limit?.cancel()
        limit = nil
        if sent, activeChat?.isBusy == true { activeChat?.stop() }
        sent = false
        activeChat = nil
        reader.stop()
        input.end()
        camera.stop()
        screen.clear()
        source = .microphone
        picture = nil
        reviewApproved = false
        question = ""
        answer = ""
        backgroundDeadline = nil
        useBackground = false
        phase = .stopped
        notice = message
    }
}