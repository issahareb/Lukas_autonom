// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct MessageView: View {
    @Environment(AppState.self) private var app
    @State private var branch: DeskAction?
    private var canBranch: Bool { app.cloud != nil && app.account != nil && app.account?.guest == nil && !chat.isBusy && message.id > 0 }
    private func split() { branch = DeskAction(id: message.conversationId, op: "branch", title: "", through: message.id) }
    let chat: ChatModel
    let message: Message
    let open: (ChatFile) -> Void
    let report: () -> Void
    @State private var copied = false
    @State private var showModels = false

    private var uses: [Message.ModelUse] {
        if let live = chat.turn, message.id == live.savedMessageId || chat.joined.contains(where: { $0.id == message.id }) {
            return live.modelUses
        }
        return message.modell?.uses ?? []
    }

    var body: some View {
        content.sheet(isPresented: $showModels) {
            ModelHistorySheet(uses: uses, recorded: message.modell, live: chat.turn?.savedMessageId == message.id)
        }.sheet(item: $branch) { item in
            if let cloud = app.cloud { DeskActionPage(cloud: cloud, action: item).environment(app) }
        }
    }

    @ViewBuilder private var content: some View {
        if message.role == .user {
            QuestionBubble(text: message.content, files: chat.files(of: message), notice: message.noticeId == nil ? nil : .some(message.noticeSubject), service: chat.service, open: open, helpers: chat.helpers, menu: AnyView(menu))
        } else {
            VStack(alignment: .leading, spacing: 12) {
                let steps = message.steps ?? []
                if !steps.isEmpty || !uses.isEmpty {
                    StepsView(entries: steps.map { $0.isThought ? .thought($0.result) : .step($0) }, uses: uses)
                }
                if let tip = message.tip { TipCard(text: tip) }
                if !message.content.isEmpty { MarkdownView(text: message.content).lineSpacing(3).textSelection(.enabled) }
                FilesView(files: chat.files(of: message), service: chat.service, open: open)
                actions
            }
            .contentShape(.rect)
            .contextMenu { menu }
        }
    }

    /// Keep model history available even when manual selection is hidden.
    @ViewBuilder private var menu: some View {
        Section(answeredBy) {
            Button(t("Model history", "Modellverlauf"), systemImage: "list.bullet.rectangle") { showModels = true }
            if canBranch { Button(t("Branch here", "Ab hier verzweigen"), systemImage: "arrow.triangle.branch", action: split) }
            Button(t("Copy", "Kopieren"), systemImage: "doc.on.doc") { UIPasteboard.general.string = message.content }
            if message.role == .user && !chat.helpers.isEmpty {
                Menu(t("Send to …", "Senden an …"), systemImage: "paperplane") {
                    ForEach(chat.helpers) { helper in
                        Button { chat.pass(message, to: helper) } label: { Text(helper.name); Text(helper.purpose) }
                    }
                }
                .disabled(chat.isBusy)
            }
        }
    }

    private var answeredBy: String {
        if !uses.isEmpty {
            let names = uses.reduce(into: [String]()) { result, use in
                if !result.contains(use.modell) { result.append(use.modell) }
            }
            return names.map(ModelChoice.shortName).joined(separator: " · ")
        }
        guard let used = message.modell else { return t("The model of this message was not recorded", "Zu dieser Nachricht ist kein Modell gespeichert") }
        let name = ModelChoice.shortName(used.modell), place: String? = used.eigenerServer == true ? t("on your own server", "auf deinem eigenen Server") : nil
        let parts: [String?] = [used.auto ? t("Auto chose ", "Auto hat gewählt: ") + name : t("You chose ", "Von dir gewählt: ") + name, used.depth.map { t("Thinking: ", "Denktiefe: ") + $0.name }, place]
        return parts.compactMap { $0 }.joined(separator: " · ")
    }

    private var actions: some View {
        HStack(spacing: 4) {
            if canBranch { action("arrow.triangle.branch", t("Branch here", "Ab hier verzweigen"), run: split) }
            action(copied ? "checkmark" : "doc.on.doc", t("Copy answer", "Antwort kopieren")) {
                UIPasteboard.general.string = message.content
                copied = true
                Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
            }
            if message.role == .assistant && !message.content.isEmpty {
                let reader = AnswerReader.shared
                let here = reader.current == message.id
                action(here && !reader.paused ? "pause.fill" : "speaker.wave.2",
                       here ? (reader.paused ? t("Resume", "Weiterlesen") : t("Pause", "Pausieren")) : t("Read aloud", "Vorlesen")) {
                    reader.toggle(id: message.id, text: message.content)
                }
                if here {
                    action("stop.fill", t("Stop reading", "Vorlesen beenden")) { reader.stop() }
                }
            }
            action(chat.ratings[message.id] == true ? "hand.thumbsup.fill" : "hand.thumbsup", t("Good answer", "Gute Antwort")) {
                Task { _ = await chat.rate(message, good: true) }
            }
            action(chat.ratings[message.id] == false ? "hand.thumbsdown.fill" : "hand.thumbsdown", t("Report a bad answer", "Schlechte Antwort melden"), run: report)
            Spacer()
            // Keep the reaction visible after fast answers, without a scene per history item.
            if chat.turn == nil, chat.messages.last?.id == message.id, message.role == .assistant,
               let previous = chat.messages.dropLast().last, previous.role == .user, previous.noticeId == nil,
               let face = FaceExpression.reaction(to: previous.content) {
                HeadView(follows: false).environment(\.chatReaction, face).frame(width: 36, height: 36).allowsHitTesting(false)
            }
        }
        // The first sign stands exactly below the text.
        .foregroundStyle(.muted).padding(.leading, -10)
    }

    private func action(_ symbol: String, _ label: String, run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: symbol).font(.subheadline).frame(width: 36, height: 36).contentShape(.rect) }
            .buttonStyle(.plain).accessibilityLabel(label)
    }
}

