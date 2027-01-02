// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import VisionKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The floating bar: files, text and one button that sends or stops. While somebody writes it opens up,
/// the text gets the whole width and everything else moves below it.
struct Composer: View {
    @Environment(AppState.self) private var app
    @Bindable var chat: ChatModel
    @Binding var isWriting: Bool
    @Binding var addMenu: ComposerMenu
    var bento = false
    @Environment(\.colorScheme) private var scheme
    private var darkBar: Bool {
        bento && !isWriting && !hasFocus && chat.pending.isEmpty && !chat.isUploading &&
        chat.about == nil && chat.waiting.isEmpty && chat.draft.isEmpty
    }
    let open: (ChatFile) -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var picksModel = false
    @State private var media: MediaLink?
    @State private var searches = false
    @State private var showsWorkbench = false
    @State private var picksPhotos = false
    @State private var picksFiles = false
    @State private var extraction: AttachmentExtraction?
    @State private var spokenChat = false
    @State private var scansPages = false
    @State private var scanFailed = false
    @State private var takesPhoto = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var tooLarge = false
    @State private var asksForVoice = false
    @State private var photoFailed = false
    @State private var button = CGRect.zero
    @FocusState private var hasFocus: Bool
    @Environment(\.scenePhase) private var scenePhase
    @State private var lightStart: Date?

