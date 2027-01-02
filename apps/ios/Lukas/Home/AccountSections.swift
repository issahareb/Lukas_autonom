// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import LukasKit
import StoreKit
import SwiftUI
import UniformTypeIdentifiers

/// The account at the hosted Lukas: who, which plan, and everything one can take along or delete.
struct AccountSections: View {
    @Environment(AppState.self) private var app
    @Environment(\.authorizationController) private var apple
    @State private var manages = false
    @State private var export: ExportFile?
    @State private var problem: String?
    @State private var asksToDelete = false
    @State private var asksToClear = false
    @State private var isBusy = false

    var body: some View {
        if app.account?.isLoose == true {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    Text(t("Keep your Lukas", "Behalte deinen Lukas")).font(.headline)
                    Text(t("This cloud account is currently accessible only from this iPhone. Add a sign-in, and you find him again on every device.", "Bisher erreichst du dieses Cloud-Konto nur von diesem iPhone. Füge eine Anmeldung hinzu, dann findest du ihn auf jedem Gerät wieder.")).font(.subheadline).foregroundStyle(.muted)
                    SignInChoices()
                }
                .buttonStyle(.borderless).padding(.vertical, 6)
            }
        }
        Section(t("Account", "Konto")) {
            if let account = app.account {
                VStack(alignment: .leading, spacing: 3) {
                    if !account.name.isEmpty { Text(account.name).font(.headline) }
                    if !account.email.isEmpty { Text(account.email).font(account.name.isEmpty ? .headline : .subheadline).foregroundStyle(account.name.isEmpty ? Color.ink : .muted).lineLimit(1).truncationMode(.middle) }
                    if account.name.isEmpty && account.email.isEmpty { Text(account.guest != nil ? t("Guest", "Als Gast hier") : account.isLoose ? t("Here by invitation", "Auf Einladung hier") : account.signIn.first == "x" ? t("Signed in with X", "Mit X angemeldet") : t("Signed in with Apple", "Mit Apple angemeldet")).font(.headline) }
                }
                if let cloud = app.cloud, !account.isLoose {
                    NavigationLink { LearnedSkills(cloud: cloud) } label: { Label("Skills", systemImage: "graduationcap") }
                }
                if account.personalHistory == true, let cloud = app.cloud {
                    NavigationLink {
                        List {
                            HistoryLink(cloud: cloud, section: "chats", title: t("Chats", "Chatverläufe"))
                            HistoryLink(cloud: cloud, section: "files", title: t("Files", "Dateien"))
                            HistoryLink(cloud: cloud, section: "learning", title: t("Learning history", "Lernfortschritte"))
                        }.navigationTitle(t("Personal archive", "Persönliches Archiv"))
                    } label: { Label(t("Personal archive", "Persönliches Archiv"), systemImage: "archivebox") }
                }
                if let state = account.personalKnowledge {
                    VStack(alignment: .leading, spacing: 5) {
                        Label(t("Personal server", "Persönlicher Server"), systemImage: "externaldrive.connected.to.line.below")
                        Text(state == "connected"
                             ? t("Connected. Lukas can use your approved knowledge in this account’s chats.",
                                 "Verbunden. Lukas kann dein freigegebenes Wissen in den Chats dieses Kontos nutzen.")
                             : t("No server knowledge is available right now. Your original data stays on your server.",
                                 "Gerade ist kein Wissen vom Server verfügbar. Deine Originale bleiben dort erhalten."))
                            .font(.footnote).foregroundStyle(.muted)
                    }.accessibilityIdentifier("personal-knowledge")
                }
                LabeledContent(t("Plan", "Plan")) {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(account.title).fontWeight(.semibold).foregroundStyle(.ink)
                        if let until = account.until, account.temporaryPlan == true {
                            let end = until.formatted(.dateTime.day().month().year().hour().minute().locale(AppLanguage.locale))
                            Text(t("Trial until \(end)", "Testzugang bis \(end)")).font(.footnote)
                        } else if let until = account.until {
                            let day = until.formatted(.dateTime.day().month(.wide).year().locale(AppLanguage.locale))
                            Text(account.renews != true ? t("ends on \(day)", "endet am \(day)") : t("renews on \(day)", "verlängert sich am \(day)")).font(.footnote)
                        }
                    }
                }
                Button(account.isFree ? t("See Pro and Max", "Pro und Max ansehen") : t("See all plans", "Alle Pläne ansehen")) { app.diagnostics.record(.plansAccount); app.showsPlans = true }.accessibilityIdentifier("plans")
                if account.renews != nil { Button(t("Manage subscription", "Abo verwalten")) { manages = true }.manageSubscriptionsSheet(isPresented: $manages) }
                if account.met == false, account.aiAllowed != false { Button(t("Get to know each other", "Lernt euch kennen")) { app.isMeeting = true }.accessibilityIdentifier("meet") }
                if account.phoneRequests == true {
                    NavigationLink { LukasNumberView() } label: {
                        Label(t("Phone number for Lukas", "Telefonnummer für Lukas"), systemImage: "phone.badge.plus")
                    }.accessibilityIdentifier("phone-request")
                }
                if account.owner == true, account.phoneRequests == true {
                    NavigationLink(t("Review number requests", "Rufnummernanträge bearbeiten")) { LukasNumberQueue() }
                        .accessibilityIdentifier("phone-review")
                }
                if account.canGrantPlans == true {
                    NavigationLink(t("Temporary access", "Testzugänge")) { TemporaryPlansView() }
                        .accessibilityIdentifier("temporary-plans")
                }
                if account.owner == true { NavigationLink(t("Invite friends", "Freunde einladen")) { InvitesView() }.accessibilityIdentifier("invite-friends") }
                if account.owner == true, account.news == true { NavigationLink(t("E-mails to everybody", "E-Mails an alle")) { NewsMailsView() }.accessibilityIdentifier("news-mails") }
                storage(account.storage)
                if let cloud = app.cloud, let maximum = account.storage.maxFile {
                    NavigationLink { PersonalFiles(cloud: cloud, maximum: maximum).id(account.id) } label: {
                        Label(t("Manage files", "Dateien verwalten"), systemImage: "folder")
                    }
                }
            } else { ProgressView() }
        }

        Section(t("Your data", "Deine Daten")) {
            MemoryImportLink()
            if let problem { ProblemNote(text: problem).listRowInsets(EdgeInsets()) }
            // A sheet on a whole section would belong to each of its rows.
            if let granted = app.account?.aiAllowed {
                if granted {
                    Button(t("Withdraw AI permission", "KI-Freigabe widerrufen"), role: .destructive) {
                        work { try await app.cloud?.withdrawAI(); await app.readAccount() }
                    }.accessibilityIdentifier("withdraw-ai")
                } else {
                    NavigationLink(t("Review AI permission", "KI-Freigabe prüfen")) {
                        ScrollView {
                            Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: true)
                            if let problem { ProblemNote(text: problem) }
                            if app.account?.aiAllowed == true { Text(t("Permission saved", "Freigabe gespeichert")) }
                            else { Button(t("Agree", "Zustimmen")) { work { try await app.agreeToNewProviders() } }.disabled(isBusy || app.providers.isEmpty).buttonStyle(.actionWide) }
                        }.padding()
                    }.accessibilityIdentifier("review-ai")
                }
                Text(t("Without permission, AI replies and scheduled runs pause. Your data stays available. A JSON export lists files without their contents or computer disk.",
                       "Ohne Freigabe pausieren KI-Antworten und geplante Ausführungen. Deine Daten bleiben verfügbar. Der JSON-Export listet Dateien ohne Inhalt und enthält kein Computerlaufwerk.")).font(.footnote)
            }
            Button(t("Export account data", "Kontodaten exportieren")) { load() }
                .fileExporter(isPresented: Binding(get: { export != nil }, set: { if !$0 { export = nil } }), document: export, contentType: .json, defaultFilename: "lukas-export") { _ in export = nil }
            if let computer = app.account?.computer {
                Button(t("Empty Lukas’ computer", "Lukas’ Computer leeren"), role: .destructive) { asksToClear = true }.accessibilityIdentifier("clear-computer")
                    .confirmationDialog(t("Empty his computer?", "Seinen Computer leeren?"), isPresented: $asksToClear, titleVisibility: .visible) {
                        Button(t("Delete everything on it", "Alles darauf löschen"), role: .destructive) { work { try await app.clearComputer() } }
                    } message: {
                        Text(t("He has been working on it since \(day(computer.since)). Files he gave you in a chat stay.", "Seit dem \(day(computer.since)) arbeitet er darauf. Dateien, die er dir im Chat gegeben hat, bleiben."))
                    }
            }
            Button(t("Delete account", "Konto löschen"), role: .destructive) { asksToDelete = true }.accessibilityIdentifier("delete-account")
                .confirmationDialog(t("Delete your account?", "Konto löschen?"), isPresented: $asksToDelete, titleVisibility: .visible) {
                    Button(t("Delete for good", "Endgültig löschen"), role: .destructive) { delete() }.accessibilityIdentifier("delete-for-good")
                } message: {
                    Text(t("Deletion is permanent. Cloud computer cleanup follows separately. Usage and purchase records remain without the account link.", "Das Löschen ist endgültig. Das Cloud-Laufwerk wird separat gelöscht. Verbrauchs- und Kaufdaten bleiben ohne Kontoverknüpfung erhalten.")
                         + (app.account?.isFree == false ? t(" Your subscription does not end with it. Please cancel it first under “Manage subscription”.", " Dein Abo endet damit nicht. Kündige es bitte vorher unter „Abo verwalten“.") : ""))
                }
        }
        .disabled(isBusy)
    }

    private func storage(_ storage: LukasCloud.Account.Storage) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(t("Files", "Dateien"))
                Spacer()
                Text(t("\(size(storage.used)) of \(size(storage.total))", "\(size(storage.used)) von \(size(storage.total))")).foregroundStyle(.muted).monospacedDigit()
            }
            if let used = storage.chatUsed, let limit = storage.chatLimit {
                Text(t("Chat attachments included · ", "Davon Chat-Anhänge · ") + size(used) + " / " + size(limit))
                    .font(.caption).foregroundStyle(.secondary)
            }
            ProgressView(value: min(1, Double(storage.used) / Double(max(1, storage.total)))).accessibilityHidden(true)
        }
        .padding(.vertical, 4)
    }
    private func day(_ date: Date) -> String { date.formatted(.dateTime.day().month(.wide).locale(AppLanguage.locale)) }
    private func size(_ bytes: Int) -> String { Int64(bytes).formatted(.byteCount(style: .memory).locale(AppLanguage.locale)) }

    private func load() {
        guard let cloud = app.cloud else { return }
        work { export = ExportFile(data: try await cloud.export()) }
    }

    private func delete() {
        work {
            var code: String?
            // Only a fresh answer from Apple lets the server end "Sign in with Apple" there as well.
            if app.account?.signIn.contains("apple") == true {
                do { code = try await AppleID.ask(apple).authorizationCode.map { String(decoding: $0, as: UTF8.self) } }
                catch where SignInChoices.isCancelled(error) { return }
                catch {}
            }
            let wasApple = app.account?.signIn.contains("apple") == true
            let forgotten = try await app.deleteAccount(appleCode: code)
            app.farewell = t("Your account has been deleted.", "Dein Konto wurde gelöscht.")
                + (wasApple && !forgotten ? t(" Apple still lists the sign-in. In iPhone Settings, tap your name, then Sign in with Apple to remove it.", " Apple führt die Anmeldung noch. Tippe in den iPhone-Einstellungen auf deinen Namen und dann auf „Mit Apple anmelden“, um sie zu entfernen.") : "")
        }
    }

    private func work(_ job: @escaping @MainActor () async throws -> Void) {
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            do { try await job() } catch { problem = SignInChoices.explain(error) }
        }
    }
}

