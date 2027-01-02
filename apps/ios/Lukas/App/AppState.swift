// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import DeviceCheck
import LocalAuthentication
import LukasKit
import Observation
import SwiftUI

/// The connection to one Lukas and what the app remembers about it.
@MainActor @Observable
final class AppState {
    static let shared = AppState()
    private(set) var diagnostics = LocalDiagnostics()
    let reviewCadence = ReviewCadence()
    let homeWeather = HomeWeather()

    /// Home and goals have their own place in the bar. Everything else opens from the tool menu.
    enum Tab: Hashable {
        case chat, goals, inbox, memory, skills, lukas, settings, web
        /// Where the page lies: home, goals, tools.
        var place: Int { switch self { case .chat: 0; case .goals: 1; default: 2 } }
    }

    /// A server that answered and accepted the code. Nothing is stored before the user agrees.
    struct Candidate: Identifiable {
        let address: ServerAddress
        let code: String
        let service: HTTPLukas
        let providers: [AIProvider]
        /// Set when it is an account at the hosted Lukas and not a server of one's own.
        var account: LukasCloud.Account?
        var id: ServerAddress { address }
    }

    /// The hosted Lukas of this build. nil: the app knows only servers of one's own.
    static let hosted: ServerAddress? = {
        var name = Bundle.main.object(forInfoDictionaryKey: "LukasCloud") as? String ?? ""
        #if DEBUG
        // "off" tries the app out without accounts.
        name = UserDefaults.standard.string(forKey: "LukasCloud") ?? name
        if name == "off" { return nil }
        #endif
        #if !DEBUG
        guard let address = try? ServerAddress(name), address.isEncrypted else { return nil }
        return address
        #else
        return try? ServerAddress(name)
        #endif
    }()

    /// Built for the public listing and not for testers (scripts/upload.sh).
    static let isStoreBuild = Bundle.main.object(forInfoDictionaryKey: "LukasStore") as? String == "1"

    private(set) var workbench = Workbench()
    private(set) var workspaces = ComputerWorkspaces()

    /// A workspace can use a separate login without changing chat, memory, or billing identity.
    var primaryWorkspaceTitle: String {
        guard isHosted else { return t("iPhone editor", "iPhone-Editor") }
        let label = account?.email.isEmpty == false ? account?.email : nil
        return label.map { "Cloud · " + $0 } ?? t("Cloud · Current account", "Cloud · Aktuelles Konto")
    }

    var workspaceTitle: String {
        switch workspaces.target {
        case .primary: primaryWorkspaceTitle
        case .local(let id): "iPhone · " + (workspaces.local.first { $0.id == id }?.name ?? "")
        case .linked(let id): "Cloud · " + (workspaces.linked.first { $0.id == id }?.label ?? "")
        }
    }

    var computerCloud: LukasCloud? {
        switch workspaces.target {
        case .primary: cloud
        case .linked: workspaces.connection
        case .local: nil
        }
    }

    var computerAccount: LukasCloud.Account? {
        switch workspaces.target {
        case .primary: account
        case .linked: workspaces.verified
        case .local: nil
        }
    }

    func refreshComputerAccount() async -> Bool {
        if workspaces.target == .primary { return await refreshAccount() }
        guard case .linked(let id) = workspaces.target, let client = computerCloud,
              let verified = try? await client.account(), verified.id == id,
              verified.guest == nil, !verified.isLoose, client === computerCloud,
              !isLocked, !isSignedOut, !Task.isCancelled else { return false }
        workspaces.verified = verified
        return true
    }
    private(set) var service: (any LukasService)?
    private(set) var address: ServerAddress?
    private(set) var inbox: InboxModel?
    private(set) var chat: ChatModel?
    private(set) var conversations: ConversationsModel?
    /// What was written while Lukas works, also while another conversation is on the screen.
    @ObservationIgnored private var waitingRoom = WaitingRoom()
    /// nil at the hosted Lukas, which has jobs instead.
    private(set) var goals: GoalsModel?
    private(set) var providers: [AIProvider] = []
    /// For the start page.
    private(set) var hints: [StartHint] = []
    /// AI providers that joined after the user agreed. No message leaves before a new yes.
    private(set) var newProviders: [AIProvider] = []
    private(set) var isLocked = false
    /// The code no longer works, for example because it was changed on the server.
    private(set) var isSignedOut = false
    /// Who is signed in at the hosted Lukas. nil with a server of one's own.
    private(set) var cloud: LukasCloud?
    private(set) var account: LukasCloud.Account?
    /// Whether Lukas may write news by e-mail, and whether he asks for it now.
    private(set) var letters: LukasCloud.News?
    private(set) var asksForNews = false
    /// What the hosted Lukas does on his own.
    private(set) var jobs: [LukasCloud.Job] = []
    private(set) var hasLoadedJobs = false
    /// Jobs with a result that was not opened yet.
    var news: Int { jobs.count { $0.news > 0 } }
    /// How one can sign in there and which plans exist. The last answer is kept, so that the start page is complete at once.
    private(set) var offer: LukasCloud.Offer?
    @ObservationIgnored private var offerIsNew = false
    let shop = Shop()
    let brain = BrainModel()
    var showsPlans = false
    /// Lukas and a new person are getting to know each other. Until then nobody arrives in the app.
    var isMeeting = false
    @ObservationIgnored private var checkRestoredSetup = false
    /// The last word after an account was deleted.
    var farewell: String?
    var approvalTap: ApprovalTap?
    var routineTap: RoutineTap?
    var readyRoutine: RoutineTap? {
        guard !isLocked, !isSignedOut, !isConnecting, !isMeeting, !isArriving, newProviders.isEmpty,
              let routineTap, routineTap.account == account?.id, chat != nil else { return nil }
        return routineTap
    }

