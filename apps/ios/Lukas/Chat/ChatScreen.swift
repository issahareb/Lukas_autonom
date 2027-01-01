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
                ToolbarItem(placement: .topBarLeading) { ChatsButton() }
                if let account = app.account, !account.isLoose, account.guest == nil, let cloud = app.cloud, !app.isSignedOut {
                    ToolbarItem(placement: .topBarTrailing) {
                        WorkspaceEntry(account:account.id,cloud:cloud).id(account.id)
                    }
                }
                if !isHome {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { app.newChat() } label: { Image(systemName: "square.and.pencil").accessibilityLabel(t("New conversation", "Neues Gespräch")) }
                            .accessibilityIdentifier("new-chat-here")
                    }
                }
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
    @State private var watched: Watched?
    @State private var previewFailed = false
    @State private var reported: LukasKit.Message?
    /// The view stays with the answer that is being written, until a finger takes over.
    @State private var follows = false
    @State private var skillOccupiesChat = false
    @State private var testingSkill = false
    @State private var isWriting = false
    @State private var browser: BrowserModel?
    @State private var wheel: Wheel?
    @Namespace private var room
    @Environment(\.accessibilityReduceMotion) private var still

    private var conversation: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
                    if app.isDemo { DemoNote() }
                    ForEach(chat.messages) { message in
                        // The saved answer takes the place of the written one without a blink.
                        MessageView(chat: chat, message: message, open: open) { reported = message }.transition(.identity).id("match-\(message.id)")
                    }
                    if isCalm, let cloud = app.cloud, app.account?.isLoose == false,
                       let last = chat.messages.last, last.role == .assistant, last.id > 0 {
                        LearnFromResult(cloud: cloud, message: last.id, rating: chat.ratings[last.id])
                            .id(last.id)
                    }
                    if let turn = chat.turn { TurnView(chat: chat, turn: turn, open: open).transition(.asymmetric(insertion: .offset(y: 26).combined(with: .opacity), removal: .identity)) }
                    else if chat.isCatchingUp { CatchingUp() }
                    if chat.isCatchingUp, let card = chat.recoveredCard {
                        FrontierCardView(chat: chat, card: card).id(card.id)
                    }
                    ForEach(chat.actionReviews) { action in
                        ActionReviewCard(chat: chat, action: action)
                    }
                    if let id = chat.lastReviewed {
                        Label(t("Action #\(id) reviewed. Nothing was repeated.", "Aktion #\(id) geklärt. Nichts wurde wiederholt."), systemImage: "checkmark.circle")
                            .font(.footnote).foregroundStyle(.muted)
                    }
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
                    if app.asksForNews, !skillOccupiesChat, isCalm, let question = app.letters?.question { NewsCard(question: question).transition(.offset(y: 18).combined(with: .opacity)) }
                    if app.account?.guest == 0, !app.closedGuestEnd, !chat.isBusy, !chat.messages.isEmpty { GuestEnd().transition(.offset(y: 26).combined(with: .opacity)) }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 18).padding(.top, 10).padding(.bottom, 14)
                .animation(still ? nil : .smooth(duration: 0.4), value: chat.openApprovals.map(\.id))
                .animation(still ? nil : .smooth(duration: 0.4), value: app.asksForNews && isCalm)
                .animation(still ? nil : .smooth(duration: 0.3), value: app.closedGuestEnd)
                .animation(still ? nil : .smooth(duration: 0.4), value: [chat.handover?.id, chat.clarification?.id, browser?.view?.offen == true ? browser?.session : nil])
            }
            .defaultScrollAnchor(.bottom).shortContentAtTop().growing(smoothly: follows && !still).solidTopEdge()
            .scrollDismissesKeyboard(.interactively)
            .task(id: chat.messages.count) {
                guard let target = app.matchedMessage, chat.messages.contains(where: { $0.id == target }) else { return }
                try? await Task.sleep(for: .milliseconds(260))
                guard !Task.isCancelled, app.chat === chat, app.matchedMessage == target else { return }
                follows = false
                reader.scrollTo("match-\(target)", anchor: .center)
                app.matchedMessage = nil
            }
            .onChange(of: chat.turn?.question, initial: true) { _, question in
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
    }

    var body: some View {
        // The start page owns its layout and accessibility tree. A second scroll
        // view behind it would reserve the navigation and composer insets twice.
        ZStack {
            if isEmpty {
                VStack(spacing: 0) {
                    if app.isDemo { DemoNote().padding(.horizontal, 18).padding(.top, 10) }
                    EmptyChat(chat: chat, isWriting: isWriting)
                }
                .transition(still ? .opacity : .scale(scale: 0.92).combined(with: .opacity))
            } else {
                conversation
            }
        }
        .animation(still ? .easeInOut(duration: 0.2) : .smooth(duration: 0.35), value: isEmpty)
        .overlay { if chat.isLoading { ProgressView() } }
        .floatingBottom(works: chat.isBusy) { Composer(chat: chat, isWriting: $isWriting, open: open) }
        .safeAreaInset(edge: .top, spacing: 0) {
            if let left = app.account?.guest, left > 0 || app.closedGuestEnd || chat.messages.isEmpty, !app.isSignedOut { GuestNote(left: left) }
            if app.isSignedOut {
                ProblemNote(text: app.isHosted ? t("You are signed out. Sign in again to keep going.", "Du bist abgemeldet. Melde dich neu an, um weiterzumachen.")
                            : t("Your access code no longer works. Connect again to keep going.", "Dein Zugangscode gilt nicht mehr. Verbinde dich neu, um weiterzumachen."),
                            action: reconnect)
                    .padding(.horizontal, 18).padding(.vertical, 8).background(Color.paper)
            }
        }
        .onAppear { chat.writing.flows = !still }
        .task { await chat.load() }
        .task { if !app.isHosted { await chat.readHelpers() } }
        .task(id: chat.turn == nil) { if chat.turn == nil, app.account?.guest != nil { await app.readAccount() } }
        .onPreferenceChange(SkillOccupiesChat.self) { skillOccupiesChat = $0 }
        .onPreferenceChange(TestingSkill.self) { testingSkill = $0 }
        .modifier(ChatReviewPrompt(chat: chat, quiet: reviewIsQuiet, waitingOnSkill: testingSkill))
        // A thumbs up or a finished answer. The server says whether it is the moment.
        .task(id: Moment(praised: chat.ratings.values.count { $0 }, isDone: chat.turn == nil && chat.messages.last?.role == .assistant)) {
            guard !app.asksForNews, isCalm, chat.messages.last?.role == .assistant else { return }
            try? await Task.sleep(for: .seconds(1.2))
            if !Task.isCancelled, !skillOccupiesChat, !testingSkill, isCalm { await app.readNews(mayAsk: true) }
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
        .sheet(item: $watched) { LinkedVideoView(url: $0.url) }
        .sheet(item: $reported) { ReportView(chat: chat, message: $0) }
        .alert(t("This file could not be opened.", "Diese Datei ließ sich nicht öffnen."), isPresented: $previewFailed) {}
        .sensoryFeedback(.success, trigger: chat.messages.last?.id) { before, _ in before != nil && chat.messages.last?.role == .assistant }
    }

    private struct Moment: Equatable { let praised: Int; let isDone: Bool }
    /// Nothing else waits for an answer here.
    private var isCalm: Bool { !chat.isBusy && chat.problem == nil && chat.openApprovals.isEmpty && chat.actionReviews.isEmpty && chat.clarification == nil && chat.handover == nil }

    private var reviewIsQuiet: Bool {
        isCalm && !skillOccupiesChat && !isWriting && !chat.isLoading && !chat.isUploading &&
        chat.draft.isEmpty && chat.waiting.isEmpty && chat.pending.isEmpty &&
        reported == nil && wheel == nil && preview == nil && watched == nil && !previewFailed
    }

    private struct Watch: Equatable { let session: String?; let isPaused: Bool }

    private var isEmpty: Bool { chat.messages.isEmpty && isCalm && !chat.isLoading && !chat.isCatchingUp }

    private struct Watched: Identifiable { let url: URL; var id: URL { url } }

    private func open(_ file: ChatFile) {
        Task {
            do {
                let url = try await FileStore.shared.open(file, from: chat.service)
                // The preview of iOS can save and share. A video from a link only plays.
                if file.isFromLink { watched = Watched(url: url) } else { preview = url }
            } catch { previewFailed = true }
        }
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
        guard app.isHosted, let current = app.account else { return nil }
        return (title: current.isFree ? t("Compare Pro", "Pro vergleichen") : t("Compare Max", "Max vergleichen"),
                run: { app.diagnostics.record(.plansLimit); app.showsPlans = true })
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
            Button { app.isConnecting = true } label: {
                Text(AppState.hosted == nil ? t("Connect", "Verbinden") : t("Sign in", "Anmelden"))
                    .font(.footnote.weight(.semibold)).frame(minHeight: 44).contentShape(.rect)
            }
            .accessibilityHint(AppState.hosted == nil ? t("Connect your own server", "Eigenen Server verbinden") : t("Sign in to your account", "Mit deinem Konto anmelden"))
        }
        .padding(.horizontal, 14)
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
                Text(left == 0 ? t("No questions left without an account", "Keine Fragen mehr ohne Anmeldung") : left == 1 ? t("1 question left without an account", "Noch 1 Frage ohne Anmeldung") : t("\(left) questions left without an account", "Noch \(left) Fragen ohne Anmeldung")).foregroundStyle(.muted).contentTransition(.numericText(countsDown: true))
                Text(t("Sign in", "Anmelden")).fontWeight(.semibold).foregroundStyle(.glowText)
            }
            .font(.footnote).frame(maxWidth: .infinity, minHeight: 44).contentShape(.rect)
        }
        .buttonStyle(.plain).animation(.smooth, value: left).accessibilityIdentifier("guest-left")
    }
}

