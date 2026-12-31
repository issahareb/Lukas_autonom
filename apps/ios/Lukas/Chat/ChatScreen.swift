// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import QuickLook
import SwiftUI

struct ChatScreen: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase

    var body: some View {
        // The home screen is already a new conversation.
        let isHome = app.chat?.conversationId == nil && app.chat?.isBusy != true
        NavigationStack {
            Group {
                if let chat = app.chat { ConversationView(chat: chat).id(ObjectIdentifier(chat)).transition(.opacity) }
            }
            .animation(.smooth(duration: 0.35), value: app.chat.map { ObjectIdentifier($0) })
            .background(Color.paper)
            .navigationTitle(app.chat?.title.isEmpty == false && app.chat?.messages.isEmpty == false ? app.chat?.title ?? "" : "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !isHome {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { app.newChat() } label: { Image(systemName: "square.and.pencil").accessibilityLabel(t("New conversation", "Neues Gespräch")) }
                            .accessibilityIdentifier("new-chat-here")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) { ChatsButton() }
            }
        }
        // An answer counts as read only while somebody can see it.
        .onChange(of: Sight(chat: app.chat.map { ObjectIdentifier($0) }, isOpen: app.tab == .chat && !app.showsChats && !app.isLocked && phase == .active), initial: true) { _, now in
            app.chat?.isInView = now.isOpen
        }
    }

    private struct Sight: Equatable { let chat: ObjectIdentifier?; let isOpen: Bool }
}

