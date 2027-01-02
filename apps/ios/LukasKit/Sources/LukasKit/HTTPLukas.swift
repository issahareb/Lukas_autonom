// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Requests to one server, all with the same words about who is asking.
final class ServerLine: Sendable {
    let address: ServerAddress
    let transport = Transport()
    private let headers: [String: String]

    init(address: ServerAddress, code: String?, language: String, zone: TimeZone? = nil) {
        self.address = address
        var headers = ["Accept-Language": language, "Accept": "application/json"]
        if let code { headers["Authorization"] = "Bearer \(code)" }
        if let zone { headers["X-Time-Zone"] = zone.identifier }
        self.headers = headers
    }

    deinit { transport.close() }

    func request(_ method: String, _ path: String, query: [String: String] = [:]) -> URLRequest {
        var request = URLRequest(url: address.api(path, query: query))
        request.httpMethod = method
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }

    func answer(_ method: String, _ path: String, query: [String: String] = [:], body: [String: Any]? = nil,
                limit: Int = 24 * 1024 * 1024) async throws -> (HTTPURLResponse, Data) {
        var request = request(method, path, query: query)
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (head, data) = try await transport.load(request, limit: limit)
        try Self.check(head, data)
        return (head, data)
    }

    func call(_ method: String, _ path: String, query: [String: String] = [:], body: [String: Any]? = nil,
              limit: Int = 24 * 1024 * 1024) async throws -> Data {
        try await answer(method, path, query: query, body: body, limit: limit).1
    }

    func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T {
        try Self.decoded(T.self, await call("GET", path, query: query))
    }

    static func check(_ head: HTTPURLResponse, _ data: Data) throws {
        switch head.statusCode {
        case 200..<300: return
        case 401: throw LukasError.unauthorized
        case 300..<400: throw LukasError.notLukas
        default: throw LukasError.server(status: head.statusCode, message: reason(in: data))
        }
    }

    static func reason(in data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        let text = (object["detail"] as? String) ?? (object["error"] as? String)
        return text.map { String($0.prefix(500)) }
    }

    static func decoded<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do { return try LukasCoding.decoder.decode(type, from: data) }
        catch { throw LukasError.notLukas }
    }
}

/// The few editable fields in Settings. Other setup fields stay on the personal server.
public struct ProfileDraft: Equatable, Sendable {
    public var name: String
    public var about: String
    public var company: String
    public var website: String

    public init(name: String = "", about: String = "", company: String = "", website: String = "") {
        self.name = name
        self.about = about
        self.company = company
        self.website = website
    }

    public var trimmed: Self {
        func trim(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
        return Self(name: trim(name), about: trim(about), company: trim(company), website: trim(website))
    }

    private var fields: [String: String] {
        ["name": name, "ueber": about, "firma": company, "website": website]
    }

    /// Omission preserves another edit, an explicitly cleared text removes that value.
    func changes(from original: Self) -> [String: String] {
        let previous = original.trimmed.fields
        return trimmed.fields.filter { previous[$0.key] != $0.value }
    }

    static func read(_ data: Data, confirming changes: [String: String]? = nil) throws -> Self {
        // A new installation returns an explicit null. A missing key or incomplete
        // response must never be treated as an empty profile ready for editing.
        struct Reply: Decodable {
            enum Key: String, CodingKey { case profil, name, ueber, firma, website }
            let profile: ProfileDraft?
            init(from decoder: any Decoder) throws {
                let reply = try decoder.container(keyedBy: Key.self)
                if try reply.decodeNil(forKey: .profil) { profile = nil; return }
                let fields = try reply.nestedContainer(keyedBy: Key.self, forKey: .profil)
                func text(_ key: Key) throws -> String { try fields.decode(String?.self, forKey: key) ?? "" }
                profile = try ProfileDraft(name: text(.name), about: text(.ueber), company: text(.firma), website: text(.website))
            }
        }
        let profile = try ServerLine.decoded(Reply.self, data).profile
        guard let changes else { return profile ?? Self() }
        guard let profile else { throw LukasError.notLukas }
        let confirmed = profile.trimmed.fields
        guard changes.allSatisfy({ confirmed[$0.key] == $0.value }) else { throw LukasError.notLukas }
        return profile
    }
}

/// The chat that was read last, with the server's mark for exactly this state.
private final class OpenedChat: @unchecked Sendable {
    private let lock = NSLock()
    private var last: (mark: String, detail: ConversationDetail)?

