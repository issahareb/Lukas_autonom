// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

public struct LukasStatus: Codable, Equatable, Sendable {
    public var mood: String
    public var energy: String
    public var obsession: String
    public var note: String
    public var lastActive: Date?
    public var activeGoalsCount: Int
    public var memoriesCount: Int
    /// The colour he wears, "#a9c4ff". nil: this server is older than the choice.
    public var accent: String?

    /// How he feels, and in one sentence why.
    public struct Feeling: Codable, Equatable, Sendable {
        public var mood: String
        public var energy: String
        public var note: String
    }
    public mutating func feel(_ feeling: Feeling) { mood = feeling.mood; energy = feeling.energy; note = feeling.note }
}

public struct Conversation: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var title: String
    public var createdAt: Date
    /// When the newest message was written. An older server does not say it, nor the two marks.
    public var updatedAt: Date?
    /// Lukas is working in it.
    public var running: Bool?
    /// There is an answer nobody has looked at yet.
    public var unread: Bool?
    public var pinned: Bool?

    public var isRunning: Bool { running == true }
    public var isUnread: Bool { unread == true && !isRunning }
    public var lastDate: Date { updatedAt ?? createdAt }
}

/// One entry of the work history. "gedanke" is a thought, everything else a tool.
public struct WorkStep: Codable, Equatable, Hashable, Sendable {
    public var tool: String
    public var input: String
    public var result: String
    public var ok: Bool
    public var ms: Double

    public init(tool: String, input: String = "", result: String = "", ok: Bool = true, ms: Double = 0) {
        self.tool = tool; self.input = input; self.result = result; self.ok = ok; self.ms = ms
    }

    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        tool = try box.decode(String.self, forKey: .tool)
        input = try box.decodeIfPresent(String.self, forKey: .input) ?? ""
        result = try box.decodeIfPresent(String.self, forKey: .result) ?? ""
        ok = try box.decodeIfPresent(Bool.self, forKey: .ok) ?? true
        ms = try box.decodeIfPresent(Double.self, forKey: .ms) ?? 0
    }

    public var isThought: Bool { tool == "gedanke" }
}

public struct Message: Codable, Equatable, Identifiable, Sendable {
    public enum Role: String, Codable, Sendable { case user, assistant, system }
    public var id: Int
    public var conversationId: Int
    public var role: Role
    public var content: String
    public var createdAt: Date
    public var steps: [WorkStep]?
    /// The notice this message asks about, and its subject while it still exists.
    public var noticeId: Int?
    public var noticeSubject: String?
    /// What the app said about the plan above this answer.
    public var tip: String?
    /// One dispatch within the answer. Indices are local to the turn.
    public struct ModelUse: Codable, Equatable, Sendable, Identifiable {
        public var index: Int
        public var id: Int { index }
        public var modell: String
        public var eigenerServer: Bool
        public var denktiefe: String?
        public var purpose: String
        public var status: String
        public var reason: String?
        public var tools: [String]?
    }

    /// Questions and answers share a model history when supported by the server.
    public var modell: Model?

    public struct Model: Codable, Equatable, Sendable {
        /// Provider and model.
        public var modell: String
        public var denktiefe: String?
        /// Lukas chose it himself.
        public var auto: Bool
        public var eigenerServer: Bool?
        public var uses: [ModelUse]?
        public var depth: ThinkingDepth? { denktiefe.flatMap(ThinkingDepth.init) }
    }
}

/// "/agent texter Schreib mir eine Einladung": a task for one of the agents.
public struct AgentCall: Equatable, Sendable {
    public let agent: String
    public let task: String
    public var text: String { "/agent \(agent) \(task)" }

    public init(agent: String, task: String) { self.agent = agent; self.task = task }
    public init?(_ text: String) {
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).split(maxSplits: 2, whereSeparator: \.isWhitespace)
        guard parts.count == 3, parts[0].lowercased() == "/agent" else { return nil }
        let name = parts[1].hasPrefix("@") ? parts[1].dropFirst() : parts[1]
        guard !name.isEmpty, name.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }) else { return nil }
        self.init(agent: name.lowercased(), task: String(parts[2]))
    }
}

