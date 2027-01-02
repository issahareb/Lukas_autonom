// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

extension XCUIApplication {
    /// Settings retains its scroll position after returning from a category.
    /// Reach the next row from either direction, clear of the floating tab bar.
    @MainActor func openSettingsCategory(_ name: String, file: StaticString = #filePath, line: UInt = #line) {
        let row = descendants(matching: .any)["settings-" + name].firstMatch
        let bar = buttons["tab-home"]
        func reachable() -> Bool {
            row.isHittableAtRest && (!bar.exists || row.frame.maxY <= bar.frame.minY)
        }
        for _ in 0..<8 {
            if reachable() { break }
            swipeUp(velocity: .slow)
        }
        for _ in 0..<8 {
            if reachable() { break }
            swipeDown(velocity: .slow)
        }
        guard reachable() else { return XCTFail("Unreachable category: " + name, file: file, line: line) }
        row.tap()
    }
}

extension XCUIElement {
    /// The screen as the app sees it. The program that runs the tests has an old, smaller one of its own.
    @MainActor private static let screen = XCUIApplication().frame

    /// Whether a finger can hit it, asked only once it stands still. While a list is still rolling, XCTest
    /// finds no point to tap and ends the whole walk instead of answering no.
    @MainActor var isHittableAtRest: Bool {
        var last = CGRect.null
        for _ in 0..<15 {
            // A list takes rows away that leave the screen. Asking a missing one for its frame would end the walk.
            guard let now = try? snapshot().frame else { return false }
            // The same end awaits the question about a row that still lies below the edge of the screen.
            if now == last { return !now.isEmpty && Self.screen.contains(CGPoint(x: now.midX, y: now.midY)) && isHittable }
            last = now
            Thread.sleep(forTimeInterval: 0.2)
        }
        return false
    }

    /// Do not activate a tile until the menu really offers a stable touch target.
    /// No coordinate taps, retries of the action or automatic scrolling.
    @MainActor func tapTool(timeout: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) {
        let until = Date().addingTimeInterval(timeout)
        repeat {
            if exists && isEnabled && isHittableAtRest {
                tap()
                return
            }
            Thread.sleep(forTimeInterval: 0.2)
        } while Date() < until
        XCTContext.runActivity(named: "Tool hit area after the menu settled") { activity in
            activity.add(XCTAttachment(screenshot: XCUIScreen.main.screenshot()))
        }
        let bounds = (try? snapshot().frame) ?? .null
        XCTFail("The tool never became tappable: \(identifier), bounds \(bounds), screen \(Self.screen)", file: file, line: line)
    }

    /// Taps a field and writes once the field listens. A page that is still sliding in takes the first tap away.
    @MainActor func enter(_ text: String) {
        for _ in 0..<4 {
            tap()
            for _ in 0..<15 {
                if listens { break }
                Thread.sleep(forTimeInterval: 0.2)
            }
            if listens { break }
        }
        typeText(text)
    }
    @MainActor private var listens: Bool { value(forKey: "hasKeyboardFocus") as? Bool ?? false }
}