struct ConversationView: View {
    @Environment(AppState.self) private var app
    @Bindable var chat: ChatModel
    @State private var preview: URL?
    @State private var previewFailed = false
    @State private var reported: Message?
    /// The view stays with the answer that is being written, until a finger takes over.
    @State private var follows = false
    @State private var isWriting = false
    @State private var browser: BrowserModel?
    @State private var wheel: Wheel?
    @Namespace private var room
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
                    if app.isDemo { DemoNote() }
                    ForEach(chat.messages) { message in
                        // The saved answer takes the place of the written one without a blink.
                        MessageView(chat: chat, message: message, open: open) { reported = message }.transition(.identity)
                    }
                    if isCalm, let cloud = app.cloud, app.account?.isLoose == false,
                       let last = chat.messages.last, last.role == .assistant, last.id > 0 {
                        LearnFromResult(cloud: cloud, message: last.id, rating: chat.ratings[last.id])
                            .id(last.id)
                    }
                    if let turn = chat.turn { TurnView(chat: chat, turn: turn, open: open).transition(.asymmetric(insertion: .offset(y: 26).combined(with: .opacity), removal: .identity)) }
                    else if chat.isCatchingUp { CatchingUp() }
                    ForEach(chat.openApprovals) { approval in
                        ApprovalCard(approval: approval, isBusy: false) { await chat.decide(approval, $0) }
                            .transition(.offset(y: 18).combined(with: .opacity))
                    }
                    if let browser, browser.session == chat.browserSession, chat.handover != nil || browser.view?.offen == true {
                        BrowserCard(browser: browser, handover: chat.handover, isLive: chat.isBusy) { wheel = Wheel(browser: browser, handover: chat.handover) }
                            .browserSource(room)
                            .transition(.offset(y: 18).combined(with: .opacity))
                    }
                    if let question = chat.clarification {
                        ClarificationCard(question: question) { chat.answer(question, with: $0) }.id(question.id)
                            .transition(.offset(y: 18).combined(with: .opacity))
                    }
                    if let problem = chat.problem { note(problem) }
                    if app.asksForNews, isCalm, let question = app.letters?.question { NewsCard(question: question).transition(.offset(y: 18).combined(with: .opacity)) }
                    if app.account?.guest == 0, !chat.isBusy { GuestEnd().transition(.offset(y: 26).combined(with: .opacity)) }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 14)
                .animation(still ? nil : .smooth(duration: 0.4), value: chat.openApprovals.map(\.id))
                .animation(still ? nil : .smooth(duration: 0.4), value: app.asksForNews && isCalm)
                .animation(still ? nil : .smooth(duration: 0.4), value: [chat.handover?.id, chat.clarification?.id, browser?.view?.offen == true ? browser?.session : nil])
            }
            .defaultScrollAnchor(.bottom).shortContentAtTop().growing(smoothly: follows && !still).solidTopEdge()
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: chat.turn?.question) { _, question in
                if question != nil {
                    follows = true
                    withAnimation { reader.scrollTo("end", anchor: .bottom) }
                }
            }
            // The keyboard closes while the first words arrive. The anchor alone loses the end then.
            .followingEnd($follows, while: chat.turn != nil) { withAnimation(still ? nil : .smooth(duration: 0.3)) { reader.scrollTo("end", anchor: .bottom) } }
            .task(id: chat.turn == nil) {
                guard chat.turn == nil, follows else { return }
                // The last words and the card come in just after the turn ends.
                try? await Task.sleep(for: .seconds(1))
                if !Task.isCancelled { follows = false }
            }
        }
        .overlay {
            ZStack { if isEmpty { EmptyChat(chat: chat, isWriting: isWriting).transition(.scale(scale: 0.92).combined(with: .opacity)) } }
                .animation(still ? .easeInOut(duration: 0.2) : .smooth(duration: 0.35), value: isEmpty)
        }
        .overlay { if chat.isLoading { ProgressView() } }
        .floatingBottom(works: chat.isBusy) { Composer(chat: chat, isWriting: $isWriting, open: open) }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let left = app.account?.guest, left > 0, !app.isSignedOut { GuestNote(left: left) }
            if app.isSignedOut {
                ProblemNote(text: app.isHosted ? t("You are signed out. Sign in again to keep going.", "Du bist abgemeldet. Melde dich neu an, um weiterzumachen.")
                            : t("Your access code no longer works. Connect again to keep going.", "Dein Zugangscode gilt nicht mehr. Verbinde dich neu, um weiterzumachen."),
                            action: reconnect)
                    .padding(.horizontal, 18).padding(.vertical, 8).background(Color.paper)
            }
        }
        .onAppear { chat.writing.flows = !still }
        .task { await chat.load() }
        .task(id: chat.turn == nil) { if chat.turn == nil, app.account?.guest != nil { await app.readAccount() } }
        // A thumbs up or a finished answer. The server says whether it is the moment.
        .task(id: Moment(praised: chat.ratings.values.count { $0 }, isDone: chat.turn == nil && chat.messages.last?.role == .assistant)) {
            guard !app.asksForNews, isCalm, chat.messages.last?.role == .assistant else { return }
            try? await Task.sleep(for: .seconds(1.2))
            if !Task.isCancelled, isCalm { await app.readNews(mayAsk: true) }
        }
        // Looks at Lukas' browser: often while he works in it, now and then while it only stays open.
        .task(id: Watch(session: chat.browserSession, isPaused: wheel != nil)) {
            guard let session = chat.browserSession, wheel == nil else { return }
            if browser?.session != session { browser = BrowserModel(service: chat.service, session: session) }
            await browser?.watch { chat.isBusy ? .milliseconds(1500) : chat.handover != nil ? .seconds(5) : .seconds(20) }
        }
        .fullScreenCover(item: $wheel) { taken in
            BrowserStage(wheel: taken) { done in
                wheel = nil
                if done { chat.finishedInBrowser() }
            }
            .browserZoom(room)
        }
        .quickLookPreview($preview)
        .sheet(item: $reported) { ReportView(chat: chat, message: $0) }
        .alert(t("This file could not be opened.", "Diese Datei ließ sich nicht öffnen."), isPresented: $previewFailed) {}
        .sensoryFeedback(.success, trigger: chat.messages.last?.id) { before, _ in before != nil && chat.messages.last?.role == .assistant }
    }

    private struct Moment: Equatable { let praised: Int; let isDone: Bool }
    /// Nothing else waits for an answer here.
    private var isCalm: Bool { !chat.isBusy && chat.problem == nil && chat.openApprovals.isEmpty && chat.clarification == nil && chat.handover == nil }

    private struct Watch: Equatable { let session: String?; let isPaused: Bool }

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
        case .notSent(let error) where error.isPlanLimit && app.account?.guest != nil:
            ProblemNote(text: explain(error))
        case .notSent(let error) where error.isPlanLimit:
            ProblemNote(text: explain(error), action: largerPlan)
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

    /// Nothing to offer to whoever already has the largest one.
    private var largerPlan: (title: String, run: () -> Void)? {
        if let largest = app.offer?.plans.last, app.account?.plan == largest.name { return nil }
        return (title: t("See plans", "Pläne ansehen"), run: { app.showsPlans = true })
    }

    private var reconnect: (title: String, run: () -> Void) { (app.isHosted ? t("Sign in", "Anmelden") : t("Connect again", "Neu verbinden"), { app.isConnecting = true }) }

    private func explain(_ error: LukasError) -> String {
        switch error {
        case .unauthorized: app.isHosted ? t("You are signed out.", "Du bist abgemeldet.") : t("The access code no longer works.", "Der Zugangscode gilt nicht mehr.")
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
            Button(t("Connect", "Verbinden")) { app.isConnecting = true }.font(.footnote.weight(.semibold))
                .accessibilityLabel(t("Connect my Lukas", "Meinen Lukas verbinden"))
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .background(Color.glowSoft, in: .rect(cornerRadius: 16, style: .continuous))
    }
}

