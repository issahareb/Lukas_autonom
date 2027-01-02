// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Splits the answer line into complete lines. A large answer arrives in several
/// pieces; a line that is cut off waits for the rest instead of being lost.
public struct LineSplitter: Sendable {
    private var rest = Data()
    public init() {}

    public mutating func add(_ data: Data) -> [String] {
        rest.append(data)
        guard let end = rest.lastIndex(of: 0x0A) else { return [] }
        let full = rest[rest.startIndex..<end]
        rest = Data(rest[rest.index(after: end)...])
        return full.split(separator: 0x0A, omittingEmptySubsequences: true).map { line in
            var line = line
            if line.last == 0x0D { line.removeLast() }
            return String(decoding: line, as: UTF8.self)
        }
    }
}

/// What the server reports while Lukas works. One line can carry several facts.
public enum ChatEvent: Equatable, Sendable {
    case saved(messageId: Int)
    /// A message written meanwhile is part of this turn now.
    case joined(key: String, messageId: Int)
    case round
    case thought(String)
    case text(String)
    /// The text so far was only an interim remark.
    case interim
    /// The answer starts over. `checking` means Lukas is checking his own claims.
    case restart(checking: Bool)
    case toolStarted(tool: String, input: String)
    case step(WorkStep)
    case modelUse(Message.ModelUse)
    case model(name: String, depth: ThinkingDepth?, ownServer: Bool)
    case frontier(FrontierCard)
    case progress(String)
    /// The plan is too small for this task, said honestly and before the answer.
    case tip(String)
    case answer(String)
    case replyPreview(ReplySuggestion)
    case failure(String)
    case done

    public static func parse(line: String) -> [ChatEvent] {
        guard line.hasPrefix("data: ") else { return [] }
        guard let object = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(6).utf8)) as? [String: Any] else { return [] }
        var events: [ChatEvent] = []
        func text(_ key: String) -> String? { object[key] as? String }
        func flag(_ key: String) -> Bool { (object[key] as? Bool) == true }
        func decode<T: Decodable>(_ key: String, as type: T.Type) -> T? {
            guard let value = object[key], JSONSerialization.isValidJSONObject(value),
                  let data = try? JSONSerialization.data(withJSONObject: value) else { return nil }
            return try? LukasCoding.decoder.decode(type, from: data)
        }
        if let id = object["savedMessageId"] as? Int { events.append(.saved(messageId: id)) }
        if let joined = object["hinzugefuegt"] as? [String: Any], let key = joined["key"] as? String, let id = joined["messageId"] as? Int { events.append(.joined(key: key, messageId: id)) }
        if object["runde"] != nil { events.append(.round) }
        if let use = decode("modelUse", as: Message.ModelUse.self), use.index > 0 { events.append(.modelUse(use)) }
        if let model = text("modell") { events.append(.model(name: model, depth: text("denktiefe").flatMap(ThinkingDepth.init), ownServer: flag("eigenerServer"))) }
        if let card = decode("frontier", as: FrontierCard.self) { events.append(.frontier(card)) }
        if let progress = text("videoProgress") { events.append(.progress(progress)) }
        if let tip = text("hinweis") { events.append(.tip(tip)) }
        if flag("neustart") { events.append(.restart(checking: text("phase") == "pruefen")) }
        if let thought = text("denken") { events.append(.thought(thought)) }
        if let delta = text("delta") { events.append(.text(delta)) }
        if flag("zwischen") { events.append(.interim) }
        if let answer = text("content") { events.append(.answer(answer)) }
        if let tool = text("tool") { events.append(.toolStarted(tool: tool, input: text("input") ?? "")) }
        if let step = decode("step", as: WorkStep.self) { events.append(.step(step)) }
        if let preview = decode("replyPreview", as: ReplySuggestion.self), preview.isValid {
            events.append(.replyPreview(preview))
        }
        if let failure = text("error") { events.append(.failure(failure)) }
        if flag("done") { events.append(.done) }
        return events
    }
}