public struct ConversationDetail: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var title: String
    public var createdAt: Date
    public var messages: [Message]
    /// Lukas is still working on this conversation, even when no line is open.
    public var laeuft: Bool?
    public var laeuftSeit: Date?
}

public struct Approval: Codable, Equatable, Identifiable, Sendable {
    public var id: Int
    public var conversationId: Int?
    public var tool: String
    public var riskTier: String
    public var argumentsPreview: String
    public var reason: String?
    public var status: String
    public var geltung: String
    public var verbleibend: Int
    public var expired: Bool
    public var createdAt: Date
    public var decidedAt: Date?
    public var expiresAt: Date
    /// Computed by the server, which knows the website and the content. Older servers leave them out.
    public var sitzung: Bool?
    public var heikel: Bool?
    public var seite: String?
    public var notificationRef: String?

    public func matchesNotice(_ reference: String, now: Date = .now) -> Bool {
        isOpen && expiresAt > now && !reference.isEmpty && notificationRef == reference
    }

    /// The notification never carries the recipient, message or arguments. Show
    /// the complete card before approving anything sensitive or unfamiliar.
    public var needsNoticeReview: Bool {
        isSensitive || !["R0", "R1", "R2"].contains(riskTier)
            || !["create_subagent", "skill_entwerfen", "schedule_goal", "plane_dauerauftrag",
                 "ruf_an", "plane_rueckruf", "email_send", "send_sms"].contains(tool)
    }

    public var isOpen: Bool { status == "pending" && !expired }

    /// The server checks this again. An unknown tier never gets a grant for several calls.
    public var offersTaskGrant: Bool {
        if let sitzung { return sitzung }
        return ["R0", "R1", "R2"].contains(riskTier) && (conversationId ?? 0) > 0
            && !["mcp_call", "email_send", "send_sms", "ruf_an", "plane_rueckruf", "firmenwissen_speichern"].contains(tool)
    }

    /// Money, contracts, access data and deleting ask for Face ID before the yes. Everything else is a tap.
    public var isSensitive: Bool {
        if let heikel { return heikel }
        // An older server does not say it. Its strictest tier stays careful, except for a page without money or a password.
        if ["R0", "R1", "R2"].contains(riskTier) { return false }
        guard tool == "browser_do" else { return true }
        return argumentsPreview.contains(#/"zahlung"|\{\{|(?i:kauf|bestell|bezahl|lösch|kündig|buy|purchase|order|pay|delete|cancel)/#)
    }
}

public enum ApprovalDecision: String, Sendable {
    case once = "allow"
    case task = "allow-auftrag"
    case deny
}

public struct Notice: Codable, Hashable, Identifiable, Sendable {
    public var id: Int
    public var betreff: String
    public var text: String
    public var dringend: Bool
    public var status: String
    public var antwort: String?
    public var gelesen: Bool?
    public var createdAt: Date
    public var erledigtAt: Date?
    public var veraltet: Bool?
    public var smsId: Int?
    /// The numbers of a daily report. Older servers leave them out.
    public var report: ReportFacts?

    public var isOpen: Bool { status == "offen" }
    var isUnsettled: Bool { (report?.toSettle ?? 0) > 0 }
    /// Automatic reports and delivery warnings accept no reply, only "read".
    public var onlyRead: Bool { smsId != nil || isDailyReport }
    /// The same rule as in the dashboard. The server checks the stored text once more.
    public var isDailyReport: Bool {
        if betreff.range(of: #"^Daily report \d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil {
            return text.hasPrefix("Daily report for \(betreff.dropFirst(13))\n")
                && text.hasSuffix("Generated from database records without a model call. See the dashboard for details.")
        }
        if betreff.range(of: #"^Tagesbericht \d{2}\.\d{2}\.\d{4}$"#, options: .regularExpression) != nil {
            return text.hasPrefix("Tagesbericht für \(betreff.dropFirst(13))\n")
                && text.hasSuffix("Erzeugt aus der Datenbank, ohne Modell. Details im Dashboard.")
        }
        return false
    }
}

/// What a daily report says, as numbers. The server reads them from the report it wrote.
public struct ReportFacts: Codable, Hashable, Sendable {
    public var day: String
    /// Points a person should look at. 0 on a quiet day.
    public var toCheck: Int
    /// Actions without a clear result. Only these wait for a person. nil: an older server.
    public var toSettle: Int?
    public var notes: [String]
    public var actions: Int
    public var approvals: Int
    public var chats: Int
    public var callsIn: Int
    public var callsOut: Int
    public var requests: Int
    public var modelCalls: Int

