// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Local speech controls never submit approvals or replay an old answer.
public enum SpokenTurn {
    public static func isStop(_ text: String) -> Bool {
        let edges = CharacterSet.punctuationCharacters.union(.whitespacesAndNewlines)
        let command = text.lowercased().trimmingCharacters(in: edges)
        return ["stopp", "stop", "gespräch beenden", "end conversation"].contains(command)
    }

    public static func permitsBackground(consent: Bool, appLock: Bool, camera: Bool, elapsed: Duration, limit: Duration? = .seconds(300)) -> Bool {
        consent && !appLock && !camera && elapsed >= .zero && (limit.map { elapsed < $0 } ?? true)
    }

    public static func answer(_ messages: [Message], after id: Int, question: String) -> String? {
        let new = messages.filter { $0.id > id && $0.role != .system }
        guard new.count == 2, new[0].role == .user, new[0].content == question,
              new[1].role == .assistant, new[0].id < new[1].id,
              new[0].conversationId == new[1].conversationId,
              !new[1].content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return new[1].content
    }
}