// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation
import Testing
@testable import LukasKit

@Suite struct Flow {
    /// Sentences of 40 to 140 characters every 0.4 to 1 second, as the server sends them.
    @Test func sentencesBecomeAnEvenFlow() {
        var flow = TextFlow(), length = 0, next = 0.0, time = 0.0, steps: [Int] = []
        let sentences = [(90, 0.7), (140, 0.9), (40, 0.4), (120, 1.0), (60, 0.5), (110, 0.8), (90, 0.6), (130, 0.9)]
        var index = 0
        while index < sentences.count {
            if time >= next { length += sentences[index].0; next += sentences[index].1; index += 1 }
            let before = flow.shown
            flow.advance(toward: length, seconds: 1 / 30, isComplete: false)
            steps.append(flow.shown - before)
            time += 1 / 30
        }
        #expect(steps.max()! <= 9, "never a whole sentence at once: \(steps.max()!)")
        #expect(steps.dropFirst(15).count { $0 == 0 } * 10 < steps.count, "hardly ever a stop: \(steps)")
        #expect(length - flow.shown < 260, "stays close to what is there: \(length - flow.shown)")
        // Nothing more comes: the rest is there quickly, and the last words finish fading in.
        for _ in 0..<27 { flow.advance(toward: length, seconds: 1 / 30, isComplete: true) }
        #expect(flow.shown == length)
        for _ in 0..<30 { flow.advance(toward: length, seconds: 1 / 30, isComplete: true) }
        #expect(flow.fresh == 0 && flow.speed == 0)
    }

    @Test func aBreakInTheBackgroundIsNoSprint() {
        var flow = TextFlow()
        flow.advance(toward: 2000, seconds: 600, isComplete: false)
        #expect(flow.shown < 600)
    }

    @MainActor @Test func theAnswerIsCompleteBeforeItIsReplaced() async {
        let chat = ChatModel(service: DemoLukas(language: "en", pace: 0), language: "en")
        chat.writing.flows = true
        chat.writing.beat = 1 / 30
        chat.draft = "How much revenue did we have in November?"
        // Told about every change, right before it. Looking from time to time would miss some.
        let steps = Steps(chat.writing)
        chat.send()
        for _ in 0..<2000 where chat.isBusy { try? await Task.sleep(for: .milliseconds(5)) }
        let seen = steps.seen
        #expect(!chat.isBusy && seen.count > 6, "in many small steps: \(seen.count)")
        #expect(seen.filter { !$0.isEmpty }.last == chat.messages.last?.content)
        #expect(chat.writing.shown.isEmpty && chat.writing.fresh == 0)
    }

    @Test(arguments: [
        ("Das ist **wich", "Das ist **wich**"), ("Das ist **", "Das ist "), ("Das ist **wichtig*", "Das ist **wichtig**"), ("Das ist **wichtig **", "Das ist **wichtig **"),
        ("Nimm `npm", "Nimm `npm`"), ("Sieh [hier](https://ha", "Sieh hier"), ("Sieh [hie", "Sieh hie"), ("Sieh [hier](https://x.de) an", "Sieh [hier](https://x.de) an"),
        ("Liste:\n- ", "Liste:"), ("Liste:\n- eins\n- **zw", "Liste:\n- eins\n- **zw**"), ("Text\n\n##", "Text\n"), ("Zahlen:\n\n| Monat | Um", "Zahlen:\n"),
        ("| a | b |\n|---|---|\n| 1", "| a | b |\n|---|---|\n| 1"), ("```\nlet a = [1, **", "```\nlet a = [1, **"), ("Im Jahr 2026", "Im Jahr 2026"), ("", ""),
    ])
    func unfinishedSignsStayHidden(_ given: String, _ expected: String) { #expect(MarkdownBlock.tidied(given) == expected) }

    /// Whatever has arrived so far: it must never fail and never lose the finished part.
    @Test func everyBeginningOfAnAnswerCanBeDrawn() {
        let text = "## Umsatz\n\nIm **November** waren es `12` [Rechnungen](https://hareb.digital).\n\n| Monat | Summe |\n|---|---|\n| Nov | 1.402 € |\n\n1. eins\n2. *zwei*\n\n```sql\nselect **;\n```\n\nFertig."
        for end in 0...text.count { _ = MarkdownBlock.parse(unfinished: String(text.prefix(end))) }
        #expect(MarkdownBlock.parse(unfinished: text) == MarkdownBlock.parse(text))
    }
}

@MainActor private final class Steps {
    private(set) var seen: [String] = []
    private let writing: WritingText
    init(_ writing: WritingText) { self.writing = writing; watch() }
    private func watch() {
        withObservationTracking { _ = writing.shown } onChange: { [self] in MainActor.assumeIsolated { seen.append(writing.shown); watch() } }
    }
}