    func updateRoutines() {
        guard let cloud, let account, !account.isLoose else { return }
        SkillReturn.schedule(cloud, account: account.id, force: true)
    }
    var tab: Tab = .chat { didSet { showsTools = false } }
    /// The page of the own server that is open in the app.
    private(set) var webTool = Tool.studio
    /// The side bar with every conversation.
    var showsChats = false
    /// How far a finger has pulled it in, from 0 to 1. Nothing while no finger does.
    var chatsPull: Double?
    var showsTools = false
    var showsSuggestions = false
    /// Somebody talks with Lukas. The window grows from this place.
    var voice: CGPoint?
    /// Address and code from a scanned or opened link, waiting for a look and a tap.
    var pairing: Pairing?
    var isConnecting = false
    /// The way to an account that has begun on the welcome page.
    var signIn: AccountSheet.Start? { didSet { if signIn == nil { welcomeFace = nil } } }
    /// How Lukas looks while somebody signs in: away from a secret, sorry about a mistake.
    var welcomeFace: FaceExpression?
    /// The circle with his face in an empty chat, in the window. There he arrives after the welcome.
    var portraitFrame: CGRect?
    var isArriving = false
    /// The card after the last question without an account was closed. The next question brings the sign-in again.
    var closedGuestEnd = false

    /// Model and thinking depth for the next messages. They stay until the user changes them.
    var choice = ModelChoice() { didSet { chat?.choice = choice; defaults.set(try? JSONEncoder().encode(choice), forKey: "choice") } }
    /// The hosted Lukas chooses by plan.
    var choosesModel: Bool { !isHosted }
    /// The separate hosted speech mode uses ordinary chat messages.
    var speaks: Bool { !isHosted && !isSignedOut }

    var locksWithFaceID = false { didSet { defaults.set(locksWithFaceID, forKey: "lock") } }
    var confirmsWithFaceID = true { didSet { defaults.set(confirmsWithFaceID, forKey: "confirm") } }
    var reminds = false { didSet { defaults.set(reminds, forKey: "remind") } }
    /// The sound goes directly to OpenAI. The app asks once for each server.
    var agreedToVoice = false { didSet { defaults.set(agreedToVoice, forKey: "voiceAgreed") } }
    /// His Lukas rings the phone himself, instead of the app looking from time to time.
    var ringsAtOnce = false { didSet { defaults.set(ringsAtOnce, forKey: "ringsAtOnce") } }

    /// The colour somebody chose for Lukas. His own server passes it on to the dashboard and to other phones.
    private(set) var colour = Accent.limeHex
    /// Set until the server knows the choice. Until then its older answer does not count.
    @ObservationIgnored private var newColour: UInt32?
    @ObservationIgnored private var colourWork: Task<Void, Never>?

    @ObservationIgnored private var guest: Candidate?
    @ObservationIgnored private let defaults = UserDefaults.standard
    /// Face ID itself sends the app into the background for a moment. It must not ask in a circle.
    @ObservationIgnored private var asksToUnlock = true