/// The questions of a guest are used up. The conversation stays and goes on after the sign-in.
private struct GuestEnd: View {
    @Environment(AppState.self) private var app
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text(t("Shall we go on?", "Machen wir weiter?")).font(.title3.weight(.heavy)).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Button { app.closedGuestEnd = true } label: { Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(.muted).frame(width: 44, height: 44).contentShape(.rect) }
                    .buttonStyle(.plain).padding(.trailing, -12).padding(.vertical, -10).accessibilityLabel(t("Not now", "Später")).accessibilityIdentifier("guest-end-close")
            }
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
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        GeometryReader { space in
            let top: CGFloat = 12
            let room = max(0, space.size.height - top)
            let compact = room < 330 || (typeSize.isAccessibilitySize && room < 490)
            let face = portraitSize(room: room, compact: compact)

            VStack(spacing: 0) {
                // Keep one live scene while the keyboard changes the available height.
                let layout = compact ? AnyLayout(HStackLayout(spacing: 10)) : AnyLayout(VStackLayout(spacing: 14))
                layout {
                    homePortrait
                        .scaleEffect(max(face, 1) / 132)
                        .frame(width: face, height: face)
                        .opacity(face > 0 ? 1 : 0)
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                            if !isWriting, frame.width > 0 { app.portraitFrame = frame }
                        }
                    if room > 95 || isWriting {
                        VStack(spacing: 4) {
                            if !compact && !isWriting {
                                Text(AppState.greeting()).font(.title3).foregroundStyle(.muted)
                            }
                            Text(isWriting ? t("I'm listening.", "Ich höre zu.") : t("What can I do for you?", "Was kann ich für dich tun?"))
                                .font(compact ? .headline : .title.weight(.heavy))
                                .multilineTextAlignment(.center)
                                .lineLimit(compact ? 2 : 3).minimumScaleFactor(0.75)
                                .accessibilityAddTraits(.isHeader)
                                .accessibilityIdentifier("start-heading")
                        }
                        .frame(maxHeight: compact ? min(80, room * 0.4) : min(160, room * 0.32))
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 18)
                .frame(maxWidth: .infinity)
                .layoutPriority(1)

                if !isWriting {
                    // Keep the viewport off the composer's safe-area boundary.
                    // Otherwise iOS extends it under the input and the tab bar.
                    suggestions
                        .clipped()
                        .contentShape(.rect)
                        .padding(.bottom, 8)
                }
            }
            .frame(width: space.size.width, height: room, alignment: isWriting ? .center : .top)
            .padding(.top, top)
        }
        .animation(still ? .easeInOut(duration: 0.2) : .spring(duration: 0.5, bounce: 0.18), value: isWriting)
        .foregroundStyle(.ink)
        .task { await app.readHints() }
    }

    private func portraitSize(room: CGFloat, compact: Bool) -> CGFloat {
        if isWriting { return room < 84 ? 0 : min(116, room * 0.52) }
        if compact { return min(70, room * 0.34) }
        return min(132, room * 0.27)
    }

    // Match the welcome animation's camera and keep the existing contact shadow.
    // The wider pool of light stays below the face, even when the head moves.
    private var homePortrait: some View {
        HeadView(expression: isWriting ? .curious : .happy, plays: true)
            .padding(132 * 0.14).offset(y: 132 * 0.04)
            .frame(width: 132, height: 132)
            .background {
                EllipticalGradient(stops: [
                    .init(color: Color.glow.opacity(0.55), location: 0),
                    .init(color: Color.glow.opacity(0.24), location: 0.43),
                    .init(color: Color.glow.opacity(0), location: 1)
                ], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
                .frame(width: 128, height: 30)
                .blur(radius: 3).offset(y: 46)
                .allowsHitTesting(false).accessibilityHidden(true)
            }
    }

    private var suggestions: some View {
        ScrollView(.vertical) {
            VStack(spacing: 14) {
                ForEach(Array(app.startCards.enumerated()), id: \.element.id) { number, card in
                    StartCardView(card: card) { take(card) }.transition(still ? .opacity : .asymmetric(
                        insertion: .offset(y: 26).combined(with: .opacity).animation(.smooth(duration: 0.45).delay(0.05 * Double(min(number, 4)))),
                        removal: .offset(y: 34).combined(with: .opacity).animation(.smooth(duration: 0.22))))
                }
            }
            .padding(.horizontal, 18).padding(.top, 22).padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .accessibilityIdentifier("start-suggestions")
    }

    private func take(_ card: StartCard) {
        switch card.step {
        case .ask(let text): withAnimation(still ? nil : .smooth(duration: 0.4)) { chat.draft = text; chat.send() }
        case .open(let conversation, let draft): app.open(conversation); if !draft.isEmpty { app.chat?.draft = draft }
        case .inbox: app.open(.inbox)
        case .job(let job): app.open(job)
        }
    }

    private func title(_ text: String, isShown: Bool) -> some View {
        Text(text).font(.title.weight(.heavy)).multilineTextAlignment(.center)
            .opacity(isShown ? 1 : 0).blur(radius: isShown || still ? 0 : 8).accessibilityHidden(!isShown)
    }
}

private struct CatchingUp: View {
    var body: some View {
        HStack(spacing: 12) {
            HeadView(expression: .curious, thinks: true, follows: false).frame(width: 44, height: 44)
            Text(t("Lukas is still working. The answer appears here.", "Lukas arbeitet noch. Die Antwort erscheint hier.")).font(.subheadline).foregroundStyle(.muted)
        }
    }
}

private struct TestingSkill: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}
private struct SkillOccupiesChat: PreferenceKey {
    static let defaultValue = false
    static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}

