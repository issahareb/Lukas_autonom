// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

/// The standalone route must be reachable without a Lukas account, server or demo.
@MainActor
final class DirectPlanTests: XCTestCase {
    func testOpenAndDismissDirectPlanBeforeSigningIn() {
        continueAfterFailure = false
        let german = ProcessInfo.processInfo.environment["LUKAS_LANGUAGE"] != "en"
        let app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", "off",
                               "-AppleLanguages", german ? "(de)" : "(en)",
                               "-AppleLocale", german ? "de_DE" : "en_US"]
        app.launch()

        let entry = app.buttons["direct-plan-entry"]
        let login = app.buttons["direct-plan-login"]
        XCTAssertTrue(entry.waitForExistence(timeout: 60))
        XCTAssertFalse(login.exists)
        entry.tapTool(timeout: 60)

        let done = app.navigationBars.buttons[german ? "Fertig" : "Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 15))
        // On compact phones the privacy notice can put the button below the fold.
        // Inspect the sign-in action without tapping it or starting a browser session.
        for _ in 0..<3 {
            if login.exists && login.isHittableAtRest { break }
            app.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(login.waitForExistence(timeout: 15))
        XCTAssertTrue(login.isEnabled && login.isHittableAtRest)
        XCTAssertFalse(app.buttons["direct-plan-send"].exists)
        XCTAssertFalse(app.secureTextFields["personal-plan-owner"].exists)

        done.tapTool(timeout: 15)
        let closed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: login)
        XCTAssertEqual(XCTWaiter.wait(for: [closed], timeout: 15), .completed)
        XCTAssertTrue(entry.waitForExistence(timeout: 15))
        XCTAssertTrue(entry.isEnabled && entry.isHittableAtRest)
    }
}
