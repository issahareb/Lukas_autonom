// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Lukas without a server: invented data and scripted answers, nothing leaves the phone.
/// For a look before setting up a server, and for App Review.
public actor DemoLukas: LukasService {
    public nonisolated var isDemo: Bool { true }
    private let german: Bool
    /// 0 in tests: no waiting between the pieces.
    private let pace: Double
    private var nextId = 100
    private var details: [Int: ConversationDetail] = [:]
    private var requests: [Approval] = []
    private var messages: [Notice] = []
    private var files: [Int: [ChatFile]] = [:]
    private var stopFlag: Set<Int> = []
    private var playing: Set<Int> = []
    /// Said while an answer is being written.
    private var added: [Int: [(key: UUID, text: String)]] = [:]
    /// The newest message somebody looked at, per conversation.
    private var seen: [Int: Int] = [:]
    private var card: FrontierCard?
    private var balance = 20.0
    /// The steps of the answer that is being written, per conversation.
    private var history: [Int: [WorkStep]] = [:]
    private var targets: [Goal] = []
    private var findings: [Int: [GoalReport]] = [:]
    private var halted = EmergencyStop(aktiv: false, grund: "", geaendertAt: nil, startsperre: nil)

    public init(language: String, pace: Double = 1, now: Date = .now) {
        german = language == "de"
        self.pace = pace
        let seed = DemoSeed(german: german, now: now)
        details = Dictionary(uniqueKeysWithValues: seed.conversations.map { ($0.id, $0) })
        requests = seed.approvals
        messages = seed.notices + seed.reports
        targets = seed.goals
        findings = seed.goalReports
        // One answer came in while nobody was looking.
        for detail in seed.conversations.sorted(by: { $0.createdAt > $1.createdAt }).dropFirst() { seen[detail.id] = detail.messages.last?.id }
    }

    /// An order the start page of the demo offers. The title is the short form for the list.
    public struct Order: Sendable {
        public let symbol: String
        public let text: String
        public let title: String?
    }
    /// They stand here and not in the app, so that a test sends exactly what a person taps.
    public static func orders(language: String) -> [Order] {
        func t(_ de: String, _ en: String) -> String { language == "de" ? de : en }
        return [
            Order(symbol: "megaphone",
                  text: t("Erstelle Social-Media-Profile für unser Café und poste zweimal am Tag. Lass vorher einen Recherche-Agenten etablierte Konkurrenten auswerten und speichere das Gelernte als Skill.",
                          "Create social media profiles for our café and post twice a day. Let a research agent study established competitors first and save what you learn as a skill."),
                  title: t("Bau unser Social Media auf", "Build up our social media")),
            Order(symbol: "phone", text: t("Ruf unsere Bäckerei an und verschieb die Lieferung auf Donnerstag", "Phone our bakery and move the delivery to Thursday"), title: nil),
            Order(symbol: "globe",
                  text: t("Bau eine Mittagstisch-Seite für unsere Website und schick mir jeden Montag die Besucherzahlen.",
                          "Build a lunch page for our website and send me the visitor numbers every Monday."),
                  title: t("Bau eine neue Seite für unsere Website", "Build a new page for our website")),
        ]
    }

    private func t(_ de: String, _ en: String) -> String { german ? de : en }
    private func newId() -> Int { nextId += 1; return nextId }
    private func wait(_ seconds: Double) async { if pace > 0 { try? await Task.sleep(for: .seconds(seconds * pace)) } }

    // MARK: State

    public func status() async throws -> LukasStatus {
        LukasStatus(mood: t("konzentriert", "focused"), energy: t("hoch", "high"),
                    obsession: t("die Beiträge dieser Woche", "this week's posts"),
                    note: t("Drei Dinge brauchen noch dein Ja, der Rest läuft.", "Three things still need your yes. The rest is on track."),
                    lastActive: .now, activeGoalsCount: 3, memoriesCount: Brain.demo(german: german).nodes.count { $0.kind == "erinnerung" })
    }
    public func waiting() async throws -> Waiting {
        Waiting(gesamt: .init(meldungen: messages.filter(\.isOpen).count, freigaben: requests.filter(\.isOpen).count))
    }
    public func brain() async throws -> Brain { Brain.demo(german: german) }
    public func providers() async throws -> [AIProvider] { [] }
    /// The demo has no server. What is said there comes from `DemoVoice`.
    public func openVoice(_ sdp: String) async throws -> VoiceConnection { VoiceConnection(sdp: "", sessionId: "demo", closeToken: "") }
    public func closeVoice(_ connection: VoiceConnection) async {}
    public func models() async throws -> [ModelProvider] {
        [ModelProvider(id: "demo", name: "Demo", models: [
            .init(id: "demo:small", name: t("Schnelles Modell", "Fast model"), depths: []),
            .init(id: "demo:large", name: t("Großes Modell", "Large model"), depths: [.low, .medium, .high]),
            .init(id: "demo:frontier", name: t("Stärkstes Modell", "Strongest model"), depths: ThinkingDepth.allCases),
        ])]
    }
    public func usage(since midnight: Date) async throws -> UsageToday? {
        UsageToday(now: .now, plan: nil,
                   credits: [.init(id: "openai", name: "OpenAI", leftUsd: balance - 1.67, leftPercent: (100 * (balance - 1.67) / balance).rounded(.down), totalUsd: balance,
                                   basis: .entered, asOf: Calendar.current.date(byAdding: .day, value: -3, to: .now))],
                   today: .init(usd: 0.42, tokens: 640_000, cachedPercent: 78, unpriced: 0), running: [])
    }
    public func enter(balance usd: Double, for account: String) async throws { balance = max(usd, 2) }

    // MARK: Goals

    public func goals() async throws -> [Goal] { targets }
    public func reports(goal: Int) async throws -> [GoalReport] { findings[goal] ?? [] }
    public func agents() async throws -> [Agent] { DemoSeed(german: german, now: .now).agents }
    public func save(goal draft: GoalDraft, as id: Int?) async throws -> Goal {
        var goal = targets.first { $0.id == id } ?? Goal(id: newId(), title: "", description: "", status: "active", progress: "")
        goal.title = draft.title; goal.description = draft.description; goal.doneWhen = draft.doneWhen
        goal.agent = draft.agent; goal.plan = draft.plan
        goal.nextRun = draft.plan == nil || !goal.isActive ? nil : .now.addingTimeInterval(20 * 3600)
        return keep(goal)
    }
    public func move(goal id: Int, _ step: GoalStep) async throws -> Goal {
        var goal = try target(id)
        goal.status = step.status
        goal.nextRun = goal.isActive && goal.plan != nil ? .now.addingTimeInterval(20 * 3600) : nil
        return keep(goal)
    }
    public func run(goal id: Int) async throws -> Goal {
        var goal = try target(id)
        goal.running = true
        _ = keep(goal)
        Task { await self.finish(id) }
        return goal
    }
    public func answer(goal id: Int, _ answers: [String]) async throws -> Goal {
        var goal = try target(id), waiting = answers[...]
        goal.questions = goal.questions?.map { $0.answer.isEmpty ? GoalQuestion(question: $0.question, options: $0.options, answer: waiting.popFirst() ?? "") : $0 }
        _ = keep(goal)
        return goal.openQuestions.isEmpty ? try await run(goal: id) : goal
    }
    public func delete(goal id: Int) async throws { targets.removeAll { $0.id == id }; findings[id] = nil }

    private func finish(_ id: Int) async {
        await wait(4)
        guard var goal = try? target(id) else { return }
        let text = t("Demo: Hier stünde der Bericht dieses Laufs. Auf deinem eigenen Lukas arbeitet der Agent wirklich daran.",
                     "Demo: this is where the report of the run would be. On your own Lukas the agent really works on it.")
        findings[id, default: []].insert(GoalReport(id: newId(), agent: goal.agent, status: "ok", text: text, createdAt: .now), at: 0)
        goal.running = false; goal.lastRun = .now
        goal.steps = goal.steps?.map { GoalSection(title: $0.title, agent: $0.agent, status: "done") }
        _ = keep(goal)
    }
    private func target(_ id: Int) throws -> Goal {
        guard let goal = targets.first(where: { $0.id == id }) else { throw LukasError.server(status: 404, message: nil) }
        return goal
    }
    private func keep(_ goal: Goal) -> Goal {
        if let place = targets.firstIndex(where: { $0.id == goal.id }) { targets[place] = goal } else { targets.insert(goal, at: 0) }
        return goal
    }

    // MARK: Conversations

    public func conversations() async throws -> [Conversation] {
        details.values.map { detail in
            let last = detail.messages.last
            return Conversation(id: detail.id, title: detail.title, createdAt: detail.createdAt, updatedAt: last?.createdAt ?? detail.createdAt,
                                running: playing.contains(detail.id), unread: last?.role == .assistant && (last?.id ?? 0) > seen[detail.id] ?? 0)
        }
        .sorted { ($0.lastDate, $0.id) > ($1.lastDate, $1.id) }
    }
    public func createConversation(title: String) async throws -> Conversation {
        let id = newId()
        details[id] = ConversationDetail(id: id, title: title, createdAt: .now, messages: [])
        return Conversation(id: id, title: title, createdAt: .now)
    }
    public func conversation(_ id: Int) async throws -> ConversationDetail {
        guard let detail = details[id] else { throw LukasError.server(status: 404, message: nil) }
        return detail
    }
    public func see(message: Int, in conversation: Int) async throws { seen[conversation] = max(seen[conversation] ?? 0, message) }
    public func deleteConversation(_ id: Int) async throws { details[id] = nil; requests.removeAll { $0.conversationId == id } }

    public nonisolated func send(_ message: OutgoingMessage, to conversation: Int) -> AsyncThrowingStream<ChatEvent, any Error> {
        AsyncThrowingStream { continuation in
            let work = Task {
                await self.play(message, in: conversation) { continuation.yield($0) }
                continuation.finish()
            }
            continuation.onTermination = { _ in work.cancel() }
        }
    }

    public func stop(conversation: Int, turn: UUID?) async throws { stopFlag.insert(conversation) }
    public func add(_ text: String, key: UUID, to conversation: Int, language: String) async throws {
        guard playing.contains(conversation) else { throw LukasError.server(status: 409, message: nil) }
        added[conversation, default: []].append((key, text))
    }
    public func rate(message: Int, in conversation: Int, good: Bool, note: String) async throws {}

    private func store(_ role: Message.Role, _ text: String, in id: Int, steps: [WorkStep]? = nil, about: Notice? = nil) -> Int {
        let message = Message(id: newId(), conversationId: id, role: role, content: text, createdAt: .now, steps: steps,
                              noticeId: about?.id, noticeSubject: about?.betreff)
        details[id]?.messages.append(message)
        if role == .user, about == nil, details[id]?.messages.count == 1 {
            details[id]?.title = text.count > 48 ? String(text.prefix(47)) + "…" : text
        }
        return message.id
    }

    private func think(_ id: Int, _ yield: @Sendable (ChatEvent) -> Void, _ text: String) async {
        for word in text.split(separator: " ", omittingEmptySubsequences: false) where !stopFlag.contains(id) {
            yield(.thought(word + " "))
            await wait(0.03)
        }
        history[id]?.append(WorkStep(tool: "gedanke", result: text))
    }

    private func use(_ id: Int, _ yield: @Sendable (ChatEvent) -> Void, _ tool: String, _ input: String, _ result: String,
                     ok: Bool = true, seconds: Double = 1.1) async {
        guard !stopFlag.contains(id) else { return }
        yield(.toolStarted(tool: tool, input: input))
        await wait(seconds)
        let step = WorkStep(tool: tool, input: input, result: result, ok: ok, ms: seconds * 1000)
        history[id]?.append(step)
        yield(.step(step))
    }

    private func play(_ message: OutgoingMessage, in id: Int, _ yield: @Sendable (ChatEvent) -> Void) async {
        stopFlag.remove(id)
        playing.insert(id)
        added[id] = nil
        defer { playing.remove(id); added[id] = nil }
        var extra: [String] = []
        let question = store(.user, message.text, in: id, about: messages.first { $0.id == message.notice })
        for file in message.attachments {
            files[id] = files[id]?.map { var row = $0; if row.id == file { row.messageId = question }; return row }
        }
        yield(.saved(messageId: question))
        yield(.round)
        yield(.model(name: message.choice.model ?? "demo:large", depth: message.choice.model == "demo:small" ? nil : message.choice.depth ?? .medium, ownServer: false))
        if let place = details[id]?.messages.lastIndex(where: { $0.id == question }) {
            details[id]?.messages[place].modell = .init(modell: message.choice.model ?? "demo:large", denktiefe: (message.choice.depth ?? .medium).rawValue, auto: message.choice.model == nil)
        }
        history[id] = []
        var answer: String
        let lower = message.text.lowercased().replacingOccurrences(of: "-", with: " ")
        if let approval = requests.first(where: { $0.id == message.approval }), approval.tool == "browser_do" {
            await use(id, yield, "browser_do", "{}", t("Demo: Es wurde nichts veröffentlicht und nichts bestellt.", "Demo: nothing was published or ordered."))
            answer = t("Erledigt. In der Demo geht natürlich nichts wirklich online. Auf deinem Server hätte ich genau die Schritte ausgeführt, die du eben erlaubt hast.",
                       "Done. Nothing really goes online in the demo, of course. On your server I would have taken exactly the steps you just allowed.")
        } else if let approval = requests.first(where: { $0.id == message.approval }), approval.tool == "ruf_an" {
            await use(id, yield, "ruf_an", "{}", t("Demo: Es wurde niemand angerufen.", "Demo: nobody was called."), seconds: 1.6)
            answer = DemoSeed.call(german: german)
        } else if message.approval != nil {
            await use(id, yield, "email_send", "{\"to\":\"mara@example.com\"}", t("Demo: Es wurde keine echte Mail verschickt.", "Demo: no real email was sent."))
            answer = t("Erledigt. In der Demo geht natürlich keine echte Mail raus. Auf deinem Server hätte Mara das Angebot jetzt im Postfach.",
                       "Done. The demo does not send a real email, of course. On your server, Mara would have the quote in the inbox now.")
        } else if let notice = messages.first(where: { $0.id == message.notice }) {
            await think(id, yield, t("Ich kenne die Meldung und sehe nach, ob noch etwas offen ist.", "I know the notification and check whether anything is still open."))
            answer = notice.isOpen ? t("Es geht um „\(notice.betreff)“: \(notice.text)\n\nIch würde Mittwoch nehmen, da ist weniger los. Antworte direkt in der Meldung, dann sage ich dem Fotografen zu.",
                       "This is about \"\(notice.betreff)\": \(notice.text)\n\nI would take Wednesday, it is quieter. Reply in the notification and I will confirm with the photographer.")
                : t("„\(notice.betreff)“ ist erledigt. Da ist nichts mehr offen.", "\"\(notice.betreff)\" is done. Nothing is open there.")
        } else if !Set(lower.split { !$0.isLetter }).isDisjoint(with: ["ruf", "anruf", "anrufen", "telefoniere", "telefonat", "phone", "call"]) {
            await think(id, yield, t("Ich suche die Nummer heraus und bereite das Gespräch vor. Anrufen darf ich nur mit einem Ja.",
                          "I look up the number and prepare the call. I may only call with a yes."))
            await use(id, yield, "telefon_kontakte", "{}", t("Bäckerei Beispiel gefunden", "Found Example Bakery"), seconds: 0.5)
            requests.insert(DemoSeed(german: german, now: .now).call(id: newId(), conversation: id), at: 0)
            await use(id, yield, "ruf_an", "{}", t("Wartet auf deine Freigabe.", "Waiting for your approval."), ok: false, seconds: 0.4)
            answer = t("Das Gespräch mit der Bäckerei ist vorbereitet. Ich rufe an, sobald du unten zustimmst, und melde mich danach mit dem Ergebnis.",
                       "The call to the bakery is prepared. I will call as soon as you agree below and get back to you with the result.")
        } else if lower.contains("social media") {
            await think(id, yield, t("Erst lernen, dann posten. Für die Recherche hole ich mir Verstärkung, die nur lesen darf. Veröffentlichen darf ich nur mit einem Ja.",
                          "Learn first, then post. For the research I bring in help that may only read. I may only publish with a yes."))
            await use(id, yield, "create_subagent", "{\"name\":\"recherche\"}", t("Recherche: darf lesen, aber nichts veröffentlichen", "Researcher: may read, but not publish"), seconds: 0.7)
            await use(id, yield, "ask_subagent", "{\"helfer\":\"recherche\"}", t("5 etablierte Cafés, 148 Beiträge ausgewertet", "5 established cafés, 148 posts analyzed"), seconds: 1.6)
            await use(id, yield, "skill_entwerfen", "{\"name\":\"social-media\"}", t("„Social Media für unser Café“", "\"Social media for our café\""), seconds: 0.7)
            await use(id, yield, "motion_video", "{\"format\":\"9:16\"}", t("Erstes Video, 18 Sekunden, Hochformat", "First video, 18 seconds, vertical"), seconds: 1.4)
            await use(id, yield, "plane_dauerauftrag", "{}", t("Täglich um 8:30 und 17:00 Uhr", "Every day at 8:30 am and 5 pm"), seconds: 0.5)
            requests.insert(DemoSeed(german: german, now: .now).post(id: newId(), conversation: id), at: 0)
            await use(id, yield, "browser_do", "{}", t("Wartet auf deine Freigabe.", "Waiting for your approval."), ok: false, seconds: 0.4)
            answer = DemoSeed.social(german: german)
        } else if lower.contains("website") {
            await think(id, yield, t("Ich sehe mir erst an, was Besucher heute tun, und baue dann genau dafür eine Seite.",
                          "First I look at what visitors do today, then I build a page for exactly that."))
            await use(id, yield, "website_diagnose", "{\"tage\":30}", t("30 Tage gelesen, die meisten suchen den Mittagstisch", "Read 30 days, most visitors look for lunch"))
            await use(id, yield, "firmenwissen_lesen", "{}", t("Angebot, Preise und Öffnungszeiten gelesen", "Read offer, prices and opening hours"), seconds: 0.6)
            await use(id, yield, "propose_code_change", "{}", t("Neue Seite „Mittagstisch“ als Vorschlag", "New page \"Lunch\" as a proposal"), seconds: 1.5)
            await use(id, yield, "plane_dauerauftrag", "{}", t("Jeden Montag um 8:00 Uhr", "Every Monday at 8 am"), seconds: 0.5)
            answer = DemoSeed.website(german: german)
        } else if ["mail", "angebot", "quote", "nachricht", "message"].contains(where: lower.contains) {
            await think(id, yield, t("Mara wartet auf das Angebot. Ich lese die letzte Mail und schreibe einen Entwurf. Verschicken darf ich ihn nur mit einem Ja.",
                          "Mara is waiting for the quote. I will read the last email and write a draft. I may only send it with a yes."))
            await use(id, yield, "email_search", "{\"query\":\"Mara\"}", t("1 Treffer: „Neue Speisekarte, was kostet das?“", "1 result: \"New menu, what would it cost?\""))
            requests.insert(DemoSeed(german: german, now: .now).mail(id: newId(), conversation: id), at: 0)
            await use(id, yield, "email_send", "{\"to\":\"mara@example.com\"}", t("Wartet auf deine Freigabe.", "Waiting for your approval."), ok: false, seconds: 0.4)
            answer = t("Der Entwurf an Mara ist fertig. Ich verschicke ihn erst, wenn du unten zustimmst. Du kannst ihn vorher ganz lesen.",
                       "The draft to Mara is ready. I will only send it once you agree below. You can read all of it first.")
        } else if ["plan", "strateg", "analys", "konzept", "concept"].contains(where: lower.contains) {
            await think(id, yield, t("Das ist eine größere Aufgabe. Ein stärkeres Modell wäre hier gründlicher, aber das entscheidet der Mensch.",
                          "This is a bigger task. A stronger model would be more thorough here, but a person decides that."))
            let question = FrontierCard(id: UUID().uuidString.lowercased(), grund: "aufgabe", bisher: t("dem normalen Modell", "the normal model"),
                                        modelle: [.init(spec: "demo:frontier", name: t("Stärkstes Modell (Demo)", "Strongest model (demo)"))],
                                        status: "offen", bis: .now.addingTimeInterval(120), modell: nil)
            card = question
            yield(.frontier(question))
            var waited = 0.0
            while card?.status == "offen", waited < 20, !stopFlag.contains(id), pace > 0, !Task.isCancelled { await wait(0.3); waited += 0.3 }
            let allowed = card?.status == "erlaubt"
            card = nil
            await use(id, yield, "firmenwissen_lesen", "{}", t("Angebot, Preise und Öffnungszeiten gelesen", "Read offer, prices and opening hours"))
            answer = t("""
            \(allowed ? "Danke, ich nehme das stärkere Modell." : "Ich arbeite mit dem normalen Modell weiter.") So kommt ihr in zwölf Wochen zur Eröffnung:

            ## Zwölf Wochen, fünf Etappen

            1. **Woche 1–2:** Drei Standorte vergleichen, Mieten und Laufkundschaft prüfen
            2. **Woche 3–4:** Kosten und Finanzierung durchrechnen
            3. **Woche 5–8:** Umbau, Genehmigungen und Lieferanten begleiten
            4. **Woche 6–10:** Team suchen und Gespräche vorbereiten
            5. **Woche 11–12:** Eröffnung ankündigen und Stammgäste einladen

            > Das sind Beispieldaten. Mit deinem Server plane ich mit deinen echten Zahlen.
            """, """
            \(allowed ? "Thank you, I am using the stronger model." : "I am continuing with the normal model.") This gets you to the opening in twelve weeks:

            ## Twelve weeks, five stages

            1. **Weeks 1–2:** Compare three locations, check rents and foot traffic
            2. **Weeks 3–4:** Work through costs and financing
            3. **Weeks 5–8:** Follow the conversion, permits and suppliers
            4. **Weeks 6–10:** Look for a team and prepare interviews
            5. **Weeks 11–12:** Announce the opening and invite regulars

            > This is sample data. With your server I plan with your real numbers.
            """)
        } else if ["umsatz", "revenue", "sales", "zahlen", "numbers", "monat", "month"].contains(where: lower.contains) {
            await think(id, yield, t("Die Frage lässt sich aus den gespeicherten Zahlen beantworten. Dafür reicht ein kleines Modell.",
                          "The stored numbers answer this. A small model is enough for it."))
            await use(id, yield, "lese_website_kennzahlen", "{\"monate\":3}", t("Drei Monate gelesen", "Read three months"))
            answer = DemoSeed.revenue(german: german)
        } else {
            await think(id, yield, t("Eine kurze Frage. Ich antworte direkt.", "A short question. I will answer right away."))
            answer = t("Ich bin gerade in der Demo, deshalb antworte ich mit vorbereiteten Texten. Frag mich zum Beispiel nach **Social Media**, einem **Anruf**, einer neuen **Website**, einem **Plan**, dem **Umsatz** oder einem **Angebot per Mail**.\n\nMit deinem eigenen Server lese ich Mails, recherchiere, schreibe Code, plane Termine und melde mich, wenn ich dich brauche.",
                       "I am in the demo right now, so my answers are prepared texts. Ask me about **social media**, a **phone call**, a new **website**, a **plan**, **revenue** or a **quote by email**.\n\nWith your own server I read email, do research, write code, plan dates and get in touch when I need you.")
        }
        for (key, text) in added.removeValue(forKey: id) ?? [] where !stopFlag.contains(id) {
            yield(.joined(key: key.uuidString.lowercased(), messageId: store(.user, text, in: id)))
            extra.append(text)
        }
        if !extra.isEmpty {
            answer = t("Dazu habe ich noch „\(extra.joined(separator: "“ und „"))“ gelesen.", "I also read \"\(extra.joined(separator: "\" and \""))\".") + "\n\n" + answer
        }
        if stopFlag.contains(id) { answer = t("Gestoppt. Ich mache hier nichts mehr, bis du dich meldest.", "Stopped. I will not continue until you write to me.") }
        else {
            for piece in Self.pieces(answer) where !stopFlag.contains(id) {
                yield(.text(piece))
                await wait(0.025)
            }
        }
        _ = store(.assistant, answer, in: id, steps: history[id])
        yield(.answer(answer))
        yield(.done)
    }

    private static func pieces(_ text: String) -> [String] {
        var pieces: [String] = [], current = ""
        for character in text {
            current.append(character)
            if character == " " || character == "\n" { pieces.append(current); current = "" }
        }
        return current.isEmpty ? pieces : pieces + [current]
    }

    // MARK: Decisions

    public func frontierCard(in conversation: Int) async throws -> FrontierCard? { card }
    public func decideFrontier(_ question: FrontierCard, in conversation: Int, allow: Bool, model: String?, language: String) async throws -> FrontierCard? {
        guard card?.id == question.id, card?.isOpen == true else { throw LukasError.server(status: 409, message: nil) }
        card?.status = allow ? "erlaubt" : "abgelehnt"
        card?.modell = allow ? (model ?? question.modelle.first?.spec) : nil
        return card
    }

    public func approvals(conversation: Int?) async throws -> [Approval] {
        requests.map { var row = $0; row.expired = row.status == "pending" && row.expiresAt <= .now; return row }
            .filter { conversation == nil || $0.conversationId == conversation }
            .sorted { $0.createdAt > $1.createdAt }
    }
    public func decide(_ approval: Int, _ decision: ApprovalDecision) async throws -> Approval {
        guard let index = requests.firstIndex(where: { $0.id == approval && $0.isOpen }) else { throw LukasError.server(status: 404, message: nil) }
        requests[index].status = decision == .deny ? "denied" : "allowed"
        requests[index].geltung = decision == .task ? "auftrag" : "einmal"
        requests[index].decidedAt = .now
        return requests[index]
    }
    public func notices() async throws -> [Notice] { messages }
    public func answer(notice: Int, text: String) async throws {
        guard let index = messages.firstIndex(where: { $0.id == notice && $0.isOpen }) else { throw LukasError.server(status: 409, message: nil) }
        messages[index].status = "erledigt"
        messages[index].antwort = text
        messages[index].erledigtAt = .now
    }
    public func markRead(notice: Int) async throws {
        guard let index = messages.firstIndex(where: { $0.id == notice && $0.isOpen }) else { throw LukasError.server(status: 409, message: nil) }
        messages[index].status = "erledigt"
        messages[index].erledigtAt = .now
    }
    public func emergencyStop() async throws -> EmergencyStop { halted }
    public func setEmergencyStop(_ active: Bool, reason: String) async throws -> EmergencyStop {
        halted = EmergencyStop(aktiv: active, grund: reason, geaendertAt: .now, startsperre: nil)
        return halted
    }

    // MARK: Files

    public func attachments(conversation: Int) async throws -> [ChatFile] { files[conversation] ?? [] }
    private var contents: [Int: Data] = [:]
    public func upload(_ new: [FileToSend], to conversation: Int) async throws -> [ChatFile] {
        let rows = new.map { file -> ChatFile in
            let id = newId()
            contents[id] = file.data
            return ChatFile(id: id, messageId: nil, filename: file.name, mimeType: file.mimeType, sizeBytes: file.data.count,
                              kind: file.mimeType.hasPrefix("image/") ? "image" : "file", url: "", origin: nil, createdAt: .now)
        }
        files[conversation, default: []] += rows
        return rows
    }
    public func removeAttachment(_ id: Int) async throws {
        contents[id] = nil
        files = files.mapValues { $0.filter { $0.id != id } }
    }
    public func content(of attachment: ChatFile) async throws -> Data {
        guard let data = contents[attachment.id] else { throw LukasError.server(status: 404, message: nil) }
        return data
    }
}