struct ExportFile: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

struct LearnedSkills: View {
    @Environment(AppState.self) private var app
    @State private var approveAutomatic: LukasCloud.Skill?
    @State private var showApproval = false
    @AppStorage("automaticSkillDrafts") private var automatic = true
    let cloud: LukasCloud
    @State private var mine: [LukasCloud.Skill] = []
    @State private var catalog: [LukasCloud.SharedSkill] = []
    @State private var query = ""
    @State private var unblock = false
    @State private var pasted = ""
    @State private var candidate: LukasCloud.SharedSkill?
    @State private var decision: Review?
    @State private var busy = false
    @State private var problem: String?
    @State private var marketplaceAccount: UUID?
    private var proven: LukasCloud.Skill? {
        mine.filter { ($0.confirmed ?? 0) > 0 }.max { ($0.confirmed ?? 0) < ($1.confirmed ?? 0) }
    }
    private func start(_ item: LukasCloud.Skill) {
        guard app.cloud === cloud, let current = app.chat, WorkflowEntry.canStart(current) else { return }
        app.newChat()
        app.chat?.draft = "/skill " + item.title + "\n"
        app.diagnostics.record(.templateStarted)
    }
    private struct Review: Identifiable {
        let item: LukasCloud.Skill
        let scope: String
        var id: String { item.id + scope }
    }