private struct ModelHistorySheet: View {
    @Environment(\.dismiss) private var dismiss
    let uses: [Message.ModelUse]
    let recorded: Message.Model?
    let live: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                ModelHistory(uses: uses, recorded: recorded, live: live)
                    .frame(maxWidth: .infinity, alignment: .leading).padding()
            }
            .navigationTitle(t("Model history", "Modellverlauf"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Done", "Fertig")) { dismiss() } }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Show only dispatch metadata. A tool request is separate from the host's execution below.
private struct ModelHistory: View {
    let uses: [Message.ModelUse]
    let recorded: Message.Model?
    let live: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let recorded {
                Text(recorded.auto ? t("Automatic routing", "Automatische Modellwahl") : t("Manual selection", "Manuelle Modellwahl"))
                    .font(.caption.weight(.medium)).foregroundStyle(.muted)
            }
            if uses.isEmpty {
                if let recorded {
                    Text(verbatim: recorded.modell).font(.subheadline.bold())
                    if let depth = recorded.depth { Text(depth.name) }
                    Text(t("Individual calls were not recorded.", "Einzelne Aufrufe wurden nicht aufgezeichnet."))
                } else {
                    Text(live ? t("No model reported yet.", "Noch kein Modell gemeldet.") :
                        t("No model history recorded.", "Kein Modellverlauf gespeichert."))
                }
            }
            ForEach(uses) { use in
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: "\(use.index) · \(use.modell)")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(.ink)
                    Text(purpose(use)).foregroundStyle(.ink)
                    if let tools = use.tools, !tools.isEmpty {
                        Text(t("Requested tools", "Angeforderte Werkzeuge")).font(.caption.weight(.medium))
                        ForEach(tools, id: \.self) { tool in
                            Label(ToolLabels.label(tool, .request, language: AppLanguage.code), systemImage: ToolLabels.symbol(tool))
                        }
                    }
                    Text(details(use)).font(.caption)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("model-use-\(use.index)")
            }
        }
        .font(.footnote).foregroundStyle(.muted)
    }

    private func purpose(_ use: Message.ModelUse) -> String {
        switch use.purpose {
        case "helper": t("Subtask", "Teilaufgabe")
        case "results": t("Process tool results", "Werkzeugergebnisse auswerten")
        case "translate": t("Translate progress", "Fortschritt übersetzen")
        case "check": t("Check the answer", "Antwort prüfen")
        case "final": t("Compose final answer", "Abschlussantwort formulieren")
        case "polish": t("Edit wording", "Formulierung überarbeiten")
        case "video": t("Review video", "Video auswerten")
        case "search": t("Web search", "Websuche")
        case "chat": use.tools?.isEmpty == false ? t("Choose tools", "Werkzeuge auswählen") : t("Work on reply", "Antwort bearbeiten")
        default: t("Additional model call", "Weiterer Modellaufruf")
        }
    }

    private func details(_ use: Message.ModelUse) -> String {
        var labels = [String]()
        if use.eigenerServer { labels.append(t("Custom model server", "Eigener Modellserver")) }
        if let depth = use.denktiefe.flatMap(ThinkingDepth.init(rawValue:)) {
            labels.append(t("Thinking depth ", "Denktiefe ") + depth.name)
        }
        switch use.reason {
        case "fallback": labels.append(t("Fallback", "Ausweichmodell"))
        case "retry": labels.append(t("Retry", "Neuer Versuch"))
        case "raised": labels.append(t("Higher difficulty", "Höherer Schwierigkeitsgrad"))
        case "budget": labels.append(t("Budget adjustment", "Wechsel wegen Kontingent"))
        case "premium": labels.append(t("Premium selection", "Premium-Auswahl"))
        default: break
        }
        let status = switch use.status {
        case "running": t("Running", "Läuft")
        case "failed": t("Failed", "Fehlgeschlagen")
        case "returned": t("Result received", "Ergebnis erhalten")
        case "empty": t("Empty reply", "Leere Antwort")
        case "partial": t("Incomplete", "Unvollständig")
        case "refused": t("Declined", "Abgelehnt")
        default: t("Outcome unknown", "Ausgang unbekannt")
        }
        return (labels + [status]).joined(separator: " · ")
    }
}

