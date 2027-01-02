// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import XCTest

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
            openEmail()
            find(app.textFields["email-address"]).enter("media-\(language)@example.com\n")
            find(app.textFields["email-code"]).enter(code(in: mailbox))
            _ = find(app.buttons["without-ai"])
            XCTAssertFalse(app.buttons["invite"].exists)
            find(app.buttons["agree"]).tap()
            let line = find(app.textFields["meet-field"])
            line.enter("Anna\n")
            _ = find(text(de ? "Wann bist du geboren" : "When were you born"))
            find(app.buttons["meet-skip"]).tap()
            find(app.buttons["use-private"]).tap()
            _ = find(text(de ? "Was sollte ich noch" : "What else should I know"))
            find(line).enter(fact + "\n")
            reach(app.buttons["meet-start"])
            app.buttons["meet-start"].tap()
            let message = messageField()
            keep(prefix + "start")
            enterMessage(de ? "Was passt zu frischem Brot?" : "What goes well with fresh bread?", in: message)
            find(app.buttons["send"]).tap()
            _ = find(app.buttons[de ? "Antwort kopieren" : "Copy answer"].firstMatch)
            _ = find(text(de ? "Rosmarin" : "rosemary"))
            keep(prefix + "chat")
            open("memory")
            _ = find(text(fact))
            keep(prefix + "memory")
            open("lukas")
            _ = find(app.buttons["emergency-stop"])
            _ = find(app.descendants(matching: .any)["today"].firstMatch)
            keep(prefix + "lukas")
            open("settings")
            app.openSettingsCategory("privacy")
            let revoke = app.buttons["withdraw-ai"]
            scrollTo(revoke)
            revoke.tap()
            _ = find(app.buttons["review-ai"])
            app.terminate()
        }
    }
}