    var body: some View {
        List {
            Section {
                Toggle(t("Suggest skills", "Skills vorschlagen"), isOn: $automatic)
            } footer: {
                Text(t("Drafts use your allowance and may send chat history to the model. Only save after review.",
                       "Entwürfe nutzen dein Kontingent und können den Chatverlauf an das Modell senden. Speichere erst nach Prüfung."))
            }
            Section {
                if let account = app.account {
                    ReturnChoice(cloud: cloud, account: account.id).id(account.id)
                    NavigationLink(t("Refer a friend", "Freunde werben")) { ReferralPage(cloud: cloud) }
                    if account.owner == true {
                        NavigationLink(t("Moderation and results", "Moderation und Kennzahlen")) { CommunityDesk(cloud: cloud) }
                    }
                }
            }
            if let proven {
                Section(t("Worked well for you", "Hat sich für dich bewährt")) {
                    Button { start(proven) } label: {
                        Label(proven.title, systemImage: "arrow.clockwise.circle")
                    }.disabled(app.chat.map { !WorkflowEntry.canStart($0) } ?? true)
                    Text(t("Starts a draft. You decide what to send.", "Öffnet einen Entwurf. Du entscheidest, was du sendest.")).font(.footnote)
                }
            }
            Section(t("My skills", "Meine Skills")) {
                if mine.isEmpty { Text(t("Approve a workflow after a good result in chat.", "Bestätige nach einem guten Ergebnis im Chat einen Ablauf.")).foregroundStyle(.muted) }
                ForEach(mine) { item in
                    DisclosureGroup {
                        if let count = item.confirmed, count > 0 {
                            Label(t("Positive replies with this skill · \(count)", "Positiv bewertete Antworten mit diesem Skill · \(count)"), systemImage: "hand.thumbsup")
                                .font(.footnote).foregroundStyle(.glowText)
                        }
                        Button(t("Prepare new task", "Neuen Auftrag vorbereiten")) {
                            start(item)
                        }.disabled(app.chat.map { !WorkflowEntry.canStart($0) } ?? true)
                        if !item.imported, let revision = item.revision {
                            NavigationLink {
                                RevisionPage(cloud: cloud, item: item, changed: { try await refresh() })
                            } label: {
                                Label(t("Versions and learning", "Versionen und Lernen") + " · V\(revision)", systemImage: "clock.arrow.circlepath")
                            }
                        }
                        steps(item.steps)
                        Text(item.keywords.joined(separator: " · ")).font(.caption).foregroundStyle(.muted)
                        if !item.trace.isEmpty { SkillLines(lines: item.trace, trace: true) }
                        if item.imported {
                            Button(item.automatic == true ? t("Use only on request", "Nur auf Anfrage nutzen") : t("Allow automatic use", "Automatische Nutzung erlauben")) {
                                if item.automatic == true {
                                    work { try await cloud.setAutomatic(item, allowed: false); try await refresh() }
                                } else {
                                    approveAutomatic = item
                                    showApproval = true
                                }
                            }
                            Text(t("Explicit request", "Gezielter Aufruf") + "\n/skill " + item.title)
                                .font(.footnote).textSelection(.enabled)
                        }
                        if !item.note.isEmpty { Text(t("Private note", "Private Notiz") + " · " + item.note).font(.footnote) }
                        if let token = item.token {
                            if item.scope == "public" && item.approved == false {
                                Text(t("Awaiting moderation", "Wartet auf Freigabe")).font(.footnote)
                            } else {
                            ShareLink(item: cloud.address.url.appendingPathComponent("skills").appendingPathComponent(token)) {
                                Label(t("Send link", "Link teilen"), systemImage: "square.and.arrow.up")
                            }
                            }
                            Button(t("Revoke access", "Zugriff widerrufen")) { decision = Review(item: item, scope: "private") }
                        }
                        if item.scope != "link" {
                            Button(t("Share by link", "Per Link freigeben")) { decision = Review(item: item, scope: "link") }
                        }
                        if item.scope != "public" {
                            Button(t("Submit to the free gallery", "In die kostenlose Galerie einreichen")) { decision = Review(item: item, scope: "public") }
                        }
                        Button(t("Delete", "Löschen"), role: .destructive) { decision = Review(item: item, scope: "delete") }
                    } label: {
                        LabeledContent(item.title, value: item.scope == "public" ? (item.approved == false ? t("Pending", "In Prüfung") : t("Public", "Öffentlich")) : item.scope == "link" ? t("Link", "Link") : t("Private", "Privat"))
                    }
                }
            }
            Section(t("Open a template", "Vorlage öffnen")) {
                TextField(t("Link or code", "Link oder Code"), text: $pasted)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .onChange(of: pasted) { _, _ in candidate = nil }
                Button(t("Preview", "Ansehen")) {
                    let raw = pasted.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard let id = WorkflowEntry.parse(raw, server: cloud.address.url) else {
                        problem = t("Invalid code", "Ungültiger Code"); return
                    }
                    work { candidate = try await cloud.sharedSkill(id); app.diagnostics.record(.templateOpened) }
                }
                if let candidate { copyView(candidate) }
            }
            if let user = app.account?.id, user == marketplaceAccount {
                Section {
                    NavigationLink {
                        MarketDestination(cloud: cloud, app: app, user: user)
                    } label: { Label(t("Skill marketplace", "Skill-Marktplatz"),systemImage: "storefront") }
                    Text(t("Offer a skill for free or as a one-time purchase. Include preview photos.",
                           "Biete einen Skill kostenlos oder als Einmalkauf an. Ergänze Fotos zur Vorschau.")).font(.footnote)
                }
            }
            Section(t("Free community templates", "Kostenlose Community-Vorlagen")) {
                TextField(t("Search templates", "Vorlagen durchsuchen"), text: $query)
                    .onSubmit { work { catalog = try await cloud.catalog(search: query) } }
                Button(t("Search", "Suchen")) { work { catalog = try await cloud.catalog(search: query) } }
                if catalog.isEmpty { Text(t("No public templates yet.", "Noch keine öffentlichen Vorlagen.")).foregroundStyle(.muted) }
                ForEach(catalog) { card in DisclosureGroup(card.title) { copyView(card).onAppear { app.diagnostics.record(.templateOpened) } } }
            }
            Section {
                Button(t("Clear creator blocks", "Blockierte Anbieter freigeben")) { unblock = true }
                    .confirmationDialog(t("Unblock all creators?", "Alle Anbieter wieder zulassen?"), isPresented: $unblock) {
                        Button(t("Unblock all", "Alle freigeben")) { work { try await cloud.clearBlocks(); try await refresh() } }
                    }
            }
            if let problem { Section { Text(problem).foregroundStyle(.red) } }
        }
        .navigationTitle("Skills").disabled(busy)
        .task(id: app.account?.id) {
            marketplaceAccount = nil
            guard let user = app.account?.id, !app.isLocked, app.cloud === cloud,
                  (try? await cloud.workspace.start()) != nil,
                  !Task.isCancelled, user == app.account?.id, app.cloud === cloud else { return }
            marketplaceAccount = user
        }
        .overlay { if busy { ProgressView() } }
        .task { do { try await refresh() } catch { problem = SignInChoices.explain(error) } }
        .confirmationDialog(t("Allow this template for matching requests?", "Vorlage bei passenden Aufgaben verwenden?"),
                            isPresented: $showApproval, presenting: approveAutomatic) { item in
            Button(t("Allow for this copy", "Für diese Kopie erlauben")) {
                work { try await cloud.setAutomatic(item, allowed: true); try await refresh() }
            }
        } message: { item in
            Text(t("Review all steps of “\(item.title)”. The model may receive them. Existing approvals still apply.",
                   "Prüfe alle Schritte von „\(item.title)“. Sie können an das Modell gehen. Freigaben bleiben erforderlich."))
        }
        .sheet(item: $decision) { action in
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        let sharing = action.scope == "link" || action.scope == "public"
                        Text(sharing ? action.item.sharedTitle : action.item.title).font(.title2.bold())
                        steps(sharing ? action.item.sharedSteps : action.item.steps)
                        if sharing {
                            Text(t("Check for personal or sensitive details before sharing.",
                                   "Prüfe vor der Freigabe, ob die Vorlage persönliche oder vertrauliche Angaben enthält.")).font(.footnote.bold())
                        }
                        Text(explanation(action.scope)).font(.callout)
                        Text(t("Existing links will stop working. Copies already saved by others will stay with them.",
                               "Bisherige Links werden ungültig. Bereits übernommene Kopien bleiben bei den Empfängern.")).font(.footnote).foregroundStyle(.muted)
                        Button(label(action.scope)) {
                            decision = nil
                            work {
                                if action.scope == "delete" { try await cloud.deleteSkill(action.item) }
                                else { try await cloud.skillVisibility(action.item, scope: action.scope) }
                                try await refresh()
                            }
                        }.buttonStyle(.actionWide).overlay { ApprovalEdge(pending: action.scope == "public" || action.scope == "link") }
                        Button(t("Cancel", "Abbrechen")) { decision = nil }.buttonStyle(.quietWide)
                    }.padding()
                }.navigationTitle(t("Review", "Prüfen")).navigationBarTitleDisplayMode(.inline)
            }
        }
    }

    private func explanation(_ scope: String) -> String {
        switch scope {
        case "public": t("Once approved, anyone can view and copy these steps. Your note and chat stay private.", "Nach Freigabe darf jeder die Vorlage ansehen und kopieren. Notiz und Chat bleiben privat.")
        case "link": t("Anyone with the link can view, forward and copy these steps. Your note and chat stay private.", "Jeder mit dem Link darf diese Schritte ansehen, weitergeben und kopieren. Notiz und Chat bleiben privat.")
        case "private": t("Remove public and link access.", "Aus der Galerie entfernen und Link deaktivieren.")
        default: t("Permanently remove this skill and its private note.", "Skill und private Notiz dauerhaft löschen.")
        }
    }
    private func label(_ scope: String) -> String {
        switch scope {
        case "public": t("Submit for review", "Zur Prüfung einreichen")
        case "link": t("Create link", "Link erstellen")
        case "private": t("Revoke access", "Zugriff widerrufen")
        default: t("Delete skill", "Skill löschen")
        }
    }
    private func steps(_ lines: [String]) -> some View {
        SkillLines(lines: lines)
    }
    @ViewBuilder private func copyView(_ card: LukasCloud.SharedSkill) -> some View {
        Text(card.title).font(.headline)
        steps(card.steps)
        if let id = UUID(uuidString: card.token), !mine.contains(where: { $0.token == card.token }) {
            Menu(t("Report or block", "Melden oder blockieren")) {
                Button("Spam") { feedback(id, "spam") }
                Button(t("Personal data", "Persönliche Daten")) { feedback(id, "privacy") }
                Button(t("Unsafe content", "Riskanter Inhalt")) { feedback(id, "unsafe") }
                Button(t("Block creator", "Anbieter blockieren"), role: .destructive) { feedback(id, "block") }
            }
        }
        if mine.contains(where: { $0.title == card.title }) {
            Text(t("You already have this type of skill.", "Du hast bereits einen Skill dieser Art.")).font(.caption)
        } else {
            Button(t("Save a private copy", "Private Kopie übernehmen")) {
                work { try await cloud.importSkill(card); app.diagnostics.record(.templateCopied); candidate = nil; pasted = ""; try await refresh() }
            }.buttonStyle(.actionWide).overlay { ApprovalEdge(pending: !busy) }
        }
    }
    private func feedback(_ id: UUID, _ action: String) {
        work {
            try await cloud.report(id, reason: action)
            candidate = nil
            try await refresh()
        }
    }
    private func refresh() async throws {
        mine = try await cloud.skills()
        if let id = app.account?.id, app.cloud === cloud { SkillReturn.schedule(cloud, account: id, force: true) }
        catalog = try await cloud.catalog(search: query)
    }
    private func work(_ task: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        problem = nil
        Task { @MainActor in
            defer { busy = false }
            do { try await task() } catch { problem = SignInChoices.explain(error) }
        }
    }
}

