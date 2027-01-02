// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import CryptoKit

enum DirectPlanError: Error, Equatable, Sendable {
    case expired, invalid, policy, limit, interrupted, unavailable, unsupported, storage, conflict

    var explanation: String {
        switch self {
        case .expired:
            t("Reconnect your ChatGPT account to continue.", "Verbinde dein ChatGPT-Konto erneut, um weiterzumachen.")
        case .invalid:
            t("Check the input or restart sign-in.", "Prüfe deine Eingabe oder starte die Anmeldung neu.")
        case .limit:
            t("ChatGPT limit reached. Check your usage before trying again.", "ChatGPT-Limit erreicht. Prüfe deinen Verbrauch vor dem nächsten Versuch.")
        case .policy:
            t("The account or this action is not permitted. Keep secrets out of the chat.", "Das Konto oder die Aktion ist nicht freigegeben. Lass Zugangsdaten aus dem Chat.")
        case .interrupted:
            t("Interrupted. No automatic retry. Usage may already count.", "Unterbrochen. Keine automatische Wiederholung. Verbrauch kann bereits angefallen sein.")
        case .unsupported:
            t("This model cannot process the selected input or tools.", "Dieses Modell unterstützt die gewählte Eingabe oder die Werkzeuge nicht.")
        case .storage:
            t("Unlock the iPhone. Local data could not be read or saved.", "Entsperre dein iPhone. Lokale Daten konnten nicht gelesen oder gesichert werden.")
        case .conflict:
            t("The connection changed. Reopen the direct chat.", "Die Verbindung hat sich geändert. Öffne den Direktchat erneut.")
        case .unavailable:
            t("OpenAI is currently unreachable. Nothing was forwarded to another provider.", "OpenAI ist gerade nicht erreichbar. Es wurde kein anderer Anbieter beauftragt.")
        }
    }
}

struct DirectPlanMessage: Identifiable, Codable, Sendable {
    let id: UUID
    let turn: UUID
    let user: Bool
    let text: String
}

struct DirectPlanMemory: Identifiable, Codable, Sendable {
    let id: UUID
    let text: String
}

struct DirectPlanUsage: Codable, Sendable {
    var calls = 0
    var steps = 0
    var subagents = 0
    var inputTokens = 0
    var outputTokens = 0
    var unmeasured = 0
    var seconds: Double = 0
}

// One protected journal per Lukas profile. No photos, provider credentials,
// authorization links, reasoning, tool inputs or raw network responses.
struct DirectPlanArchive: Codable {
    let binding: String
    var messages: [DirectPlanMessage] = []
    var memories: [DirectPlanMemory] = []
    var usage = DirectPlanUsage()
    var unfinished = false
}

struct DirectPlanStore {
    let scope: String

    private var directory: URL {
        URL.applicationSupportDirectory.appendingPathComponent("DirectPlan", isDirectory: true)
    }
    private var file: URL { directory.appendingPathComponent(scope + ".json", isDirectory: false) }

    func read(for identity: DirectPlanIdentity) throws -> DirectPlanArchive {
        guard FileManager.default.fileExists(atPath: file.path) else {
            return DirectPlanArchive(binding: identity.binding)
        }
        let data = try Data(contentsOf: file)
        let archive = try JSONDecoder().decode(DirectPlanArchive.self, from: data)
        guard archive.binding == identity.binding else {
            // Never disclose a previous ChatGPT profile to another registration.
            try erase()
            return DirectPlanArchive(binding: identity.binding)
        }
        return archive
    }

    func write(_ archive: DirectPlanArchive) throws {
        var folder = directory
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.complete])
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try folder.setResourceValues(resources)
        let data = try JSONEncoder().encode(archive)
        try data.write(to: file, options: [.atomic, .completeFileProtection])
    }

    func erase() throws {
        do { try FileManager.default.removeItem(at: file) }
        catch let error as CocoaError where error.code == .fileNoSuchFile { return }
    }
}
