// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

public struct ActionReview: Decodable, Identifiable, Equatable, Sendable {
    public let id: Int
    public let conversation: Int
    public let tool: String
    public let createdAt: Date
    public let revision: String
    public let smsId: Int?
}

public struct OpenExecution: Decodable, Identifiable, Sendable {
    public let id: String
    public let tool: String
    public let revision: String
    public let level: String
    public let reference: String?
    public let smsId: Int?
    public let createdAt: Date
}

public enum ReviewOutcome: String, Codable, Sendable { case done, absent }

/// Everything the app asks of Lukas. The real server and the demo both answer it,
/// so every screen of the demo is the screen of the real app.
public protocol LukasService: AnyObject, Sendable {
    var isDemo: Bool { get }

    func status() async throws -> LukasStatus
    /// The colour of his face and his light, for every device.
    func wear(accent hex: UInt32) async throws
    /// Somebody strokes his head. nil: this Lukas has no moods of his own.
    func comfort() async throws -> LukasStatus.Feeling?
    func waiting() async throws -> Waiting
    /// Everything he remembers, with its connections.
    func brain() async throws -> Brain
    func providers() async throws -> [AIProvider]
    /// What can be chosen for a message. Empty: this Lukas always decides himself.
    func models() async throws -> [ModelProvider]
    /// nil: this server is older than the app and does not know the card.
    func usage(since midnight: Date) async throws -> UsageToday?
    func enter(balance usd: Double, for account: String) async throws

    func conversations() async throws -> [Conversation]
    func createConversation(title: String) async throws -> Conversation
    func conversation(_ id: Int) async throws -> ConversationDetail
    func deleteConversation(_ id: Int) async throws
    /// The answers up to this message were looked at, on this or another device.
    func see(message: Int, in conversation: Int) async throws
    func send(_ message: OutgoingMessage, to conversation: Int) -> AsyncThrowingStream<ChatEvent, any Error>
    func stop(conversation: Int, turn: UUID?) async throws
    /// For the answer that is being written. Refused when it is too late; then the message goes out as the next one.
    func add(_ text: String, key: UUID, to conversation: Int, language: String) async throws
    func correct(_ text: String, key: UUID, to conversation: Int, turn: UUID, language: String) async throws
    func rate(message: Int, in conversation: Int, good: Bool, note: String) async throws

    func frontierCard(in conversation: Int) async throws -> FrontierCard?
    func decideFrontier(_ card: FrontierCard, in conversation: Int, allow: Bool, model: String?, language: String) async throws -> FrontierCard?

    func openExecutions() async throws -> [OpenExecution]
    func observe(_ action: OpenExecution, as outcome: ReviewOutcome) async throws
    func actionReviews(in conversation: Int) async throws -> [ActionReview]
    func review(_ action: ActionReview, as outcome: ReviewOutcome) async throws
    func approvals(conversation: Int?) async throws -> [Approval]
    func decide(_ approval: Int, _ decision: ApprovalDecision) async throws -> Approval

    func notices() async throws -> [Notice]
    func answer(notice: Int, text: String) async throws
    func markRead(notice: Int) async throws

    func goals() async throws -> [Goal]
    func reports(goal: Int) async throws -> [GoalReport]
    /// nil: a new one.
    func save(goal: GoalDraft, as id: Int?) async throws -> Goal
    func move(goal: Int, _ step: GoalStep) async throws -> Goal
    /// Starts to work on it now. The report follows.
    func run(goal: Int) async throws -> Goal
    func answer(goal: Int, _ answers: [String]) async throws -> Goal
    func delete(goal: Int) async throws
    func agents() async throws -> [Agent]

    func emergencyStop() async throws -> EmergencyStop
    func setEmergencyStop(_ active: Bool, reason: String) async throws -> EmergencyStop

    func attachments(conversation: Int) async throws -> [ChatFile]
    func upload(_ files: [FileToSend], to conversation: Int) async throws -> [ChatFile]
    func removeAttachment(_ id: Int) async throws
    func content(of attachment: ChatFile) async throws -> Data

    /// Answers the phone's half of a voice connection with the other half.
    func openVoice(_ sdp: String) async throws -> VoiceConnection
    func closeVoice(_ connection: VoiceConnection) async

    /// Lukas' browser, for the person who looks or takes the wheel.
    func watchBrowser(_ session: String, seen: String?) async throws -> BrowserView
    func takeBrowser(_ session: String, width: Double, height: Double) async throws -> BrowserView
    func returnBrowser(_ session: String) async throws
    func operateBrowser(_ session: String, _ inputs: [BrowserInput]) async throws -> BrowserView

    /// Whether a person may take a text to Google from here. An installation that works only locally says no.
    func opensGoogle() async throws -> Bool
    /// What the start page can offer.
    func startHints() async throws -> StartHints

    /// This Lukas may ring the phone when something waits, a job is done, or an answer is there.
    func ring(_ ticket: String) async throws
    /// The app goes away while he answers.
    func ring(_ ticket: String, whenAnsweredIn conversation: Int) async throws
}

extension LukasService {
    public func openExecutions() async throws -> [OpenExecution] { [] }
    public func observe(_ action: OpenExecution, as outcome: ReviewOutcome) async throws { throw LukasError.notLukas }
    public func actionReviews(in conversation: Int) async throws -> [ActionReview] { [] }
    public func review(_ action: ActionReview, as outcome: ReviewOutcome) async throws { throw LukasError.notLukas }
    public func wear(accent hex: UInt32) async throws {}
    public func comfort() async throws -> LukasStatus.Feeling? { nil }
    public func add(_ text: String, key: UUID, to conversation: Int, language: String) async throws { throw LukasError.server(status: 409, message: nil) }
    public func correct(_ text: String, key: UUID, to conversation: Int, turn: UUID, language: String) async throws {
        try await add(text, key: key, to: conversation, language: language)
    }
    public func see(message: Int, in conversation: Int) async throws {}
    public func opensGoogle() async throws -> Bool { true }
    public func startHints() async throws -> StartHints { .none }
    public func ring(_ ticket: String) async throws { throw LukasError.server(status: 404, message: nil) }
    public func ring(_ ticket: String, whenAnsweredIn conversation: Int) async throws {}
}

/// A Lukas without a browser of his own.
extension LukasService {
    public func watchBrowser(_ session: String, seen: String?) async throws -> BrowserView { throw LukasError.server(status: 404, message: nil) }
    public func takeBrowser(_ session: String, width: Double, height: Double) async throws -> BrowserView { throw LukasError.server(status: 404, message: nil) }
    public func returnBrowser(_ session: String) async throws {}
    public func operateBrowser(_ session: String, _ inputs: [BrowserInput]) async throws -> BrowserView { throw LukasError.server(status: 404, message: nil) }
}