    private init() {
        defaults.register(defaults: ["confirm": true])
        locksWithFaceID = defaults.bool(forKey: "lock")
        confirmsWithFaceID = defaults.bool(forKey: "confirm")
        reminds = defaults.bool(forKey: "remind")
        ringsAtOnce = defaults.bool(forKey: "ringsAtOnce")
        agreedToVoice = defaults.bool(forKey: "voiceAgreed")
        if let saved = defaults.data(forKey: "choice"), let known = try? JSONDecoder().decode(ModelChoice.self, from: saved) {
            // A choice saved before the disclosure switch must not pin an invisible model.
            choice = defaults.bool(forKey: "advancedModelSelection") ? known : ModelChoice(depth: known.depth)
        }
        if let saved = Accent.hex(defaults.string(forKey: "colour")) { wear(saved) }
        newColour = defaults.bool(forKey: "colourIsNew") ? colour : nil
        FileStore.shared.clear()

        let arguments = ProcessInfo.processInfo.arguments
        if arguments.contains("-LukasStartFresh") {
            defaults.removeObject(forKey: "offer")
            forget()
        } else if arguments.contains("-LukasDemo") {
            startDemo()
        } else if defaults.bool(forKey: "demo") {
            startDemo()
        } else if let text = defaults.string(forKey: "server"), let address = try? ServerAddress(text), let code = Keychain.read() {
            let service = HTTPLukas(address: address, code: code, language: AppLanguage.code)
            start(service, at: address, cloud: defaults.bool(forKey: "hosted") ? LukasCloud(address: address, token: code, language: AppLanguage.code) : nil)
            isLocked = locksWithFaceID
            checkRestoredSetup = cloud != nil
        }
        offer = defaults.data(forKey: "offer").flatMap { try? JSONDecoder().decode(LukasCloud.Offer.self, from: $0) }
    }

    var isDemo: Bool { service?.isDemo == true }
    var isHosted: Bool { cloud != nil }

    /// The chat endpoint is independent of the editor and of model providers.
    var runtimeLabel: String {
        if isDemo { return t("Lukas demo on this iPhone", "Lukas-Demo auf diesem iPhone") }
        guard !isSignedOut, let host = address?.url.host(), !host.isEmpty else {
            return t("No Lukas server connected", "Kein Lukas-Server verbunden")
        }
        if isHosted { return t("Lukas runs in the cloud · \(host)", "Lukas läuft in der Cloud · \(host)") }
        return t("Lukas runs on \(host)", "Lukas läuft auf \(host)")
    }
    /// What signs a page of the own server in.
    var serverCode: String? { isHosted || isDemo ? nil : Keychain.read() }

    // MARK: His colour

    private(set) var iconChangeFailed = false
    @ObservationIgnored private var changingIcon = false

    /// Called by the active scene. Coalesce colour picker drags and never overlap iOS requests.
    func syncIcon() async {
        let system = UIApplication.shared
        guard system.supportsAlternateIcons, !changingIcon else { return }
        changingIcon = true
        defer { changingIcon = false }
        while system.applicationState == .active {
            let target = Accent.Icon.matching(colour).alternateName
            if system.alternateIconName == target { iconChangeFailed = false; return }
            do {
                try await system.setAlternateIconName(target)
                iconChangeFailed = false
            } catch {
                iconChangeFailed = true
                return
            }
            if Accent.Icon.matching(colour).alternateName == target { return }
        }
    }

    private func wear(_ hex: UInt32) {
        colour = hex
        Look.shared.wear(hex)
        defaults.set(Accent.text(hex), forKey: "colour")
    }

    /// Shows at once and is sent when the hand rests.
    func choose(colour hex: UInt32) {
        guard hex != colour else { return }
        wear(hex)
        newColour = hex
        defaults.set(true, forKey: "colourIsNew")
        colourWork?.cancel()
        colourWork = Task {
            try? await Task.sleep(for: .seconds(0.6))
            if !Task.isCancelled { await sendColour() }
        }
    }
    private func sendColour() async {
        // The hosted Lukas does not keep it yet, there it belongs to this phone.
        guard let service, !isHosted, let hex = newColour else { return }
        do { try await service.wear(accent: hex) } catch { return }
        if newColour == hex { newColour = nil; defaults.set(false, forKey: "colourIsNew") }
    }
    /// What the server says, unless this phone still has a newer choice to tell it.
    func hear(_ status: LukasStatus) {
        if newColour != nil { Task { await sendColour() } } else if let hex = Accent.hex(status.accent), hex != colour { wear(hex) }
    }

    // MARK: Connecting

    func check(_ address: ServerAddress, code: String) async throws -> Candidate {
        let service = HTTPLukas(address: address, code: code, language: AppLanguage.code)
        _ = try await service.status()
        return Candidate(address: address, code: code, service: service, providers: try await service.providers())
    }

