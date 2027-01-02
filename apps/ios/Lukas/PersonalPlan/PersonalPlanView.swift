// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit
import PhotosUI
import CoreTransferable
import ImageIO
import UniformTypeIdentifiers

/// Nothing is sent when this row appears. Opening it retrieves the last job
/// from the paired server. A supplied draft stays editable until confirmation.
struct PersonalPlanEntry: View {
    @Environment(AppState.self) private var app
    @State private var presentedScope: String?
    private let offeredDraft: String

    init(offeredDraft: String = "") { self.offeredDraft = offeredDraft }

    var body: some View {
        if let api = PersonalPlanAPI(app) {
            Button { presentedScope = api.scope } label: {
                HStack(spacing: 12) {
                    RowSymbol(name: "person.badge.clock")
                    VStack(alignment: .leading, spacing: 3) {
                        Text(t("ChatGPT plan", "ChatGPT-Abo")).font(.headline)
                        Text(t("Background jobs on your own server", "Hintergrundaufträge auf deinem Server"))
                            .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(.muted)
                }
                .padding(12).cardSurface(20).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityIdentifier("personal-plan-open")
            .sheet(isPresented: Binding(get: { presentedScope == api.scope }, set: {
                if !$0 { presentedScope = nil }
            })) {
                PersonalPlanView(api: api, draft: offeredDraft).id(api.scope)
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
    @State private var draft: String
    @State private var secret = ""
    @State private var paired = false
    @State private var replaceKey = false
    @State private var status: PersonalPlanAPI.Status?
    @State private var model = ""
    @State private var consent = false
    @State private var disconnectTarget: (session: String?, previous: String?)?
    @State private var confirmForget = false
    @State private var message: String?
    @State private var revocationUnconfirmed = false
    @State private var reading = false
    @State private var operation: Task<Void, Never>?
    @State private var submission: (id: String, prompt: String, photo: UUID?)?
    @State private var selection: PhotosPickerItem?
    @State private var photo: AnalysisPhoto?
    @State private var photoFailed = false

    init(api: PersonalPlanAPI, draft: String) {
        self.api = api
        _draft = State(initialValue: draft)
    }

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
                if let status {
                    if let job = status.job { result(job) }
                    if status.connected {
                        if status.job?.state != .running { composer(status) }
                    } else { login }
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
                consent = false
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
        .onDisappear { operation?.cancel(); secret = ""; removePhoto() }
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

    private func composer(_ status: PersonalPlanAPI.Status) -> some View {
        Section {
            if status.session.flatMap({ UUID(uuidString: $0) }) == nil {
                Text(t("Session identifier missing. Reconnect before starting a job.",
                       "Die Sitzungskennung fehlt. Verbinde dein Abo vor dem Start erneut."))
            } else if status.models.isEmpty {
                Text(t("No eligible model is available. Refresh to check again.", "Kein freigegebenes Modell verfügbar. Aktualisiere die Ansicht."))
            } else {
                Picker(t("Model", "Modell"), selection: $model) {
                    ForEach(status.models, id: \.self) { Text($0).tag($0) }
                }.onChange(of: model) { consent = false }
                TextField(t("Describe a task", "Auftrag beschreiben"), text: $draft, axis: .vertical)
                    .lineLimit(4...12).onChange(of: draft) { consent = false }
                    .accessibilityIdentifier("personal-plan-prompt")
                if draft.utf8.count > 32_000 {
                    Text(t("Shorten the task to 32,000 UTF-8 bytes.", "Kürze den Auftrag auf 32.000 UTF-8-Bytes."))
                        .font(.footnote).foregroundStyle(.warn)
                }
                photoInput
                Toggle(isOn: $consent) {
                    Text(t("Allow this job to run in the background", "Diesen Auftrag im Hintergrund erlauben")).font(.headline)
                    Text(t("My server may use Lukas tools, memories and subagents for this task and send relevant context to OpenAI, even after I close the app. My plan and enabled credits may be used. Other services may charge separately.",
                           "Mein Server darf dafür auch bei geschlossener App Lukas-Werkzeuge, Erinnerungen und Unteragenten nutzen und relevanten Kontext an OpenAI senden. Das kann Abo-Kontingent und freigegebene Credits verbrauchen. Andere Dienste können extra kosten."))
                        .font(.footnote).foregroundStyle(.muted)
                }
                .disabled(selection != nil || photoFailed)
                .accessibilityIdentifier("personal-plan-consent")
                Button(t("Start with ChatGPT plan", "Mit ChatGPT-Abo starten")) { submit(status) }
                    .disabled(!canSubmit(status)).accessibilityIdentifier("personal-plan-submit")
            }
        } header: {
            Text(t("New job · Using ChatGPT plan", "Neuer Auftrag · ChatGPT-Abo"))
        } footer: {
            Text(t("The new job replaces the previous result. Save it first. Approvals stay in Lukas. No automatic switch to API billing.",
                   "Der neue Auftrag ersetzt das letzte Ergebnis. Sichere es vorher. Freigaben bleiben in Lukas. Kein automatischer Wechsel zur API-Abrechnung."))
        }
        .disabled(operation != nil)
    }

    @ViewBuilder private var photoInput: some View {
        PhotosPicker(selection: Binding(get: { selection }, set: { item in
            guard let item else { return }
            removePhoto()
            selection = item
        }), matching: .images, preferredItemEncoding: .current) {
            Label(photo == nil ? t("Choose a photo for analysis", "Foto zur Analyse auswählen")
                               : t("Replace photo", "Foto ersetzen"), systemImage: "photo")
        }
        .accessibilityIdentifier("personal-plan-photo")
        .task(id: selection) {
            guard let item = selection else { return }
            let loaded = try? await item.loadTransferable(type: AnalysisPhoto.self)
            guard !Task.isCancelled, selection == item else { return }
            photo = loaded
            photoFailed = loaded == nil
            consent = false
            selection = nil
        }
        if selection != nil || photoFailed || photo != nil {
            if let photo {
                Image(decorative: photo.preview, scale: 1)
                    .resizable().scaledToFit().frame(maxHeight: 140)
                    .accessibilityLabel(t("Photo preview", "Fotovorschau"))
                Text(t("Analysis only. When you start, your server sends this resized JPEG to OpenAI. Original photo metadata is removed on this iPhone.",
                       "Nur zur Analyse. Beim Start geht dieses verkleinerte JPEG über deinen Server an OpenAI. Das iPhone entfernt die ursprünglichen Fotometadaten."))
                    .font(.footnote).foregroundStyle(.muted)
            } else if photoFailed {
                Text(t("Could not prepare the photo. Choose another or remove it.",
                       "Foto konnte nicht vorbereitet werden. Wähle ein anderes oder entferne es.")).foregroundStyle(.warn)
            } else { ProgressView(t("Preparing photo", "Foto wird vorbereitet")) }
            Button(t("Remove photo", "Foto entfernen"), role: .destructive) { removePhoto() }
                .accessibilityIdentifier("personal-plan-photo-remove")
        }
    }

    private func removePhoto() {
        selection = nil
        photo = nil
        photoFailed = false
        consent = false
    }

    private func result(_ job: PersonalPlanAPI.Job) -> some View {
        Section {
            LabeledContent(job.state.title, value: job.model)
            if job.state == .running {
                Text(t("You can close the app. Return here for the result.", "Du kannst die App schließen. Hier findest du später das Ergebnis."))
                Button(t("Stop job", "Auftrag stoppen"), role: .destructive) { perform { try await api.cancel(job.id) } }
                    .disabled(busy).accessibilityIdentifier("personal-plan-cancel")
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
            Text(t("The server keeps this result until the next job, disconnect or restart. Already used allowance cannot be restored by stopping.",
                   "Das Ergebnis bleibt bis zum nächsten Auftrag, Trennen oder Serverneustart verfügbar. Ein Stopp erstattet kein verbrauchtes Kontingent."))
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
                        .confirmationDialog(t("Stop work, clear the result and end the server session?", "Auftrag stoppen, Ergebnis löschen und Serversitzung beenden?"),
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

    private func canSubmit(_ status: PersonalPlanAPI.Status) -> Bool {
        active && !busy && consent && message == nil && submission == nil && selection == nil && !photoFailed &&
        status.connected && status.session != nil && status.models.contains(model) && status.job?.state != .running &&
        draft.utf8.count <= 32_000 && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func submit(_ snapshot: PersonalPlanAPI.Status) {
        guard canSubmit(snapshot), let session = snapshot.session, UUID(uuidString: session) != nil,
              status?.session == session, status?.job?.id == snapshot.job?.id else { return }
        let id = UUID().uuidString.lowercased(), prompt = draft, selected = model
        let jpeg = photo?.jpeg
        submission = (id, prompt, photo?.id)
        perform {
            try await api.submit(id: id, previous: snapshot.job?.id, session: session, model: selected,
                                 prompt: prompt, image: jpeg)
        }
    }

    private func perform(_ work: @escaping @MainActor () async throws -> PersonalPlanAPI.Status) {
        guard !busy, active else { return }
        consent = false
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
        // An acknowledgement can arrive after a network error and a new edit.
        if let submission, submission.id == update.job?.id {
            if draft == submission.prompt { draft = "" }
            if let id = submission.photo, photo?.id == id { removePhoto() }
        }
        if status?.session != update.session || status?.account != update.account || !update.connected { removePhoto() }
        if status?.session != update.session || status?.job?.id != update.job?.id ||
            status?.account != update.account || !update.connected { consent = false }
        submission = nil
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
            removePhoto()
            paired = false
            replaceKey = false
            secret = ""
            status = nil
            model = ""
            draft = ""
            consent = false
            submission = nil
            message = nil
        } catch { show(error) }
    }

    private func show(_ error: Error) {
        guard !Task.isCancelled, !(error is CancellationError) else { return }
        consent = false
        switch error as? PersonalPlanAPI.Failure {
        case .invalidKey, .status(403):
            removePhoto()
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

/// Read the picker's temporary file inside the import callback. Only a fresh
/// raster enters the encoder, so EXIF, location and the original file stay out.
private struct AnalysisPhoto: Transferable, Sendable {
    let id = UUID()
    let jpeg: Data
    let preview: CGImage
    private enum Problem: Error { case unreadable }

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation<Self>(importedContentType: .image) { file in
            guard let source = CGImageSourceCreateWithURL(file.file as CFURL, nil) else { throw Problem.unreadable }
            for side in [2048, 1536, 1024, 768] {
                try Task.checkCancellation()
                let raster = try thumbnail(source, side: side)
                guard let rgb = CGColorSpace(name: CGColorSpace.sRGB),
                      let canvas = CGContext(data: nil, width: raster.width, height: raster.height, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: rgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
                else { throw Problem.unreadable }
                let bounds = CGRect(x: 0, y: 0, width: CGFloat(raster.width), height: CGFloat(raster.height))
                canvas.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
                canvas.fill(bounds)
                canvas.draw(raster, in: bounds)
                let data = NSMutableData()
                guard let image = canvas.makeImage(),
                      let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
                else { throw Problem.unreadable }
                let options = [kCGImageDestinationLossyCompressionQuality as String: 0.84] as CFDictionary
                CGImageDestinationAddImage(output, image, options)
                guard CGImageDestinationFinalize(output) else { throw Problem.unreadable }
                if data.length <= 1_500_000 {
                    let jpeg = data as Data
                    guard let encoded = CGImageSourceCreateWithData(jpeg as CFData, nil) else { throw Problem.unreadable }
                    return Self(jpeg: jpeg, preview: try thumbnail(encoded, side: 420))
                }
            }
            throw Problem.unreadable
        }
    }

    private static func thumbnail(_ source: CGImageSource, side: Int) throws -> CGImage {
        let options: [String: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways as String: true,
            kCGImageSourceCreateThumbnailWithTransform as String: true,
            kCGImageSourceThumbnailMaxPixelSize as String: side
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              image.width <= side, image.height <= side else { throw Problem.unreadable }
        return image
    }
}

private extension PersonalPlanAPI.Job.State {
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