/// How many questions are left without an account. One tap leads to the sign-in.
private struct GuestNote: View {
    @Environment(AppState.self) private var app
    let left: Int
    var body: some View {
        Button { app.isConnecting = true } label: {
            HStack(spacing: 6) {
                Text(left == 1 ? t("1 question left without an account", "Noch 1 Frage ohne Anmeldung") : t("\(left) questions left without an account", "Noch \(left) Fragen ohne Anmeldung")).foregroundStyle(.muted).contentTransition(.numericText(countsDown: true))
                Text(t("Sign in", "Anmelden")).fontWeight(.semibold).foregroundStyle(.glowText)
            }
            .font(.footnote).frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).animation(.smooth, value: left).accessibilityIdentifier("guest-left")
    }
}

/// The questions of a guest are used up. The conversation stays and goes on after the sign-in.
private struct GuestEnd: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(t("Shall we go on?", "Machen wir weiter?")).font(.title3.weight(.heavy)).accessibilityAddTraits(.isHeader)
            Text(t("Sign in, it is free. This conversation stays, and I remember what matters to you.", "Melde dich an, das kostet nichts. Dieses Gespräch bleibt, und ich merke mir, was dir wichtig ist.")).font(.subheadline).foregroundStyle(.muted)
            SignInChoices()
        }
        .padding(20).cardSurface(28).accessibilityElement(children: .contain).accessibilityIdentifier("guest-end")
    }
}

private struct EmptyChat: View {
    @Environment(AppState.self) private var app
    let chat: ChatModel
    let isWriting: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var rowsHeight: CGFloat = 0
    @State private var titleHeight: CGFloat = 40
    private struct Suggestion: Identifiable {
        let symbol: String
        let text: String
        /// Long orders stand shorter in the list. The chat shows what was really sent.
        var title: String?
        var id: String { text }
    }
    private var suggestions: [Suggestion] {
        chat.service.isDemo
            ? DemoLukas.orders(language: AppLanguage.code).map { Suggestion(symbol: $0.symbol, text: $0.text, title: $0.title) }
            : app.isHosted
            ? [Suggestion(symbol: "globe", text: t("What is in the news today?", "Was gibt es heute Neues?")),
               Suggestion(symbol: "fork.knife", text: t("Plan a week of quick dinners", "Plane mir eine Woche schnelle Abendessen")),
               Suggestion(symbol: "wand.and.stars", text: t("What can you do for me?", "Was kannst du für mich tun?"))]
            : [Suggestion(symbol: "clock.arrow.circlepath", text: t("What happened since yesterday?", "Was ist seit gestern passiert?")),
               Suggestion(symbol: "calendar", text: t("What is on my calendar this week?", "Was steht diese Woche im Kalender?")),
               Suggestion(symbol: "wand.and.stars", text: t("What can you do for me?", "Was kannst du für mich tun?"))]
    }

