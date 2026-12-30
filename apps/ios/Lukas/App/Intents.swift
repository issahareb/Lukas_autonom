// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AppIntents
import LukasKit

/// "Ask Lukas" for Siri, Spotlight and Shortcuts. The question lands in the field, the user sends it.
struct AskLukasIntent: AppIntent {
    static let title: LocalizedStringResource = "Ask Lukas"
    static var description: IntentDescription { "Opens a new conversation with your question." }
    static let openAppWhenRun = true

    @Parameter(title: "Question") var question: String

    @MainActor func perform() async throws -> some IntentResult {
        AppState.shared.newChat()
        AppState.shared.chat?.draft = question
        return .result()
    }
}

/// Says how much waits, without what it is about: Siri may answer on a locked phone.
struct WaitingIntent: AppIntent {
    static let title: LocalizedStringResource = "What is waiting for me?"
    static var description: IntentDescription { "Says how many approvals and notifications are open." }

    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog {
        guard let service = AppState.shared.service else {
            return .result(dialog: IntentDialog(stringLiteral: t("Lukas is not connected yet.", "Lukas ist noch nicht verbunden.")))
        }
        guard let waiting = try? await service.waiting() else {
            return .result(dialog: IntentDialog(stringLiteral: t("I cannot reach Lukas right now.", "Ich erreiche Lukas gerade nicht.")))
        }
        let approvals = waiting.gesamt.freigaben, notices = waiting.gesamt.meldungen
        guard approvals + notices > 0 else { return .result(dialog: IntentDialog(stringLiteral: t("Nothing is waiting.", "Nichts wartet auf dich."))) }
        let first = approvals == 1 ? t("1 approval", "1 Freigabe") : t("\(approvals) approvals", "\(approvals) Freigaben")
        let second = notices == 1 ? t("1 notification", "1 Meldung") : t("\(notices) notifications", "\(notices) Meldungen")
        let parts = [approvals > 0 ? first : nil, notices > 0 ? second : nil].compactMap { $0 }.joined(separator: t(" and ", " und "))
        return .result(dialog: IntentDialog(stringLiteral: t("Waiting for you: \(parts).", "Auf dich warten: \(parts).")))
    }
}

struct LukasShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: AskLukasIntent(), phrases: ["Ask \(.applicationName)", "New question for \(.applicationName)"],
                    shortTitle: "Ask Lukas", systemImageName: "bubble.left")
        AppShortcut(intent: WaitingIntent(), phrases: ["What is waiting in \(.applicationName)", "What does \(.applicationName) need"],
                    shortTitle: "What is waiting?", systemImageName: "tray")
    }
}