/// The running answer, built from the events. No timers, no network: easy to test.
public struct ChatTurn: Equatable, Sendable {
    public enum Phase: Equatable, Sendable { case starting, thinking, working, writing, checking, finished }
    public enum Entry: Equatable, Hashable, Sendable {
        case thought(String)
        case remark(String)
        case step(WorkStep)
    }

    public let question: String
    public private(set) var phase: Phase = .starting
    public private(set) var savedMessageId: Int?
    public private(set) var reply = ""
    public private(set) var replyPreview: ReplySuggestion?
    public private(set) var entries: [Entry] = []
    public private(set) var runningTool: (tool: String, input: String)?
    public private(set) var modelUses: [Message.ModelUse] = []
    public private(set) var model: String?
    public private(set) var depth: ThinkingDepth?
    public private(set) var ownServer = false
    public private(set) var frontier: FrontierCard?
    public private(set) var progress = ""
    public private(set) var tip: String?
    public private(set) var failure: String?
    public private(set) var isDone = false

    /// Compute once when the turn starts, not on every streamed token.
    public let reaction: FaceExpression?

    public init(question: String) {
        self.question = question
        reaction = FaceExpression.reaction(to: question)
    }

    /// Only then does the message really exist on the server. Before that, the draft must come back.
    public var isSaved: Bool { savedMessageId != nil }

    public mutating func apply(_ event: ChatEvent) {
        // Metadata belongs only to a completed answer and must never enter the transcript.
        switch event {
        case .done, .replyPreview, .modelUse: break
        default: replyPreview = nil
        }
        switch event {
        case .saved(let id):
            savedMessageId = id
        case .joined:
            break
        case .round:
            phase = .thinking
        case .thought(let text):
            if phase == .starting { phase = .thinking }
            if case .thought(let before)? = entries.last { entries[entries.count - 1] = .thought(before + text) }
            else { entries.append(.thought(text)) }
        case .text(let text):
            phase = .writing
            reply += text
        case .interim:
            let remark = reply.trimmingCharacters(in: .whitespacesAndNewlines)
            if !remark.isEmpty { entries.append(.remark(remark)) }
            reply = ""
        case .restart(let checking):
            reply = ""
            if checking { phase = .checking }
        case .toolStarted(let tool, let input):
            phase = .working
            runningTool = (tool, input)
        case .step(let step):
            entries.append(.step(step))
            runningTool = nil
        case .modelUse(let use):
            // Helpers can complete in a different order. A replayed start cannot undo completion.
            if let i = modelUses.firstIndex(where: { $0.index == use.index }) {
                if modelUses[i].status == "running" { modelUses[i] = use }
            } else {
                modelUses.insert(use, at: modelUses.firstIndex { $0.index > use.index } ?? modelUses.count)
            }
        case .model(let name, let depth, let own):
            model = name
            self.depth = depth
            ownServer = own
        case .frontier(let card):
            frontier = card
        case .progress(let text):
            progress = text
        case .tip(let text):
            tip = text
        case .answer(let text):
            phase = .writing
            reply = text
        case .replyPreview(let proposal):
            if !reply.isEmpty, isSaved, !isDone, failure == nil { replyPreview = proposal }
        case .failure(let reason):
            failure = reason
            phase = .finished
        case .done:
            isDone = true
            phase = .finished
        }
    }

    public mutating func update(frontier card: FrontierCard?) { frontier = card }

    public static func == (a: ChatTurn, b: ChatTurn) -> Bool {
        a.question == b.question && a.phase == b.phase && a.savedMessageId == b.savedMessageId && a.reply == b.reply
            && a.entries == b.entries && a.runningTool?.tool == b.runningTool?.tool && a.runningTool?.input == b.runningTool?.input
            && a.modelUses == b.modelUses && a.depth == b.depth
            && a.model == b.model && a.ownServer == b.ownServer && a.frontier == b.frontier && a.progress == b.progress
            && a.tip == b.tip && a.failure == b.failure && a.isDone == b.isDone && a.replyPreview == b.replyPreview
    }
}