/// The invented café of the demo.
struct DemoSeed {
    let german: Bool
    let now: Date
    private func t(_ de: String, _ en: String) -> String { german ? de : en }
    private func ago(_ hours: Double) -> Date { now.addingTimeInterval(-hours * 3600) }

    var agents: [Agent] {
        [Agent(id: "konkurrenz", name: t("Marktbeobachter", "Market watcher"), purpose: t("Verfolgt, wie andere Cafés werben.", "Follows how other cafés advertise."), colour: "violett", builtIn: false),
         Agent(id: "rechercheur", name: t("Rechercheur", "Researcher"), purpose: t("Beantwortet eine Frage gründlich und mit Quellen.", "Answers a question thoroughly and with sources."), colour: "graphit", builtIn: true),
         Agent(id: "analyst", name: t("Datenanalyst", "Data analyst"), purpose: t("Rechnet und vergleicht Zahlen.", "Calculates and compares numbers."), colour: "graphit", builtIn: true),
         Agent(id: "texter", name: t("Texter", "Writer"), purpose: t("Schreibt fertige Texte.", "Writes finished texts."), colour: "graphit", builtIn: true)]
    }
    var goals: [Goal] {
        [Goal(id: 41, title: t("Mittagstisch: 40 Gäste am Tag", "Lunch: 40 guests a day"), description: t("Seite, Beiträge und Aushang aufeinander abstimmen.", "Align page, posts and notice."),
              status: "paused", progress: t("Diese Woche im Schnitt 42 Gäste", "42 guests on average this week"), doneWhen: t("eine Woche lang im Schnitt 40 Gäste", "40 guests on average for a week"),
              evidence: t("Kasse Montag bis Freitag: 41, 39, 44, 43, 43", "Till Monday to Friday: 41, 39, 44, 43, 43"), agent: nil, plan: .workdays("17:00"), lastRun: ago(3)),
         Goal(id: 42, title: t("Konkurrenz im Blick behalten", "Keep an eye on competitors"), description: t("Wie werben andere Cafés im Viertel?", "How do other cafés in the area advertise?"),
              status: "active", progress: t("Zwei Cafés werben neu mit Frühstück am Sonntag", "Two cafés now advertise Sunday breakfast"), doneWhen: "", evidence: "", agent: "konkurrenz",
              plan: .weekly(1, "09:00"), nextRun: ago(-60), lastRun: ago(50)),
         Goal(id: 44, title: t("Sommerkarte bis Mai fertig", "Summer menu ready by May"), description: t("Acht neue Gerichte mit Preisen, Karte und Ankündigung.", "Eight new dishes with prices, menu and announcement."),
              status: "active", progress: t("Zwölf Ideen liegen vor, die Preise werden gerechnet", "Twelve ideas are in, prices are being worked out"), doneWhen: t("die Karte ist druckfertig", "the menu is ready to print"), evidence: "", origin: "operator", agent: nil, plan: nil, lastRun: ago(1),
              steps: [GoalSection(title: t("Ideen und Trends sammeln", "Collect ideas and trends"), agent: "rechercheur", status: "done"),
                      GoalSection(title: t("Preise ausrechnen", "Work out the prices"), agent: "analyst", status: "open"),
                      GoalSection(title: t("Texte für die Karte", "Texts for the menu"), agent: "texter", status: "open"),
                      GoalSection(title: t("Ankündigung vorbereiten", "Prepare the announcement"), agent: nil, status: "open")],
              questions: [GoalQuestion(question: t("Wie viel darf ein Hauptgericht höchstens kosten?", "What may a main course cost at most?"), options: ["14 €", "17 €", "20 €"], answer: "")]),
         Goal(id: 43, title: t("Neue Lieferanten für Hafermilch finden", "Find new oat milk suppliers"), description: t("Drei Angebote vergleichen.", "Compare three offers."),
              status: "completed", progress: t("Erledigt, spart 38 € im Monat", "Done, saves €38 a month"), doneWhen: "", evidence: "", agent: "rechercheur", plan: nil, lastRun: ago(200))]
    }
    var goalReports: [Int: [GoalReport]] {
        [41: [GoalReport(id: 61, agent: nil, status: "ok", text: t("Fünf Tage in Folge lag der Schnitt über 40. Der Aushang am Eingang hat mehr gebracht als die Beiträge.", "The average was above 40 for five days in a row. The notice at the door did more than the posts."),
                         reached: t("Kasse Montag bis Freitag: 41, 39, 44, 43, 43", "Till Monday to Friday: 41, 39, 44, 43, 43"), createdAt: ago(3))],
         42: [GoalReport(id: 62, agent: "konkurrenz", status: "ok", text: t("Neu seit letzter Woche:\n\n- Zwei Cafés bewerben Frühstück am Sonntag ab 9 Uhr.\n- Eines verlost Gutscheine über Instagram.\n\nVorschlag: euer Sonntagsfrühstück früher ankündigen, am besten donnerstags.",
                                                                       "New since last week:\n\n- Two cafés advertise Sunday breakfast from 9.\n- One gives away vouchers on Instagram.\n\nSuggestion: announce your Sunday breakfast earlier, ideally on Thursdays."), createdAt: ago(50))]]
    }

