// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// Lukas asks for a hand in his browser: a sign-in, a code, a payment.
public struct Handover: Equatable, Identifiable, Sendable {
    public enum Kind: String, Sendable { case anmeldung, code, captcha, zahlung, angaben }
    public var id: String
    public var session: String
    public var reason: String
    public var kind: Kind
    /// Where the browser opens when nothing is open yet.
    public var page: String?

    /// Cloud handoffs are ephemeral cards. Never open a user-provided address here.
    public init?(card: FrontierCard) {
        guard card.grund == "browser-help", card.isOpen, UUID(uuidString: card.id) != nil else { return nil }
        id = card.id
        session = "cloud-" + card.id
        reason = card.bisher
        kind = .angaben
        page = nil
    }

    /// Only the tool for it can ask. Ordinary output that looks alike is never treated as a request.
    public init?(step: WorkStep, conversation: Int?) {
        guard step.ok, step.tool == "browser_uebergabe", let conversation, let answer = JSONValue(parsing: step.result),
              answer["surface"]?.string == "lukas-browser", answer["conversationId"] == .number(String(conversation)),
              let id = answer["id"]?.string, let session = answer["sitzung"]?.string, let reason = answer["grund"]?.string,
              [id, session, reason].allSatisfy({ !$0.isEmpty && $0.count <= 300 }) else { return nil }
        self.id = id
        self.session = session
        self.reason = reason
        kind = answer["art"]?.string.flatMap(Kind.init) ?? .angaben
        page = answer["seite"]?.string.flatMap { BrowserView.site(of: $0).isEmpty ? nil : $0 }
    }
}

/// What the browser shows right now.
public struct BrowserView: Decodable, Equatable, Sendable {
    public struct Field: Decodable, Equatable, Sendable {
        public var art: String
        public var name: String
        public var geheim: Bool?
        public var optionen: [String]?
        public var gewaehlt: Int?
    }
    public var offen: Bool?
    /// The wheel went back to Lukas because nothing happened for a while.
    public var abgelaufen: Bool?
    public var fehler: String?
    public var url: String?
    public var bild: Data?
    public var stand: String?
    public var gleich: Bool?
    public var breite: Double?
    public var hoehe: Double?
    public var arbeitet: Bool?
    public var uebernommen: Bool?
    public var feld: Field?

    public init() {}

    /// An unchanged page comes without a picture. The last one stays.
    func after(_ before: BrowserView?) -> BrowserView {
        guard gleich == true, let picture = before?.bild else { return self }
        var next = self
        next.bild = picture
        return next
    }

    public var site: String { Self.site(of: url ?? "") }

    /// The name of a website as people know it. Empty for everything that is none.
    public static func site(of address: String) -> String {
        guard let parts = URLComponents(string: address), ["http", "https"].contains(parts.scheme?.lowercased() ?? ""), let host = parts.host, !host.isEmpty else { return "" }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }
}

/// One thing a hand does on the page. Places are shares of the picture, from 0 to 1.
public enum BrowserInput: Equatable, Sendable {
    case tap(x: Double, y: Double)
    case scroll(x: Double, y: Double, dx: Double, dy: Double)
    case text(String)
    case key(String)
    case choose(Int)
    case open(String)
    case reload
    case back

    var body: [String: Any] {
        func share(_ value: Double) -> Double { min(1, max(0, value)) }
        return switch self {
        case .tap(let x, let y): ["art": "klick", "x": share(x), "y": share(y)]
        case .scroll(let x, let y, let dx, let dy): ["art": "scroll", "x": share(x), "y": share(y), "dx": dx.rounded(), "dy": dy.rounded()]
        case .text(let text): ["art": "text", "text": text]
        case .key(let name): ["art": "taste", "taste": name]
        case .choose(let index): ["art": "waehle", "index": index]
        case .open(let address): ["art": "gehe", "url": address]
        case .reload: ["art": "neu"]
        case .back: ["art": "zurueck"]
        }
    }

    /// Fast scrolling becomes one request instead of twenty.
    static func add(_ next: BrowserInput, to queue: [BrowserInput]) -> [BrowserInput] {
        if case .scroll(_, _, let dx, let dy)? = queue.last, case .scroll(let x, let y, let moreX, let moreY) = next {
            return queue.dropLast() + [.scroll(x: x, y: y, dx: dx + moreX, dy: dy + moreY)]
        }
        return queue + [next]
    }
}