    private var activeBar: Bool {
        scenePhase == .active && !app.isLocked && !app.showsChats && !app.showsTools &&
            app.tab == .chat && app.chat === chat
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if hasFocus, !commands.isEmpty { CommandList(commands: commands, choose: choose).transition(.opacity.combined(with: .offset(y: 8))) }
            let waiting = chat.waiting.filter { $0.state != .sending }
            if !waiting.isEmpty { WaitingList(chat: chat, list: waiting) { hasFocus = true }.transition(.opacity.combined(with: .offset(y: 8))) }
            if let notice = chat.about { NoticeQuote(subject: notice.betreff) { chat.about = nil } }
            if !chat.pending.isEmpty || chat.isUploading { files }
            if !app.isDemo, !chat.isBusy, !chat.isUploading, chat.pending.isEmpty,
               chat.service is HTTPLukas, let link = MediaLink(chat.draft) {
                Button { hasFocus = false; media = link } label: {
                    Label(t("Watch this video", "Video ansehen"), systemImage: "play.rectangle")
                        .font(.subheadline.weight(.medium)).frame(minHeight: 44)
                }.accessibilityIdentifier("media-link")
            }
            OpeningRow(openness: isWriting ? 1 : 0) {
                add
                messageField
                if app.choosesModel { model } else { Color.clear.frame(width: 0, height: 44).accessibilityHidden(true) }
                send
            }
            .environment(\.colorScheme, darkBar ? .dark : scheme)
        }
        .padding(.horizontal, 7).padding(.vertical, 6).padding(.top, chat.pending.isEmpty && chat.about == nil && !chat.isUploading && chat.waiting.isEmpty ? 0 : 6)
        .background(darkBar ? BentoPalette.carbon : Color.card, in: .rect(cornerRadius: 28, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 28, style: .continuous)
                .strokeBorder(Color.line, lineWidth: 0.8).allowsHitTesting(false)
        }
        .shadow(color: .black.opacity(0.05), radius: 10, y: 3)
        .overlay {
            if activeBar && (hasFocus || chat.isBusy) {
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .strokeBorder(Color.glowText.opacity(still ? 0.8 : 0.20), lineWidth: still ? 2 : 1)
                    .allowsHitTesting(false).accessibilityHidden(true)
                if !still && (chat.isBusy || lightStart != nil) {
                    EdgeLight(working: chat.isBusy, tap: lightStart)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
        }
        .task(id: lightStart) {
            guard let start = lightStart else { return }
            do { try await Task.sleep(for: .seconds(EdgeLight.duration)) } catch { return }
            if lightStart == start { lightStart = nil }
        }
        .padding(.horizontal, 12)
        .animation(still ? nil : .snappy(duration: 0.25), value: commands)
        .animation(still ? nil : .snappy(duration: 0.25), value: chat.waiting)
        .onChange(of: hasFocus) { _, now in withAnimation(still ? .easeInOut(duration: 0.2) : .smooth(duration: 0.30)) { isWriting = now } }
        .onChange(of: chat.draft) { old, new in if hasFocus { Gaze.shared.typed(old, new) } }
        .onChange(of: addMenu) { _, choice in perform(choice) }
        .onChange(of: addUnavailable || app.showsChats || app.showsTools || app.tab != .chat) { _, hide in
            if hide { addMenu = .closed }
        }
        .sheet(isPresented: $picksModel) { ModelSheet(chat: chat) }
        .sheet(item: $media) { link in
            if let service = chat.service as? HTTPLukas {
                MediaLinkSheet(link: link, service: service, chat: chat, hosted: app.isHosted)
            }
        }
        .sheet(isPresented: $searches) {
            GoogleSheet(service: chat.service, text: searchText)
        }
        .sheet(isPresented: $showsWorkbench) { WorkbenchView(book: app.workbench) }
        .sheet(item: $extraction) { mode in
            ExtractAttachment(mode: mode, chat: chat)
        }
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: free, matching: app.isHosted ? .images : .any(of: [.images, .videos]))
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { take($0) }
        .fullScreenCover(isPresented: $spokenChat) {
            SpokenChatPage(chat: chat).environment(app)
        }
        .fullScreenCover(isPresented: $scansPages) {
            PageScanner { result in
                scansPages = false
                guard let result else { return }
                guard let data = try? result.get(), app.chat === chat, chat.pending.count < 5, !chat.isBusy, !chat.isUploading else { scanFailed = true; return }
                Task { await upload([FileToSend(name: "Scan.pdf", mimeType: "application/pdf", data: data)]) }
            }.ignoresSafeArea()
        }
        .alert(t("Scan unavailable. Try fewer pages.", "Scan nicht möglich. Versuche es mit weniger Seiten."), isPresented: $scanFailed) {}
        .fullScreenCover(isPresented: $takesPhoto) { CameraView { take($0) }.ignoresSafeArea() }
        .onChange(of: photos) { _, items in if !items.isEmpty { photos = []; take(items) } }
        .alert(t("Photo omitted. Could not remove metadata.", "Foto ausgelassen. Metadaten konnten nicht entfernt werden."), isPresented: $photoFailed) {}
        .alert(t("Share audio with OpenAI?", "Audio an OpenAI senden?"), isPresented: $asksForVoice) {
            Button(t("Agree and talk", "Zustimmen und sprechen")) { app.agreedToVoice = true; app.voice = CGPoint(x: button.midX, y: button.midY) }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: { Text(t("Your voice and IP address go directly to OpenAI during this conversation.", "Deine Stimme und IP-Adresse gehen für dieses Gespräch direkt an OpenAI.")) }
        .alert(t("This file is too large.", "Diese Datei ist zu groß."), isPresented: $tooLarge) {} message: {
            Text(app.isHosted ? t("Choose up to five photos, PDFs or text files within your plan limit.", "Wähle bis zu fünf Fotos, PDFs oder Textdateien innerhalb deines Tariflimits.") : t("Files may have 20 MB, videos 128 MB, five at a time.", "Dateien dürfen 20 MB haben, Videos 128 MB, fünf auf einmal."))
        }
    }

    @State private var dismissedReply: ReplySuggestion?

    private var suggestedReply: ReplySuggestion? {
        guard hasFocus, !app.isLocked, app.chat === chat, chat.draft.isEmpty,
              !chat.isBusy, !chat.isLoading, !chat.isUploading, chat.problem == nil,
              chat.pending.isEmpty, chat.waiting.isEmpty, chat.about == nil,
              chat.openApprovals.isEmpty, chat.clarification == nil, chat.handover == nil,
              let id = chat.conversationId, chat.messages.last?.id != dismissedID(in: id)
        else { return nil }
        guard let preview = chat.replySuggestion, preview.conversationID == id,
              preview.matches(chat.messages.last) else { return nil }
        return preview
    }

    private func dismissedID(in conversation: Int) -> Int? {
        dismissedReply?.conversationID == conversation ? dismissedReply?.messageID : nil
    }

    private func edit(_ value: String, preview: ReplySuggestion?) {
        guard let preview else { chat.draft = value; return }
        guard app.chat === chat, !app.isLocked, chat.conversationId == preview.conversationID else { return }
        guard !value.isEmpty || !chat.draft.isEmpty else { return }
        let current = suggestedReply
        if current == preview { dismissedReply = preview }
        chat.draft = preview.replacingSpace(value, draft: chat.draft, current: current)
    }

    private var messageField: some View {
        let preview = suggestedReply
        let label = t("Message Lukas", "Nachricht an Lukas")
        let input = Binding(get: { chat.draft }, set: { edit($0, preview: preview) })
        let hint = preview.map { $0.text + " " + t("Press Space to insert.", "Mit der Leertaste übernehmen.") } ?? ""
        return ZStack(alignment: .topLeading) {
            if let preview {
                Text(verbatim: preview.text)
                    .foregroundStyle(.secondary).lineLimit(7)
                    .fixedSize(horizontal: false, vertical: true)
                    .allowsHitTesting(false).accessibilityHidden(true)
            }
            TextField(label, text: input, prompt: Text(preview == nil ? label : ""), axis: .vertical)
                .lineLimit(1...7).focused($hasFocus)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel(label)
                .accessibilityIdentifier("message")
                .accessibilityHint(Text(hint))
                .accessibilityActions {
                    if let preview {
                        Button(t("Insert suggestion", "Vorschlag übernehmen")) {
                            guard suggestedReply == preview else { return }
                            edit(" ", preview: preview)
                        }
                    }
                }
                .onChange(of: hasFocus) { _, focused in
                    if focused && !still { playLight() } else { lightStart = nil }
                }
                .simultaneousGesture(TapGesture().onEnded {
                    if hasFocus && !still { playLight() }
                })
        }
        .padding(.vertical, 11)
    }

    private var searchText: String {
        if !chat.draft.isEmpty { return chat.draft }
        return chat.messages.last(where: { $0.role == .user })?.content ?? ""
    }

    private var commands: [SlashCommand] {
        chat.isBusy ? [] : SlashCommand.matching(chat.draft, in: SlashCommand.all(language: AppLanguage.code, isHosted: app.isHosted))
    }

    private func choose(_ command: SlashCommand) {
        chat.draft = command.text
        if command.sends { press() }
    }

    private var free: Int { max(1, 5 - chat.pending.count) }

    // Coalesce focus and tap from one touch, but replay on the next tap.
    private func playLight() {
        let now = Date.now
        if let lightStart, now.timeIntervalSince(lightStart) < 0.12 { return }
        lightStart = now
    }

    private var addUnavailable: Bool { chat.isBusy || chat.isUploading || chat.pending.count >= 5 }

    private var add: some View {
        let expanded = addMenu == .open
        return Button { addMenu = expanded ? .closed : .open } label: {
            Image(systemName: "plus").font(.title3.weight(.medium))
                .rotationEffect(.degrees(expanded ? 45 : 0))
                .frame(width: 38, height: 38)
                .background(expanded ? Color.glowSoft : Color.sunken, in: .circle)
                .frame(width: 44, height: 44).contentShape(.circle)
                .animation(still ? nil : .easeInOut(duration: 0.18), value: expanded)
        }
        .buttonStyle(.plain).foregroundStyle(.ink).disabled(addUnavailable)
        .accessibilityLabel(expanded ? t("Close menu", "Menü schließen") : t("Add a file, search with Google or open the workspace", "Datei anhängen, mit Google suchen oder Arbeitsplatz öffnen"))
        .accessibilityIdentifier("add")
        .anchorPreference(key: AddButtonBounds.self, value: .bounds) { $0 }
    }

    private func perform(_ choice: ComposerMenu) {
        guard choice != .open, choice != .closed else { return }
        addMenu = .closed
        guard !addUnavailable, app.chat === chat else { return }
        switch choice {
        case .voice: hasFocus = false; spokenChat = true
        case .scan: scansPages = true
        case .photos: picksPhotos = true
        case .camera: takesPhoto = true
        case .files: picksFiles = true
        case .extract(let mode):
            if app.isHosted, mode.permits(app.account) { extraction = mode }
        case .google: searches = true
        case .workspace: showsWorkbench = true
        case .closed, .open: break
        }
    }

    /// Nothing to send: the same button starts a conversation by voice.
    private var talks: Bool { (app.speaks || (app.isHosted && !app.isSignedOut)) && !chat.isBusy && !chat.canSend && chat.pending.isEmpty && !chat.isUploading }

    private var stops: Bool { chat.isBusy && !chat.canWait }

    private func press() {
        // The next message is written already: it waits, and the keyboard stays.
        if chat.canWait { return chat.wait() }
        if chat.isBusy { return chat.stop() }
        hasFocus = false
        if chat.pending.isEmpty, chat.about == nil, !chat.isUploading, EditorIntent.opens(chat.draft) {
            chat.draft = ""
            showsWorkbench = true
            return
        }
        if talks { startVoice() } else { withAnimation(.smooth(duration: 0.4)) { chat.send() } }
    }

    private func startVoice() {
        AnswerReader.shared.stop()
        if app.isHosted { spokenChat = true }
        else if !app.isDemo && !app.agreedToVoice { asksForVoice = true }
        else { app.voice = CGPoint(x: button.midX, y: button.midY) }
    }

    private var send: some View {
        Button(action: press) {
            Image(systemName: stops ? "stop.fill" : talks ? "waveform" : "arrow.up").font(.headline.weight(.bold)).contentTransition(.symbolEffect(.replace))
                .foregroundStyle(darkBar ? Color.glow : (stops ? Color.onAction : Color.onGlow)).frame(width: 40, height: 40)
                .background(darkBar ? Color.clear : (stops ? Color.action : Color.glow), in: .circle).padding(2)
        }
        .buttonStyle(.plain).disabled(!chat.isBusy && !chat.canSend && !talks)
        .opacity(chat.isBusy || chat.canSend || talks ? 1 : 0.4).scaleEffect(chat.isBusy || chat.canSend || talks ? 1 : 0.88)
        .animation(still ? nil : .smooth(duration: 0.22), value: chat.isBusy || chat.canSend || talks)
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { button = $0 }
        .sensoryFeedback(.impact(weight: .light), trigger: chat.turn?.question) { _, now in now != nil }
        .accessibilityLabel(stops ? t("Stop", "Stopp") : chat.canWait ? t("Queue message", "In die Warteschlange") : talks ? t("Talk to Lukas", "Mit Lukas sprechen") : t("Send", "Senden"))
        .accessibilityIdentifier(talks ? "voice" : "send")
    }

    /// Closed only a small sign, open with the names of what was chosen.
    private var model: some View {
        Button { picksModel = true } label: {
            HStack(spacing: 6) {
                Image(systemName: app.choice.isAuto ? "sparkles" : "brain").font(.subheadline.weight(.semibold)).foregroundStyle(.glowText).contentTransition(.symbolEffect(.replace))
                if isWriting { Text(chosen).font(.subheadline.weight(.medium)).lineLimit(1).transition(.opacity.combined(with: .offset(x: -8))) }
            }
            .foregroundStyle(.ink).padding(.horizontal, isWriting ? 13 : 0)
            .frame(minWidth: 36).frame(height: 36).background(Color.sunken.opacity(isWriting ? 0.8 : 0), in: .capsule)
            .frame(height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("model")
        .accessibilityLabel(t("Model and thinking depth: ", "Modell und Denktiefe: ") + chosen)
    }

    private var chosen: String {
        let choice = app.choice
        return choice.isAuto ? "Auto" : [choice.model.map(ModelChoice.shortName), choice.depth?.name].compactMap { $0 }.joined(separator: " · ")
    }

    private var files: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(chat.pending) { file in
                    Button { open(file) } label: { FileTile(file: file, service: chat.service, small: true) }
                        .buttonStyle(.plain).accessibilityLabel(file.filename)
                        .overlay(alignment: .topTrailing) {
                            Button { Task { await chat.detach(file) } } label: {
                                Image(systemName: "xmark").font(.caption2.weight(.bold)).foregroundStyle(.paper)
                                    .frame(width: 22, height: 22).background(Color.ink, in: .circle).padding(5).contentShape(.circle)
                            }
                            .buttonStyle(.plain).offset(x: 9, y: -9).accessibilityLabel(t("Remove \(file.filename)", "\(file.filename) entfernen"))
                        }
                }
                if chat.isUploading { ProgressView().frame(width: 64, height: 64).background(Color.sunken, in: .rect(cornerRadius: 14, style: .continuous)) }
            }
            .padding(.top, 9).padding(.horizontal, 6)
        }
    }

