// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct ModelChoices {
    private let all = [
        ModelProvider(id: "openai", name: "OpenAI", models: [.init(id: "openai:big", name: "GPT Big", depths: [.low, .medium, .high]), .init(id: "openai:mini", name: "GPT Mini", depths: [])]),
        ModelProvider(id: "local", name: "My server", models: [.init(id: "local:qwen/qwen3", name: "Qwen 3", depths: [.low])]),
    ]

    @Test func aDepthStaysOnlyWhereItExists() {
        let deep = ModelChoice(depth: .high)
        #expect(all.choosing("openai:big", in: deep) == ModelChoice(model: "openai:big", depth: .high))
        #expect(all.choosing("openai:mini", in: deep) == ModelChoice(model: "openai:mini"))
        #expect(all.choosing(nil, in: deep) == deep)
        #expect(all.depths(for: nil) == ThinkingDepth.allCases && all.depths(for: "openai:mini").isEmpty)
    }

    @Test func theSearchNeedsEveryWord() {
        #expect(all.matching("server qwen").flatMap(\.models).map(\.name) == ["Qwen 3"])
        #expect(all.matching(" gpt ").count == 1 && all.matching("").count == 2 && all.matching("gpt qwen").isEmpty)
        #expect(ModelChoice.shortName("local:qwen/qwen3") == "qwen3" && ModelChoice.shortName("openai:gpt-6") == "gpt-6")
    }

    @MainActor @Test func theChoiceGoesOutAndTheAnswerSaysWhatWasUsed() async throws {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0), language: "en")
        chat.choice = ModelChoice(model: "demo:frontier", depth: .max)
        chat.draft = "Hello"
        chat.send()
        for _ in 0..<400 where chat.isBusy { try? await Task.sleep(for: .milliseconds(5)) }
        #expect(chat.lastUsed?.model == "demo:frontier" && chat.lastUsed?.depth == .max)
        #expect(chat.choice.model == "demo:frontier", "the choice stays for the next message")
    }
}

@Suite struct KeyPlaces {
    @Test func theNewLetterSaysWhereTheFingerWas() throws {
        let q = try #require(KeyPlace.after("", "Q", keyboard: "de-DE")), ü = try #require(KeyPlace.after("Gr", "Grü", keyboard: "de-DE"))
        #expect(q.x < 0.1 && ü.x > 0.9 && q.y == ü.y)
        // Y and Z change places between the two keyboards.
        #expect(KeyPlace.after("", "z", keyboard: "de-DE")?.y == KeyPlace.rows.first && KeyPlace.after("", "z", keyboard: "en-US")?.y == KeyPlace.rows.third)
        // Also in the middle of a text.
        #expect(KeyPlace.after("Hllo", "Hallo", keyboard: "de-DE") == KeyPlace.after("", "a", keyboard: "de-DE"))
        #expect(KeyPlace.after("Hallo", "Hallo ", keyboard: "de-DE") == .init(x: 0.5, y: KeyPlace.rows.last))
    }

    @Test func deletingSuggestionsAndSending() {
        #expect(KeyPlace.after("Hallo", "Hall", keyboard: "de-DE") == .init(x: 0.93, y: KeyPlace.rows.third))
        #expect(KeyPlace.after("Ha", "Hallo ", keyboard: "de-DE")?.y == KeyPlace.rows.suggestions)
        #expect(KeyPlace.after("Hallo", "", keyboard: "de-DE") == nil && KeyPlace.after("a", "a", keyboard: "de-DE") == nil)
        for key in "aä1ß🙂ж漢" { #expect((0...1).contains(KeyPlace.place(of: key, german: false).x)) }
    }
}

@Suite struct TypingGazes {
    /// Left and right in turn, eight keys a second: that made him look nervous.
    @Test func fastTypingDoesNotMakeHimJump() {
        var gaze = TypingGaze(), places: [KeyPlace.Place] = []
        for number in 0..<80 {
            if let place = gaze.typed(.init(x: number % 2 == 0 ? 0.05 : 0.95, y: 0.3), at: Double(number) * 0.125) { places.append(place) }
        }
        #expect(places.count < 12, "\(places.count) movements in ten seconds")
        #expect(zip(places, places.dropFirst()).allSatisfy { abs($0.x - $1.x) < 0.5 } && places.dropFirst(3).allSatisfy { abs($0.x - 0.5) < 0.15 })
    }

    @Test func heFollowsTheHandsAndBeginsAnewAfterAPause() throws {
        var gaze = TypingGaze()
        let start = gaze.typed(.init(x: 0.05, y: 0.3), at: 0), first = try #require(start)
        let soon = gaze.typed(.init(x: 0.95, y: 0.3), at: 0.2)
        #expect(first.x < 0.4 && soon == nil)
        var last = first
        for step in 1...12 { last = gaze.typed(.init(x: 0.95, y: 0.3), at: 0.2 + Double(step) * 0.2) ?? last }
        #expect(last.x > 0.6)
        let anew = gaze.typed(.init(x: 0.05, y: 0.3), at: 9)
        #expect(try #require(anew).x < 0.4)
    }
}

/// The conversations come with a finger to the right, and with no other.
@Suite struct SidePullTests {
    @Test func onlyAClearWayToTheRightPullsThemIn() {
        #expect(SidePull.begins(right: 300, down: 40, held: 0.05))
        #expect(!SidePull.begins(right: -300, down: 0, held: 0.05), "to the left")
        #expect(!SidePull.begins(right: 200, down: -190, held: 0.05), "somebody scrolls")
        #expect(!SidePull.begins(right: 300, down: 0, held: 0.8), "the end of a long press")
    }

    @Test func theyFollowTheFingerAndEndOpenOrShut() {
        let width = SidePull.width(on: 390)
        #expect(width < 390 && SidePull.width(on: 1200) == 360)
        #expect(SidePull.share(moved: -20, width: width) == 0 && SidePull.share(moved: 900, width: width) == 1)
        #expect(abs(SidePull.share(moved: width / 2, width: width) - 0.5) < 0.001)
        #expect(SidePull.opens(share: 0.1, speed: 900) && !SidePull.opens(share: 0.9, speed: -900))
        #expect(SidePull.opens(share: 0.6, speed: 0) && !SidePull.opens(share: 0.2, speed: 0))
    }
}
