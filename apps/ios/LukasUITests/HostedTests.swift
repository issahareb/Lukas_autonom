// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

/// From the welcome page to an account and out again, against the real hosted service with a
/// simulated model and mailbox (scripts/live-check.mjs --cloud starts them). Apple and Google need
/// a real phone, so the walk takes the way by e-mail.
@MainActor
class CloudWalk: XCTestCase {
    fileprivate var app: XCUIApplication!

    fileprivate func start(_ more: [String] = [], language: String = "de") throws {
        guard let cloud = ProcessInfo.processInfo.environment["LUKAS_TEST_CLOUD"] else { throw XCTSkip("no hosted service") }
        continueAfterFailure = false
        // One long way on a slow machine.
        executionTimeAllowance = 1500
        app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", cloud, "-LukasSamplePrices", "-LukasPaste", "Anna backt gern Brot.|Anna mag Kaffee.", "-AppleLanguages", "(\(language))", "-AppleLocale", language == "de" ? "de_DE" : "en_US"] + more
        app.launch()
    }

    /// The code of the newest mail. It is taken out, so that nobody reads an old one.
    fileprivate func code(in mailbox: String, line: UInt = #line) -> String {
        let end = Date.now.addingTimeInterval(60)
        var code = ""
        while code.count != 6, Date.now < end { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertEqual(code.count, 6, "the mail did not arrive", line: line)
        try? FileManager.default.removeItem(atPath: mailbox)
        return code
    }

    /// The field for a message, once it stands above the bar. When a sheet with a keyboard closes, the bar comes back
    /// and the field moves up. On a slow Mac a tap in between lands on the bar.
    fileprivate func messageField(line: UInt = #line) -> XCUIElement {
        let field = find(app.descendants(matching: .any)["message"].firstMatch, line: line), bar = app.buttons["tab-lukas"]
        func isInPlace() -> Bool { field.isHittableAtRest && bar.exists && field.frame.maxY <= bar.frame.minY }
        let end = Date.now.addingTimeInterval(60)
        while !isInPlace(), Date.now < end { Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertTrue(isInPlace(), "the field stands under the bar", line: line)
        return field
    }

    /// On a page without the bar at the bottom.
    fileprivate func reach(_ element: XCUIElement, line: UInt = #line) {
        _ = find(element, line: line)
        for _ in 0..<8 where !element.isHittableAtRest { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(element.isHittableAtRest, "\(element) cannot be reached", line: line)
    }

    /// Service and simulator share one slow Mac. The walk checks what happens, not how fast.
    fileprivate func find(_ element: XCUIElement, _ seconds: TimeInterval = 60, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) is missing", line: line)
        return element
    }
    fileprivate func text(_ part: String) -> XCUIElement { app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", part)).firstMatch }
    fileprivate func scrollTo(_ element: XCUIElement) {
        func isReachable() -> Bool { element.isHittableAtRest && element.frame.maxY <= app.buttons["tab-lukas"].frame.minY }
        for _ in 0..<12 where !isReachable() { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(isReachable(), "\(element) cannot be reached")
    }
    fileprivate func keep(_ name: String) {
        Thread.sleep(forTimeInterval: 1.5)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}

@MainActor
final class HostedTests: CloudWalk {
    func testAccountFromTheFirstCodeToItsEnd() throws {
        guard let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        try start()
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
        field.typeText(code(in: mailbox))
        let agree = find(app.buttons["agree"])
        keep("32-consent")
        agree.tap()

        // They get to know each other. "Done" on the keyboard opens the next question.
        let line = find(app.textFields["meet-field"])
        keep("40-meet-name")
        line.tap()
        line.typeText("Anna Sonnig\n")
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
        _ = find(text("Anna backt gern Brot"))
        XCTAssertFalse(text("Anna mag Kaffee").exists, "what was taken out is not remembered")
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
        address.tap()
        address.typeText("chef@example.com\n")
        let field = find(app.textFields["email-code"])
        field.tap()
        field.typeText(code(in: mailbox))
        find(app.buttons["agree"]).tap()
        find(app.buttons["meet-later"]).tap()
        _ = find(app.descendants(matching: .any)["message"].firstMatch)
        app.buttons["tab-lukas"].tap()
        let invite = app.descendants(matching: .any)["invite-friends"].firstMatch
        scrollTo(invite)
        invite.tap()
        let note = find(app.textFields["invite-note"])
        note.tap()
        note.typeText("Mara\n")
        let shown = find(app.staticTexts["invite-code"])
        let code = shown.label
        XCTAssertEqual(code.count, 29, code)
        keep("44-invitation")
        app.buttons["invite-done"].tap()
        _ = find(text("Noch nicht benutzt"))
        XCTAssertFalse(text(code).exists, "the code is shown once")
        app.navigationBars.buttons.firstMatch.tap()
        scrollTo(app.buttons["leave"])
        app.buttons["leave"].tap()
        find(app.buttons["leave-now"].firstMatch).tap()

        find(app.buttons["invitation"]).tap()
        let place = find(app.descendants(matching: .any)["invite-field"].firstMatch)
        place.tap()
        place.typeText(code)
        keep("45-invited")
        find(app.buttons["redeem"]).tap()
        find(app.buttons["agree"]).tap()
        find(app.buttons["meet-later"]).tap()
        // With Pro he also works on his own.
        let message = messageField()
        message.tap()
        message.typeText("Such mir jeden Morgen die Nachrichten")
        find(app.buttons["send"]).tap()
        _ = find(app.buttons["Antwort kopieren"].firstMatch, 60)
        app.buttons["tab-memory"].tap()
        _ = find(text("Werktags um 07:00"))
        keep("51-jobs")
        app.buttons["delete-job"].firstMatch.tap()
        find(app.buttons["delete-job-now"].firstMatch).tap()
        XCTAssertTrue(text("Werktags um 07:00").waitForNonExistence(timeout: 30))
        app.buttons["tab-lukas"].tap()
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
        message.tap()
        message.typeText("Hallo Lukas")
        find(app.buttons["send"]).tap()
        _ = find(text("Noch 1 Frage"))
        keep("48-guest")
        message.tap()
        message.typeText("Und noch etwas")
        find(app.buttons["send"]).tap()
        _ = find(text("Machen wir weiter"))
        keep("49-guest-end")
        reach(app.buttons["email"])
        app.buttons["email"].tap()
        let address = find(app.textFields["email-address"])
        address.tap()
        address.typeText("gast@example.com\n")
        let field = find(app.textFields["email-code"])
        field.tap()
        field.typeText(code(in: mailbox))
        find(app.buttons["meet-later"]).tap()
        _ = find(text("Und noch etwas"))
        XCTAssertFalse(text("Machen wir weiter").exists)
        keep("50-same-conversation")
    }
}

@MainActor
final class StoreMediaTests: CloudWalk {
    /// Store media uses only the hosted Free account, a local mailbox and deterministic replies.
    func testStoreMedia() throws {
        guard let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] else { throw XCTSkip("no hosted service") }
        for language in ["de", "en"] {
            let de = language == "de"
            let fact = de ? "Anna backt gern Brot." : "Anna enjoys baking bread."
            let prefix = "store-" + language + "-"
            try start(language: language)
            find(app.buttons["email"]).tap()
            find(app.textFields["email-address"]).tap()
            app.textFields["email-address"].typeText("media-\(language)@example.com\n")
            let field = find(app.textFields["email-code"])
            field.tap()
            field.typeText(code(in: mailbox))
            _ = find(app.buttons["without-ai"])
            XCTAssertFalse(app.buttons["invite"].exists)
            find(app.buttons["agree"]).tap()
            let line = find(app.textFields["meet-field"])
            line.tap()
            line.typeText("Anna\n")
            _ = find(text(de ? "Wann bist du geboren" : "When were you born"))
            find(app.buttons["meet-skip"]).tap()
            find(app.buttons["use-private"]).tap()
            _ = find(text(de ? "Was sollte ich noch" : "What else should I know"))
            find(line).tap()
            line.typeText(fact + "\n")
            reach(app.buttons["meet-start"])
            app.buttons["meet-start"].tap()
            let message = messageField()
            keep(prefix + "start")
            message.tap()
            message.typeText(de ? "Was passt zu frischem Brot?" : "What goes well with fresh bread?")
            find(app.buttons["send"]).tap()
            _ = find(app.buttons[de ? "Antwort kopieren" : "Copy answer"].firstMatch)
            _ = find(text(de ? "Rosmarin" : "rosemary"))
            keep(prefix + "chat")
            app.buttons["tab-memory"].tap()
            _ = find(text(fact))
            keep(prefix + "memory")
            app.buttons["tab-lukas"].tap()
            _ = find(app.buttons["emergency-stop"])
            _ = find(app.descendants(matching: .any)["today"].firstMatch)
            keep(prefix + "lukas")
            let revoke = app.buttons["withdraw-ai"]
            scrollTo(revoke)
            revoke.tap()
            _ = find(app.buttons["review-ai"])
            app.terminate()
        }
    }
}
