// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Observation
import SwiftUI

/// What Lukas knows, read once and kept for the small and the large picture.
@MainActor @Observable
final class BrainModel {
    private(set) var space: BrainSpace?
    private(set) var failed = false
    /// Where his head is on the page and how he looks. Set: the way into it is open.
    var entry: Entry?
    /// The large head has taken the place of the small one.
    var hidesHead = false
    struct Entry: Equatable { let head: CGRect; let expression: FaceExpression }

    /// An open view keeps what it has, because its choices are numbers of these cells.
    func load(_ app: AppState) async {
        guard entry == nil || space == nil, let service = app.service else { return }
        do {
            let brain = if let cloud = app.cloud { Brain(facts: try await cloud.facts()) } else { try await service.brain().naming("kategorie", Words.category) }
            let made = await Task.detached(priority: .userInitiated) { BrainSpace(brain) }.value
            guard entry == nil || space == nil else { return }
            space = made
            failed = false
        } catch { if !(error is CancellationError) { failed = space == nil } }
    }

    func forget() { space = nil; failed = false; entry = nil; hidesHead = false }
}

extension Brain.Node {
    var kindName: String {
        switch kind {
        case "identitaet": "Lukas"
        case "thema": t("Topic", "Thema")
        case "kategorie": t("Group", "Bereich")
        case "subjekt": t("Subject", "Wissensgebiet")
        case "aussage": t("Knowledge", "Wissen")
        case "episode": t("Experience", "Erlebnis")
        case "episodenart": t("Kind of experience", "Art von Erlebnis")
        case "tagebuch": t("Diary", "Tagebuch")
        case "meldung": t("Notification", "Meldung")
        case "ziel": t("Goal", "Ziel")
        case "strategie": t("Strategy", "Strategie")
        case "agent": t("Helper", "Helfer")
        case "mitarbeiter": t("Team", "Team")
        case "gefuehl": t("Feeling", "Gefühl")
        default: t("Memory", "Erinnerung")
        }
    }
    var color: Color { Color(uiColor: UIColor(hex: isSelf ? BrainScene.selfHex : BrainScene.hex(area))) }
}

extension Brain.Area {
    var name: String {
        switch self {
        case .memories: t("Memories", "Erinnerungen")
        case .knowledge: t("Knowledge", "Wissen")
        case .experiences: t("Experiences", "Erlebnisse")
        case .goals: t("Goals", "Ziele")
        case .people: t("Team", "Team")
        case .feelings: t("Feelings", "Gefühle")
        }
    }
    var color: Color { Color(uiColor: UIColor(hex: BrainScene.hex(self))) }
}