struct QuestionBubble: View {
    let text: String
    let files: [ChatFile]
    /// Set when the message asks about a notice. The subject is gone when the notice is.
    var notice: String??
    let service: any LukasService
    let open: (ChatFile) -> Void
    var helpers: [Agent] = []
    /// What a long press offers.
    var menu: AnyView?

    var body: some View {
        let call = AgentCall(text)
        VStack(alignment: .trailing, spacing: 8) {
            if let notice { NoticeQuote(subject: notice) }
            FilesView(files: files, service: service, open: open, alignment: .trailing)
                .contextMenu { if text.isEmpty, let menu { menu } }
            if !text.isEmpty {
                if let call {
                    Label(t("To ", "An ") + (helpers.first { $0.id == call.agent }?.name ?? call.agent.capitalized), systemImage: "paperplane.fill")
                        .font(.caption.weight(.semibold)).foregroundStyle(.glowText)
                }
                Text(call?.task ?? Clarification.answers(in: text)?.joined(separator: "\n") ?? text).foregroundStyle(.ink)
                    .padding(.horizontal, 16).padding(.vertical, 11)
                    .background(Color.sunken, in: .rect(cornerRadius: 22, style: .continuous))
                    .contentShape(.contextMenuPreview, .rect(cornerRadius: 22, style: .continuous))
                    .contextMenu { if let menu { menu } else { Button(t("Copy", "Kopieren"), systemImage: "doc.on.doc") { UIPasteboard.general.string = text } } }
                    .accessibilityIdentifier("own-message")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 44)
    }
}

struct NoticeQuote: View {
    let subject: String?
    var remove: (() -> Void)?
    var body: some View {
        HStack(spacing: 9) {
            Image(systemName: "tray").foregroundStyle(.glowText)
            VStack(alignment: .leading, spacing: 1) {
                Text(t("Question about", "Rückfrage zu")).font(.caption).foregroundStyle(.muted)
                Text(subject ?? t("a notification that no longer exists", "einer Meldung, die es nicht mehr gibt")).font(.footnote.weight(.semibold)).lineLimit(2)
            }
            if let remove {
                Spacer(minLength: 4)
                Button(action: remove) { Image(systemName: "xmark").font(.footnote).frame(width: 32, height: 32) }
                    .buttonStyle(.plain).foregroundStyle(.muted).accessibilityLabel(t("Ask without this notification", "Ohne diese Meldung fragen"))
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 8)
        .background(Color.sunken, in: .rect(cornerRadius: 16, style: .continuous))
    }
}

/// Pictures as pictures, everything else as a card with its name.
struct FilesView: View {
    @Environment(AppState.self) private var app
    @State private var editing: ChatFile?
    let files: [ChatFile]
    let service: any LukasService
    let open: (ChatFile) -> Void
    var alignment: HorizontalAlignment = .leading

