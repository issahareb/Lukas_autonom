// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Test func sharingNeverFallsBackToAUserQuestionOrAnUnsentReply() throws {
    let source=Data(#"""
    [
      {"id":1,"conversationId":2,"role":"system","content":"hidden","createdAt":"2026-02-01T10:00:00Z"},
      {"id":2,"conversationId":2,"role":"user","content":"question","createdAt":"2026-02-01T10:01:00Z"},
      {"id":3,"conversationId":2,"role":"assistant","content":"answer","createdAt":"2026-02-01T10:02:00Z","tip":"private"},
      {"id":-1,"conversationId":2,"role":"assistant","content":"pending","createdAt":"2026-02-01T10:03:00Z"}
    ]
    """#.utf8)
    let messages=try LukasCoding.decoder.decode([Message].self,from:source)
    #expect(DeskLogic.share(messages,all:true,german:true) == "Ich\nquestion\n\nL.U.K.A.S.\nanswer")
    #expect(DeskLogic.share(messages,all:false,german:false) == "answer")
    #expect(DeskLogic.share(messages, all: true, german: false) == "Me\nquestion\n\nL.U.K.A.S.\nanswer")
    let withoutReply = messages.filter { $0.id != 3 }
    #expect(DeskLogic.share(withoutReply, all: false, german: false).isEmpty)
    #expect(DeskLogic.share(withoutReply, all: true, german: true) == "Ich\nquestion")
}