private struct LearnFromResult: View {
    @Environment(AppState.self) private var app
    @State private var evaluating = false
    let cloud: LukasCloud
    let message: Int
    let rating: Bool?
    @State private var improved = false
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
                Label(improved ? t("Skill updated · undo in Skills", "Skill verbessert · rückgängig unter Skills")
                      : t("Skill saved privately", "Skill privat gespeichert"), systemImage: "checkmark.circle")
            } else if let offer, !hidden, rating != false {
                VStack(alignment: .leading, spacing: 12) {
                    Text(t("Save this workflow as a skill?", "Diesen Ablauf als Skill speichern?")).font(.headline)
                    Text(offer.title).font(.subheadline.bold()).foregroundStyle(.glowText)
                    SkillLines(lines: offer.steps)
                    Text(offer.keywords.joined(separator: " · ")).font(.caption).foregroundStyle(.muted)
                    if !offer.trace.isEmpty {
                        DisclosureGroup(t("Observed actions", "Beobachtete Schritte")) {
                            SkillLines(lines: offer.trace, trace: true)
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
                                app.diagnostics.record(.workflowSaved)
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
                    }.font(.footnote).disabled(evaluating)
                    if unavailable {
                        Text(t("No complete workflow available. Check the result, context length or allowance.",
                               "Kein vollständiger Ablauf verfügbar. Prüfe Ergebnis, Chatlänge oder Kontingent.")).font(.caption)
                    }
                }
            }
        }
        .preference(key: TestingSkill.self, value: evaluating)
        .preference(key: SkillOccupiesChat.self, value: !saved && !hidden && rating != false && (offer != nil || loading || busy))
        .task(id: rating) {
            guard automatic, !hidden, !saved, rating != false, dismissed != message else { offer = nil; return }
            await load(manual: false)
        }
    }

    private func load(manual: Bool) async {
        guard !busy, !evaluating else { return }
        evaluating = true
        if manual { loading = true }
        defer { evaluating = false; if manual { loading = false } }
        let result = try? await cloud.reviewResult(message: message, manual: manual)
        guard !Task.isCancelled, !busy, !saved else { return }
        if result?.updated == true { improved = true; saved = true; return }
        let value = result?.offer
        if manual { unavailable = value == nil }
        guard let value, value.proof != offer?.proof else { return }
        app.diagnostics.record(.workflowOffered)
        offer = value
        note = value.note
    }
}


