// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Metal
import UIKit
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
        app.launchArguments = ["-LukasStartFresh", "-LukasCloud", "off", "-AppleLanguages", german ? "(de)" : "(en)", "-AppleLocale", german ? "de_DE" : "en_US"]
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

    /// Welcome exposes both buttons while sliding in, before taps are accepted.
    private func tapWelcomeButton(_ identifier: String, line: UInt = #line) {
        let button = find(app.buttons[identifier], line: line)
        let latest = Date(timeIntervalSinceNow: 60)
        while !(button.isEnabled && button.isHittableAtRest), Date() < latest { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(button.isEnabled, "Welcome button still disabled: " + identifier, line: line)
        XCTAssertTrue(button.isHittableAtRest, "Welcome button not ready: " + identifier, line: line)
        button.tap()
    }

    private func enterDemo() {
        _ = find(app.buttons["demo"])
        keep("00-welcome")
        tapWelcomeButton("demo")
        _ = find(app.textViews["message"].firstMatch.exists ? app.textViews["message"] : app.descendants(matching: .any)["message"].firstMatch)
    }

    private func ask(_ text: String) {
        let field = find(app.descendants(matching: .any)["message"].firstMatch)
        field.enter(text)
        find(app.buttons["send"]).tap()
    }

    /// A finger reaches it: on the screen and not behind the floating bar.
    private func isReachable(_ element: XCUIElement) -> Bool {
        let bar = app.buttons["tab-tools"]
        return element.isHittableAtRest && (!bar.exists || element.frame.maxY <= bar.frame.minY)
    }

    /// Everything without a place of its own in the bar opens from the tools.
    private func open(_ tool: String) {
        find(app.buttons["tab-tools"]).tap()
        find(app.buttons["tool-" + tool]).tapTool()
    }

    private func scrollTo(_ element: XCUIElement) {
        for _ in 0..<8 {
            if isReachable(element) { break }
            app.swipeUp(velocity: .slow)
        }
        for _ in 0..<8 {
            if isReachable(element) { break }
            app.swipeDown(velocity: .slow)
        }
        XCTAssertTrue(isReachable(element), "\(element) cannot be reached")
    }

    private func expandStack() -> XCUIElement {
        let stack = find(app.buttons["bento-stack"])
        let home = find(app.scrollViews["start-suggestions"])
        for _ in 0..<6 {
            if stack.isHittableAtRest && home.frame.contains(stack.frame) { break }
            home.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(stack.isHittableAtRest)
        XCTAssertLessThanOrEqual(stack.frame.maxY, home.frame.maxY + 1)
        stack.tap()
        _ = find(home.buttons["bento-collapse"])
        XCTAssertFalse(app.scrollViews["bento-all"].exists)
        XCTAssertFalse(app.sheets.firstMatch.exists)
        XCTAssertTrue(find(app.buttons["tab-goals"]).isHittableAtRest)
        return home
    }

    private func openCard(_ title: String) {
        let list = expandStack()
        let card = find(list.buttons[title])
        for _ in 0..<8 {
            if card.isHittableAtRest && list.frame.contains(card.frame) { break }
            list.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(card.isHittableAtRest)
        XCTAssertTrue(list.frame.contains(card.frame), "The selected suggestion must be fully visible")
        card.tap()
    }

    func testOnlyHomeSuggestionsMove() {
        enterDemo()
        let heading = find(app.staticTexts["start-heading"])
        let field = find(app.descendants(matching: .any)["message"].firstMatch)
        XCTAssertTrue(field.isHittableAtRest)
        let headingY = heading.frame.midY
        let inputY = field.frame.minY
        let home = find(app.scrollViews["start-suggestions"])
        XCTAssertLessThanOrEqual(home.frame.maxY, inputY + 1, "The suggestions viewport overlaps the input")
        XCTAssertGreaterThanOrEqual(home.frame.minY, heading.frame.maxY - 1)
        let goals = find(app.buttons["tab-goals"])
        XCTAssertTrue(goals.isHittableAtRest)
        XCTAssertLessThan(find(app.buttons["tab-home"]).frame.midX, goals.frame.midX)
        XCTAssertLessThan(goals.frame.midX, find(app.buttons["tab-tools"]).frame.midX)
        XCTAssertGreaterThan(goals.frame.minY, field.frame.maxY)
        XCTAssertEqual(app.buttons.matching(identifier: "tab-tools").count, 1)
        XCTAssertFalse(app.scrollViews["bento-all"].exists)
        let list = expandStack()
        let first = find(list.buttons[t("Build up our social media", "Bau unser Social Media auf")])
        XCTAssertTrue(first.isHittableAtRest)
        XCTAssertEqual(heading.frame.midY, headingY, accuracy: 1)
        XCTAssertEqual(field.frame.minY, inputY, accuracy: 1)
        XCTAssertTrue(field.isHittableAtRest)
        let firstY = first.frame.minY
        let last = list.buttons[t("Build a new page for our website", "Bau eine neue Seite für unsere Website")]
        let needsScroll = !last.exists || !list.frame.contains(last.frame)
        for _ in 0..<6 {
            if last.exists, last.isHittableAtRest, list.frame.contains(last.frame) { break }
            list.swipeUp(velocity: .slow)
        }
        XCTAssertTrue(find(last).isHittableAtRest)
        XCTAssertTrue(list.frame.contains(last.frame))
        if needsScroll, first.exists, first.isHittableAtRest { XCTAssertLessThan(first.frame.minY, firstY) }
        XCTAssertGreaterThan(list.frame.minY, 0)
        snap("home-suggestions-scrolled")
        let collapse = find(list.buttons["bento-collapse"])
        for _ in 0..<6 {
            if collapse.isHittableAtRest && list.frame.contains(collapse.frame) { break }
            list.swipeDown(velocity: .slow)
        }
        XCTAssertTrue(collapse.isHittableAtRest)
        collapse.tap()
        XCTAssertTrue(collapse.waitForNonExistence(timeout: 3))
        XCTAssertTrue(find(home.buttons["bento-stack"]).isHittableAtRest)
        XCTAssertFalse(first.exists)
        XCTAssertEqual(find(heading).frame.midY, headingY, accuracy: 1)
        XCTAssertEqual(find(field).frame.minY, inputY, accuracy: 1)
    }

    func testGreetingOpensPendingApprovals() {
        enterDemo()
        let jobs = find(app.buttons["bento-jobs"])
        let approvals = find(app.buttons["bento-decisions"])
        XCTAssertTrue(jobs.isHittableAtRest && approvals.isHittableAtRest)
        XCTAssertEqual(jobs.frame.width, approvals.frame.width, accuracy: 1)
        XCTAssertTrue(jobs.frame.maxX <= approvals.frame.minX || jobs.frame.maxY <= approvals.frame.minY)
        XCTAssertFalse(app.buttons["bento-inbox"].exists)
        XCTAssertFalse(app.buttons["bento-next"].exists)
        XCTAssertTrue(app.buttons["bento-stack"].exists)
        let hint = find(app.buttons["bento-hint"])
        XCTAssertTrue(hint.label.contains(t("3 approvals pending", "3 Freigaben warten")))
        XCTAssertTrue(hint.isHittableAtRest)
        hint.tap()
        _ = find(app.buttons["allow"].firstMatch)
        XCTAssertFalse(app.buttons["bento-collapse"].exists)
    }

    func testHomePortraitOnLime() throws {
        enterDemo()
        let heading = find(app.staticTexts["start-heading"])
        let feed = find(app.scrollViews["start-suggestions"])
        XCTAssertTrue(find(app.buttons["bento-hint"]).isHittableAtRest)
        keep("home-portrait")
        // Tap the title, then the date. Both targets are outside the head and have no navigation action.
        let left = heading.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let right = app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: heading.frame.midY / app.frame.height))
        let gap = feed.frame.minY - heading.frame.maxY
        let area = CGRect(x: app.frame.width * 0.52, y: heading.frame.maxY + gap * 0.20,
                          width: app.frame.width * 0.39, height: gap * 0.62)
        left.tap()
        Thread.sleep(forTimeInterval: 0.6)
        try checkPortrait(area, name: "home-looking-left")
        right.tap()
        Thread.sleep(forTimeInterval: 1.0)
        try checkPortrait(area, name: "home-looking-right")
        Thread.sleep(forTimeInterval: 1.2)
        snap("home-after-release")
        XCTAssertTrue(heading.isHittableAtRest)
    }

    /// Sample the interior of the lime tile, excluding its text and the white page around it.
    /// Both the static fallback and the live portrait must contain the shell and the dark visor.
    private func checkPortrait(_ area: CGRect, name: String) throws {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        let image = try XCTUnwrap(screenshot.image.cgImage)
        let scale = CGFloat(image.width) / app.frame.width
        let crop = try XCTUnwrap(image.cropping(to: area.applying(CGAffineTransform(scaleX: scale, y: scale))))
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let side = 64
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        try pixels.withUnsafeMutableBytes { bytes in
            let context = try XCTUnwrap(CGContext(data: bytes.baseAddress, width: side, height: side,
                bitsPerComponent: 8, bytesPerRow: side * 4, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue))
            context.draw(crop, in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        var shell = 0, visor = 0
        for i in stride(from: 0, to: pixels.count, by: 4) {
            let low = min(pixels[i], pixels[i + 1], pixels[i + 2])
            let high = max(pixels[i], pixels[i + 1], pixels[i + 2])
            if low > 140 && high - low < 50 { shell += 1 }
            if high < 70 { visor += 1 }
        }
        // Isolated highlights and edge antialiasing cannot stand in for the housing.
        XCTAssertGreaterThan(shell, side * side / 20, name)
        XCTAssertGreaterThan(visor, side * side / 10, name)
    }

    func testComposerRetapKeepsEditing() {
        enterDemo()
        let field = find(app.descendants(matching: .any)["message"].firstMatch)
        field.tap()
        snap("composer-focus")
        let hidden = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"),
                                                object: app.scrollViews["start-suggestions"])
        XCTAssertEqual(XCTWaiter.wait(for: [hidden], timeout: 3), .completed)
        app.typeText("123")
        field.tap()
        snap("composer-retap")
        app.typeText("4")
        // The second tap may move the caret. Only the light may restart.
        let digits = (field.value as? String ?? "").filter { $0.isNumber }
        XCTAssertEqual(String(digits.sorted()), "1234")
        XCTAssertTrue(find(app.buttons["send"]).isHittable)
    }

    /// The measurement is available without an account, before entering the demo.
    func testStartupReport() {
        _ = find(app.buttons["demo"])
        let title = find(app.descendants(matching: .any)["startup-title"].firstMatch)
        title.press(forDuration: 1.2)
        _ = find(app.descendants(matching: .any)["startup-gap"].firstMatch)
        find(app.buttons[t("Done", "Fertig")].firstMatch).tap()
        _ = find(app.buttons["demo"])
    }

    /// The first minute: he wakes up, says hello, watches while somebody types, and goes ahead into the app.
    func testFirstStart() {
        snap("40-hello")
        tapWelcomeButton("connect")
        let address = find(app.textFields["address"])
        address.enter("lukas.example.com")
        keep("41-he-watches")
        app.buttons[t("Cancel", "Abbrechen")].firstMatch.tap()
        XCTAssertTrue(address.waitForNonExistence(timeout: 15))
        tapWelcomeButton("demo")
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
        let google = find(app.buttons[t("Search with Google", "Mit Google suchen")])
        keep("45-add-menu")
        google.tap()
        let open = find(app.buttons["google-open"])
        let text = find(app.descendants(matching: .any)["google-text"].firstMatch)
        XCTAssertEqual(text.value as? String, "Ha")
        keep("45a-google")
        text.enter(t(" password: dog123", " Passwort: hund123"))
        XCTAssertFalse(open.isEnabled, "a password does not go to Google")
        keep("45b-google-refused")
        app.buttons[t("Cancel", "Abbrechen")].firstMatch.tap()
        find(app.buttons["add"]).tap()
        find(app.buttons["workspace"]).tap()
        _ = find(app.descendants(matching: .any)["workspace-editor"].firstMatch)
        find(app.buttons["close-workspace"]).tap()
        XCTAssertEqual(find(app.descendants(matching: .any)["message"].firstMatch).value as? String, "Ha")
    }

    func testLocalEditor() {
        enterDemo()
        ask("teste mal die computer use funktion und öffne das notepad")
        _ = find(app.descendants(matching: .any)["workspace-editor"].firstMatch)
        XCTAssertFalse(app.buttons["google-open"].exists)
    }

    /// Through his face into his brain, to one thought, and back out.
    func testBrain() {
        enterDemo()
        open("lukas")
        let brain = find(app.buttons["brain"])
        keep("46-lukas-with-brain")
        brain.tap()
        let search = find(app.buttons["search-brain"], 60)
        // Below the brain only the search is to be seen. Pulled up, it shows what he knows, by categories.
        let field = find(app.textFields["brain-search"])
        XCTAssertTrue(field.isHittableAtRest)
        keep("47-brain")
        let low = field.frame.minY
        XCTAssertGreaterThan(low, app.frame.height * 0.8, "the brain has the page")
        let grip = field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0))
            .withOffset(CGVector(dx: 0, dy: -14))
        let target = grip.withOffset(CGVector(dx: 0, dy: -app.frame.height * 0.4))
        grip.press(forDuration: 0.1, thenDragTo: target, withVelocity: .default, thenHoldForDuration: 0.1)
        let deadline = Date().addingTimeInterval(10)
        while field.frame.minY >= low - 100, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertLessThan(field.frame.minY, low - 100, "the list moves up")
        _ = find(app.buttons["thought"].firstMatch)
        keep("47a-memories")
        for _ in 0..<3 {
            let high = field.frame.minY
            if high > low - 20 { break }
            let handle = field.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).withOffset(CGVector(dx: 0, dy: -14))
            handle.press(forDuration: 0.05, thenDragTo: handle.withOffset(CGVector(dx: 0, dy: low - high)), withVelocity: .default, thenHoldForDuration: 0.1)
            Thread.sleep(forTimeInterval: 1)
        }
        XCTAssertGreaterThan(field.frame.minY, low - 20, "the list goes down again")
        // Close to a cell and into it: still sharp, and there is more to see.
        for step in ["47b-closer", "47c-into-a-cell"] {
            app.pinch(withScale: 6, velocity: 5)
            Thread.sleep(forTimeInterval: 2)
            keep(step)
        }
        // The list made room for that by itself.
        XCTAssertTrue(app.buttons["brain-list-up"].exists, "the list steps aside")
        for _ in 0..<2 { app.pinch(withScale: 0.15, velocity: -5) }
        Thread.sleep(forTimeInterval: 1)
        if search.isHittable { search.tap() }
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
        openCard(t("Build up our social media", "Bau unser Social Media auf"))
        let allow = find(app.buttons["allow"].firstMatch, 60)
        keep("20-post")
        let steps = find(app.buttons[t("6 steps", "6 Schritte")].firstMatch)
        for _ in 0..<8 {
            if steps.isHittableAtRest { break }
            app.swipeDown(velocity: .slow)
        }
        steps.tap()
        for _ in 0..<3 { app.swipeDown(velocity: .slow) }
        keep("21-job")
        scrollTo(allow)
        allow.tap()
        _ = find(app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", t("Nothing really goes online", "geht natürlich nichts wirklich online"))).firstMatch, 30)
    }

    func testPhoneCallAndWebsite() {
        enterDemo()
        openCard(t("Phone our bakery and move the delivery to Thursday", "Ruf unsere Bäckerei an und verschieb die Lieferung auf Donnerstag"))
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
        open("inbox")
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
        open("inbox")
        // Reports: a line per day, the numbers behind it, and all of them read at once.
        let report = app.buttons["report"].firstMatch
        scrollTo(report)
        keep("11a-reports")
        report.tap()
        let read = find(app.buttons[t("Mark as read", "Gelesen")].firstMatch)
        keep("11b-report")
        read.tap()
        let all = app.buttons["reports-read"]
        scrollTo(all)
        all.tap()
        XCTAssertTrue(all.waitForNonExistence(timeout: 15), "the read reports leave the inbox")
        open("lukas")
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
        open("settings")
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
        open("settings")
        let row = app.descendants(matching: .any)["colour"].firstMatch
        // The list builds its rows as they come near the screen.
        scrollTo(row)
        row.tap()
        let coral = find(app.buttons["colour-" + t("Coral", "Koralle")])
        XCTAssertTrue(app.buttons["colour-" + t("Lime", "Limette")].isSelected)
        XCTAssertFalse(app.buttons["colour-" + t("Ice blue", "Eisblau")].isSelected)
        coral.tap()
        XCTAssertTrue(coral.isSelected)
        // iOS can confirm the icon change before the screenshot.
        let confirmation = app.alerts.buttons["OK"]
        if confirmation.waitForExistence(timeout: 3) { confirmation.tap() }
        keep("17-colour")
        app.navigationBars.buttons.firstMatch.tap()
        _ = find(row)
        open("lukas")
        _ = find(app.buttons["brain"])
        keep("18-colour-lukas")
        app.buttons["tab-home"].tap()
        keep("19-colour-chat")
        app.terminate()
        app.launchArguments.removeAll { $0 == "-LukasStartFresh" }
        app.launch()
        open("settings")
        let again = app.descendants(matching: .any)["colour"].firstMatch
        scrollTo(again)
        again.tap()
        XCTAssertTrue(find(app.buttons["colour-" + t("Coral", "Koralle")]).isSelected)
        let lime = find(app.buttons["colour-" + t("Lime", "Limette")])
        lime.tap()
        XCTAssertTrue(lime.isSelected)
        if confirmation.waitForExistence(timeout: 3) { confirmation.tap() }
    }

    /// The side bar: conversations by age, search, settings, and home leads to a new chat.
    func testConversationList() {
        enterDemo()
        find(app.buttons["conversations"]).tap()
        let close = find(app.buttons["close-conversations"])
        XCTAssertTrue(close.isHittableAtRest)
        let expectedWidth = min(app.frame.width * 0.86, 360)
        // The 44 pt close button sits 10 pt inside the trailing edge.
        XCTAssertEqual(close.frame.maxX + 10, app.frame.minX + expectedWidth, accuracy: 2)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 3))
        find(app.buttons["conversations"]).tap()
        // The empty chat behind the list offers the same question, so the row is found by its name.
        let row = find(app.buttons.matching(NSPredicate(format: "identifier == 'conversation' AND label CONTAINS %@", t("How much revenue", "Wie viel Umsatz"))).firstMatch)
        keep("15-conversations")
        let search = find(app.textFields["search-conversations"])
        let compose = find(app.buttons["new-chat"])
        XCTAssertEqual(app.buttons.matching(identifier: "new-chat").count, 1)
        XCTAssertFalse(app.buttons["new-chat-here"].exists)
        XCTAssertGreaterThan(search.frame.minY, find(app.buttons["open-settings"]).frame.midY)
        XCTAssertGreaterThan(compose.frame.midX, search.frame.midX)
        XCTAssertEqual(compose.frame.midY, search.frame.midY, accuracy: 3)
        XCTAssertGreaterThanOrEqual(compose.frame.width, 44)
        XCTAssertEqual(compose.frame.width, compose.frame.height, accuracy: 1)
        search.enter("xyz")
        XCTAssertTrue(row.waitForNonExistence(timeout: 15), "the search leaves out what does not fit")
        search.enter(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
        find(row).tap()
        let copy = find(app.buttons[t("Copy answer", "Antwort kopieren")].firstMatch)
        XCTAssertTrue(app.buttons["close-conversations"].waitForNonExistence(timeout: 15), "the side bar closes")
        // Away and back it is the same chat. Home a second time is the start.
        app.buttons["tab-goals"].tap()
        _ = find(app.buttons["goal"].firstMatch)
        app.buttons["tab-home"].tap()
        XCTAssertTrue(copy.waitForExistence(timeout: 15))
        Thread.sleep(forTimeInterval: 1)
        app.buttons["tab-home"].tap()
        XCTAssertTrue(copy.waitForNonExistence(timeout: 15), "home leads to the start")
        // A finger to the right brings the side bar as well, from the middle of the chat.
        let middle = app.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.62))
        middle.press(forDuration: 0.02, thenDragTo: middle.withOffset(CGVector(dx: app.frame.width * 0.55, dy: 0)), withVelocity: .fast, thenHoldForDuration: 0)
        XCTAssertTrue(app.buttons["close-conversations"].waitForExistence(timeout: 15), "a swipe opens the side bar")
        XCTAssertTrue(close.isHittableAtRest)
        XCTAssertEqual(close.frame.maxX + 10, app.frame.minX + expectedWidth, accuracy: 2)
        find(app.buttons["open-settings"]).tap()
        _ = find(app.descendants(matching: .any)["colour"].firstMatch)
        keep("15a-settings")
    }

    func testSkillsAreOnTheFirstLevelOfTools() {
        enterDemo()
        find(app.buttons["tab-tools"]).tap()
        let skills = find(app.buttons["tool-skills"])
        let until = Date.now.addingTimeInterval(15)
        while !skills.isHittableAtRest, Date.now < until { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(skills.isHittableAtRest, "Skills must be tappable without scrolling")
        XCTAssertEqual(skills.label, "Skills")
        XCTAssertTrue(app.buttons["tool-knowledge"].exists)
        XCTAssertTrue(app.buttons["tool-inbox"].exists)
        skills.tap()
        XCTAssertTrue(skills.waitForNonExistence(timeout: 15))
        _ = find(app.navigationBars["Skills"])
        find(app.buttons["tab-tools"]).tap()
        XCTAssertTrue(find(app.buttons["tool-skills"]).isSelected)
        find(app.buttons["tab-tools"]).tap()
        XCTAssertTrue(skills.waitForNonExistence(timeout: 15))
    }

    /// Goals: one waits for a decision, a new one is set, and "/" offers the same in the chat.
    func testGoalsToolsAndCommands() {
        enterDemo()
        find(app.buttons["tab-goals"]).tap()
        find(app.buttons["goal"].firstMatch).tap()
        let reached = find(app.buttons["goal-reached"])
        keep("70-goal")
        reached.tap()
        XCTAssertTrue(reached.waitForNonExistence(timeout: 15))
        app.navigationBars.buttons.firstMatch.tap()
        find(app.buttons["new-goal"]).tap()
        find(app.descendants(matching: .any)["goal-title"].firstMatch).enter(t("Test trading strategies", "Handelsstrategien testen"))
        keep("71-new-goal")
        find(app.buttons["save-goal"]).tap()
        let mine = find(app.buttons.matching(NSPredicate(format: "identifier == 'goal' AND label CONTAINS %@", t("Test trading", "Handelsstrategien"))).firstMatch)
        keep("72-goals")
        scrollTo(mine)
        mine.tap()
        find(app.buttons["run-goal"]).tap()
        _ = find(app.descendants(matching: .any)["goal-report"].firstMatch, 30)
        keep("73-report")

        find(app.buttons["tab-tools"]).tap()
        _ = find(app.buttons["tool-studio"])
        keep("74-tools")
        app.buttons["tool-studio"].tapTool()
        XCTAssertTrue(app.buttons["tool-studio"].waitForNonExistence(timeout: 15), "the menu closes with the choice")
        keep("75-studio")

        app.buttons["tab-home"].tap()
        let field = find(app.descendants(matching: .any)["message"].firstMatch)
        field.enter("/")
        let command = find(app.buttons["command-goal"])
        keep("76-commands")
        command.tap()
        XCTAssertEqual((field.value as? String)?.trimmingCharacters(in: .whitespaces), t("/goal", "/ziel"))
        XCTAssertTrue(command.waitForNonExistence(timeout: 15))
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
        // The first suggestions slide in after the composer. Audit the complete page.
        let suggestions = find(app.scrollViews["start-suggestions"])
        let first = find(suggestions.buttons.firstMatch)
        let deadline = Date().addingTimeInterval(15)
        while !first.isHittableAtRest, Date() < deadline { Thread.sleep(forTimeInterval: 0.2) }
        XCTAssertTrue(first.isHittableAtRest)
        try audit([.sufficientElementDescription, .elementDetection])
        open("inbox")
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