    // MARK: Reading what was picked

    private func upload(_ found: [FileToSend]) async {
        let fitting = found.filter { $0.data.count <= ($0.mimeType.hasPrefix("video/") ? 128 : 20) * 1024 * 1024 }
        if fitting.count < found.count || fitting.count > free { tooLarge = true }
        let service = chat.service, before = Set(chat.pending.map(\.id)), sent = Array(fitting.prefix(free))
        await chat.attach(sent)
        // The phone already has the picture. No need to load it again for the small view.
        for (file, original) in zip(chat.pending.filter { !before.contains($0.id) }, sent) where file.isImage && !service.isDemo {
            await FileStore.shared.remember(original.data, for: file)
        }
    }

    private func take(_ items: [PhotosPickerItem]) {
        Task {
            var found: [FileToSend] = []
            for (index, item) in items.enumerated() {
                guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
                let type = item.supportedContentTypes.first { $0.preferredMIMEType != nil } ?? .jpeg
                if Photo.isStill(type) || app.isHosted {
                    guard let picture = await Task.detached(operation: { Photo.jpeg(data) }).value else { photoFailed = true; continue }
                    found.append(FileToSend(name: "\(t("Photo", "Foto")) \(index + 1).jpg", mimeType: "image/jpeg", data: picture))
                    continue
                }
                found.append(FileToSend(name: "\(type.conforms(to: .movie) ? "Video" : t("Photo", "Foto")) \(index + 1).\(type.preferredFilenameExtension ?? "jpg")", mimeType: type.preferredMIMEType ?? "image/jpeg", data: data))
            }
            if !found.isEmpty { await upload(found) }
        }
    }