    static func revenue(german: Bool) -> String {
        german ? """
        Im November waren es **18.420 €**, das sind 6 % mehr als im Oktober.

        | Monat | Umsatz | Gäste |
        | --- | --- | --- |
        | September | 16.980 € | 1.310 |
        | Oktober | 17.390 € | 1.355 |
        | November | 18.420 € | 1.402 |

        Am stärksten waren die Freitage. Der Mittagstisch macht inzwischen gut ein Drittel aus.
        """ : """
        November came to **€18,420**, 6% more than October.

        | Month | Revenue | Guests |
        | --- | --- | --- |
        | September | €16,980 | 1,310 |
        | October | €17,390 | 1,355 |
        | November | €18,420 | 1,402 |

        Fridays were the strongest days. Lunch now makes up a good third.
        """
    }

    static func social(german: Bool) -> String {
        german ? """
        Die Recherche ist fertig. Das kommt bei fünf etablierten Cafés an:

        | Format | Reaktionen | Bei uns |
        | --- | --- | --- |
        | Kurzvideo aus der Küche | 3,1-fach | täglich |
        | Team und Gäste | 1,8-fach | täglich |
        | Reine Angebote | 0,6-fach | selten |

        Das Gelernte liegt als Skill bereit, damit ich es bei jedem Beitrag nutzen kann. Geplant sind **zwei Beiträge am Tag**. Der erste ist fertig und wartet auf dein Ja.
        """ : """
        The research is done. This is what works for five established cafés:

        | Format | Reactions | For us |
        | --- | --- | --- |
        | Short kitchen video | 3.1 times | daily |
        | Team and guests | 1.8 times | daily |
        | Offers only | 0.6 times | rarely |

        What I learned is ready as a skill, so I can use it for every post. The plan is **two posts a day**. The first one is finished and waits for your yes.
        """
    }