    /// Signed in, but nothing is stored on this phone yet.
    func check(session token: String) async throws -> Candidate {
        guard let address = Self.hosted else { throw LukasError.notLukas }
        let cloud = LukasCloud(address: address, token: token, language: AppLanguage.code)
        let service = HTTPLukas(address: address, code: token, language: AppLanguage.code)
        async let account = cloud.account()
        async let providers = service.providers()
        return Candidate(address: address, code: token, service: service, providers: try await providers, account: try await account)
    }

    /// A few questions without signing in. The server gives them out once per device.
    func openAsGuest() async throws -> Candidate {
        if let guest { return guest }
        guard let address = Self.hosted, let device = await Self.deviceToken(),
              case .signedIn(let token, _) = try await LukasCloud(address: address, language: AppLanguage.code).signIn(device: device) else { throw LukasError.notLukas }
        let candidate = try await check(session: token)
        guest = candidate
        return candidate
    }
    /// Says that this is a genuine device with this app, and nothing about the person.
    private static func deviceToken() async -> Data? {
        #if DEBUG
        // The simulator has none.
        if let sample = UserDefaults.standard.string(forKey: "LukasDevice") { return Data(sample.utf8) }
        #endif
        return try? await DCDevice.current.generateToken()
    }
    /// Whether the welcome page offers it.
    var takesGuests: Bool {
        guard offer?.signIn.guest ?? 0 > 0 else { return false }
        #if DEBUG
        if UserDefaults.standard.string(forKey: "LukasDevice") != nil { return true }
        #endif
        return DCDevice.current.isSupported
    }

    /// The user looked at the conditions and did not agree. The session ends on the server too.
    func refuse(_ candidate: Candidate) {
        // The questions of this device are not given out again, so they wait for a second thought.
        guard let account = candidate.account, account.guest == nil else { return }
        Task { try? await LukasCloud(address: candidate.address, token: candidate.code, language: AppLanguage.code).signOut() }
    }

    func loadOffer(refresh: Bool = false) async throws {
        guard refresh || !offerIsNew, let address = Self.hosted else { return }
        let now = try await LukasCloud(address: address, language: AppLanguage.code).offer()
        // The build for the App Store talks only to a service that asks each account before anything goes to an AI.
        guard !Self.isStoreBuild || now.storePolicy == 1 && now.signIn.invite != true && (now.signIn.apple || now.signIn.google == nil && now.signIn.x == nil) else { throw LukasError.notLukas }
        offerIsNew = true
        if now != offer { withAnimation(.smooth) { offer = now } }
        defaults.set(try? JSONEncoder().encode(now), forKey: "offer")
    }

    /// The user has seen who receives the messages and agreed.
    func accept(_ candidate: Candidate) -> Bool {
        guard Keychain.clearComputers(), Keychain.save(candidate.code) else { return false }
        defaults.set(candidate.address.url.absoluteString, forKey: "server")
        defaults.set(candidate.account != nil, forKey: "hosted")
        defaults.set(false, forKey: "demo")
        defaults.removeObject(forKey: "agreed")
        agreedToVoice = false
        agree(to: candidate.providers)
        // Another server has other models.
        choice = ModelChoice()
        providers = candidate.providers
        // A guest came to ask something. They introduce themselves when they sign in.
        let isNew = candidate.account?.met == false && candidate.account?.guest == nil && candidate.account?.aiAllowed != false, isOnStage = service == nil, before = cloud
        // Whoever signs in after their first questions goes on in the same conversation.
        let talk = account?.isLoose == true ? chat?.conversationId : nil, draft = chat?.draft ?? ""
        guest = nil
        checkRestoredSetup = false
        if !isNew || candidate.account?.id != account?.id { Keychain.clearSetup() }
        isMeeting = isNew && isOnStage
        start(candidate.service, at: candidate.address, cloud: candidate.account.map { _ in LukasCloud(address: candidate.address, token: candidate.code, language: AppLanguage.code) })
        if let prior = UserDefaults.standard.string(forKey: SkillReturn.key), prior != candidate.account?.id.uuidString {
            SkillReturn.cancel(in: self)
        }
        account = candidate.account
        updateRoutines()
        if let talk { open(talk) }
        if !isOnStage { chat?.draft = draft }
        if isNew && !isOnStage {
            // The sheet of the sign-in goes first.
            let current = cloud
            Task {
                try? await Task.sleep(for: .seconds(0.9))
                if cloud === current, account?.met == false, !isSignedOut { isMeeting = true }
            }
        }
        // The Lukas from before rings no longer, the new one may.
        if !isOnStage { ringsAtOnce = false; Push.end() }
        Push.begin()
        // Whoever came by invitation and signs in now gets a session of the new way in.
        // And whoever moves to a server of their own leaves no open session behind.
        if let before { Task { try? await before.signOut() } }
        return true
    }

