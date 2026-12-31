// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct ChatFigureTests {
    private func calculator(_ more: String) -> ChatFigure.Calculator? {
        guard case .calculator(let one)? = ChatFigure(language: "calculator", more) else { return nil }
        return one
    }
    private let profit = #"{"title":"Gewinn","inputs":[{"id":"kunden","name":"Kunden","min":0,"max":200,"step":10,"value":100},{"id":"preis","unit":"€","min":5,"max":50,"value":900}],"results":[{"id":"umsatz","name":"Umsatz","unit":"€","formula":"kunden*preis"},{"name":"Gewinn","unit":"€","formula":"umsatz-300","main":true}]}"#

    @Test(arguments: [("1+2*3", 7), ("(1+2)*3", 9), ("-2^2", -4), ("2^3^2", 512), ("2^-1", 0.5), ("10/4", 2.5), ("8-3-2", 3), ("round(2.346,2)", 2.35),
                      ("max(1,min(5,3))", 3), ("sqrt(16)+abs(-1)+floor(1.9)+ceil(1.1)", 8)])
    func worksOut(_ formula: String, _ value: Double) throws {
        #expect(abs(try #require(Formula(formula, known: [])).value([:]) - value) < 1e-9)
    }
    @Test(arguments: ["", "1+", "(1", "1)", "a", "alert(1)", "1;2", "x=>1", "min()", "2 3", String(repeating: "(", count: 100) + "1", String(repeating: "1", count: 500)])
    func refuses(_ formula: String) { #expect(Formula(formula, known: []) == nil) }

    @Test func slidersStayInsideAndOneResultMatters() throws {
        let one = try #require(calculator(profit))
        #expect(one.inputs[1].name == "preis" && one.inputs[1].step == 1 && one.inputs[1].value == 50)
        #expect(one.main.id == "result2" && one.results.map(\.isMain) == [false, true])
        #expect(one.work(["kunden": 100, "preis": 20]) == ["umsatz": 2000, "result2": 1700])
        #expect(one.course(["kunden": 100, "preis": 20], along: "kunden", points: 3).map(\.y) == [-300, 1700, 3700])
        let unmarked = try #require(calculator(#"{"inputs":[{"id":"a","min":0,"max":9}],"results":[{"formula":"a"},{"formula":"a/0"}]}"#))
        #expect(unmarked.main.id == "result2" && unmarked.work(["a": 1]) == ["result1": 1])
        for broken in [#"{"inputs":[],"results":[{"formula":"1"}]}"#, #"{"inputs":[{"id":"min","min":0,"max":9}],"results":[{"formula":"1"}]}"#,
                       #"{"inputs":[{"id":"a","min":1,"max":1}],"results":[{"formula":"a"}]}"#, #"{"inputs":[{"id":"a","min":0,"max":9}],"results":[{"formula":"b"}]}"#] {
            #expect(calculator(broken) == nil)
        }
    }

    @Test func chartsWhoseRowsFit() {
        func chart(_ text: String) -> ChatFigure.Chart? { if case .chart(let one)? = ChatFigure(language: "chart", text) { one } else { nil } }
        let line = chart(#"{"type":"line","labels":["a",2027],"series":[{"name":"x","values":[1,null]}]}"#)
        #expect(line == ChatFigure.Chart(kind: .line, title: "", unit: "", labels: ["a", "2027"], series: [.init(name: "x", values: [1, nil])]))
        #expect(chart(#"{"type":"pie","labels":["a","b"],"series":[{"values":[1,2]}]}"#)?.kind == .bar)
        for broken in ["{", #"{"labels":["a"],"series":[{"values":[1]}]}"#, #"{"labels":["a","b"],"series":[{"values":[1]}]}"#, #"{"labels":["a","b"],"series":[{"values":["1","2"]}]}"#,
                       #"{"type":"share","labels":["a","b"],"series":[{"values":[-1,2]}]}"#] { #expect(chart(broken) == nil) }
    }

    @Test func aRouteOpensInTheMapsApp() {
        func route(_ text: String) -> ChatFigure.Route? { if case .route(let one)? = ChatFigure(language: "route", text) { one } else { nil } }
        let dom = route(#"{"to":"Kölner Dom, Köln","by":"walk"}"#)
        #expect(dom?.apple?.absoluteString == "https://maps.apple.com/?daddr=K%C3%B6lner%20Dom%2C%20K%C3%B6ln&dirflg=w")
        #expect(dom?.google?.absoluteString == "https://www.google.com/maps/dir/?api=1&destination=K%C3%B6lner%20Dom%2C%20K%C3%B6ln&travelmode=walking")
        let odd = route(#"{"to":"A&B +1 ?x=y","from":"Essen Hbf","by":"rocket"}"#)
        #expect(odd?.apple?.absoluteString == "https://maps.apple.com/?daddr=A%26B%20%2B1%20%3Fx%3Dy&saddr=Essen%20Hbf&dirflg=d")
        #expect(route(#"{"to":" "}"#) == nil && route(#"{"to":5}"#) == nil && route("{") == nil)
    }

    @Test func amountsAndBlocks() throws {
        let german = Locale(identifier: "de_DE")
        #expect(ChatFigure.amount(12345.6, "€", german) == "12.346\u{A0}€")
        #expect(ChatFigure.amount(3.5, "€", german) == "3,50\u{A0}€")
        #expect(ChatFigure.amount(4, "", german) == "4" && ChatFigure.amount(nil, "€", german) == "–")
        // Half a picture is announced, a broken one stays text.
        #expect(MarkdownBlock.parse("So:\n```calculator\n{\"ti") == [.paragraph("So:"), .drawing])
        #expect(MarkdownBlock.parse("```chart\n{}\n```") == [.code(language: "chart", "{}")])
        #expect(MarkdownBlock.parse("```calculator\n\(profit)\n```") == [.figure(try #require(ChatFigure(language: "calculator", profit)))])
    }
}
