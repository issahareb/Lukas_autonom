// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Test func workflowBranchesOnlyMoveForward() {
    let graph: [DeskState.Node] = [.init(kind:"branch",text:"Film",jump:3),
                                    .init(kind:"video",text:"Export"),.init(kind:"report",text:"Summary")]
    #expect(DeskLogic.preview(graph,input:"Film")?.map(\.kind) == ["video","report"])
    #expect(DeskLogic.preview(graph,input:"Text")?.map(\.kind) == ["report"])
    #expect(DeskLogic.preview([.init(kind:"branch",text:"Loop",jump:1)],input:"") == nil)
    #expect(DeskLogic.preview([.init(kind:"invalid",text:"Unknown")],input:"") == nil)
    #expect(DeskLogic.preview([],input:"") == nil)
}

@Test func snapshotsExcludeSystemMessagesToolDataAndTransientDrafts() throws {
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
}

@Test func calendarCountsDaysOnce() throws {
    var cal=Calendar(identifier:.gregorian)
    cal.timeZone=try #require(TimeZone(identifier:"Europe/Berlin"))
    let today=try #require(cal.date(from:DateComponents(year:2026,month:3,day:30,hour:12)))
    let prior=try #require(cal.date(byAdding:.day,value:-1,to:today))
    let two=try #require(cal.date(byAdding:.day,value:-2,to:today))
    #expect(DeskLogic.streak([prior,two,prior,today],now:today,calendar:cal)==3)
    #expect(DeskLogic.streak([today,two],now:today,calendar:cal)==1)
    #expect(DeskLogic.streak([],now:today,calendar:cal)==0)
}