    static func website(german: Bool) -> String {
        german ? """
        Die neue Seite liegt als Vorschlag bereit. Veröffentlicht wird sie erst, wenn du sie übernimmst.

        ## Mittagstisch

        - **Oben:** die Karte der Woche mit Preisen
        - **Darunter:** Tisch reservieren, ohne Umweg
        - **Unten:** Anfahrt und Öffnungszeiten

        Jeden Montag um 8 Uhr schicke ich dir die Zahlen und sage dazu, was ich als Nächstes ändern würde.
        """ : """
        The new page is ready as a proposal. It only goes live once you accept it.

        ## Lunch

        - **Top:** this week's menu with prices
        - **Below:** book a table, no detour
        - **Bottom:** directions and opening hours

        Every Monday at 8 am I send you the numbers and tell you what I would change next.
        """
    }

    static func call(german: Bool) -> String {
        german ? """
        Die Bäckerei liefert ab jetzt **donnerstags um 7:30 Uhr**. So lief das Gespräch, 1 Minute 42:

        > **Lukas:** Hallo, hier ist Lukas, ein KI-Assistent. Ich rufe für das Café Beispiel an. Können Sie die Lieferung auf Donnerstag verschieben?
        >
        > **Bäckerei:** Donnerstag geht, dann aber erst um halb acht.
        >
        > **Lukas:** Halb acht passt. Vielen Dank.

        Der neue Termin steht im Kalender. Das ist ein Beispiel, in der Demo klingelt kein Telefon.
        """ : """
        From now on the bakery delivers on **Thursdays at 7:30 am**. This is how the call went, 1 minute 42:

        > **Lukas:** Hello, this is Lukas, an AI assistant. I am calling for Café Example. Could you move the delivery to Thursday?
        >
        > **Bakery:** Thursday works, but not before half past seven.
        >
        > **Lukas:** Half past seven is fine. Thank you.

        The new time is in the calendar. This is an example, no phone rings in the demo.
        """
    }