    private func take(_ picture: UIImage) {
        guard let data = picture.jpegData(compressionQuality: 0.85) else { return }
        Task { await upload([FileToSend(name: t("Photo", "Foto") + ".jpg", mimeType: "image/jpeg", data: data)]) }
    }

    private func take(_ result: Result<[URL], any Error>) {
        guard case .success(let urls) = result else { return }
        Task {
            var found: [FileToSend] = []
            for url in urls {
                let opened = url.startAccessingSecurityScopedResource()
                defer { if opened { url.stopAccessingSecurityScopedResource() } }
                // The size first: a huge file must not land in memory.
                let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
                guard size <= 128 * 1024 * 1024, let data = await Task.detached(operation: { try? Data(contentsOf: url) }).value else { tooLarge = true; continue }
                found.append(FileToSend(name: url.lastPathComponent, mimeType: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream", data: data))
            }
            if !found.isEmpty { await upload(found) }
        }
    }
}

/// What was written while Lukas works, above the text field.
private struct WaitingList: View {
    let chat: ChatModel
    let list: [WaitingMessage]
    let write: () -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(list) { item in
                    HStack(spacing: 8) {
                        Image(systemName: "arrow.turn.down.right").font(.caption.weight(.semibold)).foregroundStyle(.muted).accessibilityHidden(true)
                        Text(verbatim: item.text).font(.subheadline).lineLimit(1).foregroundStyle(item.state == .held ? Color.muted : .ink)
                        Spacer(minLength: 4)
                        if item.state == .adding {
                            ProgressView().controlSize(.small).padding(.trailing, 12)
                                .accessibilityLabel(t("Lukas reads it after this step", "Lukas liest sie nach diesem Schritt"))
                        } else {
                            if item.canJoin || !chat.isBusy {
                                Button(t("Send now", "Jetzt senden")) { chat.sendNow(item) }
                                    .font(.subheadline.weight(.semibold)).foregroundStyle(.ink).frame(minHeight: 44).accessibilityIdentifier("send-now")
                            }
                            Menu {
                                Button { chat.edit(item); write() } label: { Label(t("Edit", "Bearbeiten"), systemImage: "pencil") }
                                Button(role: .destructive) { chat.remove(item) } label: { Label(t("Remove", "Entfernen"), systemImage: "trash") }
                            } label: { Image(systemName: "ellipsis").frame(width: 36, height: 44).contentShape(.rect) }
                                .foregroundStyle(.muted).accessibilityLabel(t("More for this message", "Mehr zu dieser Nachricht"))
                        }
                    }
                    .padding(.leading, 10).frame(minHeight: 44)
                }
            }
        }
        .buttonStyle(.plain).scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(list.count), 3.5) * 44)
        .accessibilityElement(children: .contain).accessibilityLabel(t("Waiting messages", "Wartende Nachrichten")).accessibilityIdentifier("waiting")
    }
}

