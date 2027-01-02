// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import QuickLook
import SwiftUI

enum BentoPalette {
    static let stone = Color(red: 0.91, green: 0.89, blue: 0.85)
    static let carbon = Color(red: 0.075, green: 0.075, blue: 0.085)
}

@MainActor extension ChatModel {
    var quietForHome: Bool {
        !isBusy && problem == nil && openApprovals.isEmpty && actionReviews.isEmpty && clarification == nil && handover == nil
    }
    var showsBento: Bool { messages.isEmpty && quietForHome && !isLoading && !isCatchingUp }
}

struct ChatScreen: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase

    var body: some View {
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
                if app.isDemo {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { app.isConnecting = true } label: {
                            HStack(spacing: 5) {
                                Text(verbatim: "Demo").font(.subheadline.weight(.semibold))
                                Image(systemName: "arrow.up.right").font(.caption.weight(.bold))
                            }
                        }
                        .accessibilityLabel(t("Demo with invented data", "Demo mit erfundenen Daten"))
                        .accessibilityHint(AppState.hosted == nil ? t("Connect your own server", "Eigenen Server verbinden") : t("Sign in to your account", "Mit deinem Konto anmelden"))
                        .accessibilityIdentifier("demo-connection")
                    }
                } else if app.chat?.showsBento != true, let account = app.account, !account.isLoose, account.guest == nil, let cloud = app.cloud, !app.isSignedOut {
                    ToolbarItem(placement: .topBarTrailing) {
                        WorkspaceEntry(account:account.id,cloud:cloud).id(account.id)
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
    @State private var addMenu: ComposerMenu = .closed
    @State private var browser: BrowserModel?
    @State private var wheel: Wheel?
    @Namespace private var room
    @Environment(\.accessibilityReduceMotion) private var still

    private var conversation: some View {
        ScrollViewReader { reader in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 26) {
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
                EmptyChat(chat: chat, isWriting: isWriting, menu: $addMenu)
                    .transition(still ? .opacity : .scale(scale: 0.92).combined(with: .opacity))
            } else {
                conversation
            }
        }
        .animation(still ? .easeInOut(duration: 0.2) : .smooth(duration: 0.35), value: isEmpty)
        .overlay { if chat.isLoading { ProgressView() } }
        .floatingBottom(works: chat.isBusy) {
            Composer(chat: chat, isWriting: $isWriting, addMenu: $addMenu, bento: isEmpty, open: open)
        }
        .modifier(ComposerMenuLayer(menu: $addMenu))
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
        .onChange(of: chat.turn == nil) { _, finished in
            if finished && chat.messages.last?.role == .assistant { app.updateRoutines() }
        }
        .onChange(of: chat.ratings) { _, _ in app.updateRoutines() }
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
    private var isCalm: Bool { chat.quietForHome }

    private var reviewIsQuiet: Bool {
        isCalm && addMenu == .closed && !skillOccupiesChat && !isWriting && !chat.isLoading && !chat.isUploading &&
        chat.draft.isEmpty && chat.waiting.isEmpty && chat.pending.isEmpty &&
        reported == nil && wheel == nil && preview == nil && watched == nil && !previewFailed
    }

    private struct Watch: Equatable { let session: String?; let isPaused: Bool }

    private var isEmpty: Bool { chat.showsBento }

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

private struct BentoCount: View {
    let title: String
    let count: Int
    let symbol: String
    let dark: Bool
    let height: CGFloat
    var detail: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(String(count)).font(.system(size: height * 0.39, weight: .bold))
                .monospacedDigit().contentTransition(.numericText())
                .lineLimit(1).minimumScaleFactor(0.5)
                .padding(.trailing, 26)
            Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.75)
            if let detail, !detail.isEmpty {
                Text(detail).font(.caption.weight(.medium)).lineLimit(1).opacity(0.8)
            }
        }
        .frame(maxWidth: .infinity, minHeight: height - 26, alignment: .bottomLeading)
        .overlay(alignment: .topTrailing) {
            Image(systemName: symbol).font(.title3).accessibilityHidden(true)
        }
        .foregroundStyle(dark ? Color.white : .black)
        .padding(.horizontal, 15).padding(.vertical, 13)
        .background(dark ? BentoPalette.carbon : BentoPalette.stone,
                    in: .rect(cornerRadius: 22, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 22).strokeBorder(.gray.opacity(0.18), lineWidth: 1) }
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title).accessibilityValue(detail.map { "\(count), \($0)" } ?? String(count))
    }
}