    func read(_ id: Int) -> (mark: String, detail: ConversationDetail)? { lock.withLock { last?.detail.id == id ? last : nil } }
    func keep(_ detail: ConversationDetail, mark: String?) { lock.withLock { last = mark.map { ($0, detail) } } }
}

/// The user's own Lukas, over the same private API the dashboard uses. The hosted Lukas speaks it
/// too: there the code is the session of the account.
public final class HTTPLukas: LukasService {
    public var address: ServerAddress { line.address }
    public var isDemo: Bool { false }
    private let line: ServerLine
    private let opened = OpenedChat()
    private var transport: Transport { line.transport }

    /// `zone` only for the hosted Lukas. A server of one's own knows where its owner lives.
    public init(address: ServerAddress, code: String, language: String, zone: TimeZone? = nil) {
        line = ServerLine(address: address, code: code, language: language, zone: zone)
    }

    // MARK: Requests

    private func request(_ method: String, _ path: String) -> URLRequest { line.request(method, path) }
    private func call(_ method: String, _ path: String, query: [String: String] = [:], body: [String: Any]? = nil,
                      limit: Int = 24 * 1024 * 1024) async throws -> Data {
        try await line.call(method, path, query: query, body: body, limit: limit)
    }
    private func get<T: Decodable>(_ path: String, query: [String: String] = [:]) async throws -> T { try await line.get(path, query: query) }
    private func decoded<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T { try ServerLine.decoded(type, data) }

    /// A personal server stores reviewed facts as external memories with their source.
    /// It takes a long list in parts and says after each how many it has seen.
    public func importMemories(_ draft: MemoryDraft, from source: OtherAI, sent: @MainActor (Int) -> Void = { _ in }) async throws -> Int {
        let provider = source.name?.lowercased() ?? "sonstige"
        struct Reply: Decodable { let gespeichert: Int }
        var saved = 0, seen = 0
        for part in draft.parts {
            let entries = part.map { ["inhalt": $0, "kategorie": "personal"] }
            let data = try await call("POST", "/lukas/erinnerungen/import", body: ["eintraege": entries, "anbieter": provider])
            let new = try decoded(Reply.self, data).gespeichert
            guard (0...entries.count).contains(new) else { throw LukasError.notLukas }
            saved += new
            seen += part.count
            await sent(seen)
        }
        return saved
    }

    // MARK: State

    public func status() async throws -> LukasStatus { try await get("/lukas/status") }
    public func profile() async throws -> ProfileDraft {
        try ProfileDraft.read(await call("GET", "/lukas/einrichtung"))
    }
    public func saveProfile(_ draft: ProfileDraft, replacing original: ProfileDraft) async throws -> ProfileDraft {
        let changes = draft.changes(from: original)
        guard !changes.isEmpty else { return original }
        let data = try await call("PUT", "/lukas/profil", body: changes)
        return try ProfileDraft.read(data, confirming: changes)
    }
    public func wear(accent hex: UInt32) async throws { _ = try await call("PUT", "/lukas/betrieb", body: ["farbe": Accent.text(hex)]) }
    public func comfort() async throws -> LukasStatus.Feeling? { try JSONDecoder().decode(LukasStatus.Feeling.self, from: try await call("POST", "/lukas/comfort")) }
    public func ring(_ ticket: String) async throws { _ = try await call("PUT", "/lukas/push", body: ["ticket": ticket]) }
    public func ring(_ ticket: String, whenAnsweredIn conversation: Int) async throws {
        _ = try await call("POST", "/lukas/push/follow", body: ["ticket": ticket, "conversation": conversation])
    }
    public func waiting() async throws -> Waiting { try await get("/lukas/wartet") }
    private struct UnreadMail: Decodable { let unread: Int?; let source: String? }