/// What "/" offers. A tap writes the beginning, the person goes on.
private struct CommandList: View {
    let commands: [SlashCommand]
    let choose: (SlashCommand) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                ForEach(commands) { command in
                    Button { choose(command) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: command.symbol).font(.subheadline.weight(.medium)).foregroundStyle(.glowText).frame(width: 26).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(verbatim: "/" + command.name).font(.subheadline.weight(.semibold))
                                Text(verbatim: command.about).font(.caption).foregroundStyle(.muted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, 10).frame(minHeight: 48).contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityIdentifier("command-\(command.id)")
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .frame(height: min(CGFloat(commands.count), 4.5) * 48)
        .accessibilityElement(children: .contain).accessibilityLabel(t("Commands", "Befehle"))
    }
}

enum ComposerMenu: Equatable {
    case closed, open, camera, photos, files, scan, voice, google, workspace
    case extract(AttachmentExtraction)
}

/// Processing is a separate, one-file action. Regular attachments, live
/// calls, microphone recordings and scanned documents keep their own paths.
private struct ExtractAttachment: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let mode: AttachmentExtraction
    let chat: ChatModel
    @State private var picking = false
    @State private var reading = false
    @State private var failed = false
    @State private var selected: FileToSend?

    private var ready: Bool {
        app.isHosted && !app.isSignedOut && !app.isLocked && app.chat === chat && mode.permits(app.account)
            && !chat.isBusy && !chat.isUploading && chat.pending.count < 5
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Button { picking = true } label: {
                        Label(selected?.name ?? t("Choose a file", "Datei auswählen"), systemImage: "folder")
                    }.disabled(reading || !ready)
                    if reading { ProgressView() }
                    if failed {
                        Text(t("Choose a readable file within the limits below.", "Wähle eine lesbare Datei innerhalb der angegebenen Grenzen."))
                            .foregroundStyle(.red)
                    }
                } footer: {
                    Text(mode == .ocr
                         ? t("JPEG or PNG up to 12 MP, or a PDF of up to 4 pages. Maximum 1.4 MB.", "JPEG oder PNG bis 12 MP oder eine PDF mit bis zu 4 Seiten. Maximal 1,4 MB.")
                         : t("M4A, WAV, MP3 or WebM, up to 2 minutes and 1.4 MB.", "M4A, WAV, MP3 oder WebM bis 2 Minuten und 1,4 MB."))
                }
                Section {
                    Text(t("Lukas sends this file to Modal for processing. Only the text will be attached. You can review it before sending the message.",
                           "Lukas sendet diese Datei zur Verarbeitung an Modal. Nur der Text wird angehängt. Du kannst ihn vor dem Absenden ansehen."))
                    Button(t("Send file to Modal", "Datei an Modal senden")) {
                        guard ready, let selected else { return }
                        dismiss()
                        Task {
                            guard ready else { return }
                            await chat.attach([selected], extracting: mode)
                        }
                    }
                    .disabled(!ready || reading || selected == nil)
                    .accessibilityIdentifier("modal-extract-confirm")
                }
            }
            .navigationTitle(mode == .ocr ? t("Extract text", "Text erkennen") : t("Transcribe audio", "Audio transkribieren"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { dismiss() } } }
            .fileImporter(isPresented: $picking, allowedContentTypes: mode == .ocr
                          ? [.jpeg, .png, .pdf] : [.audio, UTType(filenameExtension: "webm") ?? .item]) { result in
                guard case .success(let url) = result else { return }
                selected = nil
                reading = true
                failed = false
                let operation = mode
                Task {
                    selected = await Task.detached { Self.read(url, for: operation) }.value
                    failed = selected == nil
                    reading = false
                }
            }
        }
    }

    nonisolated private static func read(_ url: URL, for mode: AttachmentExtraction) -> FileToSend? {
        guard let mime = mode.mimeType(forExtension: url.pathExtension) else { return nil }
        let opened = url.startAccessingSecurityScopedResource()
        defer { if opened { url.stopAccessingSecurityScopedResource() } }
        let maxBytes = AttachmentExtraction.maxBytes
        guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize,
              size > 0, size <= maxBytes, let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let data = try? handle.read(upToCount: maxBytes + 1), data.count == size else { return nil }
        return FileToSend(name: url.lastPathComponent, mimeType: mime, data: data)
    }
}

