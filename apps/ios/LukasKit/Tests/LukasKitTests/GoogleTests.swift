// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct SearchingWithGoogle {
    /// The list that the dashboard and the server are tried with as well.
    @Test func theSameRulesAsInTheDashboard() throws {
        struct Case: Decodable { var text: String; var problem: String? }
        let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../..")
        let cases = try JSONDecoder().decode([Case].self, from: Data(contentsOf: root.appending(path: "lib/lukas-core/src/agent/google-text.cases.json")))
        #expect(cases.count > 15)
        for one in cases { #expect(GoogleText(one.text, own: "mein-lukas.example.org").problem?.rawValue == one.problem, "\(one.text)") }
        #expect(GoogleText(String(repeating: "wort ", count: 80)).problem == .long)
    }

    @Test func onlyTheTextIsInTheAddress() {
        #expect(GoogleText(" Köln &  Bonn?\n#1 ").page?.absoluteString == "https://www.google.com/search?q=K%C3%B6ln%20%26%20Bonn?%20%231")
        #expect(GoogleText("C++ lernen").page?.absoluteString == "https://www.google.com/search?q=C%2B%2B%20lernen")
        #expect(GoogleText("").page == nil && GoogleText("Passwort: hund123").page == nil)
    }
}
