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
        guard let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        try start()
        let email = find(app.buttons["email"])
        XCTAssertFalse(app.buttons["google"].exists, "only what the server offers may be shown")
        keep("30-sign-in")
        email.tap()
        let address = find(app.textFields["email-address"])
        address.enter("anna@example.com")
        find(app.buttons["send-code"]).tap()
        let field = find(app.textFields["email-code"])
        keep("31-code")
        field.enter("000000")
        _ = find(text("Das passt nicht"))
        field.typeText(code(in: mailbox))
        let agree = find(app.buttons["agree"])
        keep("32-consent")
        agree.tap()

        // They get to know each other. "Done" on the keyboard opens the next question.
        let line = find(app.textFields["meet-field"])
        keep("40-meet-name")
        line.enter("Anna Sonnig\n")
        _ = find(text("Wann bist du geboren"))
        line.typeText("17051994")
        find(app.buttons["use-company"]).tap()
        _ = find(text("Wie heißt dein Unternehmen"))
        find(line).tap()
        line.typeText("Bäckerei Sonnig\n")
        _ = find(text("Hat es eine Website"))
        keep("41-meet-website")
        find(app.buttons["meet-skip"]).tap()
        _ = find(text("Was sollte ich noch"))
        find(app.buttons["meet-skip"]).tap()
        find(app.buttons["ai-Claude"]).tap()
        reach(app.buttons["copy-prompt"])
        app.buttons["copy-prompt"].tap()
        keep("42-meet-other-ai")
        reach(app.buttons["paste-answer"])
        app.buttons["paste-answer"].tap()
        reach(app.buttons["fact-1"])
        app.buttons["fact-1"].tap()
        keep("43-meet-understood")
        reach(app.buttons["keep-facts"])
        app.buttons["keep-facts"].tap()
        _ = find(text("Das merke ich mir"))
        reach(app.buttons["meet-start"])
        app.buttons["meet-start"].tap()

        // A demanding task on the free plan: an honest word, and the way to a larger plan.
        let message = messageField()
        keep("33-first-chat")
        message.enter("Programmiere mir einen Compiler in Rust mit Lexer, Parser, LLVM-Backend und Tests")
        find(app.buttons["send"]).tap()
        _ = find(app.buttons["Antwort kopieren"].firstMatch, 60)
        keep("34-free-hint")
        find(app.buttons["see-pro"].firstMatch).tap()
        _ = find(app.buttons["buy-pro"])
        keep("35-plans")
        app.buttons["close-plans"].tap()

        // After a thumbs up Lukas asks whether he may write. The mailbox has the last word.
        find(app.buttons["Gute Antwort"].firstMatch).tap()
        let yes = find(app.buttons["news-yes"])
        keep("52-news-question")
        yes.tap()
        _ = find(text("Fast geschafft"))
        app.buttons["news-close"].tap()

        open("memory")
        _ = find(text("Anna backt gern Brot"))
        XCTAssertFalse(text("Anna mag Kaffee").exists, "what was taken out is not remembered")
        keep("36-memory")
        open("lukas")
        _ = find(app.buttons["emergency-stop"])
        _ = find(app.descendants(matching: .any)["today"].firstMatch)
        keep("37-hosted-lukas")
        open("settings")
        let delete = app.buttons["delete-account"]
        scrollTo(app.buttons["plans"])
        keep("38-account")
        // The introduction is already over. This time only the second fact is wanted.
        let bring = app.buttons["import-memories"]
        scrollTo(bring)
        bring.tap()
        find(app.buttons["memory-sample"]).tap()
        let save = find(app.buttons["memory-save"])
        XCTAssertFalse(save.isEnabled)
        // The middle of the row is its text. The switch stands at the end of it.
        find(app.switches["memory-line-1"]).coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
        XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 15), "one line is chosen")
        save.tap()
        _ = find(text("Neu bei Lukas gespeichert: 1 von 1"))
        find(app.buttons["memory-done"]).tap()
        // What only a few need comes last: keys of one's own, or a whole server.
        let keys = app.buttons["own-keys"]
        scrollTo(keys)
        keys.tap()
        find(app.secureTextFields["key-openai"]).enter("hallo")
        app.buttons["save-openai"].tap()
        _ = find(text("Das sieht nicht nach einem API-Schlüssel"))
        keep("53-own-keys")
        app.navigationBars.buttons.firstMatch.tap()
        let server = app.buttons["own-server"]
        scrollTo(server)
        server.tap()
        _ = find(app.textFields["address"])
        app.buttons["Abbrechen"].firstMatch.tap()
        scrollTo(delete)
        delete.tap()
        find(app.buttons["delete-for-good"].firstMatch).tap()
        let farewell = find(app.alerts.firstMatch)
        keep("39-farewell")
        farewell.buttons.firstMatch.tap()
        _ = find(app.buttons["email"])

        app.terminate()
        app.launchArguments.removeAll { $0 == "-LukasStartFresh" }
        app.launch()
        _ = find(app.buttons["email"])
    }

    /// The owner invites a friend. The friend gets an empty Lukas and is told how to keep it.
    func testAnInvitationOpensANewLukas() throws {
        guard let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        try start()
        find(app.buttons["email"]).tap()
        let address = find(app.textFields["email-address"])
        address.enter("chef@example.com\n")
        let field = find(app.textFields["email-code"])
        field.enter(code(in: mailbox))
        find(app.buttons["agree"]).tap()
        find(app.buttons["meet-later"]).tap()
        _ = find(app.descendants(matching: .any)["message"].firstMatch)
        open("settings")
        let invite = app.descendants(matching: .any)["invite-friends"].firstMatch
        scrollTo(invite)
        invite.tap()
        let plans = find(app.segmentedControls["invite-plan"])
        let pro = find(plans.buttons["Pro"])
        let maxPlan = find(plans.buttons["Max"])
        XCTAssertTrue(pro.isSelected)
        maxPlan.tap()
        XCTAssertTrue(maxPlan.isSelected)
        pro.tap()
        XCTAssertTrue(pro.isSelected)
        let note = find(app.textFields["invite-note"])
        note.enter("Mara\n")
        let shown = find(app.staticTexts["invite-code"])
        let code = shown.label
        XCTAssertEqual(code.count, 29, "unexpected length of the one-time invitation")
        _ = find(text("Pro für 30 Tage"))
        keep("44-invitation")
        app.buttons["invite-done"].tap()
        _ = find(text("Noch nicht benutzt"))
        XCTAssertFalse(text(code).exists, "the code is shown once")
        app.navigationBars.buttons.firstMatch.tap()
        // The letters to everybody who said yes twice. Without a test to oneself nothing goes out.
        let letters = app.descendants(matching: .any)["news-mails"].firstMatch
        scrollTo(letters)
        letters.tap()
        find(app.descendants(matching: .any)["write-news"].firstMatch).tap()
        _ = find(app.descendants(matching: .any)["news-subject"].firstMatch)
        XCTAssertFalse(find(app.buttons["news-send"]).isEnabled)
        keep("53-news-mail")
        app.navigationBars.buttons.firstMatch.tap()
        _ = find(app.descendants(matching: .any)["write-news"].firstMatch)
        app.navigationBars.buttons.firstMatch.tap()
        scrollTo(app.buttons["leave"])
        app.buttons["leave"].tap()
        find(app.buttons["leave-now"].firstMatch).tap()

        find(app.buttons["invitation"]).tap()
        let place = find(app.descendants(matching: .any)["invite-field"].firstMatch)
        place.enter(code)
        keep("45-invited")
        find(app.buttons["redeem"]).tap()
        find(app.buttons["agree"]).tap()
        find(app.buttons["meet-later"]).tap()
        // With Pro he also works on his own.
        let message = messageField()
        message.enter("Such mir jeden Morgen die Nachrichten")
        find(app.buttons["send"]).tap()
        _ = find(app.buttons["Antwort kopieren"].firstMatch, 60)
        app.buttons["tab-goals"].tap()
        _ = find(text("Werktags um 07:00"))
        keep("51-jobs")
        app.buttons["delete-job"].firstMatch.tap()
        find(app.buttons["delete-job-now"].firstMatch).tap()
        XCTAssertTrue(text("Werktags um 07:00").waitForNonExistence(timeout: 30))
        open("settings")
        scrollTo(text("Behalte deinen Lukas"))
        keep("46-keep-your-lukas")
        XCTAssertFalse(app.descendants(matching: .any)["invite-friends"].firstMatch.exists, "a guest invites nobody")
    }

    /// Somebody without an account asks their two questions, signs in and goes on in the same conversation.
    func testAGuestAsksFirst() throws {
        guard let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        try start(["-LukasDevice", "a simulator that Apple knows"])
        let tryOut = find(app.buttons["guest"])
        keep("47-without-an-account")
        tryOut.tap()
        find(app.buttons["agree"]).tap()
        let message = messageField()
        _ = find(text("Noch 2 Fragen"))
        message.enter("Hallo Lukas")
        find(app.buttons["send"]).tap()
        _ = find(text("Noch 1 Frage"))
        keep("48-guest")
        message.enter("Und noch etwas")
        find(app.buttons["send"]).tap()
        _ = find(text("Machen wir weiter"))
        keep("49-guest-end")
        // It can be closed, and he can still be looked at. The next question brings the sign-in again, each time.
        find(app.buttons["guest-end-close"]).tap()
        _ = find(text("Keine Fragen mehr"))
        message.enter("Und was koche ich morgen?")
        find(app.buttons["send"]).tap()
        _ = find(app.buttons["sign-in-later"])
        keep("49b-guest-asks-again")
        app.buttons["sign-in-later"].tap()
        XCTAssertTrue(app.buttons["sign-in-later"].waitForNonExistence(timeout: 30))
        find(app.buttons["send"]).tap()
        reach(app.buttons["email"])
        app.buttons["email"].tap()
        let address = find(app.textFields["email-address"])
        address.enter("gast@example.com\n")
        let field = find(app.textFields["email-code"])
        field.enter(code(in: mailbox))
        find(app.buttons["meet-later"]).tap()
        _ = find(text("Und noch etwas"))
        XCTAssertFalse(text("Machen wir weiter").exists)
        XCTAssertEqual(messageField().value as? String, "Und was koche ich morgen?", "what was typed is not lost")
        keep("50-same-conversation")
    }

    private func start(_ more: [String] = []) throws {
        guard let cloud = ProcessInfo.processInfo.environment["LUKAS_TEST_CLOUD"] else { throw XCTSkip("no hosted service") }
        continueAfterFailure = false
        // One long way on a slow machine.
        executionTimeAllowance = 1500
        app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", cloud, "-LukasSamplePrices", "-LukasPaste", "Anna backt gern Brot.|Anna mag Kaffee.", "-AppleLanguages", "(de)", "-AppleLocale", "de_DE"] + more
        app.launch()
    }

    /// The code of the newest mail. It is taken out, so that nobody reads an old one.
    private func code(in mailbox: String, line: UInt = #line) -> String {
        let end = Date.now.addingTimeInterval(60)
        var code = ""
        while code.count != 6, Date.now < end { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertEqual(code.count, 6, "the mail did not arrive", line: line)
        try? FileManager.default.removeItem(atPath: mailbox)
        return code
    }

    /// The field for a message, once it stands above the bar. When a sheet with a keyboard closes, the bar comes back
    /// and the field moves up. On a slow Mac a tap in between lands on the bar.
    private func messageField(line: UInt = #line) -> XCUIElement {
        let field = find(app.descendants(matching: .any)["message"].firstMatch, line: line), bar = app.buttons["tab-home"]
        func isInPlace() -> Bool { field.isHittableAtRest && bar.exists && field.frame.maxY <= bar.frame.minY }
        let end = Date.now.addingTimeInterval(60)
        while !isInPlace(), Date.now < end { Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertTrue(isInPlace(), "the field stands under the bar", line: line)
        return field
    }

    /// On a page without the bar at the bottom.
    private func reach(_ element: XCUIElement, line: UInt = #line) {
        _ = find(element, line: line)
        for _ in 0..<8 {
            if element.isHittableAtRest { break }
            app.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(element.isHittableAtRest, "\(element) cannot be reached", line: line)
    }

    /// Service and simulator share one slow Mac. The walk checks what happens, not how fast.
    private func find(_ element: XCUIElement, _ seconds: TimeInterval = 60, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) is missing", line: line)
        return element
    }
    private func open(_ tool: String) {
        find(app.buttons["tab-tools"]).tap()
        find(app.buttons["tool-" + tool]).tap()
    }
    private func text(_ part: String) -> XCUIElement { app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", part)).firstMatch }
    private func scrollTo(_ element: XCUIElement) {
        func isReachable() -> Bool { element.isHittableAtRest && element.frame.maxY <= app.buttons["tab-home"].frame.minY }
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
    private func keep(_ name: String) {
        Thread.sleep(forTimeInterval: 1.5)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
