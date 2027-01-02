// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct ProfileDraftTests {
    private let reply = Data(#"{"eingerichtet":true,"profil":{"name":"Maya","firma":"Nord","website":null,"ueber":"Mo bis Fr","art":"privat","ort":"Bonn","kontaktEmail":"test@example.com"}}"#.utf8)

    @Test func aNewProfileIsDifferentFromAFailedRead() throws {
        let empty = Data(#"{"eingerichtet":false,"profil":null}"#.utf8)
        #expect(try ProfileDraft.read(empty) == ProfileDraft())
        #expect(throws: LukasError.notLukas) { try ProfileDraft.read(empty, confirming: ["name": "Maya"]) }
        for malformed in ["", "{}", #"{"profil":{}}"#, #"{"profil":{"name":"Ada"}}"#,
                          #"{"profil":{"name":1,"firma":null,"website":null,"ueber":null}}"#] {
            #expect(throws: LukasError.notLukas) { try ProfileDraft.read(Data(malformed.utf8)) }
        }
    }

    @Test func onlyEditedFieldsLeaveTheDevice() throws {
        let before = try ProfileDraft.read(reply)
        #expect(before == ProfileDraft(name: "Maya", about: "Mo bis Fr", company: "Nord"))
        var edit = before
        edit.name = "  Maya  "
        #expect(edit.changes(from: before).isEmpty)
        edit.name = "  Mia "
        #expect(edit.changes(from: before) == ["name": "Mia"])
        edit.about = " \n "
        edit.company = " Süd "
        edit.website = " example.com "
        #expect(edit.changes(from: before) == ["name": "Mia", "ueber": "", "firma": "Süd", "website": "example.com"])
    }

    @Test func saveRequiresConfirmationOnlyOfTheChangedFields() throws {
        let saved = try ProfileDraft.read(reply, confirming: ["website": "", "name": "Maya"])
        #expect(saved.company == "Nord")
        #expect(throws: LukasError.notLukas) { try ProfileDraft.read(reply, confirming: ["name": "Mia"]) }
        #expect(throws: LukasError.notLukas) { try ProfileDraft.read(reply, confirming: ["firma": ""]) }
    }
}
