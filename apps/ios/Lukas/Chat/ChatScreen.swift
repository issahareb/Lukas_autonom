// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct ChatScreen: View {
    @Environment(AppState.self) private var app
    @State private var showsList = false

    var body: some View {
        NavigationStack {
            Group {
                if let chat = app.chat { ConversationView(chat: chat).id(ObjectIdentifier(chat)) }
            }
            .background(Color.paper)
            .navigationTitle(app.chat?.title.isEmpty == false && app.chat?.messages.isEmpty == false ? app.chat?.title ?? "" : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { showsList = true } label: { Image(systemName: "line.3.horizontal.decrease").accessibilityLabel(t("Conversations", "Gespräche")) }
                        .accessibilityIdentifier("conversations")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { app.newChat() } label: { Image(systemName: "square.and.pencil").accessibilityLabel(t("New conversation", "Neues Gespräch")) }
                        .accessibilityIdentifier("new-chat")
                }
            }
        }
        .sheet(isPresented: $showsList) { ConversationList() }
    }
}

struct ConversationView: View {
    @Environment(AppState.self) private var app
    @Bindable var chat: ChatModel
    @State private var preview: URL?
    @State private var previewFailed = false
    @State private var reported: Message?

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
                    if app.isDemo { DemoNote() }
                    ForEach(chat.messages) { message in
                        MessageView(chat: chat, message: message, open: open) { reported = message }
                    }
                    if let turn = chat.turn { TurnView(chat: chat, turn: turn, open: open) }
                    else if chat.isCatchingUp { CatchingUp() }
                    ForEach(chat.openApprovals) { approval in
                        ApprovalCard(approval: approval, isBusy: false) { await chat.decide(approval, $0) }
                    }
                    if let problem = chat.problem { note(problem) }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 14)
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: chat.turn?.question) { _, question in
                if question != nil { withAnimation { reader.scrollTo("end", anchor: .bottom) } }
            }
        }
        .overlay { if isEmpty { EmptyChat(chat: chat) } }
        .overlay { if chat.isLoading { ProgressView() } }
        .safeAreaInset(edge: .bottom, spacing: 0) { Composer(chat: chat, open: open) }
        .safeAreaInset(edge: .top, spacing: 0) {
            if app.isSignedOut {
                ProblemNote(text: t("Your access code no longer works. Connect again to keep going.", "Dein Zugangscode gilt nicht mehr. Verbinde dich neu, um weiterzumachen."),
                            action: reconnect)
                    .padding(.horizontal, 18).padding(.vertical, 8).background(Color.paper)
            }
        }
        .task { await chat.load() }
        .quickLookPreview($preview)
        .sheet(item: $reported) { ReportView(chat: chat, message: $0) }
        .alert(t("This file could not be opened.", "Diese Datei ließ sich nicht öffnen."), isPresented: $previewFailed) {}
        .sensoryFeedback(.success, trigger: chat.messages.last?.id) { before, _ in before != nil && chat.messages.last?.role == .assistant }
    }

    private var isEmpty: Bool { chat.messages.isEmpty && !chat.isBusy && !chat.isLoading && chat.problem == nil }

    private func open(_ file: ChatFile) {
        Task { do { preview = try await FileStore.shared.open(file, from: chat.service) } catch { previewFailed = true } }
    }

    @ViewBuilder private func note(_ problem: ChatModel.Problem) -> some View {
        switch problem {
        case .couldNotLoad(.unauthorized), .notSent(.unauthorized):
            ProblemNote(text: explain(.unauthorized), action: reconnect)
        case .couldNotLoad(let error):
            ProblemNote(text: explain(error), action: (t("Try again", "Nochmal"), { Task { await chat.load() } }))
        case .notSent(let error):
            ProblemNote(text: t("Not sent. Your text is back in the field. ", "Nicht gesendet. Dein Text steht wieder im Feld. ") + explain(error))
        case .notConfirmed:
            ProblemNote(text: t("The connection broke before Lukas confirmed the message. Look here again before you send it a second time.",
                                "Die Verbindung brach ab, bevor Lukas die Nachricht bestätigt hat. Sieh erst nach, bevor du sie noch einmal sendest."),
                        action: (t("Check", "Nachsehen"), { Task { await chat.load() } }))
        case .failed(let text): ProblemNote(text: text)
        case .noAnswer:
            ProblemNote(text: t("Lukas has stopped working on this, but there is no answer.", "Lukas arbeitet nicht mehr daran, aber es gibt keine Antwort."),
                        action: (t("Reload", "Neu laden"), { Task { await chat.load() } }))
        case .decisionFailed:
            ProblemNote(text: t("Your decision was not saved. The card shows the current state.", "Deine Entscheidung wurde nicht gespeichert. Die Karte zeigt den aktuellen Stand."))
        }
    }

    private var reconnect: (title: String, run: () -> Void) { (t("Connect again", "Neu verbinden"), { app.isConnecting = true }) }

    private func explain(_ error: LukasError) -> String {
        switch error {
        case .unauthorized: t("The access code no longer works.", "Der Zugangscode gilt nicht mehr.")
        case .offline: t("Lukas cannot be reached.", "Lukas ist nicht erreichbar.")
        case .notLukas: t("The server answers, but it is not Lukas.", "Der Server antwortet, aber nicht als Lukas.")
        case .server(let status, let message): message ?? t("The server reports error \(status).", "Der Server meldet Fehler \(status).")
        }
    }
}

