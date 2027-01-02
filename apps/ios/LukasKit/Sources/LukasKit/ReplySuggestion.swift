// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Only the model that saw this conversation and the latest tool results writes the
/// next message. There is deliberately no canned fallback on older servers.
public struct ReplySuggestion: Decodable, Equatable, Sendable {
    public let conversationID: Int
    public let messageID: Int
    public let text: String

    var isValid: Bool {
        conversationID > 0 && messageID > 0 && (8...240).contains(text.utf16.count)
            && text == text.trimmingCharacters(in: .whitespacesAndNewlines)
            && !text.hasPrefix("/") && !text.contains("[[") && !text.contains("]]")
            && text.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil
    }

    public func matches(_ message: Message?) -> Bool {
        guard let message, message.role == .assistant, !message.content.isEmpty else { return false }
        return isValid && message.conversationId == conversationID && message.id == messageID
            && message.content != text
    }

    /// The displayed turn and the live turn must still match when the keyboard delivers its edit.
    public func replacingSpace(_ edit: String, draft: String, current: ReplySuggestion?) -> String {
        guard edit == " ", draft.isEmpty, self == current else { return edit }
        return text
    }
}