    public func homeUnreadMail(cloud: Bool) async throws -> (count: Int, gmail: Bool)? {
        let reply: UnreadMail = try await get(cloud ? "/cloud/mailbox/unread" : "/lukas/home/unread-mail")
        guard let count = reply.unread, count > 0 else { return nil }
        return (count, reply.source == "gmail")
    }

    public func startHints() async throws -> StartHints { try await get("/lukas/prompt-suggestions") }
    public func brain() async throws -> Brain { try await get("/lukas/gehirn") }

    public func providers() async throws -> [AIProvider] {
        struct Overview: Decodable {
            struct Access: Decodable { var id: String; var name: String; var verbunden: Bool; var basisUrl: String? }
            struct Server: Decodable { var id: String; var name: String }
            var zugaenge: [Access]
            var server: [Server]?
            var research: [Server]?
        }
        let overview: Overview = try await get("/lukas/ki/zugaenge")
        return overview.zugaenge.filter(\.verbunden).map { access in
            // An endpoint of one's own on the home network is not another company.
            let own = access.basisUrl.flatMap { URLComponents(string: $0)?.host }.map(ServerAddress.isPrivate) ?? false
            return AIProvider(id: access.id, name: access.name, own: own)
        } + (overview.server ?? []).map { AIProvider(id: $0.id, name: $0.name, own: true) }
          + (overview.research ?? []).map { AIProvider(id: $0.id, name: $0.name, own: false) }
    }

    public func openVoice(_ sdp: String) async throws -> VoiceConnection {
        try ServerLine.decoded(VoiceConnection.self, await call("POST", "/lukas/live-session", body: ["sdp": sdp]))
    }

    public func closeVoice(_ connection: VoiceConnection) async {
        // An unanswered end is tried again. Otherwise the session runs until the server's own limit.
        for wait in [0, 2, 5] {
            try? await Task.sleep(for: .seconds(wait))
            do { _ = try await call("POST", "/lukas/live-session/\(connection.sessionId)/close", body: ["closeToken": connection.closeToken]); return }
            catch LukasError.server(status: 404, message: _) { return }
            catch {}
        }
    }

    public func models() async throws -> [ModelProvider] {
        struct Catalog: Decodable {
            struct Model: Decodable { var id: String; var name: String; var denken: [String]?; var ohneWerkzeuge: Bool? }
            struct Provider: Decodable { var id: String; var name: String; var verbunden: Bool; var modelle: [Model]; var fehler: String? }
            var anbieter: [Provider]
        }
        let catalog: Catalog
        do { catalog = try await get("/lukas/modelle") } catch LukasError.server(status: 404, message: _) { return [] }
        return catalog.anbieter.filter(\.verbunden).map { provider in
            // Lukas works with tools. A model without them could only talk.
            ModelProvider(id: provider.id, name: provider.name, models: provider.modelle.filter { $0.ohneWerkzeuge != true }.map { model in
                // A depth this app does not know yet is left out, the model stays.
                .init(id: "\(provider.id):\(model.id)", name: model.name, depths: (model.denken ?? []).compactMap(ThinkingDepth.init))
            }, problem: provider.fehler)
        }
    }

    public func usage(since midnight: Date) async throws -> UsageToday? {
        do { return try await get("/lukas/limits", query: ["since": midnight.formatted(.iso8601)]) }
        catch LukasError.server(status: 404, message: _) { return nil }
    }
    public func enter(balance usd: Double, for account: String) async throws {
        _ = try await call("PUT", "/lukas/limits/credit/\(account)", body: ["usd": usd])
    }

    // MARK: Goals

