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
    private var card: FrontierCard?
    private var balance = 20.0
    /// The steps of the answer that is being written, per conversation.
    private var history: [Int: [WorkStep]] = [:]
    private var halted = EmergencyStop(aktiv: false, grund: "", geaendertAt: nil, startsperre: nil)

    public init(language: String, pace: Double = 1, now: Date = .now) {
        german = language == "de"
        self.pace = pace
        let seed = DemoSeed(german: german, now: now)
        details = Dictionary(uniqueKeysWithValues: seed.conversations.map { ($0.id, $0) })
        requests = seed.approvals
        messages = seed.notices
    }

    private func t(_ de: String, _ en: String) -> String { german ? de : en }
    private func newId() -> Int { nextId += 1; return nextId }
    private func wait(_ seconds: Double) async { if pace > 0 { try? await Task.sleep(for: .seconds(seconds * pace)) } }

    // MARK: State

    public func status() async throws -> LukasStatus {
        LukasStatus(mood: t("konzentriert", "focused"), energy: t("hoch", "high"),
                    obsession: t("die Angebote dieser Woche", "this week's quotes"),
                    note: t("Zwei Dinge brauchen noch dein Ja, der Rest läuft.", "Two things still need your yes. The rest is on track."),
                    lastActive: .now, activeGoalsCount: 3, memoriesCount: 128)
    }
    public func waiting() async throws -> Waiting {
        Waiting(gesamt: .init(meldungen: messages.filter(\.isOpen).count, freigaben: requests.filter(\.isOpen).count))
    }
    public func providers() async throws -> [AIProvider] { [] }
    public func usage(since midnight: Date) async throws -> UsageToday? {
        UsageToday(now: .now, plan: nil,
                   credits: [.init(id: "openai", name: "OpenAI", leftUsd: balance - 1.67, leftPercent: (100 * (balance - 1.67) / balance).rounded(.down), totalUsd: balance,
                                   basis: .entered, asOf: Calendar.current.date(byAdding: .day, value: -3, to: .now))],
                   today: .init(usd: 0.42, tokens: 640_000, cachedPercent: 78, unpriced: 0), running: [])
    }
    public func enter(balance usd: Double, for account: String) async throws { balance = max(usd, 2) }

    // MARK: Conversations

    public func conversations() async throws -> [Conversation] {
        details.values.sorted { $0.createdAt > $1.createdAt }.map { Conversation(id: $0.id, title: $0.title, createdAt: $0.createdAt) }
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
        let question = store(.user, message.text, in: id, about: messages.first { $0.id == message.notice })
        for file in message.attachments {
            files[id] = files[id]?.map { var row = $0; if row.id == file { row.messageId = question }; return row }
        }
        yield(.saved(messageId: question))
        yield(.round)
        yield(.model(name: "demo", ownServer: false))
        history[id] = []
        var answer: String
        let lower = message.text.lowercased()
        if message.approval != nil {
            await use(id, yield, "email_send", "{\"to\":\"mara@example.com\"}", t("Demo: Es wurde keine echte Mail verschickt.", "Demo: no real email was sent."))
            answer = t("Erledigt. In der Demo geht natürlich keine echte Mail raus. Auf deinem Server hätte Mara das Angebot jetzt im Postfach.",
                       "Done. The demo does not send a real email, of course. On your server, Mara would have the quote in the inbox now.")
        } else if let notice = messages.first(where: { $0.id == message.notice }) {
            await think(id, yield, t("Ich kenne die Meldung und sehe nach, ob noch etwas offen ist.", "I know the notification and check whether anything is still open."))
            answer = notice.isOpen ? t("Es geht um „\(notice.betreff)“: \(notice.text)\n\nIch würde Mittwoch nehmen, da ist weniger los. Antworte direkt in der Meldung, dann sage ich dem Fotografen zu.",
                       "This is about \"\(notice.betreff)\": \(notice.text)\n\nI would take Wednesday, it is quieter. Reply in the notification and I will confirm with the photographer.")
                : t("„\(notice.betreff)“ ist erledigt. Da ist nichts mehr offen.", "\"\(notice.betreff)\" is done. Nothing is open there.")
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
            \(allowed ? "Danke, ich nehme das stärkere Modell." : "Ich arbeite mit dem normalen Modell weiter.") So würde ich die nächsten vier Wochen angehen:

            ## Vier Wochen, vier Schritte

            1. **Woche 1:** Speisekarte und Fotos erneuern
            2. **Woche 2:** Mittagstisch auf der Website sichtbar machen
            3. **Woche 3:** Stammgäste per Mail einladen
            4. **Woche 4:** Zahlen ansehen und entscheiden, was bleibt

            > Das sind Beispieldaten. Mit deinem Server plane ich mit deinen echten Zahlen.
            """, """
            \(allowed ? "Thank you, I am using the stronger model." : "I am continuing with the normal model.") This is how I would approach the next four weeks:

            ## Four weeks, four steps

            1. **Week 1:** Refresh the menu and photos
            2. **Week 2:** Show the lunch offer on the website
            3. **Week 3:** Invite regulars by email
            4. **Week 4:** Look at the numbers and decide what stays

            > This is sample data. With your server I plan with your real numbers.
            """)
        } else if ["umsatz", "revenue", "sales", "zahlen", "numbers", "monat", "month"].contains(where: lower.contains) {
            await think(id, yield, t("Die Frage lässt sich aus den gespeicherten Zahlen beantworten. Dafür reicht ein kleines Modell.",
                          "The stored numbers answer this. A small model is enough for it."))
            await use(id, yield, "lese_website_kennzahlen", "{\"monate\":3}", t("Drei Monate gelesen", "Read three months"))
            answer = DemoSeed.revenue(german: german)
        } else {
            await think(id, yield, t("Eine kurze Frage. Ich antworte direkt.", "A short question. I will answer right away."))
            answer = t("Ich bin gerade in der Demo, deshalb antworte ich mit vorbereiteten Texten. Frag mich zum Beispiel nach dem **Umsatz**, nach einem **Angebot per Mail** oder nach einem **Plan** für die nächsten Wochen.\n\nMit deinem eigenen Server lese ich Mails, recherchiere, schreibe Code, plane Termine und melde mich, wenn ich dich brauche.",
                       "I am in the demo right now, so my answers are prepared texts. Ask me about **revenue**, a **quote by email** or a **plan** for the next weeks.\n\nWith your own server I read email, do research, write code, plan dates and get in touch when I need you.")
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

    func mail(id: Int, conversation: Int?) -> Approval {
        Approval(id: id, conversationId: conversation, tool: "email_send", riskTier: "R2",
                 argumentsPreview: "An:      mara@example.com\nBetreff: " + t("Ihr Angebot für die neue Speisekarte", "Your quote for the new menu") + "\n\n"
                    + t("Hallo Mara,\n\nvielen Dank für die Anfrage. Die neue Speisekarte mit zwölf Fotos kostet 480 € und ist in zehn Tagen fertig.\n\nPasst der Donnerstag für ein kurzes Gespräch?\n\nViele Grüße\nCafé Beispiel",
                        "Hello Mara,\n\nthank you for your message. The new menu with twelve photos costs €480 and is ready in ten days.\n\nWould Thursday work for a short call?\n\nBest regards\nCafé Example"),
                 reason: nil, status: "pending", geltung: "einmal", verbleibend: 1, expired: false, createdAt: now, decidedAt: nil,
                 expiresAt: now.addingTimeInterval(24 * 3600))
    }

    var approvals: [Approval] {
        [mail(id: 41, conversation: 2),
         Approval(id: 42, conversationId: 2, tool: "browser_do", riskTier: "R3",
                  argumentsPreview: "{\"sitzung\":\"" + t("Bestellung", "Order") + "\",\"zahlung\":{\"karte\":1,\"haendler\":\"example.com\",\"betrag\":38.9,\"waehrung\":\"EUR\"},\"schritte\":[{\"art\":\"oeffne\",\"url\":\"https://example.com/warenkorb\"},{\"art\":\"klicke\",\"wahl\":\"" + t("Zahlungspflichtig bestellen", "Place order") + "\"}]}",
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