    /// Noon of that day, so no time zone moves it to the day before.
    public var date: Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar(identifier: .gregorian).date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }
}

public struct Waiting: Codable, Equatable, Sendable {
    public struct Total: Codable, Equatable, Sendable {
        public var meldungen: Int
        public var freigaben: Int
    }
    public var gesamt: Total
    public var count: Int { gesamt.meldungen + gesamt.freigaben }
}

public struct EmergencyStop: Codable, Equatable, Sendable {
    public var aktiv: Bool
    public var grund: String
    public var geaendertAt: Date?
    public var startsperre: String?
}

public struct ChatFile: Codable, Equatable, Identifiable, Sendable {
    public struct Origin: Codable, Equatable, Sendable {
        public var by: String
        public var kind: String
        public var script: String?
        public var film: String?
    }
    public var id: Int
    public var messageId: Int?
    public var filename: String
    public var mimeType: String
    public var sizeBytes: Int
    public var kind: String
    public var url: String
    public var origin: Origin?
    public var createdAt: Date

    public var isImage: Bool { mimeType.hasPrefix("image/") }
    public var isVideo: Bool { mimeType.hasPrefix("video/") }
}

/// The question "May a frontier model take over?" while a hard task is running.
public struct FrontierCard: Codable, Equatable, Identifiable, Sendable {
    public struct Model: Codable, Equatable, Hashable, Sendable {
        public var spec: String
        public var name: String
    }
    public var id: String
    public var grund: String
    public var bisher: String
    public var modelle: [Model]
    public var status: String
    public var bis: Date
    public var modell: String?
    /// How much of the month it will probably take, in percent. Only with a subscription.
    public var anteil: Int?

    public var isOpen: Bool { status == "offen" || status == "weiter" }
}

/// Who can see what is written in the chat. Named before the first message.
public struct AIProvider: Codable, Equatable, Hashable, Identifiable, Sendable {
    public var id: String
    public var name: String
    /// A model on the user's own server. Nothing goes to another company.
    public var own: Bool

    public init(id: String, name: String, own: Bool) { self.id = id; self.name = name; self.own = own }
}

public struct FileToSend: Equatable, Sendable {
    public var name: String
    public var mimeType: String
    public var data: Data
    public init(name: String, mimeType: String, data: Data) { self.name = name; self.mimeType = mimeType; self.data = data }
}

public struct OutgoingMessage: Equatable, Sendable {
    public var text: String
    public var attachments: [Int]
    /// Continues exactly the action that was just allowed.
    public var approval: Int?
    /// Lukas gets the content of this notice with the question.
    public var notice: Int?
    public var language: String
    public var choice: ModelChoice
    /// Written before the last answer was there. It cannot be the yes to anything in it.
    public var hasWaited: Bool
    /// Names this turn, so that "stop" never hits a newer one.
    public var turn: UUID

    public init(text: String, attachments: [Int] = [], approval: Int? = nil, notice: Int? = nil, language: String, choice: ModelChoice = ModelChoice(), hasWaited: Bool = false, turn: UUID = UUID()) {
        self.text = text; self.attachments = attachments; self.approval = approval; self.notice = notice; self.language = language; self.choice = choice; self.hasWaited = hasWaited; self.turn = turn
    }
}

public enum LukasError: Error, Equatable, Sendable {
    case unauthorized
    /// Something answers, but it is not Lukas.
    case notLukas
    case offline
    case server(status: Int, message: String?)

    /// The plan is used up for now. The message says when it goes on.
    public var isPlanLimit: Bool { if case .server(status: 402, message: _) = self { true } else { false } }
}

public enum LukasCoding {
    /// Dates arrive as 2026-12-29T10:00:00.000Z, with or without the fraction.
    public static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let box = try decoder.singleValueContainer()
            let text = try box.decode(String.self)
            if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
            if let date = try? Date(text, strategy: Date.ISO8601FormatStyle()) { return date }
            throw DecodingError.dataCorruptedError(in: box, debugDescription: "Not a date")
        }
        return decoder
    }()
}