    /// Answered or put off. What was said is already on the server.
    func endMeeting() async {
        let current = cloud
        await readAccount()
        guard cloud === current else { return }
        isMeeting = false
    }

    func startDemo() {
        defaults.set(true, forKey: "demo")
        choice = ModelChoice()
        start(DemoLukas(language: AppLanguage.code), at: nil)
    }

    private func start(_ service: any LukasService, at address: ServerAddress?, cloud: LukasCloud? = nil) {
        AnswerReader.shared.stop()
        if self.service != nil { homeWeather.setVisible(false); homeWeather.setEnabled(false) }
        workspaces.setControl(false)
        self.service = service
        diagnostics.enable(false)
        diagnostics = LocalDiagnostics()
        reviewCadence.resetSession()
        workbench = Workbench()
        workspaces = ComputerWorkspaces()
        self.address = address
        self.cloud = cloud
        jobs = []
        hasLoadedJobs = false
        account = nil
        brain.forget()
        if let cloud { shop.listen { [weak self] signed in _ = try await cloud.claim(purchase: signed); await self?.readAccount() } } else { shop.close() }
        inbox = InboxModel(service: service)
        conversations = ConversationsModel(service: service)
        goals = cloud == nil ? GoalsModel(service: service) : nil
        hints = []
        waitingRoom = WaitingRoom()
        chat = newModel(service)
        isSignedOut = false
        pairing = nil
        isConnecting = false
        closedGuestEnd = false
        signIn = nil
        tab = .chat
        showsChats = false
        showsSuggestions = false
        chatsPull = nil
    }

    private func newModel(_ service: any LukasService, _ conversation: Int? = nil) -> ChatModel {
        let model = ChatModel(service: service, conversationId: conversation, language: AppLanguage.code, room: waitingRoom)
        if choosesModel { model.choice = choice }
        if !isHosted && !service.isDemo {
            model.computerGrant = { [weak self, weak service] in
                guard let self, let link = self.workspaces.controlLink else { return nil }
                return { [weak self, weak service] conversation, turn in
                    guard let self, let service, self.service === service, !self.isLocked, !self.isSignedOut,
                          !self.isHosted, self.address?.isEncrypted == true,
                          case .linked(let id) = self.workspaces.target, self.workspaces.controlLink == link,
                          let client = self.workspaces.connection else { throw LukasError.unauthorized }
                    let ticket = try await client.computerTicket(link: link, turn: turn, conversation: conversation, expected: id)
                    guard self.service === service, self.workspaces.connection === client,
                          self.workspaces.controlLink == link, !self.isLocked, !self.isSignedOut else {
                        try? await client.revokeComputer(link: link)
                        throw LukasError.unauthorized
                    }
                    return ticket
                }
            }
        }
        if !service.isDemo {
            model.onFlow = { [weak journal = diagnostics] event in journal?.record(event) }
        }
        model.onSeen = { [weak self] in self?.conversations?.saw($0) }
        // Without questions left the text stays in the field, and the sign-in comes up. It can be closed each time.
        model.mayAsk = { [weak self] in
            guard let self, account?.guest == 0, !isSignedOut else { return true }
            isConnecting = true
            return false
        }
        return model
    }

    /// Everything this app knows about the server leaves the phone. The server keeps its data.
    func forget() {
        homeWeather.setVisible(false)
        homeWeather.setEnabled(false)
        matchedMessage = nil
        AnswerReader.shared.stop()
        SkillReturn.cancel(in: self)
        chat?.close()
        diagnostics.enable(false)
        reviewCadence.resetSession()
        workspaces.setControl(false)
        workbench = Workbench()
        workspaces = ComputerWorkspaces()
        _ = Keychain.clearComputers()
        brain.forget()
        Keychain.delete()
        Keychain.clearSetup()
        checkRestoredSetup = false
        shop.close()
        colourWork?.cancel(); newColour = nil; wear(Accent.limeHex)
        for key in ["server", "demo", "hosted", "agreed", "lock", "remind", "seen", "colour", "colourIsNew"] { defaults.removeObject(forKey: key) }
        FileStore.shared.clear()
        Reminders.cancel()
        ringsAtOnce = false; agreedToVoice = false; Push.end()
        choice = ModelChoice()
        approvalTap = nil
        service = nil; address = nil; inbox = nil; chat = nil; conversations = nil; goals = nil; cloud = nil; account = nil; letters = nil; asksForNews = false; jobs = []; hasLoadedJobs = false
        providers = []; newProviders = []
        locksWithFaceID = false; reminds = false; isLocked = false; isSignedOut = false; isMeeting = false
        confirmsWithFaceID = true
    }

