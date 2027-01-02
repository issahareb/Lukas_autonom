// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit

/// Opening this row checks the paired server. The only composer is the chat's.
struct PersonalPlanEntry: View {
    @Environment(AppState.self) private var app
    @State private var presentedScope: String?

    var body: some View {
        if let api = PersonalPlanAPI(app) {
            Button { presentedScope = api.scope } label: {
                HStack(spacing: 12) {
                    RowSymbol(name: "person.badge.clock")
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t("ChatGPT plan", "ChatGPT-Abo")).font(.headline)
                        Text(app.personalPlan.selected ? app.personalPlan.model :
                             t("Use in this chat on your own server", "In diesem Chat auf deinem Server nutzen"))
                            .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                    if app.personalPlan.selected {
                        Image(systemName: "checkmark").font(.headline).foregroundStyle(.glowText)
                    } else { Image(systemName: "chevron.right").font(.caption).foregroundStyle(.muted) }
                }
                .padding(12).cardSurface(20).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityIdentifier("personal-plan-open")
            .sheet(isPresented: Binding(get: { presentedScope == api.scope }, set: {
                if !$0 { presentedScope = nil }
            })) {
                PersonalPlanView(api: api).id(api.scope)
            }
            .id(api.scope)
        }
    }
}

private struct PersonalPlanView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    let api: PersonalPlanAPI
    @State private var secret = ""
    @State private var paired = false
    @State private var replaceKey = false
    @State private var status: PersonalPlanAPI.Status?
    @State private var model = ""
    @State private var disconnectTarget: (session: String?, previous: String?)?
    @State private var confirmForget = false
    @State private var message: String?
    @State private var revocationUnconfirmed = false
    @State private var reading = false
    @State private var operation: Task<Void, Never>?

    private var active: Bool {
        phase == .active && !app.isLocked && !app.isSignedOut && !app.isDemo &&
        !app.isHosted && app.service != nil && app.address == api.address
    }
    private var busy: Bool { reading || operation != nil }
    private var watch: String? {
        guard active, message == nil, operation == nil, disconnectTarget == nil,
              status?.job?.state == .running else { return nil }
        return status?.job?.id
    }

    var body: some View {
        NavigationStack {
            Form {
                if let message {
                    Section {
                        Label(message, systemImage: "exclamationmark.triangle").foregroundStyle(.warn)
                        Button(t("Check status", "Status prüfen")) { Task { await refresh() } }.disabled(busy)
                    }
                }
                if revocationUnconfirmed {
                    Section {
                        Text(t("OpenAI did not confirm revocation. Disconnect Lukas in ChatGPT under Security and login.",
                               "OpenAI hat den Widerruf nicht bestätigt. Trenne Lukas in ChatGPT unter Sicherheit und Anmeldung."))
                            .foregroundStyle(.warn)
                    }
                }
                if app.personalPlan.selected {
                    Section {
                        LabeledContent(t("Selected", "Ausgewählt"), value: app.personalPlan.model)
                        if let status, !app.personalPlan.matches(api: api, status: status) {
                            Text(t("Sending is paused. Select a connected ChatGPT model again or switch to Lukas.",
                                   "Senden pausiert. Wähle erneut ein verbundenes ChatGPT-Modell oder wechsle zu Lukas."))
                                .font(.footnote).foregroundStyle(.warn)
                        }
                        Button(t("Use the regular Lukas model", "Reguläres Lukas-Modell verwenden")) {
                            app.personalPlan.clear()
                            dismiss()
                        }.disabled(busy).accessibilityIdentifier("personal-plan-off")
                    }
                }
                if let status {
                    if status.sameChat != true {
                        Section {
                            Label(t("Update your Personal server to use your ChatGPT plan in this chat.",
                                    "Aktualisiere deinen Personal-Server, um das ChatGPT-Abo in diesem Chat zu nutzen."),
                                  systemImage: "arrow.down.circle")
                        }
                    } else if status.connected { modelSelection(status) }
                    else { login }
                    if let job = status.job { result(job) }
                } else if (!paired || replaceKey) && !reading { pairing }
                connection
            }
            .scrollDismissesKeyboard(.interactively).scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(t("Personal · ChatGPT plan", "Personal · ChatGPT-Abo")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Done", "Fertig")) { dismiss() }.disabled(operation != nil)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() }
                    else {
                        Button { Task { await refresh() } } label: {
                            Label(t("Refresh", "Aktualisieren"), systemImage: "arrow.clockwise")
                        }
                    }
                }
            }
        }
        .tint(.glowText)
        .interactiveDismissDisabled(operation != nil)
        .opacity(active ? 1 : 0)
        .accessibilityHidden(!active)
        .allowsHitTesting(active)
        .onChange(of: active) {
            if !active {
                secret = ""
                disconnectTarget = nil
                confirmForget = false
            }
        }
        .task(id: active) {
            guard active else { return }
            // A cancelled read from before the lock can still be unwinding.
            // Wait for that read only. A mutation supplies its own status.
            while reading {
                do { try await Task.sleep(for: .milliseconds(50)) } catch { return }
            }
            await refresh()
        }
        .task(id: watch) {
            guard let id = watch else { return }
            while watch == id {
                do { try await Task.sleep(for: .seconds(4)) } catch { return }
                guard watch == id else { return }
                await refresh()
            }
        }
        .onDisappear { operation?.cancel(); secret = "" }
    }

    private var pairing: some View {
        Section {
            SecureField(t("Owner key", "Betreiberschlüssel"), text: $secret)
                .autocorrectionDisabled().textInputAutocapitalization(.never).disabled(busy)
                .accessibilityIdentifier("personal-plan-owner")
            Button(t("Verify and save on this iPhone", "Prüfen und auf diesem iPhone sichern")) {
                let candidate = secret
                secret = ""
                perform { try await api.pair(candidate) }
            }
            .disabled(busy || secret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        } header: {
            Text(api.address.host)
        } footer: {
            Text(t("Only use a Personal server you alone control. Enter its separate LUKAS_PERSONAL_PLAN_KEY, 64 lowercase hexadecimal characters. Never enter your ChatGPT password here.",
                   "Nutze nur einen Personal-Server, den du allein kontrollierst. Gib dessen separaten LUKAS_PERSONAL_PLAN_KEY ein, 64 kleine Hexadezimalzeichen. Gib hier nie dein ChatGPT-Passwort ein."))
        }
    }

    private var login: some View {
        Section {
            Text(t("Sign in at OpenAI and allow plan use. Your own server keeps the session in memory so it can work while the app is closed. Sign in again after a restart or if the session expires.",
                   "Melde dich bei OpenAI an und erlaube die Abo-Nutzung. Dein Server hält die Sitzung im Arbeitsspeicher, damit er bei geschlossener App weiterarbeiten kann. Nach einem Neustart oder Ablauf meldest du dich erneut an."))
            Button(t("Continue with ChatGPT", "Mit ChatGPT fortfahren")) { perform { try await api.connect() } }
                .disabled(busy || message != nil).accessibilityIdentifier("personal-plan-connect")
        } header: { Text(t("Connect your plan", "Abo verbinden")) }
    }

    private func modelSelection(_ status: PersonalPlanAPI.Status) -> some View {
        Section {
            if status.session.flatMap({ UUID(uuidString: $0) }) == nil {
                Text(t("Reconnect your ChatGPT account.", "Verbinde dein ChatGPT-Konto erneut."))
            } else if status.models.isEmpty {
                Text(t("No eligible model is available. Refresh to check again.", "Kein freigegebenes Modell verfügbar. Aktualisiere die Ansicht."))
            } else {
                Picker(t("Model", "Modell"), selection: $model) {
                    ForEach(status.models, id: \.self) { Text($0).tag($0) }
                }
                Button(t("Use ChatGPT plan in chat", "ChatGPT-Abo im Chat verwenden")) {
                    guard active, !busy, message == nil,
                          app.personalPlan.select(api: api, status: status, model: model) else { return }
                    dismiss()
                }
                .disabled(busy || message != nil || !status.models.contains(model) || status.job?.state == .running)
                .accessibilityIdentifier("personal-plan-select")
            }
        } header: {
            Text(t("Reply with ChatGPT", "Mit ChatGPT antworten"))
        } footer: {
            Text(t("Keep writing in the usual chat. Confirm each task separately before your server starts working in the background. The selection applies across chats until you switch models or leave this session. No automatic switch to API billing.",
                   "Schreibe im gewohnten Chat. Bestätige jeden Auftrag einzeln, bevor dein Server im Hintergrund startet. Die Auswahl gilt für alle Chats bis zum Modellwechsel oder Sitzungsende. Kein automatischer Wechsel zur API-Abrechnung."))
        }
    }

    private func result(_ job: PersonalPlanAPI.Job) -> some View {
        Section {
            LabeledContent(job.state.title, value: job.model)
            if job.state == .running {
                Text(t("Your server keeps working if you close the app.", "Dein Server arbeitet weiter, wenn du die App schließt."))
                Button(t("Stop job", "Auftrag stoppen"), role: .destructive) { perform { try await api.cancel(job.id) } }
                    .disabled(busy).accessibilityIdentifier("personal-plan-cancel")
            } else if job.state == .done, job.conversation != nil {
                Label(t("Answer saved in the chat", "Antwort im Chat gespeichert"), systemImage: "checkmark.circle")
            } else if job.state == .done, let text = job.text {
                Text(text).textSelection(.enabled).accessibilityIdentifier("personal-plan-result")
            }
            DisclosureGroup(t("Measurements", "Messwerte")) {
                LabeledContent(t("Started", "Start"), value: Date(timeIntervalSince1970: job.started / 1000).formatted())
                if let end = job.ended, end >= job.started {
                    LabeledContent(t("Duration", "Dauer"), value: Duration.seconds((end - job.started) / 1000).formatted())
                }
                LabeledContent(t("Steps", "Schritte"), value: job.steps.formatted())
                LabeledContent(t("Model calls", "Modellaufrufe"), value: job.calls.formatted())
                LabeledContent(t("Input tokens", "Eingabetokens"), value: job.inputTokens.formatted())
                LabeledContent(t("Output tokens", "Ausgabetokens"), value: job.outputTokens.formatted())
                LabeledContent(t("Calls without token counts", "Aufrufe ohne Tokenwerte"), value: job.unmeasured.formatted())
                Text(t("Measured tokens alone do not show the percentage of your plan used.",
                       "Gemessene Tokens allein zeigen nicht, wie viel Prozent deines Abos verbraucht wurden."))
                    .font(.footnote).foregroundStyle(.muted)
            }
        } header: {
            Text(t("Last job", "Letzter Auftrag"))
        } footer: {
            Text(t("Disconnecting leaves saved chat messages in place. Stopping cannot restore allowance already used.",
                   "Beim Trennen bleiben gespeicherte Chatnachrichten erhalten. Ein Stopp erstattet kein verbrauchtes Kontingent."))
        }
    }

    private var connection: some View {
        Section {
            LabeledContent(t("Personal server", "Personal-Server"), value: api.address.host)
            if let account = status?.account { LabeledContent(t("Account", "Konto"), value: account) }
            if let usage = URL(string: "https://chatgpt.com/settings/usage") {
                Link(t("Manage ChatGPT usage", "ChatGPT-Verbrauch verwalten"), destination: usage)
            }
            if paired {
                if let status, status.connected || status.job != nil {
                    Button(t("Disconnect ChatGPT", "ChatGPT trennen"), role: .destructive) {
                        disconnectTarget = (status.session, status.job?.id)
                    }
                        .disabled(busy)
                        .confirmationDialog(t("Stop work and disconnect ChatGPT? Saved chat messages remain.", "Auftrag stoppen und ChatGPT trennen? Gespeicherte Nachrichten bleiben im Chat."),
                                            isPresented: Binding(get: { disconnectTarget != nil }, set: {
                                                if !$0 { disconnectTarget = nil }
                                            }), titleVisibility: .visible, presenting: disconnectTarget) { snapshot in
                            Button(t("Disconnect", "Trennen"), role: .destructive) {
                                perform { try await api.disconnect(session: snapshot.session, previous: snapshot.previous) }
                            }
                        }
                }
                Button(t("Forget owner key", "Betreiberschlüssel vergessen"), role: .destructive) { confirmForget = true }
                    .disabled(busy)
                    .confirmationDialog(t("Remove the key from this iPhone? The server session and any active job will continue.",
                                          "Schlüssel vom iPhone entfernen? Die Serversitzung und ein laufender Auftrag bleiben aktiv."),
                                        isPresented: $confirmForget, titleVisibility: .visible) {
                        Button(t("Forget key", "Schlüssel vergessen"), role: .destructive) { forget() }
                    }
            }
        } header: { Text(t("Connection", "Verbindung")) }
    }

    private func perform(_ work: @escaping @MainActor () async throws -> PersonalPlanAPI.Status) {
        guard !busy, active else { return }
        message = nil
        operation = Task { @MainActor in
            defer { operation = nil }
            do { receive(try await work()) }
            catch { show(error) }
        }
    }

    private func refresh() async {
        guard !busy, active, !Task.isCancelled else { return }
        reading = true
        defer { reading = false }
        do {
            paired = try api.ownerKey() != nil
            if paired { receive(try await api.status()) }
            else { status = nil; message = nil }
        } catch { show(error) }
    }

    private func receive(_ update: PersonalPlanAPI.Status) {
        guard !Task.isCancelled, PersonalPlanAPI(app)?.scope == api.scope else { return }
        let preferred = app.personalPlan.model
        if status == nil, update.models.contains(preferred) { model = preferred }
        status = update
        paired = true
        replaceKey = false
        secret = ""
        if !update.models.contains(model) { model = update.models.first ?? "" }
        if update.revocationUnconfirmed == true { revocationUnconfirmed = true }
        message = nil
    }

    private func forget() {
        do {
            try api.forget()
            paired = false
            replaceKey = false
            secret = ""
            status = nil
            model = ""
            message = nil
        } catch { show(error) }
    }

    private func show(_ error: Error) {
        guard !Task.isCancelled, !(error is CancellationError) else { return }
        switch error as? PersonalPlanAPI.Failure {
        case .invalidKey, .status(403):
            status = nil
            replaceKey = true
            message = t("Check the owner key and server permissions.", "Prüfe Betreiberschlüssel und Serverberechtigungen.")
        case .keychain:
            message = t("The iPhone keychain is unavailable.", "Der iPhone-Schlüsselbund ist nicht verfügbar.")
        case .status(404):
            message = t("Personal plan jobs are disabled on this server.", "Abo-Aufträge sind auf diesem Server deaktiviert.")
        case .status(401), .changed:
            message = t("Check the server connection and refresh the session.", "Prüfe die Serververbindung und aktualisiere die Sitzung.")
        case .status(409):
            message = t("The job changed. Refresh before continuing.", "Der Auftrag hat sich geändert. Aktualisiere vor dem Fortfahren.")
        case .status(429):
            message = t("Limit reached. Check ChatGPT usage.", "Limit erreicht. Prüfe deinen ChatGPT-Verbrauch.")
        case .status(412):
            message = t("Server policy blocks this operation.", "Die Serverrichtlinie blockiert diesen Vorgang.")
        case .status(400):
            message = t("The server rejected the request. Check the input.", "Der Server hat die Anfrage abgelehnt. Prüfe die Eingabe.")
        default:
            message = t("No confirmation. Check status before trying again.", "Keine Bestätigung. Prüfe vor einem neuen Versuch den Status.")
        }
    }
}

extension PersonalPlanAPI.Job.State {
    var title: String {
        switch self {
        case .running: t("Running", "In Arbeit")
        case .done: t("Complete", "Fertig")
        case .cancelled: t("Stopped", "Gestoppt")
        case .blocked: t("Blocked", "Blockiert")
        case .limit: t("Plan limit reached", "Abo-Limit erreicht")
        case .expired: t("Session expired", "Sitzung abgelaufen")
        case .failed: t("Failed", "Fehlgeschlagen")
        case .interrupted: t("Interrupted", "Unterbrochen")
        }
    }
}
