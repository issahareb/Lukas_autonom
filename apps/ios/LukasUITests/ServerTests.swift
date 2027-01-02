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
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", "off", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
        app.launch()

        let connect = app.buttons["connect"]
        XCTAssertTrue(connect.waitForExistence(timeout: patience))
        // The first page is still sliding into place. An early tap would land on the link below.
        let latest = Date(timeIntervalSinceNow: patience)
        while !connect.isHittableAtRest, Date() < latest { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(connect.isHittableAtRest)
        connect.tap()
        let address = app.textFields["address"]
        XCTAssertTrue(address.waitForExistence(timeout: patience))
        // The form already focuses the address. Do not tap it during keyboard presentation.
        XCTAssertTrue(address.isHittableAtRest)
        if address.value(forKey: "hasKeyboardFocus") as? Bool == true {
            address.typeText(server)
        } else {
            address.enter(server)
        }
        XCTAssertEqual(address.value as? String, server)
        // Typed openly: after a hidden field iOS offers to save a password. That window belongs to the
        // system, comes seconds later and takes the keyboard away from the chat.
        app.buttons["Code anzeigen"].tap()
        let secret = app.textFields["code"]
        XCTAssertTrue(secret.waitForExistence(timeout: patience))
        secret.enter("falsch")
        app.buttons["next"].tap()
        let refused = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Zugangscode stimmt nicht'")).firstMatch
        XCTAssertTrue(refused.waitForExistence(timeout: patience), "a wrong code must be named")

        secret.enter(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 8) + code)
        app.buttons["next"].tap()
        XCTAssertTrue(app.buttons["agree"].waitForExistence(timeout: patience), "nothing may be sent before the consent")
        keep("20-consent")
        app.buttons["agree"].tap()

        sendGreeting(in: app)
        let answer = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Umlaute kommen an'")).firstMatch
        XCTAssertTrue(answer.waitForExistence(timeout: patience), "the answer of the real server must appear")
        XCTAssertTrue(app.buttons["Antwort kopieren"].waitForExistence(timeout: patience), "the saved answer replaces the running one")
        keep("21-real-answer")

        takeTheBrowser(in: app)
        answerTheQuestions(in: app)

        // The connection survives a new start: address, code and consent are stored.
        app.terminate()
        app.launchArguments = ["-LukasCloud", "off", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"]
        app.launch()
        XCTAssertTrue(app.buttons["conversations"].waitForExistence(timeout: patience))
        app.buttons["conversations"].tap()
        let row = app.buttons.matching(NSPredicate(format: "identifier == 'conversation' AND label CONTAINS 'Hallo Lukas'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: patience))
        row.tap()
        XCTAssertTrue(answer.waitForExistence(timeout: patience))

        open("lukas", in: app)
        XCTAssertTrue(app.buttons["emergency-stop"].waitForExistence(timeout: patience))
        keep("22-real-lukas")
        // A page of the dashboard, signed in by the app and without its own navigation.
        open("agents", in: app)
        // A combined label identifies the agent and its purpose. Wait for the real content
        // before scrolling so swipes cannot race the sign-in or move past a visible button.
        let page = app.webViews.firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: patience), "the embedded dashboard must open")
        let researcher = app.webViews.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Rechercheur'")).firstMatch
        XCTAssertTrue(researcher.waitForExistence(timeout: patience), "the server's researcher must appear in the app")
        for _ in 0..<4 {
            if researcher.isHittableAtRest { break }
            if researcher.frame.midY < page.frame.midY { page.swipeDown() } else { page.swipeUp() }
        }
        XCTAssertTrue(researcher.isHittableAtRest, "the server's researcher must be selectable in the app")
        keep("22a-agents")
        open("skills", in: app)
        XCTAssertTrue(app.webViews.buttons["Aus Erledigtem lernen"].firstMatch.waitForExistence(timeout: patience),
                      "open the actual skills page without importing or activating anything")
        open("settings", in: app)
        app.openSettingsCategory("profile")
        let nameField = app.descendants(matching: .any)["profile-name"].firstMatch
        XCTAssertTrue(nameField.waitForExistence(timeout: patience))
        XCTAssertFalse(app.buttons["profile-save"].firstMatch.exists, "opening a profile must not submit changes")
        XCTAssertFalse(app.buttons["plans"].firstMatch.exists, "no hosted subscription on a personal server")
        app.navigationBars.buttons.firstMatch.tap()
        app.openSettingsCategory("notifications")
        let status = app.descendants(matching: .any)["notification-status"].firstMatch
        XCTAssertTrue(status.waitForExistence(timeout: patience))
        XCTAssertFalse(app.descendants(matching: .any)["news-switch"].firstMatch.exists)
        app.navigationBars.buttons.firstMatch.tap()
        app.openSettingsCategory("security")
        let lock = app.switches["settings-app-lock"].firstMatch
        let sensitive = app.switches["settings-confirm-sensitive"].firstMatch
        XCTAssertTrue(lock.waitForExistence(timeout: patience))
        XCTAssertTrue(sensitive.waitForExistence(timeout: patience))
        XCTAssertEqual(lock.value as? String, "0", "locking the entire app is optional")
        XCTAssertEqual(sensitive.value as? String, "1", "sensitive actions require confirmation by default")
        app.navigationBars.buttons.firstMatch.tap()
        for _ in 0..<8 {
            if app.buttons["leave"].isHittableAtRest { break }
            app.swipeUp()
        }
        app.buttons["leave"].tap()
        XCTAssertTrue(app.buttons["Trennen"].firstMatch.waitForExistence(timeout: patience))
        app.buttons["Trennen"].firstMatch.tap()
        XCTAssertTrue(app.buttons["connect"].waitForExistence(timeout: patience))
        app.terminate()
        app.launch()
        XCTAssertTrue(app.buttons["connect"].waitForExistence(timeout: patience), "after disconnecting nothing may be left")
    }

    /// Lukas hands over a sign-in page. A finger opens the field, the keyboard types into the page.
    private func takeTheBrowser(in app: XCUIApplication) {
        write("Gib mir den Browser", in: app)
        let take = app.buttons["take-wheel"]
        XCTAssertTrue(take.waitForExistence(timeout: patience), "the browser must be offered in the chat")
        keep("23-browser-card")
        take.tap()
        let page = app.descendants(matching: .any)["browser-page"].firstMatch
        XCTAssertTrue(page.waitForExistence(timeout: patience), "the page Lukas named must open")
        keep("24-browser")
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32)).tap()
        let field = app.textFields["page-text"]
        let ready = NSPredicate(format: "isEnabled == true")
        XCTAssertEqual(XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: ready, object: field)], timeout: patience), .completed, "the field of the page must open")
        field.enter("anna@example.com")
        keep("25-browser-typing")
        app.buttons["wheel-done"].tap()
        XCTAssertTrue(app.staticTexts["Ich bin im Browser fertig."].waitForExistence(timeout: patience), "Lukas must hear that he may go on")
        XCTAssertTrue(app.buttons["voice"].waitForExistence(timeout: patience) || app.buttons["send"].exists)
    }

    private func open(_ tool: String, in app: XCUIApplication) {
        XCTAssertTrue(app.buttons["tab-tools"].waitForExistence(timeout: patience))
        app.buttons["tab-tools"].tap()
        XCTAssertTrue(app.buttons["tool-" + tool].waitForExistence(timeout: patience))
        app.buttons["tool-" + tool].tapTool(timeout: patience)
    }

    private func answerTheQuestions(in app: XCUIApplication) {
        write("Frag mich zur Einladung", in: app)
        let first = app.buttons["answer-1"]
        XCTAssertTrue(first.waitForExistence(timeout: patience), "a question must have answers to tap")
        keep("26-question")
        first.tap()
        let second = app.buttons.matching(NSPredicate(format: "identifier == 'answer-2' AND label CONTAINS 'Morgen'")).firstMatch
        XCTAssertTrue(second.waitForExistence(timeout: patience), "the next question must follow")
        second.tap()
        let sent = app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Eisblau' AND label CONTAINS 'Morgen'")).firstMatch
        XCTAssertTrue(sent.waitForExistence(timeout: patience), "the answers must arrive in the conversation")
        keep("27-question-answered")
    }

    private func sendGreeting(in app: XCUIApplication) { write("Hallo Lukas", in: app, picture: "20-draft") }

    /// A slow simulator can lose the first keys. What stands in the field is checked before it is sent once.
    private func write(_ greeting: String, in app: XCUIApplication, picture: String? = nil) {
        let field = app.descendants(matching: .any)["message"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: patience))
        let complete = NSPredicate(format: "value == %@", greeting)
        for _ in 0..<2 {
            field.enter(greeting)
            if XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: complete, object: field)], timeout: 15) == .completed { break }
            let typed = field.value as? String ?? ""
            // Only an empty field gets a second try. A part of the text would only grow.
            guard typed.isEmpty || typed == field.placeholderValue else { break }
        }
        if let picture { keep(picture) }
        XCTAssertEqual(field.value as? String, greeting, "the keyboard must enter the message")
        app.buttons["send"].tap()
    }

    private func keep(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