private struct LukasNumberView: View {
    @Environment(AppState.self) private var app
    @State private var country = Locale.current.region?.identifier ?? "DE"
    @State private var area = ""
    @State private var request: LukasCloud.NumberRequest?
    @State private var loaded = false
    @State private var busy = false
    @State private var confirm = false
    @State private var problem: String?
    private var countries: [String] {
        Locale.Region.isoRegions.map(\.identifier).filter { $0.count == 2 }
            .sorted { title($0).localizedCaseInsensitiveCompare(title($1)) == .orderedAscending }
    }
    private func title(_ code: String) -> String { Locale.current.localizedString(forRegionCode: code) ?? code }
    var body: some View {
        Form {
            if let problem { ProblemNote(text: problem) }
            if let request {
                Section(t("Status", "Status")) {
                    switch request.status {
                    case .pending:
                        Label(t("Awaiting review", "Antrag eingegangen"), systemImage: "clock")
                        Button(t("Withdraw request", "Antrag zurückziehen"), role: .destructive) { confirm = true }
                            .accessibilityIdentifier("phone-cancel")
                    case .assigned:
                        Label(t("Assigned", "Zugewiesen"), systemImage: "phone.fill")
                        if let number = request.number { Text(number).textSelection(.enabled).font(.headline) }
                    case .declined: Text(t("Request declined", "Antrag abgelehnt"))
                    case .cancelled: Text(t("Request withdrawn", "Antrag zurückgezogen"))
                    }
                    Text([title(request.country), request.area].filter { !$0.isEmpty }.joined(separator: " · "))
                    Text(request.id.uuidString).font(.caption).textSelection(.enabled)
                }
            }
            if loaded && (request?.canApply ?? true) {
                Section {
                    Picker(t("Country", "Land"), selection: $country) {
                        ForEach(countries, id: \.self) { code in Text(title(code)).tag(code) }
                    }
                    TextField(t("Preferred area code (optional)", "Wunschvorwahl (optional)"), text: $area)
                        .keyboardType(.numberPad).accessibilityIdentifier("phone-area")
                        .onChange(of: area) { _, value in area = String(value.filter { $0.isASCII && $0.isNumber }.prefix(8)) }
                } footer: {
                    Text(t("We review availability manually. This request is free and does not order a number. Any charges require your separate approval.",
                           "Wir prüfen die Verfügbarkeit manuell. Der Antrag ist kostenlos und löst keine Bestellung aus. Möglichen Kosten musst du separat zustimmen."))
                }
                Button(t("Request a number", "Rufnummer beantragen")) {
                    Task { await run { cloud in try await cloud.requestNumber(country: country, area: area) } }
                }.accessibilityIdentifier("phone-apply")
            }
            if busy { ProgressView() }
            Button(t("Refresh", "Aktualisieren")) { Task { await refresh() } }
        }
        .disabled(busy)
        .navigationTitle(t("Lukas’ number", "Lukas’ Rufnummer"))
        .task { await refresh() }.refreshable { await refresh() }
        .confirmationDialog(t("Withdraw this request?", "Antrag zurückziehen?"), isPresented: $confirm) {
            Button(t("Withdraw", "Zurückziehen"), role: .destructive) {
                guard let id = request?.id else { return }
                Task { await run { cloud in
                    try await cloud.cancelNumberRequest(id)
                    return try await cloud.numberRequest()
                } }
            }
        }
    }

