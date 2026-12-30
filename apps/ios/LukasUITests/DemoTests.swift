// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Metal
import XCTest

/// Walks through the demo like the App Store review will. It keeps a picture of every screen.
@MainActor
final class DemoTests: XCTestCase {
    private var app: XCUIApplication!
    private var german: Bool { ProcessInfo.processInfo.environment["LUKAS_LANGUAGE"] != "en" }
    private func t(_ en: String, _ de: String) -> String { german ? de : en }

    override func setUp() async throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-LukasStartFresh", "-AppleLanguages", german ? "(de)" : "(en)", "-AppleLocale", german ? "de_DE" : "en_US"]
        app.launch()
    }

    private func keep(_ name: String) {
        // Movements end first, otherwise the picture shows two states at once.
        Thread.sleep(forTimeInterval: 1.5)
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    /// In the middle of a movement.
    private func snap(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }

    private func find(_ element: XCUIElement, _ seconds: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) is missing", file: file, line: line)
        return element
    }

    private func enterDemo() {
        _ = find(app.buttons["demo"])
        keep("00-welcome")
        app.buttons["demo"].tap()
        _ = find(app.textViews["message"].firstMatch.exists ? app.textViews["message"] : app.descendants(matching: .any)["message"].firstMatch)
    }

    private func ask(_ text: String) {
        let field = find(app.descendants(matching: .any)["message"].firstMatch)
        field.enter(text)
        find(app.buttons["send"]).tap()
    }

    /// A finger reaches it: on the screen and not behind the floating bar.
    private func isReachable(_ element: XCUIElement) -> Bool {
        let bar = app.buttons["tab-inbox"]
        return element.isHittableAtRest && (!bar.exists || element.frame.maxY <= bar.frame.minY)
    }

    private func scrollTo(_ element: XCUIElement) {
        for _ in 0..<8 where !isReachable(element) { app.swipeUp(velocity: .slow) }
        for _ in 0..<8 where !isReachable(element) { app.swipeDown(velocity: .slow) }
        XCTAssertTrue(isReachable(element), "\(element) cannot be reached")
    }

    /// The first minute: he wakes up, says hello, watches while somebody types, and goes ahead into the app.
    func testFirstStart() {
        snap("40-hello")
        find(app.buttons["connect"]).tap()
        let address = find(app.textFields["address"])
        address.enter("lukas.example.com")
        keep("41-he-watches")
        app.buttons[t("Cancel", "Abbrechen")].firstMatch.tap()
        find(app.buttons["demo"]).tap()
        snap("42-arriving")
        _ = find(app.descendants(matching: .any)["message"].firstMatch)
        keep("43-arrived")
        app.descendants(matching: .any)["message"].firstMatch.tap()
        app.typeText("Ha")
        keep("44-writing")
        find(app.buttons["model"]).tap()
        find(app.buttons["depth-high"]).tap()
        keep("45-model")
        app.buttons["close-models"].tap()
        XCTAssertTrue(find(app.buttons["model"]).label.contains(t("High", "Hoch")), "the choice stays")
        // Searching with Google starts with the draft, can be changed, and leaves nothing behind when cancelled.
        find(app.buttons["add"]).tap()
        find(app.buttons[t("Search with Google", "Mit Google suchen")]).tap()
        let open = find(app.buttons["google-open"])
        let text = find(app.descendants(matching: .any)["google-text"].firstMatch)
        XCTAssertEqual(text.value as? String, "Ha")
        keep("45a-google")
        text.enter(t(" password: dog123", " Passwort: hund123"))
        XCTAssertFalse(open.isEnabled, "a password does not go to Google")
        keep("45b-google-refused")
        app.buttons[t("Cancel", "Abbrechen")].firstMatch.tap()
        XCTAssertEqual(find(app.descendants(matching: .any)["message"].firstMatch).value as? String, "Ha")
    }

    /// Through his face into his brain, to one thought, and back out.
    func testBrain() {
        enterDemo()
        find(app.buttons["tab-lukas"]).tap()
        let brain = find(app.buttons["brain"])
        keep("46-lukas-with-brain")
        brain.tap()
        let search = find(app.buttons["search-brain"], 60)
        keep("47-brain")
        search.tap()
        let field = find(app.searchFields.firstMatch)
        field.enter(t("Bakery", "Bäckerei"))
        // The page behind the search has rows of its own, so the row is found by its name.
        find(app.buttons.matching(NSPredicate(format: "identifier == 'thought' AND label CONTAINS[c] %@", t("Bakery", "Bäckerei"))).firstMatch).tap()
        _ = find(app.descendants(matching: .any)["brain-card"].firstMatch)
        keep("48-thought")
        app.buttons["leave-brain"].tap()
        let stop = find(app.buttons["emergency-stop"])
        let back = Date.now.addingTimeInterval(15)
        while !stop.isHittable, Date.now < back { Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertTrue(stop.isHittable, "the way out ends on the page he came from")
        keep("49-back")
    }

    /// Talking: out of the button, a few sentences, and back into the chat.
    func testVoice() {
        enterDemo()
        find(app.buttons["voice"]).tap()
        snap("60-voice-opens")
        _ = find(app.staticTexts["voice-state"])
        snap("61-voice")
        // The last sentence stays, the others pass by.
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("ten to three", "zehn vor drei"))).firstMatch, 60)
        keep("62-voice-end")
        app.buttons["mute"].tap()
        app.buttons["end-voice"].tap()
        let voice = find(app.buttons["voice"])
        let back = Date.now.addingTimeInterval(15)
        while !voice.isHittable, Date.now < back { Thread.sleep(forTimeInterval: 0.3) }
        XCTAssertTrue(voice.isHittable, "the way out ends in the chat")
        XCTAssertFalse(app.buttons["end-voice"].exists)
        // With text the same button sends.
        ask(t("Hello", "Hallo"))
        _ = find(app.buttons[t("Copy answer", "Antwort kopieren")].firstMatch, 30)
    }

    func testAnswerWithSourcesAndTable() {
        enterDemo()
        keep("01-empty-chat")
        ask(t("How much revenue did we have in November?", "Wie viel Umsatz hatten wir im November?"))
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS '1.402' OR label CONTAINS '1,402'")).firstMatch, 30)
        _ = find(app.buttons[t("Copy answer", "Antwort kopieren")].firstMatch)
        keep("02-answer")
        app.buttons[t("Report a bad answer", "Schlechte Antwort melden")].firstMatch.tap()
        _ = find(app.navigationBars[t("Report", "Melden")])
        keep("03-report")
        app.buttons[t("Save", "Speichern")].tap()
    }

    func testApprovalInTheChat() {
        enterDemo()
        ask(t("Send Mara the quote by email", "Schick Mara das Angebot per Mail"))
        let allow = find(app.buttons["allow"].firstMatch, 30)
        keep("04-approval")
        scrollTo(allow)
        allow.tap()
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("The demo does not send", "In der Demo geht natürlich keine echte Mail raus"))).firstMatch, 30)
        XCTAssertFalse(app.buttons["allow"].exists, "a decided card must not offer the button again")
        keep("05-after-the-yes")
    }

    /// A large order from the start page: help is brought in, something is learned, and the post waits.
    func testBigOrder() {
        enterDemo()
        find(app.buttons[t("Build up our social media", "Bau unser Social Media auf")]).tap()
        let allow = find(app.buttons["allow"].firstMatch, 60)
        keep("20-post")
        let steps = find(app.buttons[t("6 steps", "6 Schritte")].firstMatch)
        for _ in 0..<8 where !steps.isHittableAtRest { app.swipeDown(velocity: .slow) }
        steps.tap()
        for _ in 0..<3 { app.swipeDown(velocity: .slow) }
        keep("21-job")
        scrollTo(allow)
        allow.tap()
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("Nothing really goes online", "geht natürlich nichts wirklich online"))).firstMatch, 30)
    }

    func testPhoneCallAndWebsite() {
        enterDemo()
        find(app.buttons[t("Phone our bakery and move the delivery to Thursday", "Ruf unsere Bäckerei an und verschieb die Lieferung auf Donnerstag")]).tap()
        let allow = find(app.buttons["allow"].firstMatch, 30)
        keep("22-call")
        scrollTo(allow)
        allow.tap()
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("no phone rings", "klingelt kein Telefon"))).firstMatch, 30)
        keep("23-after-the-call")
        ask(t("Build a new page for our website", "Bau eine neue Seite für unsere Website"))
        let end = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("Every Monday at 8 am I send", "Jeden Montag um 8 Uhr schicke ich"))).firstMatch, 30)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertTrue(isReachable(end), "the chat stays with the answer to a second message")
        keep("24-website")
    }

    func testFrontierQuestion() {
        enterDemo()
        ask(t("Plan the opening of our second location", "Plane die Eröffnung unseres zweiten Standorts"))
        let allow = find(app.buttons[t("Allow for this task", "Für diese Aufgabe erlauben")], 30)
        keep("06-frontier")
        allow.tap()
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("Twelve weeks, five stages", "Zwölf Wochen, fünf Etappen"))).firstMatch, 30)
        keep("07-plan")
    }

    func testInboxAndEmergencyStop() {
        enterDemo()
        find(app.buttons["tab-inbox"]).tap()
        _ = find(app.buttons["allow"].firstMatch)
        keep("08-inbox")
        let question = app.buttons[t("Ask about this", "Rückfrage")].firstMatch
        scrollTo(question)
        keep("09-notice")
        question.tap()
        keep("10-notice-question")
        let suggestion = find(app.buttons[t("What should I do now?", "Was soll ich jetzt tun?")])
        XCTAssertTrue(isReachable(suggestion), "every choice is visible without scrolling")
        suggestion.tap()
        _ = find(app.buttons[t("Copy answer", "Antwort kopieren")].firstMatch, 30)
        keep("11-notice-answer")
        app.buttons["tab-lukas"].tap()
        let stop = find(app.buttons["emergency-stop"])
        keep("12-lukas")
        stop.tap()
        find(app.buttons["stop-now"].firstMatch).tap()
        _ = find(app.buttons["release"])
        keep("13-stopped")
        app.buttons["release"].tap()
        _ = find(app.buttons["emergency-stop"])
        scrollTo(app.buttons[t("Balance topped up?", "Guthaben aufgeladen?")].firstMatch)
        app.swipeUp(velocity: .slow)
        keep("16-today")
        let leave = app.buttons["leave"]
        scrollTo(leave)
        keep("14-settings")
        leave.tap()
        find(app.buttons[t("Leave", "Verlassen")].firstMatch).tap()
        _ = find(app.buttons["demo"])
    }

    /// He takes on a chosen colour everywhere, and it survives a new start of the app.
    func testColour() {
        enterDemo()
        find(app.buttons["tab-lukas"]).tap()
        let row = app.descendants(matching: .any)["colour"].firstMatch
        // The list builds its rows as they come near the screen.
        scrollTo(row)
        row.tap()
        let coral = find(app.buttons["colour-" + t("Coral", "Koralle")])
        XCTAssertTrue(app.buttons["colour-" + t("Ice blue", "Eisblau")].isSelected)
        coral.tap()
        XCTAssertTrue(coral.isSelected)
        keep("17-colour")
        app.navigationBars.buttons.firstMatch.tap()
        _ = find(row)
        for _ in 0..<4 { app.swipeDown() }
        keep("18-colour-lukas")
        app.buttons["tab-chat"].tap()
        keep("19-colour-chat")
        app.terminate()
        app.launchArguments.removeAll { $0 == "-LukasStartFresh" }
        app.launch()
        find(app.buttons["tab-lukas"]).tap()
        let again = app.descendants(matching: .any)["colour"].firstMatch
        scrollTo(again)
        again.tap()
        XCTAssertTrue(find(app.buttons["colour-" + t("Coral", "Koralle")]).isSelected)
    }

    func testConversationList() {
        enterDemo()
        find(app.buttons["conversations"]).tap()
        // The empty chat behind the list offers the same question, so the row is found by its name.
        let row = find(app.buttons.matching(NSPredicate(format: "identifier == 'conversation' AND label CONTAINS %@", t("How much revenue", "Wie viel Umsatz"))).firstMatch)
        keep("15-conversations")
        row.tap()
        _ = find(app.buttons[t("Copy answer", "Antwort kopieren")].firstMatch)
        XCTAssertFalse(app.navigationBars[t("Conversations", "Gespräche")].exists)
    }

    /// Apple's own check: contrast, text sizes, touch areas and labels.
    func testAccessibility() throws {
        // One run names everything there is to fix, not only the first thing.
        continueAfterFailure = true
        print("graphics: \(MTLCreateSystemDefaultDevice()?.name ?? "none, the head is shown as a picture")")
        _ = find(app.buttons["demo"])
        Thread.sleep(forTimeInterval: 1.5)
        try audit([.sufficientElementDescription, .hitRegion, .elementDetection])
        enterDemo()
        try audit([.sufficientElementDescription, .elementDetection])
        app.buttons["tab-inbox"].tap()
        _ = find(app.buttons["allow"].firstMatch)
        try audit([.sufficientElementDescription, .elementDetection])
    }

    /// Names the element, because Apple's message only says that something is wrong.
    private func audit(_ kinds: XCUIAccessibilityAuditType) throws {
        try app.performAccessibilityAudit(for: kinds) { issue in
            print("error: audit: \(issue.compactDescription): \(issue.element?.label ?? "no element")")
            return false
        }
    }
}