    var body: some View {
        if !files.isEmpty {
            VStack(alignment: alignment, spacing: 8) {
                ForEach(files) { file in
                    if file.isImage {
                        Button { editing = file } label: {
                            Label(t("Edit area", "Bereich bearbeiten"), systemImage: "crop").font(.footnote)
                        }.buttonStyle(.bordered)
                    }
                    Button { open(file) } label: { FileTile(file: file, service: service) }
                        .buttonStyle(.plain).accessibilityLabel(t("Open \(file.filename)", "\(file.filename) öffnen"))
                }
            }
            .sheet(item: $editing) { image in
                if let chat = app.chat { AreaEditor(file: image, chat: chat).environment(app) }
            }
        }
    }
}

struct FileTile: View {
    let file: ChatFile
    let service: any LukasService
    var small = false
    @State private var picture: UIImage?

    var body: some View {
        Group {
            if file.isImage, let picture {
                Image(uiImage: picture).resizable().aspectRatio(contentMode: small ? .fill : .fit)
                    .frame(width: small ? 64 : nil, height: small ? 64 : nil)
                    .frame(maxWidth: small ? 64 : 260, maxHeight: small ? 64 : 320)
                    .clipShape(.rect(cornerRadius: small ? 14 : 20, style: .continuous))
            } else {
                HStack(spacing: 11) {
                    Image(systemName: file.isVideo ? "film" : file.isImage ? "photo" : "doc.text").font(.title3).foregroundStyle(.glowText)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(file.filename).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
                        Text(Int64(file.sizeBytes).formatted(.byteCount(style: .file).locale(AppLanguage.locale))).font(.caption).foregroundStyle(.muted)
                    }
                }
                .foregroundStyle(.ink)
                .padding(.horizontal, 14).frame(height: 64)
                .frame(maxWidth: small ? 210 : 280, alignment: .leading).fixedSize(horizontal: small, vertical: false)
                .cardSurface(18)
            }
        }
        .task(id: file.id) { if file.isImage { picture = await FileStore.shared.picture(file, from: service) } }
    }
}

/// What Lukas did for an answer. Closed by default, every step can be read.
struct StepsView: View {
    let entries: [ChatTurn.Entry]
    var uses: [Message.ModelUse] = []
    var live: ChatTurn?
    var status: String?
    @State private var isOpen = false

    private var count: Int { entries.reduce(0) { if case .step = $1 { $0 + 1 } else { $0 } } }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button { withAnimation(.snappy) { isOpen.toggle() } } label: {
                HStack(spacing: 7) {
                    if let live, status != nil {
                        HeadView(expression: live.phase == .working ? .neutral : .curious, thinks: true, follows: false)
                            .environment(\.chatReaction, live.phase == .starting || live.phase == .thinking ? live.reaction : nil)
                            .frame(width: 44, height: 44)
                    }
                    Text(status ?? title).font(.subheadline).contentTransition(.opacity)
                    Image(systemName: "chevron.right").font(.caption2.weight(.bold)).rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .foregroundStyle(.muted).frame(minHeight: 32).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityHint(isOpen ? t("Closes the steps", "Schließt die Schritte") : t("Shows the steps", "Zeigt die Schritte"))
            if isOpen {
                VStack(alignment: .leading, spacing: 13) {
                    if !uses.isEmpty || live != nil {
                        ModelHistory(uses: uses, recorded: nil, live: live != nil)
                    }
                    ForEach(Array(entries.enumerated()), id: \.offset) { _, entry in EntryView(entry: entry) }
                }
                .padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Color.line).frame(width: 2) }
            }
        }
    }

    private var title: String {
        if count == 0 && !uses.isEmpty { return t("Model history", "Modellverlauf") }
        guard count > 0 else { return t("Thoughts", "Gedanken") }
        return count == 1 ? t("1 step", "1 Schritt") : t("\(count) steps", "\(count) Schritte")
    }
}