    // MARK: The account at the hosted Lukas

    func signOut() {
        let cloud = cloud
        forget()
        Task { try? await cloud?.signOut() }
    }

    /// Conversations, files, memory and sessions are gone afterwards. True when Apple forgot the sign-in too.
    func deleteAccount(appleCode: String?) async throws -> Bool {
        guard let cloud else { return true }
        let apple = try await cloud.deleteAccount(appleCode: appleCode)
        forget()
        return apple
    }

    func clearComputer() async throws {
        try await cloud?.clearComputer()
        await readAccount()
    }

    func readAccount() async { _ = await refreshAccount() }

    func refreshAccount() async -> Bool {
        guard let cloud else { return false }
        do {
            let active = try await cloud.account()
            guard self.cloud === cloud else { return false }
            account = active
            isSignedOut = false
            resumeSetupIfNeeded()
            if !active.isLoose { SkillReturn.schedule(cloud, account: active.id) }
            return true
        }
        catch LukasError.unauthorized {
            guard self.cloud === cloud else { return false }
            SkillReturn.cancel(in: self)
            AnswerReader.shared.stop()
            isSignedOut = true
        }
        catch {}
        return false
    }

    private func resumeSetupIfNeeded() {
        guard checkRestoredSetup, !isLocked, !isSignedOut, let cloud, let account,
              let met = account.met else { return }
        checkRestoredSetup = false
        guard !met, account.guest == nil, account.aiAllowed != false else {
            Keychain.clearSetup()
            return
        }
        if let saved = Keychain.setup(server: cloud.address.url.absoluteString, account: account.id),
           saved.draft == nil { return }
        isMeeting = true
    }

    // MARK: News by e-mail

    /// `mayAsk`: an answer has just ended well, so the question would not be in the way.
    func readNews(mayAsk: Bool = false) async {
        guard let cloud, account?.news == true, account?.isLoose == false, let now = try? await cloud.news(), cloud === self.cloud else { return }
        letters = now
        if now.state == .on { asksForNews = false } else if mayAsk, now.ask { asksForNews = true }
    }
    func answer(news answer: LukasCloud.News.Answer) async throws {
        guard let cloud else { return }
        letters = try await cloud.answer(news: answer)
        if answer == .no { asksForNews = false }
    }
    /// Closed without an answer: he asks once more in a month, and then never again.
    func closeNewsCard() {
        asksForNews = false
        if letters?.state == .off { Task { try? await answer(news: .later) } }
    }

    // MARK: Who receives the messages

    private func agree(to providers: [AIProvider]) {
        let known = Set(defaults.stringArray(forKey: "agreed") ?? [])
        defaults.set(known.union(providers.filter { !$0.own }.map(\.id)).sorted(), forKey: "agreed")
        newProviders = []
    }
    func agreeToNewProviders() async throws {
        let current = providers
        if let cloud {
            // Same policy as first connection. Private builds may have only local consent.
            guard let account, !Self.isStoreBuild || account.aiAllowed != nil else { throw LukasError.notLukas }
            if account.aiAllowed != nil {
                try await cloud.allowAI(current)
                guard self.cloud === cloud, current == providers else { throw LukasError.notLukas }
                await readAccount()
                guard self.cloud === cloud, current == providers else { throw LukasError.notLukas }
            }
        }
        agree(to: current)
    }

    /// Runs on every return to the app and before a new conversation.
    func refresh() async {
        guard let service else { return }
        // The hosted Lukas has no inbox.
        let inbox = isHosted ? nil : inbox
        async let waiting: Void? = inbox?.load()
        async let who: Void = readAccount()
        if !service.isDemo { await readProviders(service) }
        async let work: Void? = try? loadJobs()
        async let talks: Void? = conversations?.load()
        async let targets: Void? = goals?.load()
        if !isHosted, let status = try? await service.status() { hear(status) }
        _ = await (waiting, who, work, talks, targets)
        Reminders.showBadge(service.isDemo ? 0 : isHosted ? news : inbox?.count ?? 0)
    }