    private func refresh() async { await run { try await $0.numberRequest() } }
    @MainActor private func run(_ action: @MainActor (LukasCloud) async throws -> LukasCloud.NumberRequest?) async {
        guard !busy, let cloud = app.cloud else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            let item = try await action(cloud)
            guard app.cloud === cloud else { return }
            request = item
            loaded = true
        } catch { if !(error is CancellationError) { problem = SignInChoices.explain(error) } }
    }
}

private struct LukasNumberQueue: View {
    @Environment(AppState.self) private var app
    @State private var items: [LukasCloud.NumberRequest] = []
    @State private var busy = false
    @State private var problem: String?
    @State private var numbers: [UUID: String] = [:]
    @State private var selected: LukasCloud.NumberRequest?
    @State private var assignment: String?
    var body: some View {
        Form {
            if let problem { ProblemNote(text: problem) }
            if busy { ProgressView() }
            if items.isEmpty && !busy && problem == nil { Text(t("No pending requests", "Keine offenen Anträge")) }
            ForEach(items) { item in requestSection(item) }
            Button(t("Refresh", "Aktualisieren")) { Task { await update() } }
        }
        .navigationTitle(t("Number requests", "Rufnummernanträge"))
        .disabled(busy)
        .task { await update() }.refreshable { await update() }
        .confirmationDialog(assignment.map { t("Confirm ownership, consent and working routing for ", "Inhaberschaft, Zustimmung und funktionierende Weiterleitung bestätigen für ") + $0 } ?? t("Decline request?", "Antrag ablehnen?"),
                            isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }),
                            titleVisibility: .visible, presenting: selected) { item in
            Button(t("Confirm", "Bestätigen")) {
                let value = assignment
                Task { await update(item.id, value) }
            }
        }
    }
    private func requestSection(_ item: LukasCloud.NumberRequest) -> some View {
        let id = item.id
        let input = Binding<String>(
            get: { numbers[id] ?? "" },
            set: { numbers[id] = $0 }
        )
        let candidate = numbers[id] ?? ""
        let valid = candidate.wholeMatch(of: /\+[1-9][0-9]{6,14}/) != nil
        return Section {
            Text(verbatim: "\(item.country) \(item.area)").font(.headline)
            Text(id.uuidString).font(.caption).textSelection(.enabled)
            if let account = item.account {
                LabeledContent(t("Account", "Konto"), value: account.uuidString).font(.caption)
            }
            TextField("+49…", text: input).keyboardType(.phonePad)
            Button(t("Assign verified number", "Geprüfte Rufnummer zuweisen")) {
                assignment = candidate
                selected = item
            }.disabled(!valid)
            Button(t("Decline", "Ablehnen"), role: .destructive) {
                assignment = nil
                selected = item
            }
        }
    }

    @MainActor private func update(_ id: UUID? = nil, _ verified: String? = nil) async {
        guard !busy, let cloud = app.cloud else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do {
            if let id { try await cloud.resolveNumber(id, verifiedNumber: verified); numbers[id] = nil }
            let rows = try await cloud.pendingNumbers()
            if app.cloud === cloud { items = rows }
        } catch { if !(error is CancellationError) { problem = SignInChoices.explain(error) } }
    }
}