private struct ActionReviewCard: View {
    let chat: ChatModel
    let action: ActionReview
    @State private var choice: ReviewOutcome?
    @State private var deferred = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                RowSymbol(name: ToolLabels.symbol(action.tool))
                VStack(alignment: .leading, spacing: 3) {
                    Text(ToolLabels.label(action.tool, .request, language: AppLanguage.code)).font(.headline)
                    Text(t("Action #\(action.id) · \(action.createdAt.full)", "Aktion #\(action.id) · \(action.createdAt.full)"))
                        .font(.caption).foregroundStyle(.muted)
                }
            }
            if deferred {
                Button(t("Review open action", "Offenen Vorgang prüfen")) { deferred = false }.buttonStyle(.quietWide)
            } else {
                if action.tool == "send_sms" {
                    Text(action.smsId.map { t("Check SMS #\($0) with the provider.", "Prüfe SMS #\($0) beim Anbieter.") }
                         ?? t("Check the provider’s sending history.", "Prüfe den Versandverlauf beim Anbieter.")).font(.footnote)
                }
                Text(t("Did this action take effect? Check the result first. Approval alone is not proof.",
                       "Ist die Aktion erfolgt? Prüfe zuerst das Ergebnis. Eine Freigabe allein ist kein Beleg.")).font(.subheadline)
                if chat.reviewingAction == action.id { ProgressView() }
                Button(t("Already happened", "Bereits erfolgt")) { choice = .done }.buttonStyle(.quietWide)
                Button(t("Definitely did not happen", "Sicher nicht erfolgt")) { choice = .absent }.buttonStyle(.quietWide)
                Button(t("Still unclear", "Noch unklar")) { deferred = true }.buttonStyle(.quietWide)
            }
        }
        .disabled(chat.isBusy || chat.reviewingAction != nil)
        .padding(18).cardSurface()
        .accessibilityIdentifier("action-review-\(action.id)")
        .confirmationDialog(t("Review action #\(action.id)", "Aktion #\(action.id) klären"),
            isPresented: Binding(get: { choice != nil }, set: { if !$0 { choice = nil } }),
            titleVisibility: .visible, presenting: choice) { selected in
                Button(selected == .done ? t("Confirm it happened", "Als erfolgt bestätigen")
                                         : t("Confirm it did not happen", "Als nicht erfolgt bestätigen")) {
                    Task { await chat.review(action, as: selected) }
                }
                Button(t("Cancel", "Abbrechen"), role: .cancel) {}
            } message: { _ in
                Text(t("This releases the hold. Nothing runs now. A later repeat will be possible.",
                       "Du hebst die Sperre auf. Jetzt wird nichts ausgeführt. Eine spätere Wiederholung ist möglich."))
            }
    }
}
