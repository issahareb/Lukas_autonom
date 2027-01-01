// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

/// What the walks through the hosted service share.
@MainActor
class CloudWalk: XCTestCase {
    var app: XCUIApplication!

    func start(_ more: [String] = [], language: String = "de") throws {
        guard let cloud = ProcessInfo.processInfo.environment["LUKAS_TEST_CLOUD"] else { throw XCTSkip("no hosted service") }
        continueAfterFailure = false
        // One long way on a slow machine.
        executionTimeAllowance = 1500
        app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", cloud, "-LukasSamplePrices", "-LukasPaste", "Anna backt gern Brot.|Anna mag Kaffee.", "-AppleLanguages", "(\(language))", "-AppleLocale", language == "de" ? "de_DE" : "en_US"] + more
        app.launch()
    }

    // The sign-in buttons can appear in the accessibility tree before the
    // opening animation accepts taps. Wait for the same condition as ServerTests.
    func openEmail(line: UInt = #line) {
        let button = find(app.buttons["email"], line: line)
        let end = Date(timeIntervalSinceNow: 60)
        while !button.isHittableAtRest, Date() < end { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(button.isHittableAtRest, "Email button is not ready", line: line)
        button.tap()
    }

    /// The code of the newest mail. It is taken out, so that nobody reads an old one.
    func code(in mailbox: String, line: UInt = #line) -> String {
        let end = Date.now.addingTimeInterval(60)
        var code = ""
        while code.count != 6, Date.now < end { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertEqual(code.count, 6, "the mail did not arrive", line: line)
        try? FileManager.default.removeItem(atPath: mailbox)
        return code
    }

    /// The field for a message, once it stands above the bar. When a sheet with a keyboard closes, the bar comes back
    /// and the field moves up. On a slow Mac a tap in between lands on the bar.
    func messageField(line: UInt = #line) -> XCUIElement {
        let field = find(app.descendants(matching: .any)["message"].firstMatch, line: line), bar = app.buttons["tab-home"]
        func isInPlace() -> Bool { field.isHittableAtRest && bar.exists && field.frame.maxY <= bar.frame.minY }
        let end = Date.now.addingTimeInterval(60)
        while !isInPlace(), Date.now < end { Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertTrue(isInPlace(), "the field stands under the bar", line: line)
        return field
    }

    /// Simulator input may stop at the first character while the keyboard slides in.
    /// Wait for delivery, then finish only a verified prefix. Never send a partial question.
    func enterMessage(_ text: String, in field: XCUIElement, line: UInt = #line) {
        let complete = NSPredicate(format: "value == %@", text)
        field.enter(text)
        for attempt in 0...1 {
            let ready = XCTNSPredicateExpectation(predicate: complete, object: field)
            if XCTWaiter.wait(for: [ready], timeout: 15) == .completed { break }
            guard attempt == 0, field.isHittableAtRest, let typed = field.value as? String,
                  !typed.isEmpty, typed != field.placeholderValue, text.hasPrefix(typed),
                  typed.count < text.count else { break }
            let suffix = String(text.dropFirst(typed.count))
            if field.value(forKey: "hasKeyboardFocus") as? Bool == true {
                field.typeText(suffix)
            } else {
                field.enter(suffix)
            }
        }
        XCTAssertEqual(field.value as? String, text, "the keyboard must enter the complete message", line: line)
    }

    /// On a page without the bar at the bottom.
    func reach(_ element: XCUIElement, line: UInt = #line) {
        _ = find(element, line: line)
        for _ in 0..<8 {
            if element.isHittableAtRest { break }
            app.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(element.isHittableAtRest, "\(element) cannot be reached", line: line)
    }

    /// Service and simulator share one slow Mac. The walk checks what happens, not how fast.
    func find(_ element: XCUIElement, _ seconds: TimeInterval = 60, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) is missing", line: line)
        return element
    }
    func open(_ tool: String) {
        find(app.buttons["tab-tools"]).tap()
        find(app.buttons["tool-" + tool]).tapTool()
    }
    func text(_ part: String) -> XCUIElement { app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", part)).firstMatch }
    func scrollTo(_ element: XCUIElement, above obstruction: XCUIElement? = nil) {
        func isReachable() -> Bool {
            guard element.isHittableAtRest, element.frame.maxY <= app.buttons["tab-home"].frame.minY else { return false }
            guard let obstruction else { return true }
            return obstruction.exists && element.frame.maxY <= obstruction.frame.minY
        }
        for _ in 0..<12 {
            if isReachable() { break }
            app.swipeUp(velocity: .slow)
        }
        // On a slow Mac a swipe can carry the row past the screen.
        for _ in 0..<12 {
            if isReachable() { break }
            app.swipeDown(velocity: .slow)
        }
        XCTAssertTrue(isReachable(), "\(element) cannot be reached")
    }
    func keep(_ name: String) {
        Thread.sleep(forTimeInterval: 1.5)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