    /// When somebody starts to write, the suggestions step aside. Lukas stays, comes along and watches the keys.
    var body: some View {
        GeometryReader { space in
            let free = space.size.height, rest = titleHeight + 22
            let showsRows = !isWriting && free >= rest + rowsHeight + 24
            let room = free - rest - (showsRows ? rowsHeight + 24 : 0)
            let face = room < 60 ? 0 : min(isWriting ? 116 : 132, room)
            VStack(spacing: 0) {
                Portrait(expression: isWriting ? .curious : .happy, size: 132).scaleEffect(max(face, 1) / 132).frame(width: face, height: face)
                    .opacity(face > 0 ? 1 : 0).padding(.bottom, face > 0 ? 22 : 0)
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { if !isWriting { app.portraitFrame = $0 } }
                ZStack {
                    title(t("What can I do for you?", "Was kann ich für dich tun?"), isShown: !isWriting)
                    title(t("I'm listening.", "Ich höre zu."), isShown: isWriting)
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { titleHeight = $0 }
                if showsRows {
                    VStack(spacing: 10) {
                        ForEach(Array(suggestions.enumerated()), id: \.element.id) { number, suggestion in
                            row(suggestion).transition(still ? .opacity : .asymmetric(
                                insertion: .offset(y: 26).combined(with: .opacity).animation(.smooth(duration: 0.45).delay(0.05 * Double(number))),
                                removal: .offset(y: 34).combined(with: .opacity).animation(.smooth(duration: 0.22).delay(0.03 * Double(suggestions.count - 1 - number)))))
                        }
                    }
                    .padding(.top, 24)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { rowsHeight = $0 - 24 }
                }
            }
            .frame(width: space.size.width, height: free)
        }
        .animation(still ? .easeInOut(duration: 0.2) : .spring(duration: 0.5, bounce: 0.18), value: isWriting)
        .foregroundStyle(.ink).padding(.horizontal, 18).padding(.bottom, 12)
        // The note about the demo stands above.
        .padding(.top, chat.service.isDemo ? 64 : 12)
    }

    private func title(_ text: String, isShown: Bool) -> some View {
        Text(text).font(.title.weight(.heavy)).multilineTextAlignment(.center)
            .opacity(isShown ? 1 : 0).blur(radius: isShown || still ? 0 : 8).accessibilityHidden(!isShown)
    }

    private func row(_ suggestion: Suggestion) -> some View {
        Button { withAnimation(still ? nil : .smooth(duration: 0.4)) { chat.draft = suggestion.text; chat.send() } } label: {
            HStack(spacing: 13) {
                RowSymbol(name: suggestion.symbol)
                Text(suggestion.title ?? suggestion.text).font(.subheadline.weight(.medium)).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.leading, 9).padding(.trailing, 16).padding(.vertical, 9).cardSurface(29).contentShape(.rect)
        }
        .buttonStyle(.plain)
    }
}

private struct CatchingUp: View {
    var body: some View {
        HStack(spacing: 12) {
            HeadView(expression: .curious, thinks: true).frame(width: 44, height: 44)
            Text(t("Lukas is still working. The answer appears here.", "Lukas arbeitet noch. Die Antwort erscheint hier.")).font(.subheadline).foregroundStyle(.muted)
        }
    }
}

private struct LearnFromResult: View {
    let cloud: LukasCloud
    let message: Int
    let rating: Bool?
    @State private var offer: LukasCloud.SkillOffer?
    @State private var note = ""
    @State private var hidden = false
    @State private var busy = false
    @State private var failed = false
    @State private var saved = false
    @AppStorage("lastDismissedSkillMessage") private var dismissed = 0
    @AppStorage("automaticSkillDrafts") private var automatic = true
    @State private var unavailable = false
    @State private var loading = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if saved {
                Label(t("Skill saved privately", "Skill privat gespeichert"), systemImage: "checkmark.circle")
            } else if let offer, !hidden, rating != false {
                VStack(alignment: .leading, spacing: 12) {
                    Text(t("Save this workflow as a skill?", "Diesen Ablauf als Skill speichern?")).font(.headline)
                    Text(offer.title).font(.subheadline.bold()).foregroundStyle(.glowText)
                    ForEach(offer.steps.indices, id: \.self) { Text("• " + offer.steps[$0]).font(.subheadline) }
                    Text(offer.keywords.joined(separator: " · ")).font(.caption).foregroundStyle(.muted)
                    if !offer.trace.isEmpty {
                        DisclosureGroup(t("Observed actions", "Beobachtete Schritte")) {
                            Text(offer.trace.joined(separator: " → ")).font(.caption)
                        }
                    }
                    if offer.previous != nil {
                        Text(t("Replaces your current version and revokes its links.", "Ersetzt deine aktuelle Version und widerruft ihre Links.")).font(.footnote.bold())
                    }
                    TextField(t("Private correction (optional)", "Private Ergänzung (optional)"), text: $note, axis: .vertical)
                        .textFieldStyle(.roundedBorder).lineLimit(1...5)
                    Text(t("For similar requests. Your note can go to the model. Never enter secrets. Shared templates exclude it.",
                           "Für ähnliche Aufträge. Deine Notiz kann an das Modell gehen. Keine vertraulichen Angaben eingeben. Beim Teilen bleibt sie privat."))
                        .font(.footnote).foregroundStyle(.muted)
                    if failed { Text(t("Check your note or reopen the chat.", "Prüfe deine Notiz oder öffne den Chat erneut.")).font(.footnote) }
                    Button {
                        guard !busy else { return }
                        busy = true
                        Task {
                            defer { busy = false }
                            do {
                                try await cloud.keepSkill(offer, message: message, note: note)
                                saved = true
                            } catch { failed = true }
                        }
                    } label: { Text(t("Save privately", "Privat speichern")) }
                    .buttonStyle(.actionWide).disabled(busy || note.utf16.count > 600)
                    .overlay { ApprovalEdge(pending: !busy && note.utf16.count <= 600) }
                    .accessibilityIdentifier("save-private-skill")
                    Button(t("No thanks", "Nein, danke")) { hidden = true; dismissed = message }
                        .buttonStyle(.quietWide).disabled(busy)
                }.padding(16).cardSurface()
            } else if rating != false && !hidden {
                if loading {
                    ProgressView(t("Preparing a workflow", "Ablauf wird ausgewertet"))
                } else {
                    Button {
                        Task { await load(manual: true) }
                    } label: {
                        Label(t("Learn from this result", "Aus diesem Ergebnis lernen"), systemImage: "graduationcap")
                    }.font(.footnote)
                    if unavailable {
                        Text(t("No complete workflow available. Check the result, context length or allowance.",
                               "Kein vollständiger Ablauf verfügbar. Prüfe Ergebnis, Chatlänge oder Kontingent.")).font(.caption)
                    }
                }
            }
        }.task(id: rating) {
            guard automatic, !hidden, !saved, rating != false, dismissed != message else { offer = nil; return }
            await load(manual: false)
        }
    }

    private func load(manual: Bool) async {
        guard !busy else { return }
        if manual { loading = true }
        defer { if manual { loading = false } }
        let value = try? await cloud.suggestedSkill(message: message, manual: manual)
        guard !Task.isCancelled, !busy, !saved else { return }
        if manual { unavailable = value == nil }
        guard let value, value.proof != offer?.proof else { return }
        offer = value
        note = value.note
    }
}