private struct EmptyChat: View {
    @Environment(AppState.self) private var app
    let chat: ChatModel
    let isWriting: Bool
    @Binding var menu: ComposerMenu
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.scenePhase) private var phase
    @State private var managesMail = false
    @State private var gmailPlugin = false
    @State private var mailRevision: UUID?
    @State private var unreadMail: Int?
    private struct MailIdentity: Equatable {
        let server: ObjectIdentifier
        let revision: UUID?
    }
    @State private var mailOwner: ObjectIdentifier?
    @State private var countersVisible = true
    @State private var suggestionsExpanded = false
    @State private var intro = [
        t("What's on today?", "Was steht heute an?"),
        t("What shall we work on?", "Woran arbeiten wir?"),
        t("Where shall we start?", "Womit legen wir los?")
    ].randomElement() ?? t("Ready?", "Bereit?")

    private var jobs: Int? {
        if app.isHosted { return app.hasLoadedJobs ? app.jobs.filter { $0.nextAt != nil && $0.state != "paused" }.count : nil }
        guard let goals = app.goals, goals.isLoaded else { return nil }
        return goals.open.count
    }

    private var decisions: Int? {
        if app.isHosted { return app.hasLoadedJobs ? app.jobs.reduce(0) { $0 + $1.news } : nil }
        guard let inbox = app.inbox, inbox.isLoaded else { return nil }
        return inbox.openApprovals.count
    }

    private var availableSlots: Int {
        2 - ((jobs ?? 0) > 0 ? 1 : 0) - ((decisions ?? 0) > 0 ? 1 : 0)
    }

    private var mayRefresh: Bool {
        attention.active && !isWriting && !app.isDemo && !app.isSignedOut &&
            app.service != nil && (!app.isHosted || (app.account != nil && app.account?.guest == nil)) &&
            availableSlots > 0
    }

    private var mailbox: HTTPLukas? {
        guard !app.isDemo, !app.isSignedOut, !app.isLocked else { return nil }
        if app.isHosted {
            guard app.account?.isLoose == false, app.account?.guest == nil,
                  app.account?.mailbox != nil else { return nil }
        } else if !app.hints.contains(where: { $0.kind == "mail" || $0.kind == "gmail" }) { return nil }
        return app.service as? HTTPLukas
    }

    private var mailCount: Int? {
        guard availableSlots > 0, let mailbox, mailOwner == ObjectIdentifier(mailbox) else { return nil }
        guard mailRevision == app.account?.mailbox else { return nil }
        return unreadMail.flatMap { $0 > 0 ? $0 : nil }
    }

    private var localReading: HomeWeather.Reading? {
        guard availableSlots > (mailCount == nil ? 0 : 1), !app.isLocked, !app.isSignedOut,
              !app.isDemo, app.homeWeather.enabled else { return nil }
        return app.homeWeather.reading
    }

    private struct HomeContent {
        let tiles: [HomeTile]
        let promoted: StartCard?
        let suggestions: [StartCard]
    }

    /// Build both surfaces from the same snapshot. A suggestion that moved
    /// into a tile should not reappear immediately below it.
    private var homeContent: HomeContent {
        guard app.chat === chat, app.service != nil, !app.isSignedOut, !app.isLocked else {
            return HomeContent(tiles: [], promoted: nil, suggestions: [])
        }
        let work = jobs, pending = decisions, unread = mailCount
        let countsLoaded = work != nil && pending != nil
        let ready = countsLoaded && app.conversations?.isLoaded == true
        var cards = app.startCards(showUnreadCount: unread == nil)
        let inbox = !app.isHosted && app.inbox?.isLoaded == true ? app.waiting : 0
        let next = cards.first { card in
            switch card.step {
            case .inbox, .job: return false
            case .goals: return work == 0 || card.icon == .tasks
            default: return card.icon != .mail || unread == nil
            }
        }
        let offerExamples = ready && cards.isEmpty && (!app.isHosted || app.account != nil)
        let tiles = HomeTile.row(jobs: work, decisions: pending, mail: unread,
                                 weather: localReading != nil, inbox: inbox,
                                 hasContext: countsLoaded && !app.isDemo && next != nil, firstOrder: offerExamples)
        let promoted = tiles.contains(.next) ? next : nil
        if let promoted { cards.removeAll { $0 == promoted } }
        if tiles.contains(.inbox(inbox)) { cards.removeAll { $0.step == .inbox } }
        if cards.count < 2, let action = app.workSuggestion,
           !cards.contains(where: { $0.icon == .goal && $0.title == action.text && work == 1 }) {
            cards.append(action)
        }
        if ready && cards.isEmpty { cards = app.dailyIdeas }
        return HomeContent(tiles: tiles, promoted: promoted, suggestions: cards)
    }

    private var attention: BentoAttention {
        let visible = phase == .active && app.chat === chat && app.tab == .chat && app.voice == nil &&
            !app.showsChats && app.chatsPull == nil && !app.showsTools && !app.isArriving &&
            !app.isLocked && app.brain.entry == nil && !managesMail && menu == .closed
        return BentoAttention(active: visible, seesTiles: availableSlots < 2 && countersVisible && !isWriting,
                              jobs: jobs, decisions: decisions,
                              working: app.goals?.isWorking == true || app.conversations?.isWorking == true)
    }

    var body: some View {
        let content = homeContent
        GeometryReader { space in
            let width = min(540, max(1, space.size.width - 32))
            let room = max(0, space.size.height - 8)
            let compact = room < 380
            let gap: CGFloat = compact ? 8 : 12
            let height = min(width * (isWriting ? 0.56 : 0.52), room * (isWriting ? 0.82 : 0.34))
            VStack(spacing: gap) {
                if !isWriting && !compact { today }
                greeting(width: width, height: height)
                    .padding(.top, isWriting ? 0 : height * 0.06)
                if !isWriting {
                    feed(content, width: width, gap: gap)
                }
            }
            .frame(width: width, height: room, alignment: isWriting ? .center : .top)
            .frame(maxWidth: .infinity)
        }
        .animation(still ? nil : .smooth(duration: 0.31), value: isWriting)
        .foregroundStyle(.ink)
        .task { await app.readHints() }
        .task(id: mayRefresh ? mailbox.map { MailIdentity(server: ObjectIdentifier($0), revision: app.account?.mailbox) } : nil) {
            guard mayRefresh, let server = mailbox else {
                if mailbox == nil || phase != .active { unreadMail = nil }
                return
            }
            while !Task.isCancelled {
                // Debounce transient appearances, navigation and keyboard changes.
                do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
                guard mayRefresh, mailbox === server else { return }
                let revision = app.account?.mailbox
                let reply = try? await server.homeUnreadMail(cloud: app.isHosted)
                guard !Task.isCancelled, mayRefresh, mailbox === server else { return }
                mailOwner = ObjectIdentifier(server)
                guard revision == app.account?.mailbox else { return }
                mailRevision = revision
                gmailPlugin = reply?.gmail == true
                unreadMail = reply?.count
                do { try await Task.sleep(for: .seconds(120)) } catch { return }
            }
        }
        .task(id: mayRefresh && app.homeWeather.enabled && availableSlots > (mailCount == nil ? 0 : 1)) {
            let weather = app.homeWeather
            let visible = mayRefresh && weather.enabled && availableSlots > (mailCount == nil ? 0 : 1)
            weather.setVisible(visible)
            guard visible else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                weather.refresh()
            }
        }
        .task(id: attention.active && !isWriting) {
            // Foreground refresh loads these too. Give it a head start on sign-in.
            guard attention.active, !isWriting else { return }
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            await refreshWork(onlyMissing: true)
            // Refresh the counts even when both slots are full. A completed task can free a slot.
            while !Task.isCancelled && !app.isDemo {
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                await refreshWork(onlyMissing: false)
            }
        }
        .onDisappear {
            app.homeWeather.setVisible(false)
            unreadMail = nil
            suggestionsExpanded = false
        }
        .onChange(of: app.tab != .chat || isWriting || content.suggestions.count < 2) { _, reset in
            if reset { suggestionsExpanded = false }
        }
        .sheet(isPresented: $managesMail) {
            if let cloud = app.cloud {
                NavigationStack {
                    CloudMailboxView(cloud: cloud)
                        .toolbar { Button(t("Done", "Fertig")) { managesMail = false } }
                }.environment(app)
            }
        }
    }

    private func refreshWork(onlyMissing: Bool) async {
        guard !Task.isCancelled, attention.active, !isWriting, !app.isSignedOut, app.service != nil else { return }
        if app.isHosted {
            guard app.account?.guest == nil, !onlyMissing || !app.hasLoadedJobs else { return }
            try? await app.loadJobs()
        } else {
            if !onlyMissing || jobs == nil { await app.goals?.load() }
            guard !Task.isCancelled, attention.active, !isWriting, !app.isSignedOut else { return }
            if !onlyMissing || decisions == nil { await app.inbox?.load() }
        }
    }

    private func feed(_ content: HomeContent, width: CGFloat, gap: CGFloat) -> some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(spacing: gap) {
                    if !content.tiles.isEmpty {
                        counters(content, width: width, gap: gap)
                            .onGeometryChange(for: Bool.self) { proxy in
                                proxy.frame(in: .named("bento-scroll")).midY > 0
                            } action: { countersVisible = $0 }
                    }
                    suggestions(content.suggestions).id("for-you")
                }
                .padding(.bottom, 16)
            }
            .coordinateSpace(name: "bento-scroll")
            .scrollIndicators(.hidden)
            .scrollBounceBehavior(.basedOnSize)
            .clipped().contentShape(.rect)
            .accessibilityIdentifier("start-suggestions")
            .onChange(of: suggestionsExpanded) { _, expanded in
                // Bring the unfolded stack into the existing viewport, even on a short screen.
                if expanded {
                    withAnimation(still ? nil : .smooth(duration: 0.32)) {
                        reader.scrollTo("for-you", anchor: .top)
                    }
                }
            }
        }
    }

    private var today: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(t("Today", "Heute")).font(.system(size: 50, weight: .black)).tracking(-2)
                .accessibilityAddTraits(.isHeader).accessibilityIdentifier("start-heading")
            Spacer(minLength: 0)
            TimelineView(.everyMinute) { time in
                Text(time.date.formatted(.dateTime.weekday(.abbreviated).day(.twoDigits).month(.abbreviated).locale(AppLanguage.locale)))
                    .font(.subheadline.weight(.semibold))
            }
        }
        .lineLimit(1).minimumScaleFactor(0.65).padding(.horizontal, 4)
    }

    private var salutation: String {
        if let name = app.account?.name.split(whereSeparator: { $0.isWhitespace }).first, !name.contains("@") {
            return "Hey, \(name)."
        }
        return t("Hello!", "Hallo!")
    }

    private struct HomeHint: Equatable {
        let text: String
        let step: StartCard.Step
    }

    /// The greeting only links to work already loaded for this account.
    private var homeHint: HomeHint? {
        guard app.chat === chat, !app.isLocked, !app.isSignedOut, app.service != nil,
              !app.isHosted || (app.account?.isLoose == false && app.account?.guest == nil) else { return nil }
        if let count = decisions, count > 0 {
            let text: String
            if app.isHosted {
                text = count == 1 ? t("Your result is ready.", "Dein Ergebnis ist da.")
                    : t("\(count) new results", "\(count) neue Ergebnisse")
            } else {
                text = count == 1 ? t("One approval pending", "Eine Freigabe wartet")
                    : t("\(count) approvals pending", "\(count) Freigaben warten")
            }
            return HomeHint(text: text, step: decisionStep)
        }
        let count = app.waiting
        if count > 0, app.inbox?.isLoaded == true {
            return HomeHint(text: count == 1
                ? t("One new item in your inbox", "Ein neuer Eintrag im Posteingang")
                : t("\(count) new items in your inbox", "\(count) neue Einträge im Posteingang"), step: .inbox)
        }
        if let row = app.conversations?.rows.first(where: { $0.isUnread }) {
            return HomeHint(text: t("New reply in “\(row.title)”", "Neue Antwort in „\(row.title)“"),
                            step: .open(row.id, draft: ""))
        }
        if let jobs, jobs > 0, !attention.working {
            let text = app.isHosted
                ? (jobs == 1 ? t("One scheduled job", "Ein geplanter Auftrag") : t("\(jobs) scheduled jobs", "\(jobs) geplante Aufträge"))
                : (jobs == 1 ? t("One open goal", "Ein offenes Ziel") : t("\(jobs) open goals", "\(jobs) offene Ziele"))
            return HomeHint(text: text, step: .goals)
        }
        return nil
    }

    private func hintButton(_ hint: HomeHint, compact: Bool) -> some View {
        let open = t("Open", "Öffnen")
        return Button {
            guard canChoose, homeHint == hint else { return }
            take(hint.step)
        } label: {
            let layout = compact ? AnyLayout(HStackLayout(spacing: 6)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            layout {
                Text(hint.text).font(.subheadline.weight(.semibold))
                    .lineLimit(compact ? 2 : 3).minimumScaleFactor(0.75)
                    .multilineTextAlignment(.leading)
                    .contentTransition(.opacity)
                if compact {
                    Image(systemName: "arrow.right").font(.footnote.bold())
                } else {
                    HStack(spacing: 8) {
                        Text(open).lineLimit(1)
                        Image(systemName: "arrow.right")
                    }
                    .font(.subheadline.bold()).foregroundStyle(Color.glow)
                    .padding(.horizontal, 16).frame(minHeight: 44)
                    .background(Color.onGlow, in: .capsule)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(!canChoose)
        .accessibilityLabel(hint.text + ", " + open)
        .accessibilityIdentifier("bento-hint")
        .id(hint.step)
    }

    private func greeting(width: CGFloat, height: CGFloat) -> some View {
        let side = min(width * (isWriting ? 0.52 : 0.60), height * (isWriting ? 1 : 1.22))
        let overhang = isWriting ? 0 : min(12, width * 0.03)
        // Keep the text and its touch target to the left of the moving portrait.
        let textWidth = width * 0.925 - side + overhang
        let radius = min(30, height * 0.18)
        // The SceneKit viewport is larger than the visible head. Paint the
        // card on the final frame so the viewport cannot fill the row gaps.
        return ZStack(alignment: .trailing) {
            VStack(alignment: .leading, spacing: 4) {
                Text(isWriting ? t("What's on your mind?", "Was steht an?") : salutation)
                    .font(.system(size: min(width * 0.11, height * 0.24), weight: .black))
                    .tracking(-1.2).lineLimit(1).minimumScaleFactor(0.38)
                    .frame(width: textWidth, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                if !isWriting && height >= 108 {
                    Spacer(minLength: 2)
                    if let hint = homeHint {
                        hintButton(hint, compact: height < 180 || typeSize.isAccessibilitySize)
                            .frame(width: textWidth, alignment: .leading)
                    } else {
                        Text(attention.working ? t("Working on it.", "Bin dran.") : intro)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(3).minimumScaleFactor(0.72)
                            .frame(width: textWidth, alignment: .leading)
                            .contentTransition(.opacity)
                        Spacer(minLength: 0)
                    }
                }
            }
            .foregroundStyle(Color.onGlow)
            .padding(.leading, width * 0.045).padding(.vertical, height * 0.09)
            .frame(width: width, height: height, alignment: .leading)
            HeadView(expression: isWriting ? .curious : .happy, plays: true, bento: attention)
                .frame(width: 254, height: 254)
                .scaleEffect(side / 254).rotationEffect(.degrees(-9))
                .frame(width: side, height: side)
                .contentShape(.circle).keepsSwipe()
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame in
                    if !isWriting, frame.width > 0, !app.showsChats, app.chatsPull == nil, app.tab == .chat {
                        app.portraitFrame = frame
                    }
                }
                .offset(x: overhang, y: isWriting ? 0 : -height * 0.045)
        }
        .frame(width: width, height: height)
        .background(Color.glow, in: .rect(cornerRadius: radius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .strokeBorder(Color.black.opacity(0.07), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .contentShape(.rect)
        .zIndex(1)
    }

    private var decisionsTitle: String {
        if app.isHosted { return decisions == 1 ? t("Result", "Ergebnis") : t("Results", "Ergebnisse") }
        return decisions == 1 ? t("Approval", "Freigabe") : t("Approvals", "Freigaben")
    }

    private var decisionStep: StartCard.Step {
        if !app.isHosted { return .inbox }
        if app.news == 1, let job = app.jobs.first(where: { $0.news > 0 }), job.conversationId != nil {
            return .job(job)
        }
        return .goals
    }

    private var workDetail: String? {
        if app.isHosted {
            return app.jobs.filter { $0.nextAt != nil && $0.state != "paused" }
                .min { ($0.nextAt ?? .distantFuture) < ($1.nextAt ?? .distantFuture) }?.title
        }
        return app.goals?.open.first?.title
    }

    private func counters(_ content: HomeContent, width: CGFloat, gap: CGFloat) -> some View {
        let stack = typeSize.isAccessibilitySize
        let layout = stack ? AnyLayout(VStackLayout(spacing: gap)) : AnyLayout(HStackLayout(spacing: gap))
        let height = min(128, max(98, width * 0.32))
        let columns = stack ? 1 : content.tiles.count
        let itemWidth = columns > 1 ? (width - gap) / 2 : width
        return layout {
            ForEach(content.tiles, id: \.self) { tile in
                widget(tile, content: content, height: height)
                    .frame(width: itemWidth)
            }
        }
        .buttonStyle(.plain)
        .animation(still ? nil : .smooth(duration: 0.32), value: content.tiles)
    }

    @ViewBuilder private func widget(_ tile: HomeTile, content: HomeContent, height: CGFloat) -> some View {
        switch tile {
        case .jobs(let count):
            Button { app.tab = .goals } label: {
                BentoCount(title: count == 1 ? t("Job", "Auftrag") : t("Jobs", "Aufträge"),
                           count: count, symbol: "square.3.layers.3d", dark: false, height: height,
                           detail: workDetail)
            }
            .accessibilityIdentifier("bento-jobs")
        case .decisions(let count):
            let step = decisionStep
            Button {
                guard canChoose, decisions == count, decisionStep == step else { return }
                take(step)
            } label: {
                BentoCount(title: decisionsTitle, count: count, symbol: app.isHosted ? "tray" : "checkmark.circle",
                           dark: true, height: height)
            }
            .disabled(!canChoose)
            .accessibilityIdentifier("bento-decisions").id(step)
        case .mail(let count):
            Button {
                guard canChoose, mailCount == count, mailbox != nil else { return }
                if app.isHosted { managesMail = true; return }
                if gmailPlugin { app.open(.plugins); return }
                chat.draft = t("Summarize my unread emails. Do not send anything.",
                               "Fasse meine ungelesenen E-Mails zusammen. Sende nichts.")
            } label: {
                BentoCount(title: count == 1 ? t("Unread email", "Ungelesene E-Mail") : t("Unread emails", "Ungelesene E-Mails"),
                           count: count, symbol: "envelope", dark: (decisions ?? 0) == 0, height: height)
            }
            .disabled(!canChoose)
            .accessibilityHint(app.isHosted || gmailPlugin ? t("Manage connection", "Verbindung verwalten") : t("Prepare a draft", "Entwurf vorbereiten"))
            .accessibilityIdentifier("bento-unread")
        case .weather:
            if let reading = localReading { LocalWeatherTile(reading: reading, height: height) }
        case .inbox(let count):
            Button {
                guard app.chat === chat, !app.isHosted, !app.isLocked, !app.isSignedOut, app.waiting > 0 else { return }
                app.open(.inbox)
            } label: {
                BentoCount(title: t("Inbox", "Posteingang"), count: count, symbol: "tray",
                           dark: mailCount == nil, height: height,
                           detail: app.inbox?.messages.first?.betreff ?? app.inbox?.reports.first?.betreff)
            }
            .accessibilityIdentifier("bento-inbox")
        case .next:
            if let card = content.promoted {
                let wide = content.tiles.count == 1 || typeSize.isAccessibilitySize
                Button {
                    guard canChoose, homeContent.promoted == card else { return }
                    choosePreview(card)
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Image(systemName: card.icon.rawValue).font(.title3)
                            Spacer()
                            Image(systemName: "arrow.up.right").font(.footnote.bold())
                        }
                        .accessibilityHidden(true)
                        Text(card.title).font(.headline).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        if !card.text.isEmpty {
                            Text(card.text).font(.subheadline).lineLimit(typeSize.isAccessibilitySize ? nil : (wide ? 2 : 1))
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: height - 28, alignment: .leading)
                    .multilineTextAlignment(.leading).foregroundStyle(.black).padding(14)
                    .background(BentoPalette.stone, in: .rect(cornerRadius: 22, style: .continuous))
                    .contentShape(.rect)
                }
                .disabled(!canChoose)
                .accessibilityIdentifier("bento-next").id(card.step)
            }
        case .firstOrder:
            VStack(alignment: .leading, spacing: 12) {
                let newUser = app.conversations?.rows.isEmpty == true && app.jobs.isEmpty && app.goals?.goals.isEmpty != false
                Text(newUser ? t("Give Lukas his first task", "Gib Lukas seinen ersten Auftrag")
                             : t("What would you like to get done?", "Was möchtest du erledigen?"))
                    .font(.headline).accessibilityAddTraits(.isHeader)
                let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
                layout {
                    ForEach(AppState.firstOrders) { example in
                        Button {
                            guard canChoose, homeContent.tiles.contains(.firstOrder) else { return }
                            choosePreview(example)
                        } label: {
                            Text(example.title).font(.subheadline.weight(.semibold))
                                .multilineTextAlignment(.center).padding(.horizontal, 8)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(.white, in: .capsule)
                        }
                        .disabled(!canChoose)
                        .accessibilityHint(example.button)
                        .accessibilityIdentifier("bento-example-" + example.icon.rawValue)
                    }
                }
            }
            .padding(16).foregroundStyle(.black)
            .background(BentoPalette.stone, in: .rect(cornerRadius: 22, style: .continuous))
        }
    }

    private func choosePreview(_ card: StartCard) {
        if case .ask(let prompt) = card.step { chat.draft = prompt }
        else { take(card.step) }
    }

    private var canChoose: Bool {
        app.chat === chat && app.tab == .chat && chat.showsBento && !app.isLocked && !app.isSignedOut &&
            chat.draft.isEmpty && chat.pending.isEmpty && !chat.isUploading &&
            chat.about == nil && chat.waiting.isEmpty
    }

    private func toggleStack() {
        withAnimation(still ? nil : .smooth(duration: 0.32)) { suggestionsExpanded.toggle() }
    }

    @ViewBuilder private func suggestions(_ cards: [StartCard]) -> some View {
        if let front = cards.first {
            let expanded = suggestionsExpanded && cards.count > 1
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(t("For you", "Für dich")).sectionCaption().padding(.leading, 5)
                    Spacer()
                    if expanded {
                        Button(action: toggleStack) {
                            Image(systemName: "chevron.down").font(.subheadline.bold())
                                .frame(width: 44, height: 44).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(t("Collapse suggestions", "Vorschläge einklappen"))
                        .accessibilityIdentifier("bento-collapse")
                    }
                }
                if expanded {
                    VStack(spacing: 10) {
                        ForEach(Array(cards.enumerated()), id: \.offset) { index, card in
                            StartCardView(card: card, featured: index == 0) {
                                guard canChoose, suggestionsExpanded, homeContent.suggestions.contains(card) else { return }
                                suggestionsExpanded = false
                                take(card.step)
                            }
                            .padding(.vertical, 6).cardSurface(21)
                            .disabled(!canChoose)
                            // A refresh may put a different action under a finger already held down.
                            .id(card.step)
                        }
                    }
                    .transition(still ? .identity : .offset(y: -8).combined(with: .opacity))
                } else {
                    foldedCard(front, count: cards.count)
                }
            }
        }
    }

    private func foldedCard(_ front: StartCard, count: Int) -> some View {
        Button {
            let current = homeContent.suggestions
            guard current.first == front, current.count == count else { return }
            if count > 1 { toggleStack(); return }
            guard canChoose else { return }
            choosePreview(front)
        } label: {
            HStack(spacing: 12) {
                Image(systemName: front.icon.rawValue).font(.title3).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(front.title).font(.subheadline.weight(.semibold))
                    if !front.text.isEmpty {
                        Text(front.text).font(.footnote).foregroundStyle(.muted)
                    }
                }
                .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: count > 1 ? "chevron.up" : "arrow.up.right").font(.footnote.bold()).accessibilityHidden(true)
            }
            .padding(.horizontal, 16).padding(.vertical, 12).frame(minHeight: 62)
            .cardSurface(21)
            .background {
                // Exactly one decorative back, regardless of feed size.
                if count > 1 {
                    RoundedRectangle(cornerRadius: 20, style: .continuous)
                        .fill(Color.card)
                        .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(Color.line) }
                        .padding(.horizontal, 12).offset(y: 8)
                        .shadow(color: .black.opacity(0.06), radius: 3, y: 2)
                        .accessibilityHidden(true)
                }
            }
            .padding(.bottom, count > 1 ? 8 : 0)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(count == 1 && !canChoose)
        .accessibilityLabel(t("For you", "Für dich") + ", " + front.title)
        .accessibilityValue(count > 1 ? t("\(count) suggestions", "\(count) Vorschläge") : front.text)
        .accessibilityHint(count > 1 ? t("Expand suggestions", "Vorschläge ausklappen") : front.button)
        .accessibilityIdentifier("bento-stack")
        .id(front.step)
        .id(count > 1)
    }

    private func take(_ step: StartCard.Step) {
        switch step {
        case .draft(let text): chat.draft = text
        case .ask(let text): withAnimation(still ? nil : .smooth(duration: 0.4)) { chat.draft = text; chat.send() }
        case .open(let conversation, let draft): app.open(conversation); if !draft.isEmpty { app.chat?.draft = draft }
        case .inbox: app.open(.inbox)
        case .job(let job): app.open(job)
        case .goals: app.tab = .goals
        }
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