private struct EntryView: View {
    let entry: ChatTurn.Entry
    var body: some View {
        switch entry {
        case .thought(let text): Text(text).font(.footnote).foregroundStyle(.muted)
        case .remark(let text): Text(text).font(.footnote).foregroundStyle(.ink)
        case .step(let step):
            HStack(alignment: .firstTextBaseline, spacing: 9) {
                Image(systemName: step.ok ? ToolLabels.symbol(step.tool) : "pause.circle").font(.footnote).foregroundStyle(step.ok ? Color.glowText : .warn).frame(width: 18)
                VStack(alignment: .leading, spacing: 3) {
                    Text(ToolLabels.label(step.tool, .done, language: AppLanguage.code)).font(.footnote.weight(.semibold)).foregroundStyle(.ink)
                    if !step.result.isEmpty { Text(step.result).font(.footnote).foregroundStyle(.muted).lineLimit(6) }
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// The running answer: what was asked, what Lukas is doing and what he has written so far.
struct TurnView: View {
    let chat: ChatModel
    let turn: ChatTurn
    @State private var showModels = false
    private func liveMenu(_ text: String) -> some View {
        Group {
            Button(t("Copy", "Kopieren"), systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
            Button(t("Model history", "Modellverlauf"), systemImage: "list.bullet.rectangle") { showModels = true }
        }
    }
    let open: (ChatFile) -> Void
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        // As soon as the saved question is in the list, it must not appear twice.
        if !chat.messages.contains(where: { $0.id == turn.savedMessageId }) {
            QuestionBubble(text: turn.question, files: chat.sent.files, notice: chat.sent.notice.map { .some($0.betreff) }, service: chat.service, open: open, menu: AnyView(liveMenu(turn.question)))
        }
        ForEach(chat.joined.filter { row in !chat.messages.contains { $0.id == row.id } }, id: \.id) { QuestionBubble(text: $0.text, files: [], notice: nil, service: chat.service, open: open, menu: AnyView(liveMenu($0.text))) }
        VStack(alignment: .leading, spacing: 12) {
            let busy = turn.reply.isEmpty || turn.phase == .working || turn.phase == .checking
            let hasSteps = turn.entries.contains { if case .step = $0 { true } else { false } }
            if busy || hasSteps || !turn.modelUses.isEmpty {
                StepsView(entries: hasSteps ? turn.entries : [], uses: turn.modelUses, live: turn, status: busy ? now : nil)
                    .animation(.smooth, value: now)
            }
            if let card = turn.frontier, card.isOpen { FrontierCardView(chat: chat, card: card) }
            if let tip = turn.tip { TipCard(text: tip) }
            if !turn.reply.isEmpty { WritingView(writing: chat.writing).contextMenu { liveMenu(turn.reply) } }
        }
        .animation(still ? nil : .smooth(duration: 0.35), value: shape)
        .sheet(isPresented: $showModels) { ModelHistorySheet(uses: turn.modelUses, recorded: nil, live: true) }
    }

    /// What stands there, without the words themselves. They flow on their own.
    private var shape: [Bool] {
        [turn.reply.isEmpty, turn.phase == .working || turn.phase == .checking, turn.entries.isEmpty, turn.frontier?.isOpen == true, turn.tip == nil]
    }

    private var now: String {
        if let running = turn.runningTool { return ToolLabels.label(running.tool, .running, language: AppLanguage.code) }
        if !turn.progress.isEmpty { return turn.progress }
        return switch turn.phase {
        case .starting: t("Sending …", "Wird gesendet …")
        case .checking: t("Checks the answer …", "Prüft die Antwort …")
        case .thinking, .working: t("Thinking …", "Denkt nach …")
        case .writing, .finished: t("Writing …", "Schreibt …")
        }
    }
}

/// Only this view is drawn again for every few letters.
private struct WritingView: View {
    let writing: WritingText
    var body: some View { MarkdownView(blocks: MarkdownBlock.parse(unfinished: writing.shown), fresh: writing.fresh).animation(nil, value: writing.shown) }
}

/// An honest word before the answer: the free plan reaches its end here, and a larger one goes further.
struct TipCard: View {
    @Environment(AppState.self) private var app
    let text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: "sparkles").foregroundStyle(.glowText).accessibilityHidden(true)
                Text(text).font(.subheadline).foregroundStyle(.ink)
            }
            if app.account?.isFree == true {
                Button(t("See Pro", "Pro ansehen")) { app.diagnostics.record(.plansTip); app.showsPlans = true }.font(.subheadline.weight(.semibold)).buttonStyle(.plain).foregroundStyle(.glowText)
                    .padding(.leading, 28).frame(minHeight: 44, alignment: .leading).contentShape(.rect).padding(.vertical, -8).accessibilityIdentifier("see-pro")
            }
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Color.glowSoft, in: .rect(cornerRadius: 22, style: .continuous))
    }
}

/// A hard task: the user decides whether a stronger model may take it. Without an answer the normal one goes on.
struct FrontierCardView: View {
    let chat: ChatModel
    let card: FrontierCard
    @State private var isBusy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if ["chat-action", "form-fill", "form-submit", "form-live"].contains(card.grund) {
                let liveEntry = card.grund == "form-live"
                let submit = card.grund == "form-submit"
                let fill = card.grund == "form-fill"
                let token = liveEntry ? "live:" : submit ? "submit:" : (fill ? "fill:" : "action:")
                Label(liveEntry ? t("Enter these values on the live page?", "Diese Angaben auf der Webseite eintragen?") :
                    submit ? t("Submit this form?", "Dieses Formular absenden?") :
                    fill ? t("Fill in this form?", "Dieses Formular ausfüllen?") :
                    t("Allow this change?", "Diese Änderung erlauben?"), systemImage: submit ? "paperplane" : "hand.raised")
                    .font(.headline)
                Text(verbatim: card.bisher).font(.body.monospaced()).fixedSize(horizontal: false, vertical: true)
                    .environment(\.layoutDirection, .leftToRight)
                if liveEntry {
                    Text(t("The site may save values as soon as they are entered. Lukas asks separately before submitting.",
                           "Die Seite kann Angaben schon bei der Eingabe speichern. Zum Absenden fragt Lukas separat."))
                        .font(.subheadline).foregroundStyle(.muted)
                } else if fill {
                    Text(t("Filling it in does not authorize submission.", "Zum Absenden fragt Lukas separat."))
                        .font(.subheadline).foregroundStyle(.muted)
                }
                VStack(spacing: 9) {
                    Button(submit ? t("Submit once", "Einmal absenden") : fill ? t("Fill in once", "Einmal ausfüllen") :
                        t("Allow once", "Einmal erlauben")) { decide(true, token + card.id) }.buttonStyle(.actionWide)
                    Button(t("Decline", "Ablehnen")) { decide(false, nil) }.buttonStyle(.quietWide)
                }.disabled(isBusy || card.bis <= Date())
            } else if card.grund == "skill-transfer" {
                Label(t("Share this data?", "Diese Daten weitergeben?"), systemImage: "lock.shield")
                    .font(.headline)
                Text(t("The address, tool and exact data for this one request are shown below.",
                       "Hier siehst du die Zieladresse, das Werkzeug und alle Daten dieser einzelnen Anfrage."))
                    .font(.subheadline).foregroundStyle(.muted)
                Text(verbatim: card.bisher).font(.body.monospaced()).fixedSize(horizontal: false, vertical: true)
                    .environment(\.layoutDirection, .leftToRight)
                VStack(spacing: 9) {
                    Button(t("Share once", "Einmal weitergeben")) { decide(true, "transfer:" + card.id) }
                        .buttonStyle(.actionWide)
                    Button(t("Decline", "Ablehnen")) { decide(false, nil) }.buttonStyle(.quietWide)
                }.disabled(isBusy || card.bis <= Date())
            } else if card.grund == "skill-install" {
                Label(t("Install software?", "Software installieren?"), systemImage: "shippingbox")
                    .font(.headline)
                Text(verbatim: card.bisher).font(.body.monospaced()).fixedSize(horizontal: false, vertical: true)
                Text(t("These packages will be installed on your cloud computer. Starting it uses your allowance. An installation does not connect an external service.",
                       "Diese Pakete werden auf deinem Cloud-Rechner installiert. Ein Start verbraucht Kontingent. Eine Installation verbindet noch keinen externen Dienst."))
                    .font(.subheadline).foregroundStyle(.muted)
                VStack(spacing: 9) {
                    Button(t("Install once", "Einmal installieren")) { decide(true, "install:" + card.id) }
                        .buttonStyle(.actionWide)
                    Button(t("Decline", "Ablehnen")) { decide(false, nil) }.buttonStyle(.quietWide)
                }.disabled(isBusy || card.bis <= Date())
            } else {
                Text(t("This is a demanding task", "Das ist eine anspruchsvolle Aufgabe")).font(.headline)
                Text(card.grund == "video"
                     ? t("The film needs a frontier model. May I use one for it?", "Der Film braucht ein Frontier-Modell. Darf ich dafür eines nehmen?")
                     : t("A stronger model would be more thorough and cost more. May I use it for this task? Without an answer I continue with \(card.bisher).",
                         "Ein stärkeres Modell wäre gründlicher und kostet mehr. Darf ich es für diese Aufgabe nehmen? Ohne Antwort mache ich mit \(card.bisher) weiter."))
                    .font(.subheadline).foregroundStyle(.muted)
                if let share = card.anteil {
                    Text(t("It will probably take about \(share) % of your month.", "Es braucht voraussichtlich etwa \(share) % deines Monatskontingents.")).font(.subheadline.weight(.semibold))
                }
                VStack(spacing: 9) {
                    ForEach(card.modelle, id: \.spec) { model in
                        Button(card.modelle.count == 1 ? t("Allow for this task", "Für diese Aufgabe erlauben") : t("Allow \(model.name)", "\(model.name) erlauben")) { decide(true, model.spec) }
                            .buttonStyle(.actionWide)
                    }
                    Button(t("Decline", "Ablehnen")) { decide(false, nil) }.buttonStyle(.quietWide)
                }
                .disabled(isBusy)
                if card.modelle.count == 1, let name = card.modelle.first?.name { Text(name).font(.footnote).foregroundStyle(.muted) }
            }
        }
        .padding(18).cardSurface()
    }

    private func decide(_ allow: Bool, _ model: String?) {
        isBusy = true
        Task { await chat.decideFrontier(card, allow: allow, model: model); isBusy = false }
    }
}