    func call(id: Int, conversation: Int?) -> Approval {
        Approval(id: id, conversationId: conversation, tool: "ruf_an", riskTier: "R2",
                 argumentsPreview: "{\"nummer\":\"" + t("Bäckerei Beispiel", "Example Bakery") + "\",\"anlass\":\""
                    + t("Die Brotlieferung von Mittwoch auf Donnerstag verschieben", "Move the bread delivery from Wednesday to Thursday") + "\"}",
                 reason: nil, status: "pending", geltung: "einmal", verbleibend: 1, expired: false, createdAt: now, decidedAt: nil,
                 expiresAt: now.addingTimeInterval(24 * 3600))
    }

    /// The first post: what goes online is readable before the yes.
    func post(id: Int, conversation: Int?) -> Approval {
        let text = t("Halb sieben, die ersten Brote sind im Ofen. Um acht ist die Tür offen.", "Half past six, the first loaves are in the oven. The door opens at eight.")
        return Approval(id: id, conversationId: conversation, tool: "browser_do", riskTier: "R3",
                 argumentsPreview: "{\"vorhaben\":\"" + t("Ich veröffentliche das kurze Video aus der Küche mit diesem Text.", "I will publish the short video from the kitchen with this text.") + "\",\"sitzung\":\"Social Media\",\"schritte\":[{\"art\":\"oeffne\",\"url\":\"https://example.com/cafe\"},{\"art\":\"lade_hoch\",\"datei\":\"" + t("morgens-in-der-kueche.mp4", "morning-in-the-kitchen.mp4")
                    + "\"},{\"art\":\"tippe\",\"text\":\"" + text + "\"},{\"art\":\"klicke\",\"wahl\":\"" + t("Veröffentlichen", "Publish") + "\"}]}",
                 reason: nil, status: "pending", geltung: "einmal", verbleibend: 1, expired: false, createdAt: now, decidedAt: nil,
                 expiresAt: now.addingTimeInterval(24 * 3600))
    }

