// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// Lukas checks every sentence before it leaves the server, so an answer arrives in whole sentences,
/// with pauses in between. This turns them into an even flow. artifacts/lukas-ui/src/lib/text-flow.ts
/// does the same in the dashboard.
public struct TextFlow: Sendable {
    /// Characters a second. It changes gently, that is what makes the flow look calm.
    public private(set) var speed = 0.0
    private var position = 0.0
    public init() {}

    public var shown: Int { Int(position) }
    /// The characters that have just appeared and are still fading in.
    public var fresh: Int { Int(min(26, speed * 0.3)) }

    /// - Parameter isComplete: nothing more will come, so the rest does not have to last.
    public mutating func advance(toward length: Int, seconds: Double, isComplete: Bool) {
        // Back from the background: no hectic catching up.
        let time = min(max(seconds, 0), 0.25)
        let left = Double(length) - position
        guard left > 0 else {
            position = Double(length)
            speed *= max(0, 1 - time / 0.15)
            if speed < 4 { speed = 0 }
            return
        }
        let wanted = isComplete ? max(320, left / 0.3) : max(45, left / 1.1)
        speed += (wanted - speed) * min(1, time / (isComplete ? 0.08 : 0.22))
        position = min(Double(length), position + speed * time)
    }

    public mutating func restart() { self = TextFlow() }
}

/// The text of the running answer as it is seen. It lives apart from the turn, so that thirty small
/// steps a second redraw this text and not the whole conversation.
@MainActor @Observable public final class WritingText {
    public private(set) var shown = ""
    public private(set) var fresh = 0
    /// Without it every piece is shown as it comes, for example with reduced motion.
    @ObservationIgnored public var flows = false
    /// Tests give every step the same length, so that a busy machine changes nothing.
    @ObservationIgnored var beat: Double?

    @ObservationIgnored private var target = ""
    @ObservationIgnored private var isComplete = false
    @ObservationIgnored private var flow = TextFlow()
    @ObservationIgnored private var waited = 0.0
    @ObservationIgnored private var work: Task<Void, Never>?

    func set(_ text: String, isComplete: Bool = false) {
        self.isComplete = isComplete
        guard text != target else { return }
        // Another text than before: checked, corrected or started over.
        if !text.hasPrefix(shown) { flow.restart(); shown = ""; fresh = 0 }
        target = text
        guard flows else { shown = text; return }
        if work == nil { run() }
    }

    /// Until everything is visible, but never long: the saved answer is already there.
    func finish() async {
        isComplete = true
        waited = 0
        while work != nil, shown != target, waited < 0.9 { try? await Task.sleep(for: .milliseconds(20)) }
    }

    func clear() {
        work?.cancel()
        work = nil
        target = ""; shown = ""; fresh = 0; isComplete = false
        flow.restart()
    }

    private func run() {
        work = Task { [weak self] in
            var last = ContinuousClock.now
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(33))
                let now = ContinuousClock.now
                guard !Task.isCancelled, let self, self.step(seconds: self.beat ?? (now - last) / .seconds(1)) else { return }
                last = now
            }
        }
    }

    /// false: everything stands still, nothing more to do.
    private func step(seconds: Double) -> Bool {
        waited += seconds
        flow.advance(toward: target.count, seconds: seconds, isComplete: isComplete)
        let text = String(target.prefix(flow.shown))
        if text != shown { shown = text }
        if fresh != flow.fresh { fresh = flow.fresh }
        if shown == target, fresh == 0, flow.speed == 0 { work = nil; return false }
        return true
    }
}

public extension MarkdownBlock {
    /// A text that is still being written, without the signs that only make sense once they are complete:
    /// no asterisks before bold words, no half links, no table that starts as a line of bars.
    static func parse(unfinished text: String) -> [MarkdownBlock] { parse(tidied(text)) }

    internal static func tidied(_ text: String) -> String {
        var lines = text.components(separatedBy: "\n")
        if lines.count(where: { let bare = $0.trimmingCharacters(in: .whitespaces); return bare.hasPrefix("```") || bare.hasPrefix("~~~") }) % 2 == 1 { return text }
        let bars = lines.reversed().prefix { $0.trimmingCharacters(in: .whitespaces).hasPrefix("|") }.count
        if bars > 0 {
            if bars < 3 { lines.removeLast(bars) }
            return lines.joined(separator: "\n")
        }
        guard var last = lines.popLast() else { return text }
        // The mark of a heading or an item, without its text.
        if last.wholeMatch(of: #/\s*([-+*#>`_]+|\d{1,3}[.)])\s*(\[.?\]?)?\s*/#) != nil { return lines.joined(separator: "\n") }
        if let link = last.firstMatch(of: #/!?\[([^\]\[]*)(\]|\]\([^)\s]*)?$/#) { last.replaceSubrange(link.range, with: String(link.1)) }
        for mark in ["`", "**"] where last.components(separatedBy: mark).count % 2 == 0 {
            if last.hasSuffix(mark) { last.removeLast(mark.count) } else if mark == "**", last.hasSuffix("*") { last += "*" } else { last = last.trimmingTrailingSpaces() + mark }
        }
        if last.hasSuffix(" *") { last.removeLast(2) }
        return (lines + [last]).joined(separator: "\n")
    }
}

private extension String {
    /// "**bold **" is no bold text.
    func trimmingTrailingSpaces() -> String { String(reversed().drop(while: \.isWhitespace).reversed()) }
}