private struct AddButtonBounds: PreferenceKey {
    static var defaultValue: Anchor<CGRect>? { nil }
    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = nextValue() ?? value
    }
}

/// Draw outside the composer's safe-area inset. Opening the menu never changes
/// the height of the chat or takes focus away from the editor.
struct ComposerMenuLayer: ViewModifier {
    @Binding var menu: ComposerMenu
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content.overlayPreferenceValue(AddButtonBounds.self) { anchor in
            GeometryReader { space in
                ZStack(alignment: .bottomLeading) {
                    if menu == .open, let anchor {
                        let button = space[anchor]
                        // Keep a scrollable row reachable even in landscape with a tall draft.
                        let bottom = min(max(0, space.size.height - 104), max(0, space.size.height - button.minY + 10))
                        Color.black.opacity(0.08).ignoresSafeArea(.container)
                            .onTapGesture { menu = .closed }
                            .accessibilityHidden(true).transition(.opacity)
                        ComposerMenuPanel(menu: $menu)
                            .frame(width: max(0, min(320, space.size.width - 24)))
                            .transition(still ? .opacity : .asymmetric(
                                insertion: .opacity.combined(with: .offset(y: 8)).combined(with: .scale(scale: 0.97, anchor: .bottomLeading)),
                                removal: .opacity.combined(with: .offset(y: 4))))
                            .padding(.leading, 12).padding(.bottom, bottom).padding(.top, 8)
                            .zIndex(1)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
                .animation(still ? .linear(duration: 0.12) : .easeOut(duration: menu == .open ? 0.21 : 0.14), value: menu == .open)
            }
            .allowsHitTesting(menu == .open)
        }
    }
}

private struct ComposerMenuPanel: View {
    @Environment(AppState.self) private var app
    @Environment(\.dynamicTypeSize) private var type
    @Binding var menu: ComposerMenu