    func mail(id: Int, conversation: Int?, at time: Date? = nil) -> Approval {
        Approval(id: id, conversationId: conversation, tool: "email_send", riskTier: "R2",
                 argumentsPreview: "An:      mara@example.com\nBetreff: " + t("Ihr Angebot für die neue Speisekarte", "Your quote for the new menu") + "\n\n"
                    + t("Hallo Mara,\n\nvielen Dank für die Anfrage. Die neue Speisekarte mit zwölf Fotos kostet 480 € und ist in zehn Tagen fertig.\n\nPasst der Donnerstag für ein kurzes Gespräch?\n\nViele Grüße\nCafé Beispiel",
                        "Hello Mara,\n\nthank you for your message. The new menu with twelve photos costs €480 and is ready in ten days.\n\nWould Thursday work for a short call?\n\nBest regards\nCafé Example"),
                 reason: nil, status: "pending", geltung: "einmal", verbleibend: 1, expired: false, createdAt: time ?? now, decidedAt: nil,
                 expiresAt: now.addingTimeInterval(24 * 3600))
    }

    var approvals: [Approval] {
        [post(id: 43, conversation: nil), mail(id: 41, conversation: 2, at: ago(0.2)),
         Approval(id: 42, conversationId: 2, tool: "browser_do", riskTier: "R3",
                  argumentsPreview: "{\"vorhaben\":\"" + t("Ich bestelle die Servietten, die du im Warenkorb hast.", "I will order the napkins you have in the basket.") + "\",\"sitzung\":\"" + t("Bestellung", "Order") + "\",\"zahlung\":{\"karte\":1,\"haendler\":\"example.com\",\"betrag\":38.9,\"waehrung\":\"EUR\"},\"schritte\":[{\"art\":\"oeffne\",\"url\":\"https://example.com/warenkorb\"},{\"art\":\"klicke\",\"wahl\":\"" + t("Zahlungspflichtig bestellen", "Place order") + "\"}]}",
                  reason: nil, status: "pending", geltung: "einmal", verbleibend: 1, expired: false, createdAt: ago(0.4), decidedAt: nil,
                  expiresAt: now.addingTimeInterval(3600))]
    }