    func loadJobs() async throws {
        guard let cloud else { return }
        let current = try await cloud.jobs()
        guard self.cloud === cloud else { return }
        withAnimation(.smooth) { jobs = current; hasLoadedJobs = true }
    }
    func delete(_ job: LukasCloud.Job) async throws {
        try await cloud?.delete(job: job.id)
        withAnimation(.snappy) { jobs.removeAll { $0.id == job.id } }
    }
    func resume(_ job: LukasCloud.Job) async throws {
        try await cloud?.resume(job: job.id)
        try await loadJobs()
    }
    /// The result lies in a conversation of its own. Opening it is seeing it.
    func open(_ job: LukasCloud.Job) {
        guard let conversation = job.conversationId else { return }
        if let place = jobs.firstIndex(where: { $0.id == job.id }) { jobs[place].news = 0 }
        Reminders.showBadge(news)
        open(conversation)
    }

    private func readProviders(_ service: any LukasService) async {
        do {
            let current = try await service.providers()
            providers = current
            isSignedOut = false
            let agreed = Set(defaults.stringArray(forKey: "agreed") ?? [])
            newProviders = current.filter { !$0.own && !agreed.contains($0.id) }
        } catch LukasError.unauthorized {
            AnswerReader.shared.stop()
            isSignedOut = true
        } catch {}
    }

    // MARK: Conversations

    func newChat() { open(nil) }

    var matchedMessage: Int?
    func open(_ conversation: Int?) { open(conversation, matching: nil) }
    func open(_ conversation: Int?, matching message: Int?) {
        matchedMessage = message
        AnswerReader.shared.stop()
        guard let service else { return }
        chat?.close()
        chat = newModel(service, conversation)
        tab = .chat
    }

    /// The house in the bar: first back to the open conversation, then to the home screen. A started text comes along.
    func goHome() {
        guard tab == .chat else { tab = .chat; return }
        showsTools = false
        guard let chat, chat.conversationId != nil || chat.isBusy else { return }
        let draft = chat.draft
        newChat()
        self.chat?.draft = draft
    }

    /// A page of the server wants to talk about something.
    func take(_ wish: PageWish) {
        open(wish.conversation)
        chat?.draft = wish.text
        if wish.sends { chat?.send() }
    }

    func open(_ tool: Tool) {
        if tool == .skills && isHosted && account?.isLoose != false { return }
        if let page = tool.page(hosted: isHosted) { tab = page } else { webTool = tool; tab = .web }
    }
    /// Whether this tool is the open page.
    func isOpen(_ tool: Tool) -> Bool { tool.page(hosted: isHosted).map { $0 == tab } ?? (tab == .web && webTool == tool) }
    /// What waits behind the tool menu.
    var waiting: Int { isHosted ? 0 : inbox?.count ?? 0 }

    /// The question opens a conversation. The notice stays open.
    func ask(about notice: Notice, _ question: String) {
        open(nil)
        chat?.about = notice
        chat?.draft = question
        chat?.send()
    }

    /// Asked whenever the start page opens. The hosted Lukas has nothing of this kind; the app knows enough there.
    func readHints() async {
        guard let service, !service.isDemo, !isHosted else { return }
        for round in 0..<2 {
            guard let found = try? await service.startHints(), !Task.isCancelled, service === self.service else { return }
            withAnimation(.smooth) { hints = found.suggestions }
            guard found.pending, round == 0 else { return }
            try? await Task.sleep(for: .seconds(3))
        }
    }

    /// The file waits in a new conversation. The person sends it.
    func give(_ file: FileToSend, saying text: String) {
        open(nil)
        chat?.draft = text
        Task { [chat] in await chat?.attach([file]) }
    }

    func ask(about goal: Goal) {
        open(nil)
        chat?.draft = t("Explain your goal “\(goal.title)” (no. \(goal.id)) to me in simple words: where does it come from, what do I get out of it, what have you done so far, and do I still need it?",
                        "Erkläre mir dein Ziel „\(goal.title)“ (Nr. \(goal.id)) in einfachen Worten: Woher kommt es, was habe ich davon, was hast du schon gemacht und brauche ich es noch?")
        chat?.send()
    }

    func open(_ url: URL) {
        switch url.host()?.lowercased() {
        // A link can come from anyone. It only fills in the fields, the user connects.
        case "connect": if let found = Pairing(url.absoluteString) { pairing = found; isConnecting = true }
        case "chat" where url.scheme?.lowercased() == "lukas": tab = .chat
        case "inbox": tab = isHosted ? .goals : .inbox
        default: break
        }
    }

    // MARK: Face ID

    func lockIfNeeded() {
        guard locksWithFaceID, service != nil else { return }
        AnswerReader.shared.stop()
        showsSuggestions = false
        isLocked = true
        asksToUnlock = true
    }

