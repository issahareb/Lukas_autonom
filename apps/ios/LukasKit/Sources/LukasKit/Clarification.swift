// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Lukas asks back inside the conversation: one to three questions, most with answers to tap.
public struct Clarification: Equatable, Identifiable, Sendable {
    public struct Option: Equatable, Sendable {
        public var text: String
        public var note: String?
    }
    public struct Question: Equatable, Sendable {
        public var text: String
        public var options: [Option]
        /// The answer Lukas would take, counted from 1.
        public var recommended: Int?
        public var allowsMany: Bool
    }
    public var id: String
    public var questions: [Question]

    /// Only the tool for it can ask. Ordinary output that looks alike is never treated as a question.
    public init?(step: WorkStep, conversation: Int?) {
        guard step.ok, ["frage_betreiber", "mcp_call"].contains(step.tool), let conversation, let answer = JSONValue(parsing: step.result),
              answer["surface"]?.string == "lukas-rueckfrage", answer["conversationId"] == .number(String(conversation)),
              let id = answer["id"]?.string, case .array(let items)? = answer["fragen"], (1...3).contains(items.count) else { return nil }
        var questions: [Question] = []
        for item in items {
            guard let text = item["frage"]?.string, !text.isEmpty, text.count <= 500 else { return nil }
            var options: [Option] = []
            if case .array(let rows)? = item["optionen"] {
                guard rows.count <= 4 else { return nil }
                for row in rows {
                    guard let words = row.string ?? row["text"]?.string, !words.isEmpty, words.count <= 160 else { return nil }
                    options.append(Option(text: words, note: row["erklaerung"]?.string.map { String($0.prefix(200)) }))
                }
            }
            var recommended: Int?
            if case .number(let digits)? = item["empfohlen"] { recommended = Int(digits) }
            questions.append(Question(text: text, options: options, recommended: recommended, allowsMany: item["mehrfach"] == .bool(true)))
        }
        self.id = id
        self.questions = questions
    }

    /// The wording Lukas knows from the dashboard.
    public static func reply(_ answers: [String], language: String) -> String {
        (language == "de" ? "Antwort auf deine Rückfrage:\n" : "Answer to your follow-up question\n")
            + answers.enumerated().map { "\($0.offset + 1). \(language == "de" ? "Antwort: " : "")\($0.element)" }.joined(separator: "\n")
    }

    /// The answers inside such a reply, without the wording Lukas needs around them.
    public static func answers(in message: String) -> [String]? {
        guard let head = message.range(of: "^(Antwort auf deine Rückfrage:|Answer to your follow-up question:?)\n", options: .regularExpression) else { return nil }
        var answers: [String] = []
        for line in message[head.upperBound...].split(separator: "\n", omittingEmptySubsequences: false) {
            if let start = line.range(of: "^[0-9]\\. (Antwort: )?", options: .regularExpression) { answers.append(String(line[start.upperBound...])) }
            else if !answers.isEmpty { answers[answers.count - 1] += "\n" + line }
        }
        return answers.isEmpty ? nil : answers
    }
}
