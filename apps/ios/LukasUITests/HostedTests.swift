// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

/// From the welcome page to an account and out again, against the real hosted service with a
/// simulated model and mailbox (scripts/live-check.mjs --cloud starts them). Apple and Google need
/// a real phone, so the walk takes the way by e-mail.
@MainActor
final class HostedTests: XCTestCase {
    private var app: XCUIApplication!

    func testAccountFromTheFirstCodeToItsEnd() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let cloud = environment["LUKAS_TEST_CLOUD"], let mailbox = environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        continueAfterFailure = false
        // One long way on a slow machine.
        executionTimeAllowance = 1500
        app = XCUIApplication()
        app.launchArguments = ["-LukasCloud", cloud, "-LukasSamplePrices", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE", "-LukasStartFresh"]
        app.launch()

        let email = find(app.buttons["email"])
        XCTAssertFalse(app.buttons["google"].exists, "only what the server offers may be shown")
        keep("30-sign-in")
        email.tap()
        let address = find(app.textFields["email-address"])
        address.tap()
        address.typeText("anna@example.com")
        find(app.buttons["send-code"]).tap()
        let field = find(app.textFields["email-code"])
        keep("31-code")
        field.tap()
        field.typeText("000000")
        _ = find(text("Das passt nicht"))
        let end = Date.now.addingTimeInterval(60)
        var code = ""
        while code.count != 6, Date.now < end { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertEqual(code.count, 6, "the mail did not arrive")
        field.typeText(code)
        let agree = find(app.buttons["agree"])
        keep("32-consent")
        agree.tap()

        // A demanding task on the free plan: an honest word, and the way to a larger plan.
        let message = find(app.descendants(matching: .any)["message"].firstMatch)
        keep("33-first-chat")
        message.tap()
        message.typeText("Programmiere mir einen Compiler in Rust mit Lexer, Parser, LLVM-Backend und Tests")
        find(app.buttons["send"]).tap()
        _ = find(app.buttons["Antwort kopieren"].firstMatch, 60)
        keep("34-free-hint")
        find(app.buttons["see-pro"].firstMatch).tap()
        _ = find(app.buttons["buy-pro"])
        keep("35-plans")
        app.buttons["close-plans"].tap()

        find(app.buttons["tab-memory"]).tap()
        _ = find(text("Erzähl mir von dir"))
        keep("36-memory")
        app.buttons["tab-lukas"].tap()
        _ = find(app.buttons["emergency-stop"])
        _ = find(app.descendants(matching: .any)["today"].firstMatch)
        keep("37-hosted-lukas")
        let delete = app.buttons["delete-account"]
        scrollTo(app.buttons["plans"])
        keep("38-account")
        scrollTo(delete)
        delete.tap()
        find(app.buttons["delete-for-good"].firstMatch).tap()
        let farewell = find(app.alerts.firstMatch)
        keep("39-farewell")
        farewell.buttons.firstMatch.tap()
        _ = find(app.buttons["email"])

        app.terminate()
        app.launchArguments.removeLast()
        app.launch()
        _ = find(app.buttons["email"])
    }

    /// Service and simulator share one slow Mac. The walk checks what happens, not how fast.
    private func find(_ element: XCUIElement, _ seconds: TimeInterval = 60, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) is missing", line: line)
        return element
    }
    private func text(_ part: String) -> XCUIElement { app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", part)).firstMatch }
    private func scrollTo(_ element: XCUIElement) {
        func isReachable() -> Bool { element.exists && element.isHittable && element.frame.maxY <= app.buttons["tab-lukas"].frame.minY }
        for _ in 0..<12 where !isReachable() { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(isReachable(), "\(element) cannot be reached")
    }
    private func keep(_ name: String) {
        Thread.sleep(forTimeInterval: 1.5)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