    /// Asks on its own once after each return. After a "cancel" only the button asks again.
    func unlockOnReturn() async { if asksToUnlock { await unlock() } }

    func unlock() async {
        guard isLocked else { return }
        asksToUnlock = false
        if await Self.isOwner(t("Open L.U.K.A.S.", "L.U.K.A.S. öffnen")) { isLocked = false; resumeSetupIfNeeded() }
    }

    /// Money, contracts, access data and deleting ask for the owner of the phone once more. A tap is enough for the rest.
    func mayDecide(_ approval: Approval) async -> Bool {
        guard confirmsWithFaceID, approval.isSensitive, !isDemo else { return true }
        return await Self.isOwner(ToolLabels.label(approval.tool, .request, language: AppLanguage.code))
    }

    static func isOwner(_ reason: String) async -> Bool {
        let context = LAContext()
        var problem: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &problem) else {
            // Without a passcode the phone itself is open. Refusing here would lock the user out for good.
            return problem?.code == LAError.passcodeNotSet.rawValue
        }
        return (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason)) == true
    }
}

/// Drafts live as long as this chat session. Switching targets never moves a file.
@MainActor @Observable
final class ComputerWorkspaces {
    enum Target: Hashable { case primary, local(UUID), linked(UUID) }
    private(set) var target: Target = .primary
    private(set) var connection: LukasCloud?
    private(set) var controlLink: UUID?

    func setControl(_ enabled: Bool) {
        if enabled {
            guard case .linked(let id) = target, connection != nil, verified?.id == id,
                  controlLink == nil else { return }
            controlLink = UUID()
        } else if let link = controlLink {
            controlLink = nil
            if let client = connection { Task { try? await client.revokeComputer(link: link) } }
        }
    }
    var verified: LukasCloud.Account?
    struct Local: Identifiable {
        let id = UUID()
        let name: String
    }
    private(set) var local: [Local] = []
    private(set) var linked: [Keychain.ComputerSession] = []
    private var drafts: [Target: Workbench] = [:]

    func book(_ primary: Workbench) -> Workbench { drafts[target] ?? primary }

    func reload() {
        guard let host = AppState.hosted?.url.absoluteString else { linked = []; return }
        linked = (Keychain.computers() ?? []).filter { $0.host == host }
    }

    func addLocal(_ name: String) {
        let item = Local(name: name)
        local.append(item)
        select(.local(item.id))
    }

    func select(_ next: Target) {
        var client: LukasCloud?
        if case .linked(let id) = next {
            guard let host = AppState.hosted, let item = linked.first(where: { $0.id == id }),
                  item.host == host.url.absoluteString else { return }
            client = LukasCloud(address: host, token: item.token, language: AppLanguage.code)
        }
        setControl(false)
        if next != .primary, drafts[next] == nil { drafts[next] = Workbench() }
        verified = nil
        connection = client
        target = next
    }

    func connect(_ candidate: AppState.Candidate) -> Bool {
        guard let user = candidate.account, user.guest == nil, !user.isLoose,
              let host = AppState.hosted, candidate.address == host, host.isEncrypted,
              var sessions = Keychain.computers() else { return false }
        let name = user.email.isEmpty ? (user.name.isEmpty ? String(user.id.uuidString.prefix(8)) : user.name) : user.email
        let old = sessions.first { $0.id == user.id && $0.host == host.url.absoluteString }
        sessions.removeAll { $0.id == user.id && $0.host == host.url.absoluteString }
        sessions.append(.init(id: user.id, host: host.url.absoluteString, label: name, token: candidate.code))
        guard Keychain.saveComputers(sessions) else { return false }
        linked = sessions.filter { $0.host == host.url.absoluteString }
        select(.linked(user.id))
        if let old, old.token != candidate.code { revoke(old, host) }
        return true
    }

    func unlink(_ item: Keychain.ComputerSession) -> Bool {
        guard let host = AppState.hosted, host.url.absoluteString == item.host,
              var sessions = Keychain.computers() else { return false }
        sessions.removeAll { $0.id == item.id && $0.host == item.host }
        guard Keychain.saveComputers(sessions) else { return false }
        if target == .linked(item.id) { select(.primary) }
        linked = sessions.filter { $0.host == host.url.absoluteString }
        revoke(item, host)
        return true
    }

    private func revoke(_ item: Keychain.ComputerSession, _ host: ServerAddress) {
        let client = LukasCloud(address: host, token: item.token, language: AppLanguage.code)
        Task { try? await client.signOut() }
    }
}