/// Lukas learns from it on the user's own server. The mail goes to the maker of the app, only if wanted.
struct ReportView: View {
    @Environment(AppState.self) private var app
    let chat: ChatModel
    let message: Message
    @State private var note = ""
    @State private var failed = false
    @State private var isBusy = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(t("What was wrong?", "Was war falsch?"), text: $note, axis: .vertical).lineLimit(4...10)
                } footer: {
                    Text(app.isHosted ? t("Hareb Digital stores the rating and note with this answer. For harmful content, use the email report below.", "Hareb Digital speichert die Bewertung und Notiz bei dieser Antwort. Melde schädliche Inhalte über die E-Mail-Funktion unten.")
                         : t("Stays on your server. Lukas uses it to do better.", "Bleibt auf deinem Server. Lukas nutzt es, um besser zu werden."))
                }
                Section {
                    Button { if let mail { openURL(mail) } } label: { Label(t("Report harmful content to the developer", "Schädlichen Inhalt dem Entwickler melden"), systemImage: "envelope") }
                } footer: {
                    Text(t("Opens your mail app with this answer. You see everything before you send it.", "Öffnet deine Mail-App mit dieser Antwort. Du siehst alles, bevor du es sendest."))
                }
                if failed { Section { ProblemNote(text: t("Not saved. Please try again.", "Nicht gespeichert. Bitte versuch es noch einmal.")).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) } }
            }
            .scrollContentBackground(.hidden).background(Color.paper)
            .navigationTitle(t("Report", "Melden")).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(t("Save", "Speichern")) {
                        isBusy = true
                        Task {
                            if await chat.rate(message, good: false, note: note.trimmingCharacters(in: .whitespacesAndNewlines)) { dismiss() } else { failed = true }
                            isBusy = false
                        }
                    }
                    .disabled(isBusy)
                }
            }
        }
        .presentationDetents([.medium, .large])
        // A half-high sheet has a glass surface. The page covers it, so nobody would see what it costs to draw.
        .presentationBackground(Color.paper)
    }

    private var mail: URL? {
        var parts = URLComponents()
        parts.scheme = "mailto"
        parts.path = Links.mail
        parts.queryItems = [URLQueryItem(name: "subject", value: t("Report from the L.U.K.A.S. app", "Meldung aus der L.U.K.A.S.-App")),
                            URLQueryItem(name: "body", value: "\(note)\n\n---\n\(message.content.prefix(4000))")]
        return parts.url
    }
}
