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
