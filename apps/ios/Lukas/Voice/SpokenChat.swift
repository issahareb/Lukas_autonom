// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AVFoundation
import LukasKit
import SwiftUI

@MainActor @Observable
final class SpokenChat {
    enum Phase { case ready, starting, connectingVideo, listening, review, waiting, reading, stopped }
    enum Source { case microphone, camera, screen }
    private(set) var phase = Phase.ready
    private(set) var source = Source.microphone
    let device = VoiceDevice()
    private(set) var localReply = false
    private var openingApp = false
    var useBackground = false
    var live = false
    private(set) var transmitting = false
    private var link: VideoLink?
    private var needDetail = false
    private var streamCloud: LukasCloud?
    private var pump: Task<Void, Never>?
    private var videoTurn = 0
    private var lastUpload: ContinuousClock.Instant?
    private var leaseAt: ContinuousClock.Instant?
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
        live = false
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
            if localReply && openingApp && (device.deciding || device.review == nil) && useBackground && !app.locksWithFaceID {
                backgroundDeadline = .now + .seconds(300)
                return
            }
            if localReply || !useBackground || app.locksWithFaceID || source == .camera || phase == .starting {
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
        chat.openApprovals.isEmpty && chat.clarification == nil && chat.handover == nil && chat.recoveredCard?.isOpen != true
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
        if live && (source == .microphone || app.cloud == nil || app.account == nil || app.account?.guest != nil) {
            notice = t("Sign in to LUKAS Cloud for live video.", "Melde dich für Livevideo bei LUKAS Cloud an.")
            return
        }
        device.reset()
        localReply = false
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
                    try screen.arm(live: live)
                }
                limit = Task { [weak self] in
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .milliseconds(500))
                        guard let self, revision == key else { return }
                        if !allowed(app, chat) { stop(); return }
                        if live, let lastUpload, ContinuousClock.now - lastUpload > .seconds(4) {
                            stop(t("Video disconnected. Sharing ended.", "Video unterbrochen. Freigabe beendet."))
                            return
                        }
                        if live && source == .screen && (leaseAt.map { ContinuousClock.now - $0 >= .seconds(1) } ?? true) {
                            do { try screen.renew(); leaseAt = .now } catch { stop(); return }
                        }
                    }
                }
                if live {
                    guard let cloud = app.cloud else { throw PhoneProblem.permission }
                    phase = .connectingVideo
                    beginVideo(app, chat: chat, cloud: cloud, key: key)
                    let deadline = ContinuousClock.now + .seconds(55)
                    while !transmitting {
                        try await Task.sleep(for: .milliseconds(120))
                        guard ContinuousClock.now < deadline else { throw PhoneProblem.picture }
                    }
                }
                while revision == key {
                    guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
                    try await listen()
                    try Task.checkCancellation()
                    guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
                    if question.isEmpty { continue }
                    if SpokenTurn.isStop(question) { throw PhoneProblem.stopped }
                    if source == .microphone, !live {
                        let reply = await device.hear(question,app:app,chat:chat)
                        try Task.checkCancellation()
                        guard revision == key, allowed(app,chat), idle(chat) else { throw PhoneProblem.stopped }
                        if let reply {
                            localReply = true
                            answer = reply
                            if let item = device.review {
                                openingApp = item.field == .open
                                phase = .waiting
                                try await reader.speak(reply)
                                while device.review != nil {
                                    try await Task.sleep(for:.milliseconds(120))
                                    guard revision == key, allowed(app,chat), idle(chat) else { throw PhoneProblem.stopped }
                                    device.expire()
                                }
                                try Task.checkCancellation()
                                guard revision == key, allowed(app,chat), idle(chat) else { throw PhoneProblem.stopped }
                                if item.field == .background { useBackground = app.backgroundVoice && !app.locksWithFaceID }
                                if app.locksWithFaceID { useBackground = false }
                                answer = device.response ?? t("Nothing changed.","Nichts geändert.")
                            }
                            phase = .reading
                            try await reader.speak(answer)
                            try await Task.sleep(for:.milliseconds(300))
                            answer = ""
                            openingApp = false
                            localReply = false
                            continue
                        }
                    }
                    if live {
                        try await askVideo(app, chat: chat, key: key)
                        continue
                    }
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

    private func beginVideo(_ app: AppState, chat: ChatModel, cloud: LukasCloud, key: UUID) {
        needDetail = false
        streamCloud = cloud
        let encoder = VideoEncoder()
        pump = Task { [weak self] in
            guard let self else { return }
            var sequence = 0
            do {
                while revision == key && !Task.isCancelled {
                    guard allowed(app, chat), app.cloud === cloud else { throw PhoneProblem.stopped }
                    let detail = needDetail
                    let data: Data?
                    if source == .screen {
                        data = try screen.current(detail: detail)
                        // Never show a recursive preview of the app on its own broadcast.
                    } else {
                        guard picture == nil || ContinuousClock.now - frameAt < .seconds(2) else { throw PhoneProblem.picture }
                        data = picture
                    }
                    if let data, let jpeg = try await encoder.encode(data, detail: detail) {
                        try Task.checkCancellation()
                        guard revision == key, allowed(app, chat), app.cloud === cloud else { throw PhoneProblem.stopped }
                        if link == nil {
                            let channel = VideoLink(try cloud.videoSocket(screen: source == .screen))
                            link = channel
                            try await channel.connect()
                        }
                        guard let link, revision == key, allowed(app, chat), app.cloud === cloud else { throw PhoneProblem.stopped }
                        sequence += 1
                        try await link.upload(jpeg, sequence: sequence)
                        try Task.checkCancellation()
                        guard revision == key else { return }
                        if detail { needDetail = false }
                        transmitting = true
                        lastUpload = .now
                    } else if let lastUpload, ContinuousClock.now - lastUpload > .seconds(4) {
                        throw PhoneProblem.picture
                    }
                    try await Task.sleep(for: needDetail || sequence == 0 ? .milliseconds(180) : .milliseconds(650))
                }
            } catch {
                if revision == key { stop(t("Video disconnected. Sharing ended.", "Video unterbrochen. Freigabe beendet.")) }
            }
        }
    }

    private func askVideo(_ app: AppState, chat: ChatModel, key: UUID) async throws {
        guard let cloud = streamCloud, let link, cloud === app.cloud, let lastUpload,
              ContinuousClock.now - lastUpload < .seconds(4), allowed(app, chat), idle(chat) else { throw PhoneProblem.picture }
        phase = .waiting
        videoTurn += 1
        let detail = VideoLink.needsDetail(question)
        if detail {
            if source == .screen { try screen.requestDetail() }
            needDetail = true
        }
        let deadline = ContinuousClock.now + .seconds(4)
        while needDetail || link.uploading {
            try await Task.sleep(for: .milliseconds(30))
            guard revision == key, ContinuousClock.now < deadline else { throw PhoneProblem.picture }
        }
        guard revision == key, allowed(app, chat), idle(chat), cloud === app.cloud else { throw PhoneProblem.stopped }
        let reply = try await link.ask(turn: videoTurn, question: question, detail: detail)
        try Task.checkCancellation()
        guard revision == key, allowed(app, chat), cloud === app.cloud, idle(chat) else { throw PhoneProblem.stopped }
        answer = reply
        phase = .reading
        try await reader.speak(answer)
        try await Task.sleep(for: .milliseconds(300))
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
            if source == .microphone, useBackground, backgroundDeadline != nil, question.isEmpty,
               ContinuousClock.now - start > .seconds(2), (final || ContinuousClock.now - start > .seconds(29)) { return }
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
        chat.send(iphoneVoice:true)
        guard chat.isBusy else { throw PhoneProblem.chat }
        sent = true
        let deadline = ContinuousClock.now + .seconds(120)
        while chat.isBusy || chat.isLoading {
            try await Task.sleep(for: .milliseconds(180))
            guard allowed(app, chat) else { throw PhoneProblem.stopped }
            if chat.turn?.frontier?.isOpen == true || chat.recoveredCard?.isOpen == true || !chat.openApprovals.isEmpty {
                sent = false
                throw PhoneProblem.approval
            }
            if ContinuousClock.now > deadline { throw PhoneProblem.timeout }
        }
        sent = false
        guard chat.problem == nil else { throw PhoneProblem.chat }
        guard allowed(app, chat), idle(chat) else { throw PhoneProblem.approval }
        guard let reply = SpokenTurn.answer(chat.messages, after: previous, question: text) else { throw PhoneProblem.chat }
        answer = reply
        phase = .reading
        try await reader.speak(answer)
        try await Task.sleep(for: .milliseconds(300))
    }

    func stop(_ message: String? = nil) {
        revision = UUID()
        device.reset()
        localReply = false
        openingApp = false
        run?.cancel()
        run = nil
        pump?.cancel()
        pump = nil
        link?.stop()
        link = nil
        needDetail = false
        streamCloud = nil
        videoTurn = 0
        lastUpload = nil
        leaseAt = nil
        transmitting = false
        live = false
        limit?.cancel()
        limit = nil
        if sent, activeChat?.isBusy == true, activeChat?.turn?.frontier?.isOpen != true,
           activeChat?.recoveredCard?.isOpen != true, activeChat?.openApprovals.isEmpty == true { activeChat?.stop() }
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