    public func goals() async throws -> [Goal] { try await get("/lukas/goals") }
    public func reports(goal: Int) async throws -> [GoalReport] { try await get("/lukas/goals/\(goal)/reports") }
    public func save(goal: GoalDraft, as id: Int?) async throws -> Goal {
        var body = goal.body()
        // A new goal begins at once. One with a rhythm begins at its time.
        if id == nil, goal.plan == nil { body["start"] = true }
        return try decoded(Goal.self, await call(id == nil ? "POST" : "PATCH", "/lukas/goals" + (id.map { "/\($0)" } ?? ""), body: body))
    }
    public func move(goal: Int, _ step: GoalStep) async throws -> Goal {
        try decoded(Goal.self, await call("PATCH", "/lukas/goals/\(goal)", body: ["status": step.status]))
    }
    public func run(goal: Int) async throws -> Goal { try decoded(Goal.self, await call("POST", "/lukas/goals/\(goal)/run")) }
    public func answer(goal: Int, _ answers: [String]) async throws -> Goal {
        try decoded(Goal.self, await call("POST", "/lukas/goals/\(goal)/answers", body: ["answers": answers]))
    }
    public func delete(goal: Int) async throws { _ = try await call("DELETE", "/lukas/goals/\(goal)") }
    public func agents() async throws -> [Agent] { try await get("/lukas/agents") }

    // MARK: Browser

    public func watchBrowser(_ session: String, seen: String?) async throws -> BrowserView {
        var body: [String: Any] = ["sitzung": session]
        if let seen { body["stand"] = seen }
        return try decoded(BrowserView.self, await call("POST", "/lukas/browser/sicht", body: body))
    }
    public func takeBrowser(_ session: String, width: Double, height: Double) async throws -> BrowserView {
        try decoded(BrowserView.self, await call("POST", "/lukas/browser/uebernahme", body: ["sitzung": session, "an": true, "breite": width, "hoehe": height]))
    }
    public func returnBrowser(_ session: String) async throws { _ = try await call("POST", "/lukas/browser/uebernahme", body: ["sitzung": session, "an": false]) }
    public func operateBrowser(_ session: String, _ inputs: [BrowserInput]) async throws -> BrowserView {
        try decoded(BrowserView.self, await call("POST", "/lukas/browser/eingabe", body: ["sitzung": session, "eingaben": inputs.map(\.body)]))
    }

    // MARK: Conversations

    public func opensGoogle() async throws -> Bool {
        struct Rights: Decodable { var open: Bool }
        // An older server, and the hosted one, have no such rule.
        do { let rights: Rights = try await get("/lukas/google"); return rights.open } catch LukasError.server(status: 404, message: _) { return true }
    }

    public func conversations() async throws -> [Conversation] { try await get("/anthropic/conversations") }

    public func createConversation(title: String) async throws -> Conversation {
        try decoded(Conversation.self, await call("POST", "/anthropic/conversations", body: ["title": title]))
    }

    /// While Lukas works the app asks every few seconds. A server that sees nothing new says so without sending the chat again.
    public func conversation(_ id: Int) async throws -> ConversationDetail {
        var request = request("GET", "/anthropic/conversations/\(id)")
        let before = opened.read(id)
        if let before { request.setValue(before.mark, forHTTPHeaderField: "If-None-Match") }
        let (head, data) = try await transport.load(request, limit: 24 * 1024 * 1024)
        if head.statusCode == 304, let before { return before.detail }
        try ServerLine.check(head, data)
        let detail = try decoded(ConversationDetail.self, data)
        opened.keep(detail, mark: head.value(forHTTPHeaderField: "ETag"))
        return detail
    }
    public func deleteConversation(_ id: Int) async throws { _ = try await call("DELETE", "/anthropic/conversations/\(id)") }
    public func see(message: Int, in conversation: Int) async throws {
        _ = try await call("POST", "/anthropic/conversations/\(conversation)/seen", body: ["messageId": message])
    }