    var body: some View {
        ViewThatFits(in: .vertical) {
            actions.fixedSize(horizontal: false, vertical: true)
            ScrollView { actions }
        }
        .foregroundStyle(.ink)
        .clipShape(.rect(cornerRadius: 26, style: .continuous))
        .glass(.rect(cornerRadius: 26, style: .continuous))
        .shadow(color: .black.opacity(0.10), radius: 16, y: 6)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape) { menu = .closed }
    }

    private var actions: some View {
        VStack(spacing: 0) {
            let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 6)) : AnyLayout(HStackLayout(spacing: 6))
            layout {
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    shortcut(.camera, t("Camera", "Kamera"), "camera")
                }
                shortcut(.photos, app.isHosted ? t("Photos", "Fotos") : t("Photos and videos", "Fotos und Videos"), "photo.on.rectangle")
                shortcut(.files, t("Files", "Dateien"), "folder")
            }
            .padding(.bottom, 8)
            if VNDocumentCameraViewController.isSupported {
                item(.scan, t("Scan to PDF", "Als PDF scannen"), "doc.viewfinder")
            }
            if app.isHosted && !app.isSignedOut {
                if AttachmentExtraction.ocr.permits(app.account) {
                    item(.extract(.ocr), t("Extract text", "Text erkennen"), "text.viewfinder")
                        .accessibilityIdentifier("modal-ocr")
                }
                if AttachmentExtraction.whisper.permits(app.account) {
                    item(.extract(.whisper), t("Transcribe audio", "Audio transkribieren"), "waveform.badge.mic")
                        .accessibilityIdentifier("modal-whisper")
                }
            }
            if !app.isDemo && !app.isSignedOut {
                item(.voice, t("Spoken chat", "Sprachgespräch"), "waveform").accessibilityIdentifier("spoken-chat")
            }
            Divider().padding(.horizontal, 10).padding(.vertical, 4)
            item(.google, t("Search with Google", "Mit Google suchen"), "globe").accessibilityIdentifier("google")
            item(.workspace, t("Workspace", "Arbeitsplatz"), "laptopcomputer").accessibilityIdentifier("workspace")
        }
        .padding(10).buttonStyle(.plain)
    }

    @ViewBuilder private func shortcut(_ choice: ComposerMenu, _ title: String, _ symbol: String) -> some View {
        if type.isAccessibilitySize {
            item(choice, title, symbol)
        } else {
            Button { menu = choice } label: {
                VStack(spacing: 6) {
                    Image(systemName: symbol).font(.title3).frame(height: 26).accessibilityHidden(true)
                    Text(title).font(.caption.weight(.medium)).multilineTextAlignment(.center)
                        .lineLimit(2, reservesSpace: true).minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 10)
                .background(Color.sunken, in: .rect(cornerRadius: 17, style: .continuous))
                .contentShape(.rect)
            }
        }
    }

    private func item(_ choice: ComposerMenu, _ title: String, _ symbol: String) -> some View {
        Button { menu = choice } label: {
            HStack(spacing: 12) {
                Image(systemName: symbol).frame(width: 24).accessibilityHidden(true)
                Text(title).fixedSize(horizontal: false, vertical: true)
            }
            .font(.callout.weight(.medium)).padding(.horizontal, 12).padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading).frame(minHeight: 46).contentShape(.rect)
        }
    }
}