private struct HistoryLink: View {
    let cloud: LukasCloud
    let section: String
    let title: String
    var room: Int? = nil

    var body: some View {
        NavigationLink {
            HistoryPage(cloud: cloud, section: section, room: room).navigationTitle(title)
        } label: { Text(title) }
    }
}

private struct HistoryDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.data]
    let data: Data
    init(_ data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

private struct HistoryPage: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let section: String
    let room: Int?
    @State private var items: [LukasCloud.HistoryItem] = []
    @State private var busy = false
    @State private var more = true
    @State private var failed = false
    @State private var document: HistoryDocument?
    @State private var filename = ""

    var body: some View {
        List {
            ForEach(items) { item in
                if let chat = item.room {
                    HistoryLink(cloud: cloud, section: "messages", title: item.title, room: chat)
                } else if let file = item.file {
                    Button { Task { await save(file, item.title) } } label: {
                        Label(item.title, systemImage: "square.and.arrow.down")
                        Text(item.detail ?? "").font(.caption)
                    }.disabled(busy)
                } else {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(label(item.title)).font(.headline)
                        if let date = item.date, let stamp = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(date) {
                            Text(stamp.formatted()).font(.caption)
                        }
                        Text(item.detail ?? "").textSelection(.enabled)
                        if let uses = item.uses, let wins = item.successes, let losses = item.failures {
                            Text(t("\(uses) uses · \(wins) successes · \(losses) failures",
                                   "\(uses) Nutzungen · \(wins) Erfolge · \(losses) Fehlschläge")).font(.footnote)
                        }
                        if let score = item.score, let samples = item.samples {
                            Text(t("Score \(score) from \(samples) observations",
                                   "Bewertung \(score) aus \(samples) Beobachtungen")).font(.footnote)
                        }
                    }
                }
            }
            if failed { Text(t("Could not load. Please try again.", "Laden fehlgeschlagen. Bitte erneut versuchen.")) }
            if busy { ProgressView() }
            else if more { Button(t("Load more", "Mehr laden")) { Task { await load() } } }
            else if items.isEmpty { Text(t("No entries", "Keine Einträge")) }
        }
        .task { if items.isEmpty { await load() } }
        .fileExporter(isPresented: Binding(get: { document != nil }, set: { if !$0 { document = nil } }),
                      document: document, contentType: .data, defaultFilename: filename) { _ in document = nil }
    }

    private func label(_ value: String) -> String {
        switch value {
        case "user": t("You", "Du")
        case "assistant": "Lukas"
        case "strategies": t("Strategy", "Strategie")
        case "episodes": t("Episode", "Episode")
        case "claims": t("Claim", "Aussage")
        case "erfahrungen": t("Experience", "Erfahrung")
        case "ziel_berichte": t("Progress report", "Fortschrittsbericht")
        default: "Skill"
        }
    }

    private func load() async {
        guard !busy, more else { return }
        busy = true
        failed = false
        defer { busy = false }
        do {
            let page = try await cloud.history(section, before: items.last?.id, room: room)
            guard !Task.isCancelled, app.cloud === cloud, !app.isLocked else { return }
            items.append(contentsOf: page)
            more = page.count == 40
        } catch { failed = !Task.isCancelled }
    }

    private func save(_ id: Int, _ name: String) async {
        guard !busy else { return }
        busy = true
        failed = false
        defer { busy = false }
        do {
            let data = try await cloud.historyFile(id)
            guard !Task.isCancelled, app.cloud === cloud, !app.isLocked else { return }
            filename = (name as NSString).lastPathComponent
            document = HistoryDocument(data)
        } catch { failed = !Task.isCancelled }
    }
}

