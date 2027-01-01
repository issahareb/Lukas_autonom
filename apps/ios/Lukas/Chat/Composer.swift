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
    let open: (ChatFile) -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var picksModel = false
    @State private var media: MediaLink?
    @State private var searches = false
    @State private var showsWorkbench = false
    @State private var picksPhotos = false
    @State private var picksFiles = false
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
    @State private var lightStart: ContinuousClock.Instant?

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
        }
        .padding(.horizontal, 7).padding(.vertical, 6).padding(.top, chat.pending.isEmpty && chat.about == nil && !chat.isUploading && chat.waiting.isEmpty ? 0 : 6)
        .glassTile(.rect(cornerRadius: 28, style: .continuous))
        .overlay {
            if hasFocus {
                RoundedRectangle(cornerRadius: 28, style: .continuous)
                    .strokeBorder(Color.glowText.opacity(still ? 0.75 : 0.38), lineWidth: still ? 2 : 1.25)
                    .allowsHitTesting(false).accessibilityHidden(true)
                if !still, let lightStart {
                    EdgeLight().id(lightStart).transition(.identity)
                }
            }
        }
        .padding(.horizontal, 12)
        .animation(still ? nil : .snappy(duration: 0.25), value: commands)
        .animation(still ? nil : .snappy(duration: 0.25), value: chat.waiting)
        .onChange(of: hasFocus) { _, now in withAnimation(still ? .easeInOut(duration: 0.2) : .spring(duration: 0.45, bounce: 0.2)) { isWriting = now } }
        .onChange(of: chat.draft) { old, new in if hasFocus { Gaze.shared.typed(old, new) } }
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

    // A single touch can deliver both focus and tap. Let an in-flight lap finish.
    private func playLight() {
        let now = ContinuousClock.now
        if let lightStart, now - lightStart < .seconds(EdgeLight.duration) { return }
        lightStart = now
    }

    private var add: some View {
        Menu {
            if !app.isDemo && !app.isSignedOut {
                Button { hasFocus = false; spokenChat = true } label: {
                    Label(t("Spoken chat", "Sprachgespräch"), systemImage: "waveform")
                }.accessibilityIdentifier("spoken-chat")
            }
            if VNDocumentCameraViewController.isSupported {
                Button { scansPages = true } label: { Label(t("Scan to PDF", "Als PDF scannen"), systemImage: "doc.viewfinder") }
            }
            Button { picksPhotos = true } label: { Label(app.isHosted ? t("Photos", "Fotos") : t("Photos and videos", "Fotos und Videos"), systemImage: "photo.on.rectangle") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { takesPhoto = true } label: { Label(t("Camera", "Kamera"), systemImage: "camera") }
            }
            Button { picksFiles = true } label: { Label(t("Files", "Dateien"), systemImage: "doc") }
            Divider()
            Button { searches = true } label: { Label(t("Search with Google", "Mit Google suchen"), systemImage: "globe") }.accessibilityIdentifier("google")
            Button { showsWorkbench = true } label: { Label(t("Workspace", "Arbeitsplatz"), systemImage: "laptopcomputer") }.accessibilityIdentifier("workspace")
        } label: {
            Image(systemName: "plus").font(.title3.weight(.medium)).frame(width: 44, height: 44).contentShape(.circle)
        }
        .foregroundStyle(.ink).disabled(chat.isBusy || chat.isUploading || chat.pending.count >= 5)
        .accessibilityLabel(t("Add a file, search with Google or open the workspace", "Datei anhängen, mit Google suchen oder Arbeitsplatz öffnen")).accessibilityIdentifier("add")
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
        if talks { AnswerReader.shared.stop() }
        if talks && app.isHosted { spokenChat = true; return }
        if talks && !app.isDemo && !app.agreedToVoice { asksForVoice = true } else if talks { app.voice = CGPoint(x: button.midX, y: button.midY) } else { withAnimation(.smooth(duration: 0.4)) { chat.send() } }
    }

    private var send: some View {
        Button(action: press) {
            Image(systemName: stops ? "stop.fill" : talks ? "waveform" : "arrow.up").font(.headline.weight(.bold)).contentTransition(.symbolEffect(.replace))
                .foregroundStyle(Color.onAction).frame(width: 40, height: 40)
                .background(Color.action, in: .circle).padding(2)
        }
        .buttonStyle(.plain).disabled(!chat.isBusy && !chat.canSend && !talks)
        .opacity(chat.isBusy || chat.canSend || talks ? 1 : 0.4).scaleEffect(chat.isBusy || chat.canSend || talks ? 1 : 0.88)
        .animation(.bouncy(duration: 0.35), value: chat.isBusy || chat.canSend || talks)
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

/// Start once per focus or deliberate retap. Give the keyboard a head start so the
/// bright tip is visible while the field opens. No timer remains after the lap.
private struct EdgeLight: View {
    private static let lead = 0.16
    static let duration = 1.56
    @State private var progress: CGFloat = 0

    var body: some View {
        LightLap(progress: progress, accent: .glow, contrast: .glowText)
            .onAppear {
                withAnimation(.linear(duration: Self.duration - Self.lead).delay(Self.lead)) { progress = 1 }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// Trim the live glass outline, so a change in text height preserves the path.
private nonisolated struct LightLap: View, Animatable {
    var progress: CGFloat
    let accent: Color
    let contrast: Color
    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    var body: some View {
        Canvas { context, size in
            guard size.width > 6, size.height > 6, progress > 0, progress < 1 else { return }
            let edge = RoundedRectangle(cornerRadius: 28, style: .continuous)
                .inset(by: 1.8).path(in: CGRect(origin: .zero, size: size))
            let trail: CGFloat = 0.27
            let head = progress * (1 + trail)
            let lower = max(0, head - trail), upper = min(1, head)
            let arc = edge.trimmedPath(from: lower, to: upper)
            let fade = Double(min(1, (1 + trail - head) / trail))
            // A deeper rim keeps very light accents legible against white glass.
            context.drawLayer { halo in
                halo.addFilter(.blur(radius: 3.5))
                halo.stroke(arc, with: .color(accent.opacity(0.7 * fade)),
                            style: StrokeStyle(lineWidth: 8, lineCap: .round))
            }
            context.stroke(arc, with: .color(contrast.opacity(0.70 * fade)),
                           style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
            let count = 24
            let step = trail / CGFloat(count)
            for index in 0..<count {
                let start = head - trail + CGFloat(index) * step
                let from = max(0, start), to = min(1, start + step)
                guard to > from else { continue }
                let intensity = Double(index + 1) / Double(count)
                context.stroke(edge.trimmedPath(from: from, to: to),
                               with: .color(accent.opacity(intensity * fade)),
                               style: StrokeStyle(lineWidth: 2.6, lineCap: .round))
            }
            let tip = max(0, head - 0.036)
            if tip < upper {
                context.stroke(edge.trimmedPath(from: tip, to: upper), with: .color(.white.opacity(0.94)),
                               style: StrokeStyle(lineWidth: 1.1, lineCap: .round))
            }
        }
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