/// Sign, text, model and send button: in one line when closed, the text above the rest when open.
/// One layout for both, so the field keeps its cursor and everything glides to its new place.
private struct OpeningRow: Layout {
    var openness: CGFloat
    var animatableData: CGFloat { get { openness } set { openness = newValue } }
    private static let gap: CGFloat = 6

    private func measure(_ width: CGFloat, _ parts: Subviews) -> (field: CGSize, x: CGFloat, sizes: [CGSize]) {
        let sizes = parts.map { $0.sizeThatFits(.unspecified) }
        let closed = width - sizes[0].width - sizes[2].width - sizes[3].width - (sizes[2].width > 0 ? 3 : 2) * Self.gap
        let room = max(40, closed + (width - 18 - closed) * openness)
        let height = parts[1].sizeThatFits(ProposedViewSize(width: room, height: nil)).height
        let start = sizes[0].width + Self.gap
        return (CGSize(width: room, height: max(44, height)), start + (9 - start) * openness, sizes)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 320
        return CGSize(width: width, height: measure(width, subviews).field.height + 44 * max(0, openness))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (field, x, sizes) = measure(bounds.width, subviews)
        subviews[1].place(at: CGPoint(x: bounds.minX + x, y: bounds.minY), proposal: ProposedViewSize(field))
        func place(_ number: Int, _ x: CGFloat) {
            subviews[number].place(at: CGPoint(x: bounds.minX + x, y: bounds.maxY - 22), anchor: .leading, proposal: ProposedViewSize(sizes[number]))
        }
        place(0, 0)
        place(3, bounds.width - sizes[3].width)
        let closed = bounds.width - sizes[3].width - Self.gap - sizes[2].width
        place(2, closed + (sizes[0].width + 2 - closed) * openness)
    }
}

/// Trace distance along the actual rounded outline. An angular gradient
/// would race along the long edges and linger on the ends of the bar.
private struct EdgeLight: View {
    static let duration = 1.25
    let working: Bool
    let tap: Date?

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30.0)) { tick in
            let elapsed = tap.map { max(0, tick.date.timeIntervalSince($0)) } ?? Self.duration
            let progress = min(1.0, elapsed / Self.duration)
            let flash = min(1.0, progress * 12, (1 - progress) * 7)
            let phase = working ? (tick.date.timeIntervalSinceReferenceDate / 3.2).truncatingRemainder(dividingBy: 1) : progress
            let strength = working ? 0.76 + 0.24 * flash : flash
            beam(head: CGFloat(phase), strength: strength)
        }
    }

    private func beam(head: CGFloat, strength: Double) -> some View {
        Canvas { context, size in
            guard size.width > 4, size.height > 4 else { return }
            let rect = CGRect(origin: .zero, size: size).insetBy(dx: 1.5, dy: 1.5)
            let edge = Path(roundedRect: rect, cornerRadius: 26.5, style: .continuous)
            // Split at the seam so the tail remains visible across laps.
            for part in 0..<12 {
                let end = head - CGFloat(part) * 0.016
                let to = end <= 0 ? end + 1 : end
                let from = to - 0.016
                let fade = Double(12 - part) / 12
                let color = Color.glow.opacity(strength * fade * fade)
                let style = StrokeStyle(lineWidth: 2.6, lineCap: .round)
                context.stroke(edge.trimmedPath(from: max(0, from), to: to), with: .color(color), style: style)
                if from < 0 {
                    context.stroke(edge.trimmedPath(from: 1 + from, to: 1), with: .color(color), style: style)
                }
            }
            let tip = head < 0.007 ? head + 1 : head
            context.stroke(edge.trimmedPath(from: tip - 0.007, to: min(1, tip)),
                           with: .color(.white.opacity(strength * 0.88)), style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
        }
        .shadow(color: Color.glow.opacity(0.65), radius: 4)
    }
}

private struct CameraView: UIViewControllerRepresentable {
    let taken: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.delegate = context.coordinator
        return camera
    }
    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    @MainActor final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let view: CameraView
        init(_ view: CameraView) { self.view = view }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let picture = info[.originalImage] as? UIImage { view.taken(picture) }
            view.dismiss()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { view.dismiss() }
    }
}
