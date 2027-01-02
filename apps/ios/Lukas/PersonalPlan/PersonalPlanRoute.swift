// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Observation
import SwiftUI
import UIKit

/// A model choice lasts for this pairing. Permission lasts for one message.
@MainActor @Observable
final class PersonalPlanRoute {
    private struct Choice: Equatable {
        let scope, session, model: String
    }
    private var choice: Choice?
    var model: String { choice?.model ?? "" }
    var selected = false {
        didSet { if !selected { rejectPending() } }
    }

    fileprivate struct Approval: Identifiable {
        let id: UUID
        let host, model, text: String
        let files: [ChatFile]
        let reply: CheckedContinuation<Bool, Never>
    }
    fileprivate private(set) var pending: Approval?

    func clear() {
        selected = false
        choice = nil
    }

    func matches(api: PersonalPlanAPI, status: PersonalPlanAPI.Status) -> Bool {
        guard let choice else { return false }
        return selected && api.scope == choice.scope && status.sameChat == true && status.connected &&
            choice.session == status.session && status.models.contains(choice.model)
    }

    func select(api: PersonalPlanAPI, status: PersonalPlanAPI.Status, model: String) -> Bool {
        guard status.sameChat == true, status.connected, let session = status.session,
              UUID(uuidString: session) != nil, status.job?.state != .running,
              !model.isEmpty, status.models.contains(model) else { return false }
        rejectPending()
        choice = Choice(scope: api.scope, session: session, model: model)
        selected = true
        return true
    }

    fileprivate func resolve(_ id: UUID, allow: Bool) {
        guard let approval = pending, approval.id == id else { return }
        pending = nil
        approval.reply.resume(returning: allow)
    }

    fileprivate func rejectPending() {
        if let pending { resolve(pending.id, allow: false) }
    }

    private func confirm(_ message: OutgoingMessage, host: String, files: [ChatFile]) async -> Bool {
        guard pending == nil, !Task.isCancelled else { return false }
        let timeout = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(120)) } catch { return }
            self?.resolve(message.turn, allow: false)
        }
        defer { timeout.cancel() }
        return await withCheckedContinuation { reply in
            pending = Approval(id: message.turn, host: host, model: model, text: message.text, files: files, reply: reply)
        }
    }

    /// The caller takes this snapshot synchronously. An expired session must
    /// show an error in the original chat and never call LukasService.send.
    func prepare(_ message: OutgoingMessage, app: AppState) -> ChatPlanTurn? {
        guard selected else { return nil }
        let target = choice
        return ChatPlanTurn(run: { [weak self, weak app, weak source = app.chat] conversation, emit in
            guard let self, let app, let source, let target, let api = PersonalPlanAPI(app),
                  target.scope == api.scope, app.chat === source else {
                emit(.failure(Self.reconnect))
                return
            }
            try await self.run(message, in: conversation, chat: source, app: app, api: api, target: target, emit: emit)
        }, stop: { [weak self] in
            self?.resolve(message.turn, allow: false)
        })
    }

    private static var reconnect: String {
        t("Check the ChatGPT connection and select the model again.",
          "Prüfe die ChatGPT-Verbindung und wähle das Modell erneut aus.")
    }

    private func run(_ message: OutgoingMessage, in conversation: Int, chat: ChatModel, app: AppState,
                     api: PersonalPlanAPI, target: Choice, emit: @MainActor (ChatEvent) -> Void) async throws {
        @MainActor func canApprove() -> Bool {
            !Task.isCancelled && selected && choice == target && !app.isLocked && !app.isSignedOut &&
            UIApplication.shared.applicationState == .active && app.tab == .chat &&
            app.chat === chat && chat.conversationId == conversation && chat.isPlanTurn
        }
        guard canApprove() else { emit(.failure(Self.reconnect)); return }
        guard message.approval == nil, message.notice == nil, !message.hasWaited,
              !message.text.hasPrefix("/"), message.text.utf8.count <= 32_000,
              message.attachments.count <= 25, chat.sent.files.map(\.id) == message.attachments else {
            emit(.failure(t("Use a regular message up to 32,000 UTF-8 bytes. Commands, notices and approvals require the regular Lukas model.",
                            "Verwende eine Nachricht mit bis zu 32.000 UTF-8-Bytes. Befehle, Meldungen und Freigaben brauchen das reguläre Lukas-Modell.")))
            return
        }
        if chat.sent.files.contains(where: { $0.isVideo || $0.mimeType == "application/pdf" }) {
            emit(.failure(t("Attach PNG, JPEG, WebP, GIF or UTF-8 text files only.",
                            "Hänge nur PNG-, JPEG-, WebP-, GIF- oder UTF-8-Textdateien an.")))
            return
        }
        let status: PersonalPlanAPI.Status
        do { status = try await api.status() }
        catch { emit(.failure(Self.reconnect)); return }
        guard canApprove(), matches(api: api, status: status) else { emit(.failure(Self.reconnect)); return }
        guard status.job?.state != .running else {
            emit(.failure(t("Your Personal server is still working. Check the current task under ChatGPT plan.",
                            "Dein Personal-Server arbeitet noch. Prüfe den laufenden Auftrag unter ChatGPT-Abo.")))
            return
        }
        guard await confirm(message, host: api.address.host, files: chat.sent.files), canApprove() else {
            emit(.failure(t("Not sent. The task was not approved.", "Nicht gesendet. Der Auftrag wurde nicht bestätigt.")))
            return
        }

        let id = message.turn.uuidString.lowercased()
        var saved: Int?
        @MainActor func readStatus() async throws -> PersonalPlanAPI.Status {
            while app.chat === chat, !app.isSignedOut {
                if app.isLocked || UIApplication.shared.applicationState != .active {
                    try await Task.sleep(for: .seconds(1))
                    continue
                }
                do { return try await api.status() }
                catch PersonalPlanAPI.Failure.changed where app.isLocked { continue }
            }
            throw PersonalPlanAPI.Failure.changed
        }

        @MainActor func matching(_ update: PersonalPlanAPI.Status) -> PersonalPlanAPI.Job? {
            guard update.sameChat == true, let job = update.job, job.id == id, job.conversation == conversation,
                  job.model == target.model, let key = job.savedMessageId, key > 0 else { return nil }
            if saved == nil { saved = key; emit(.saved(messageId: key)) }
            return saved == key ? job : nil
        }

        do {
            // Let the one POST settle before sending Stop. Otherwise a cancel
            // could reach the server first and the job could start afterwards.
            var update: PersonalPlanAPI.Status
            do {
                update = try await Task { @MainActor in
                    try await api.submit(id: id, previous: status.job?.id, session: target.session, model: target.model,
                                         prompt: message.text, conversation: conversation, attachmentIds: message.attachments)
                }.value
            } catch {
                try Task.checkCancellation()
                // Recover a lost acknowledgement by reading only. Never repost.
                guard let latest = try? await readStatus(), matching(latest) != nil else {
                    try Task.checkCancellation()
                    if case .status(let code) = error as? PersonalPlanAPI.Failure, (400..<500).contains(code) {
                        emit(.failure(t("The server declined this task. Check the connection, model and attachments.",
                                        "Der Server hat den Auftrag abgelehnt. Prüfe Verbindung, Modell und Anhänge.")))
                        return
                    }
                    throw error
                }
                update = latest
            }
            while let job = matching(update) {
                try Task.checkCancellation()
                switch job.state {
                case .done:
                    if let text = job.text { emit(.answer(text)) }
                    emit(.done)
                    return
                case .running:
                    emit(.progress(t("Personal server · \(job.steps) steps", "Personal-Server · \(job.steps) Schritte")))
                default:
                    emit(.failure(job.state.title))
                    return
                }
                try await Task.sleep(for: .seconds(2))
                guard app.chat === chat, !app.isSignedOut else { return }
                update = try await readStatus()
            }
            guard saved != nil else { throw PersonalPlanAPI.Failure.unexpected }
            emit(.failure(t("The task changed. Check this conversation before sending again.",
                            "Der Auftrag hat sich geändert. Prüfe diesen Chat vor einem erneuten Senden.")))
        } catch {
            if Task.isCancelled {
                let cancellation = Task { try await api.cancel(id) }
                if let status = try? await cancellation.value { _ = matching(status) }
                return
            }
            guard saved != nil else { throw error }
            emit(.failure(t("Status unavailable. Your server may still be working. Check ChatGPT plan before sending again.",
                            "Status nicht verfügbar. Dein Server arbeitet eventuell weiter. Prüfe vor erneutem Senden das ChatGPT-Abo.")))
        }
    }
}