    public func send(_ message: OutgoingMessage, to conversation: Int) -> AsyncThrowingStream<ChatEvent, any Error> {
        var body: [String: Any] = [
            "content": message.text, "attachmentIds": message.approval == nil ? message.attachments : [Int](),
            "sprache": message.language, "frontier": true, "grafiken": true,
        ]
        if let approval = message.approval { body["freigabe"] = approval }
        if let notice = message.notice { body["meldung"] = notice }
        if message.hasWaited { body["gewartet"] = true }
        if let model = message.choice.model { body["modell"] = model }
        if let depth = message.choice.depth { body["denktiefe"] = depth.rawValue }
        var request = request("POST", "/anthropic/conversations/\(conversation)/messages")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue(message.turn.uuidString.lowercased(), forHTTPHeaderField: "X-Lukas-Turn")
        request.setValue("1", forHTTPHeaderField: "X-Lukas-Reply-Preview")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let ready = request
        return AsyncThrowingStream { continuation in
            let work = Task { [line] in
                do {
                    let (head, pieces) = try await line.transport.open(ready)
                    guard head.statusCode == 200 else {
                        var data = Data()
                        for try await piece in pieces where data.count < 64_000 { data.append(piece) }
                        try ServerLine.check(head, data)
                        throw LukasError.notLukas
                    }
                    var lines = LineSplitter()
                    for try await piece in pieces {
                        for line in lines.add(piece) {
                            for event in ChatEvent.parse(line: line) { continuation.yield(event) }
                        }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in work.cancel() }
        }
    }

    public func stop(conversation: Int, turn: UUID?) async throws {
        var request = request("POST", "/anthropic/conversations/\(conversation)/stop")
        if let turn { request.setValue(turn.uuidString.lowercased(), forHTTPHeaderField: "X-Lukas-Turn") }
        let (head, data) = try await transport.load(request, limit: 64_000)
        try ServerLine.check(head, data)
    }

    public func add(_ text: String, key: UUID, to conversation: Int, language: String) async throws {
        _ = try await call("POST", "/anthropic/conversations/\(conversation)/add", body: ["key": key.uuidString.lowercased(), "content": text, "sprache": language])
    }

    public func correct(_ text: String, key: UUID, to conversation: Int, turn: UUID, language: String) async throws {
        _ = try await call("POST", "/anthropic/conversations/\(conversation)/add", body: [
            "key": key.uuidString.lowercased(), "content": text, "sprache": language,
            "turn": turn.uuidString.lowercased(), "priority": true
        ])
    }

    public func rate(message: Int, in conversation: Int, good: Bool, note: String) async throws {
        _ = try await call("POST", "/anthropic/conversations/\(conversation)/messages/\(message)/feedback", body: ["gut": good, "notiz": note])
    }

    // MARK: Frontier card

    private struct CardAnswer: Decodable { var karte: FrontierCard? }

    public func frontierCard(in conversation: Int) async throws -> FrontierCard? {
        let answer: CardAnswer = try await get("/anthropic/conversations/\(conversation)/frontier")
        return answer.karte
    }

    public func decideFrontier(_ card: FrontierCard, in conversation: Int, allow: Bool, model: String?, language: String) async throws -> FrontierCard? {
        var body: [String: Any] = ["karte": card.id, "erlauben": allow, "sprache": language]
        if let model { body["modell"] = model }
        return try decoded(CardAnswer.self, await call("POST", "/anthropic/conversations/\(conversation)/frontier", body: body)).karte
    }

    // MARK: Decisions

    public func actionReviews(in conversation: Int) async throws -> [ActionReview] {
        guard conversation > 0 else { return [] }
        let cards: [ActionReview] = try await get("/lukas/aktionen/chat/\(conversation)")
        guard cards.allSatisfy({ $0.conversation == conversation && $0.id > 0 && !$0.revision.isEmpty }) else { throw LukasError.notLukas }
        return cards
    }

    public func review(_ action: ActionReview, as outcome: ReviewOutcome) async throws {
        guard action.id > 0, action.conversation > 0 else { throw LukasError.notLukas }
        struct Receipt: Decodable { let id: Int; let conversation: Int; let outcome: ReviewOutcome }
        var body: [String: Any] = ["revision": action.revision, "tool": action.tool, "outcome": outcome.rawValue]
        if action.tool == "send_sms" {
            if let sms = action.smsId { body["reviewedSmsId"] = sms }
            else { body["reviewedSmsId"] = NSNull() }
        }
        let data = try await call("POST", "/lukas/aktionen/chat/\(action.conversation)/\(action.id)", body: body)
        let saved = try decoded(Receipt.self, data)
        guard saved.id == action.id, saved.conversation == action.conversation, saved.outcome == outcome else { throw LukasError.notLukas }
    }

    public func approvals(conversation: Int?) async throws -> [Approval] {
        try await get("/lukas/approvals", query: conversation.map { ["conversation": String($0)] } ?? [:])
    }

    public func decide(_ approval: Int, _ decision: ApprovalDecision) async throws -> Approval {
        try decoded(Approval.self, await call("POST", "/lukas/approvals/\(approval)/\(decision.rawValue)"))
    }

    public func decideFromNotice(_ request: Approval, _ decision: ApprovalDecision, reference: String) async throws -> Approval {
        guard decision != .task, request.matchesNotice(reference) else { throw LukasError.notLukas }
        let data = try await call("POST", "/lukas/approvals/\(request.id)/\(decision.rawValue)",
                                  body: ["notificationRef": reference])
        let saved = try decoded(Approval.self, data)
        guard saved.id == request.id, saved.notificationRef == reference,
              saved.status == (decision == .deny ? "denied" : "allowed") else { throw LukasError.notLukas }
        return saved
    }

    public func notices() async throws -> [Notice] { try await get("/lukas/meldungen") }
    public func answer(notice: Int, text: String) async throws { _ = try await call("POST", "/lukas/meldungen/\(notice)/antwort", body: ["antwort": text]) }
    public func markRead(notice: Int) async throws { _ = try await call("POST", "/lukas/meldungen/\(notice)/read") }

    public func emergencyStop() async throws -> EmergencyStop { try await get("/lukas/notstopp") }
    public func setEmergencyStop(_ active: Bool, reason: String) async throws -> EmergencyStop {
        try decoded(EmergencyStop.self, await call("POST", "/lukas/notstopp", body: ["aktiv": active, "grund": reason]))
    }

    // MARK: Files

    public func attachments(conversation: Int) async throws -> [ChatFile] { try await get("/attachments/\(conversation)") }

    public func video(of link: MediaLink) async throws -> FileToSend {
        var outbound = request("POST", "/media/export")
        outbound.httpBody = try JSONSerialization.data(withJSONObject: [
            "url": link.url.absoluteString, "format": "mp4", "authorized": true
        ] as [String: Any])
        outbound.setValue("application/json", forHTTPHeaderField: "Content-Type")
        outbound.setValue("*/*", forHTTPHeaderField: "Accept")
        outbound.timeoutInterval = 195
        let (head, data) = try await transport.load(outbound, limit: 128 * 1024 * 1024)
        return try LinkedVideo.file(head, data)
    }

    public func upload(_ files: [FileToSend], to conversation: Int) async throws -> [ChatFile] {
        let boundary = "lukas-\(UUID().uuidString)"
        var request = request("POST", "/attachments/\(conversation)")
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 300
        request.httpBody = Multipart.body(files, boundary: boundary)
        let (head, data) = try await transport.load(request, limit: 1024 * 1024)
        try ServerLine.check(head, data)
        return try decoded([ChatFile].self, data)
    }

    public func removeAttachment(_ id: Int) async throws { _ = try await call("DELETE", "/attachments/file/\(id)") }

    public func content(of attachment: ChatFile) async throws -> Data {
        try await call("GET", "/attachments/file/\(attachment.id)", limit: 160 * 1024 * 1024)
    }
}

enum Multipart {
    /// A file name comes from outside. Quotes and line breaks must not open a new header.
    static func body(_ files: [FileToSend], boundary: String) -> Data {
        var body = Data()
        for file in files {
            let name = file.name.map { "\"\\\r\n".contains($0) || $0.isNewline ? "_" : $0 }
            let type = file.mimeType.range(of: #"^[\w.+-]+/[\w.+-]+$"#, options: .regularExpression) != nil ? file.mimeType : "application/octet-stream"
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"files\"; filename=\"\(String(name))\"\r\nContent-Type: \(type)\r\n\r\n".utf8))
            body.append(file.data)
            body.append(Data("\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        return body
    }
}