private struct PersonalFiles: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let maximum: Int
    private struct Filter: Equatable {
        var query = ""
        var sort: LukasCloud.VaultSort = .recent
        var scope: LukasCloud.VaultScope = .all
    }
    @State private var filter = Filter()
    @State private var page: LukasCloud.VaultPage?
    @State private var history: [String] = []
    @State private var requestID = UUID()
    @State private var loading = false
    @State private var listError: String?
    @State private var picking = false
    @State private var removing: LukasCloud.VaultFile?
    @State private var transfer: Task<Void, Never>?
    @State private var progress = 0.0
    @State private var problem: String?
    @State private var download: URL?

    var body: some View {
        List {
            Section {
                Button { picking = true } label: { Label(t("Import file", "Datei importieren"), systemImage: "plus") }
                    .disabled(transfer != nil)
                if transfer != nil {
                    ProgressView(value: progress)
                    Button(t("Cancel", "Abbrechen"), role: .cancel) { transfer?.cancel() }
                }
                if let problem { Text(problem).foregroundStyle(.secondary) }
                if let download {
                    ShareLink(item: download) {
                        Label(t("Save or share", "Sichern oder teilen") + " · " + download.lastPathComponent, systemImage: "square.and.arrow.up")
                    }
                }
            } footer: {
                if let storage = app.account?.storage {
                    let available = max(0, storage.total - storage.used)
                    Text(t("\(size(available)) available. Imports stay separate from chat.",
                           "\(size(available)) frei. Importe bleiben vom Chat getrennt."))
                }
            }
            Section {
                Picker(t("Show", "Anzeigen"), selection: $filter.scope) {
                    Text(t("All", "Alle")).tag(LukasCloud.VaultScope.all)
                    Text(t("Files", "Dateien")).tag(LukasCloud.VaultScope.active)
                    Text(t("Archive", "Archiv")).tag(LukasCloud.VaultScope.archive)
                }.pickerStyle(.segmented)
                Picker(t("Sort by", "Sortieren nach"), selection: $filter.sort) {
                    Text(t("Recently used", "Zuletzt verwendet")).tag(LukasCloud.VaultSort.recent)
                    Text(t("Name (A–Z)", "Name (A–Z)")).tag(LukasCloud.VaultSort.name)
                    Text(t("Largest first", "Größte zuerst")).tag(LukasCloud.VaultSort.size)
                }
            }
            if loading { ProgressView() }
            if let listError {
                Section {
                    Text(listError).foregroundStyle(.secondary)
                    Button(t("Retry", "Erneut versuchen")) { Task { await reload() } }
                }
            }
            if let page {
                navigation(page)
                Section {
                    if page.files.isEmpty {
                        Text(t("No files found", "Keine Dateien gefunden")).foregroundStyle(.secondary)
                    }
                    ForEach(page.files) { file in fileRow(file) }
                }.disabled(transfer != nil || loading)
                if page.files.count > 8 { navigation(page) }
            }
        }
        .navigationTitle(t("My files", "Meine Dateien"))
        .searchable(text: $filter.query, prompt: t("Search filenames", "Dateinamen suchen"))
        .task(id: filter) { await reload(debounce: !filter.query.isEmpty) }
        .refreshable { await reload() }
        .onDisappear { requestID = UUID(); transfer?.cancel(); discard() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
            do {
                let url = try result.get()
                perform {
                    let access = url.startAccessingSecurityScopedResource()
                    defer { if access { url.stopAccessingSecurityScopedResource() } }
                    try await cloud.storeFile(url, maximum: maximum) { value in await update(value) }
                }
            } catch { problem = error.localizedDescription }
        }
        .confirmationDialog(t("Delete file?", "Datei löschen?"), isPresented: Binding(
            get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing) { file in
            Button(t("Delete", "Löschen"), role: .destructive) {
                perform { try await cloud.removeVaultFile(file.id) }
            }
        } message: { file in Text(file.name) }
    }

    @ViewBuilder private func navigation(_ page: LukasCloud.VaultPage) -> some View {
        if !history.isEmpty || page.next != nil {
            HStack {
                Button(t("Back", "Zurück")) {
                    let previous = Array(history.dropLast())
                    Task { await reload(cursors: previous) }
                }.disabled(history.isEmpty)
                Spacer()
                Text(t("Page \(history.count + 1)", "Seite \(history.count + 1)")).font(.caption)
                Spacer()
                Button(t("Next", "Weiter")) {
                    guard let next = page.next else { return }
                    let following = history + [next]
                    Task { await reload(cursors: following) }
                }.disabled(page.next == nil)
            }.buttonStyle(.borderless).disabled(loading || transfer != nil)
        }
    }

    private func fileRow(_ file: LukasCloud.VaultFile) -> some View {
        Button {
            perform {
                let url = try await cloud.retrieveFile(file) { value in await update(value) }
                if Task.isCancelled { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                else { download = url }
            }
        } label: {
            HStack {
                Image(systemName: file.archived ? "archivebox" : "arrow.down.circle")
                    .accessibilityLabel(file.archived ? t("Archive", "Archiv") : t("Download", "Herunterladen"))
                Text(file.name).lineLimit(1).truncationMode(.middle)
                Spacer()
                Text(size(file.bytes)).font(.caption).foregroundStyle(.secondary)
            }
        }
        .swipeActions {
            Button(role: .destructive) { removing = file } label: { Label(t("Delete", "Löschen"), systemImage: "trash") }
        }
    }

    private func size(_ n: Int) -> String { Int64(n).formatted(.byteCount(style: .memory).locale(AppLanguage.locale)) }
    private func update(_ value: Double) { progress = value }
    private func discard() {
        if let download { try? FileManager.default.removeItem(at: download.deletingLastPathComponent()) }
        download = nil
    }
    // Keep only one page of metadata. A late response cannot replace a newer
    // search or populate the next account after a sign-out.
    private func reload(cursors: [String] = [], debounce: Bool = false) async {
        let id = UUID(), selection = filter
        requestID = id
        loading = true
        listError = nil
        if cursors.isEmpty { page = nil; history = [] }
        defer { if requestID == id { loading = false } }
        do {
            if debounce { try await Task.sleep(for: .milliseconds(300)) }
            try Task.checkCancellation()
            guard requestID == id, app.cloud === cloud else { return }
            let result = try await cloud.vaultPage(query: selection.query, sort: selection.sort,
                                                   scope: selection.scope, cursor: cursors.last)
            guard !Task.isCancelled, requestID == id, filter == selection, app.cloud === cloud else { return }
            page = result
            history = cursors
        } catch {
            if !Task.isCancelled, requestID == id, filter == selection, app.cloud === cloud {
                listError = error.localizedDescription
            }
        }
    }
    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        guard transfer == nil else { return }
        problem = nil
        progress = 0
        discard()
        transfer = Task { @MainActor in
            defer { transfer = nil }
            do { try await action() }
            catch { if !Task.isCancelled { problem = error.localizedDescription } }
            if !Task.isCancelled { await reload(); await app.readAccount() }
        }
    }
}