    var notices: [Notice] {
        [Notice(id: 31, betreff: t("Welcher Termin passt dir?", "Which date works for you?"),
                text: t("Der Fotograf kann Dienstag um 10 Uhr oder Mittwoch um 14 Uhr. Mittwoch ist weniger los. Was soll ich zusagen?",
                        "The photographer can come on Tuesday at 10 am or Wednesday at 2 pm. Wednesday is quieter. What should I confirm?"),
                dringend: true, status: "offen", antwort: nil, gelesen: false, createdAt: ago(1.2), erledigtAt: nil, veraltet: false, smsId: nil),
         Notice(id: 30, betreff: t("Lieferant ohne Rechnung", "Supplier without an invoice"),
                text: t("Für die Lieferung vom Montag fehlt noch die Rechnung. Ich habe freundlich nachgefragt.", "Monday's delivery still has no invoice. I asked for it politely."),
                dringend: false, status: "erledigt", antwort: t("Danke, ich kümmere mich.", "Thanks, I will take care of it."), gelesen: true, createdAt: ago(27), erledigtAt: ago(26), veraltet: false, smsId: nil)]
    }

    /// Three days as the server writes them: two quiet ones and one with a point to look at.
    var reports: [Notice] {
        [(1.0, 0, 6, 2), (2, 1, 9, 3), (3, 0, 4, 0)].enumerated().map { place, one in
            let day = ago(24 * one.0).formatted(.iso8601.year().month().day())
            let shown = german ? day.split(separator: "-").reversed().joined(separator: ".") : day
            let note = t("Am Telefon gesagt „Die Torte kostet 48 Euro.“ (nicht belegt · 48)", "Spoken on the phone “The cake costs 48 euros.” (unverified · 48)")
            let facts = ReportFacts(day: day, toCheck: one.1, notes: one.1 == 0 ? [] : [note], actions: one.3 / 2, approvals: one.3 / 2,
                                    chats: one.2, callsIn: one.3, callsOut: 0, requests: one.3 / 2, modelCalls: one.2 * 3)
            return Notice(id: 20 + place, betreff: t("Tagesbericht \(shown)", "Daily report \(shown)"),
                          text: t("Tagesbericht für \(shown)\n\nAntworten im Website-Chat \(facts.chats) · Anrufe \(facts.callsIn)\n\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard.",
                                  "Daily report for \(shown)\n\n\(facts.chats) website chat replies · calls \(facts.callsIn)\n\nGenerated from database records without a model call. See the dashboard for details."),
                          dringend: false, status: "offen", antwort: nil, gelesen: false, createdAt: ago(24 * one.0 - 12), erledigtAt: nil, veraltet: false, smsId: nil, report: facts)
        }
    }