extension WorkStep {
    /// The browser session this step worked in. A long input may be cut off, the session is its first field.
    var browserSession: String? { Self.browserSession(tool: tool, input: input) }

    static func browserSession(tool: String, input: String) -> String? {
        guard tool == "browser_do", let found = input.range(of: #""sitzung"\s*:\s*"(?:[^"\\]|\\.)*""#, options: .regularExpression),
              let name = JSONValue(parsing: "{\(input[found])}")?["sitzung"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return String(name.prefix(200))
    }
}

/// Lukas' browser in the hand of the person. Pictures and keystrokes travel between the app and the
/// browser only: they never enter a prompt, the history or a log.
@MainActor @Observable
public final class BrowserModel {
    public enum Problem: Equatable, Sendable { case closed, refused, unreachable(LukasError) }

    public let session: String
    public private(set) var view: BrowserView?
    public private(set) var problem: Problem?
    /// The wheel went back to Lukas in the meantime.
    public private(set) var isLost = false
    public private(set) var isTaking = false

    @ObservationIgnored private let service: any LukasService
    @ObservationIgnored private var queue: [BrowserInput] = []
    @ObservationIgnored private var isSending = false
    @ObservationIgnored private var isClosed = false

    public init(service: any LukasService, session: String) {
        self.service = service
        self.session = session
    }

    // MARK: Looking

    /// Looks over Lukas' shoulder. Without a browser there is simply nothing to see.
    public func look() async -> Bool {
        do {
            view = try await service.watchBrowser(session, seen: view?.stand).after(view)
            return true
        } catch { return false }
    }

    public func watch(every pause: @MainActor () -> Duration) async {
        var failures = 0
        while !Task.isCancelled, failures < 3 {
            failures = await look() ? 0 : failures + 1
            try? await Task.sleep(for: pause() * (failures + 1))
        }
    }

    // MARK: Steering

    /// The page takes the shape of this screen, so a phone gets the phone layout.
    /// A fresh browser starts on an empty page. Then `page` opens.
    public func take(width: Double, height: Double, opening page: String? = nil) async {
        guard !isTaking else { return }
        isTaking = true
        defer { isTaking = false }
        isClosed = false
        problem = nil
        isLost = false
        do {
            let next = try await service.takeBrowser(session, width: max(320, width.rounded()), height: max(320, height.rounded()))
            if isClosed { return await giveBack() }
            if next.offen == false { problem = .closed }
            else if let page, next.site.isEmpty { send(.open(page)) }
            else { show(next) }
        } catch { problem = .unreachable(ChatModel.reason(error)) }
    }

    public func send(_ input: BrowserInput) {
        guard !isLost, !isClosed else { return }
        queue = BrowserInput.add(input, to: queue)
        guard !isSending else { return }
        isSending = true
        Task {
            while !queue.isEmpty, !isClosed {
                let batch = Array(queue.prefix(50))
                queue.removeFirst(batch.count)
                do { show(try await service.operateBrowser(session, batch)) }
                catch {
                    queue = []
                    problem = .unreachable(ChatModel.reason(error))
                }
            }
            isSending = false
        }
    }

    /// The page may still be loading after a tap, so keep looking.
    public func follow() async {
        while !Task.isCancelled, !isClosed {
            try? await Task.sleep(for: .milliseconds(900))
            guard !Task.isCancelled, !isClosed, !isLost, !isSending, !isTaking, let seen = view?.stand else { continue }
            if let next = try? await service.watchBrowser(session, seen: seen), !isSending, !isTaking { show(next) }
        }
    }

    private func show(_ next: BrowserView) {
        guard !isClosed else { return }
        if next.abgelaufen == true || (next.offen == true && next.uebernommen == false) { isLost = true; queue = []; return }
        view = next.after(view)
        problem = next.fehler == nil ? nil : .refused
    }

    /// Lukas may go on. What was typed last still arrives first.
    public func giveBack() async {
        for _ in 0..<40 where isSending && !isClosed { try? await Task.sleep(for: .milliseconds(50)) }
        isClosed = true
        queue = []
        try? await service.returnBrowser(session)
    }
}