struct DemoNote: View {
    @Environment(AppState.self) private var app
    var body: some View {
        HStack(spacing: 10) {
            Text(t("Demo with invented data", "Demo mit erfundenen Daten")).font(.footnote.weight(.medium)).foregroundStyle(.muted)
            Spacer(minLength: 0)
            Button(t("Connect my Lukas", "Meinen Lukas verbinden")) { app.isConnecting = true }.font(.footnote.weight(.semibold))
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(Color.limeSoft, in: .rect(cornerRadius: 16, style: .continuous))
    }
}

private struct EmptyChat: View {
    let chat: ChatModel
    @Environment(\.verticalSizeClass) private var height
    private var suggestions: [String] {
        chat.service.isDemo
            ? [t("How much revenue did we have in November?", "Wie viel Umsatz hatten wir im November?"),
               t("Send Mara the quote by email", "Schick Mara das Angebot per Mail"),
               t("Make a plan for the next four weeks", "Mach einen Plan für die nächsten vier Wochen")]
            : [t("What happened since yesterday?", "Was ist seit gestern passiert?"),
               t("What can you do for me?", "Was kannst du für mich tun?"),
               t("What is on my calendar this week?", "Was steht diese Woche im Kalender?")]
    }

    var body: some View {
        VStack(spacing: 18) {
            if height != .compact { FaceView(expression: .happy).frame(width: 104, height: 104) }
            Text(t("What can I do for you?", "Was kann ich für dich tun?")).font(.title2.bold()).multilineTextAlignment(.center)
            VStack(spacing: 8) {
                ForEach(suggestions, id: \.self) { text in
                    Button { chat.draft = text; chat.send() } label: {
                        Text(text).font(.subheadline).multilineTextAlignment(.center)
                            .padding(.horizontal, 16).padding(.vertical, 11)
                            .overlay { Capsule().strokeBorder(Color.line) }
                    }
                    .buttonStyle(.plain).foregroundStyle(.muted)
                }
            }
        }
        .foregroundStyle(.ink).padding(24)
    }
}

private struct CatchingUp: View {
    var body: some View {
        HStack(spacing: 12) {
            FaceView(expression: .curious, thinks: true).frame(width: 34, height: 34)
            Text(t("Lukas is still working. The answer appears here.", "Lukas arbeitet noch. Die Antwort erscheint hier.")).font(.subheadline).foregroundStyle(.muted)
        }
    }
}
