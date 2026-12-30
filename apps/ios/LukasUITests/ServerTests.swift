// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

/// The app against a real server beside the simulator (scripts/live-check.mjs starts it).
@MainActor
final class ServerTests: XCTestCase {
    /// Server, model and simulator share one slow Mac here. The walk checks what happens, not how fast.
    private let patience: TimeInterval = 60

    func testConnectAskAndDisconnect() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let server = environment["LUKAS_TEST_SERVER"], let code = environment["LUKAS_TEST_CODE"] else { throw XCTSkip("no server") }
        continueAfterFailure = false
        // One long way on a slow machine.
        executionTimeAllowance = 1200
        let app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
        app.launch()

        XCTAssertTrue(app.buttons["connect"].waitForExistence(timeout: patience))
        app.buttons["connect"].tap()
        let address = app.textFields["address"]
        XCTAssertTrue(address.waitForExistence(timeout: patience))
        address.tap()
        address.typeText(server)
        app.secureTextFields["code"].tap()
        app.secureTextFields["code"].typeText("falsch")
        app.buttons["next"].tap()
        let refused = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Zugangscode stimmt nicht'")).firstMatch
        XCTAssertTrue(refused.waitForExistence(timeout: patience), "a wrong code must be named")

        app.secureTextFields["code"].tap()
        // A secure field starts over on the first key after it was left.
        app.secureTextFields["code"].typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + code)
        app.buttons["next"].tap()
        XCTAssertTrue(app.buttons["agree"].waitForExistence(timeout: patience), "nothing may be sent before the consent")
        keep("20-consent")
        app.buttons["agree"].tap()

        sendGreeting(in: app)
        let answer = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Umlaute kommen an'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: patience), "the answer of the real server must appear")
        XCTAssertTrue(app.buttons["Antwort kopieren"].waitForExistence(timeout: patience), "the saved answer replaces the running one")
        keep("21-real-answer")

        // The connection survives a new start: address, code and consent are stored.
        app.terminate()
        app.launchArguments = ["-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
        app.launch()
        XCTAssertTrue(app.buttons["conversations"].waitForExistence(timeout: patience))
        app.buttons["conversations"].tap()
        let row = app.buttons.matching(NSPredicate(format: "identifier == 'conversation' AND label CONTAINS 'Hallo Lukas'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: patience))
        row.tap()
        XCTAssertTrue(answer.waitForExistence(timeout: patience))

        app.buttons["tab-lukas"].tap()
        XCTAssertTrue(app.buttons["emergency-stop"].waitForExistence(timeout: patience))
        keep("22-real-lukas")
        for _ in 0..<8 where !app.buttons["leave"].isHittable { app.swipeUp() }
        app.buttons["leave"].tap()
        XCTAssertTrue(app.buttons["Trennen"].firstMatch.waitForExistence(timeout: patience))
        app.buttons["Trennen"].firstMatch.tap()
        XCTAssertTrue(app.buttons["connect"].waitForExistence(timeout: patience))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["connect"].waitForExistence(timeout: patience), "after disconnecting nothing may be left")
    }

    private func sendGreeting(in app: XCUIApplication) {
        let field = app.descendants(matching: .any)["message"].firstMatch
        let send = app.buttons["send"]
        let greeting = "Hallo Lukas"
        // SpringBoard can take focus *after* the first tap, even with a one-time code.
        // Only decline saving the test password. Never accept or dismiss other prompts.
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = system.alerts.firstMatch

        XCTAssertTrue(field.waitForExistence(timeout: patience))
        dismissPasswordPrompt(alert)
        field.tap()
        // The system can show this several seconds after the keyboard first opens.
        if alert.waitForExistence(timeout: 8) { dismissPasswordPrompt(alert) }
        let deadline = Date().addingTimeInterval(patience)
        var attempts = 0
        // The keyboard may disappear and return while iOS presents the prompt.
        // Retry only an empty draft. Never append to a partial draft or tap Send twice.
        repeat {
            dismissPasswordPrompt(alert)
            let value = field.value as? String ?? ""
            if value == greeting && send.exists && send.isEnabled && send.isHittable {
                send.tap()
                return
            }
            if attempts < 2 && (value.isEmpty || value == field.placeholderValue) && field.isHittable {
                field.tap()
                field.typeText(greeting)
                attempts += 1
            }
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < deadline
        keep("20-unsent-draft")
        if field.value as? String != greeting {
            XCTFail("the keyboard did not enter the test message")
        } else {
            XCTFail("the message was not sent: Send was not enabled and hittable")
        }
    }

    private func dismissPasswordPrompt(_ alert: XCUIElement) {
        guard alert.exists else { return }
        let titles = ["Save Password?", "Passwort sichern?", "Passwort speichern?"]
        guard titles.contains(where: { alert.label == $0 || alert.staticTexts[$0].exists }) else { return }
        let decline = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Not Now", "Jetzt nicht"] as NSArray)).firstMatch
        if decline.exists && decline.isHittable { decline.tap() }
    }

    private func keep(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