extension View {
    @MainActor func personalPlanConfirmation(_ app: AppState) -> some View {
        modifier(PersonalPlanConfirmation(app: app))
    }
}

private struct PersonalPlanConfirmation: ViewModifier {
    @Environment(\.scenePhase) private var phase
    let app: AppState

    private var visible: Bool {
        phase == .active && !app.isLocked && !app.isSignedOut && app.tab == .chat &&
        app.chat?.isPlanTurn == true && !app.showsChats && !app.showsTools
    }

    func body(content: Content) -> some View {
        let route = app.personalPlan
        let current = route.pending?.id
        content
            .sheet(item: Binding(get: { route.pending }, set: { value in
                if value == nil, let current { route.resolve(current, allow: false) }
            })) { request in
                NavigationStack {
                    Form {
                        Section {
                            LabeledContent(t("Server", "Server"), value: request.host)
                            LabeledContent(t("Model", "Modell"), value: request.model)
                            Text(verbatim: request.text)
                            ForEach(request.files) { file in
                                Label(file.filename, systemImage: "paperclip")
                            }
                        } header: { Text(t("This task", "Dieser Auftrag")) }
                        Section {
                            Text(t("Your server can keep working when the app is closed. It may use Lukas tools, memories and subagents, and send this message, attachments and relevant chat context to OpenAI.",
                                   "Dein Server darf bei geschlossener App weiterarbeiten. Er kann Lukas-Werkzeuge, Erinnerungen und Unteragenten nutzen und diese Nachricht, Anhänge sowie relevanten Chatkontext an OpenAI senden."))
                            Text(t("This uses your ChatGPT allowance and any enabled credits. Other services may charge separately.",
                                   "Dabei werden dein ChatGPT-Kontingent und ggf. freigegebene Credits genutzt. Andere Dienste können extra kosten."))
                            Button(t("Allow background work and send", "Hintergrundauftrag erlauben und senden")) {
                                route.resolve(request.id, allow: visible)
                            }
                            .accessibilityIdentifier("personal-plan-submit")
                        } header: { Text(t("Allow once", "Einmal erlauben")) }
                    }
                    .navigationTitle(t("ChatGPT plan", "ChatGPT-Abo")).navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(t("Cancel", "Abbrechen")) { route.resolve(request.id, allow: false) }
                        }
                    }
                }
                .tint(.glowText)
                .opacity(visible ? 1 : 0).allowsHitTesting(visible).accessibilityHidden(!visible)
                .onDisappear { route.resolve(request.id, allow: false) }
            }
            .onChange(of: visible) { if !visible { route.rejectPending() } }
            .onChange(of: current) { if !visible { route.rejectPending() } }
            .onDisappear { route.rejectPending() }
    }
}