    var conversations: [ConversationDetail] {
        [ConversationDetail(id: 1, title: t("Wie viel Umsatz hatten wir im November?", "How much revenue did we have in November?"), createdAt: ago(3), messages: [
            Message(id: 11, conversationId: 1, role: .user, content: t("Wie viel Umsatz hatten wir im November?", "How much revenue did we have in November?"), createdAt: ago(3), steps: nil),
            Message(id: 12, conversationId: 1, role: .assistant, content: Self.revenue(german: german), createdAt: ago(2.99), steps: [
                WorkStep(tool: "gedanke", result: t("Die Frage lässt sich aus den gespeicherten Zahlen beantworten.", "The stored numbers answer this.")),
                WorkStep(tool: "lese_website_kennzahlen", input: "{\"monate\":3}", result: t("Drei Monate gelesen", "Read three months"), ms: 640),
            ]),
        ]),
        ConversationDetail(id: 2, title: t("Angebot für Mara und die Bestellung", "Quote for Mara and the order"), createdAt: ago(5), messages: [
            Message(id: 21, conversationId: 2, role: .user, content: t("Schreib Mara ein Angebot und bestell das Druckerpapier nach.", "Write Mara a quote and reorder the printer paper."), createdAt: ago(5), steps: nil),
            Message(id: 22, conversationId: 2, role: .assistant, content: t("Beides ist vorbereitet. Das Angebot und die Bestellung über 38,90 € gehen erst raus, wenn du zustimmst.",
                                                                          "Both are prepared. The quote and the order for €38.90 only go out once you agree."), createdAt: ago(4.98), steps: [
                WorkStep(tool: "email_search", input: "{\"query\":\"Mara\"}", result: t("1 Treffer", "1 result"), ms: 820),
                WorkStep(tool: "email_send", input: "{\"to\":\"mara@example.com\"}", result: t("Wartet auf deine Freigabe.", "Waiting for your approval."), ok: false, ms: 90),
                WorkStep(tool: "browser_do", input: "{\"sitzung\":\"Bestellung\"}", result: t("Wartet auf deine Freigabe.", "Waiting for your approval."), ok: false, ms: 110),
            ]),
        ])]
    }
}
