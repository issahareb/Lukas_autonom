// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite struct Addresses {
    @Test(arguments: [
        ("lukas.example.com", "https://lukas.example.com"),
        ("https://lukas.example.com/", "https://lukas.example.com"),
        (" https://lukas.example.com/chat/12?x=1#a ", "https://lukas.example.com"),
        ("https://example.com/lukas/", "https://example.com/lukas"),
        ("https://example.com/lukas/settings", "https://example.com/lukas"),
        ("192.168.1.20:3000", "http://192.168.1.20:3000"),
        ("http://100.101.102.103", "http://100.101.102.103"),
        ("lukas.local", "http://lukas.local"),
        ("http://[fd00::1]:3000", "http://[fd00::1]:3000"),
    ]) func accepts(input: String, expected: String) throws {
        #expect(try ServerAddress(input).url.absoluteString == expected)
    }

    // The access code must never cross the internet in the clear.
    @Test(arguments: ["http://lukas.example.com", "http://8.8.8.8", "http://172.32.0.1", "http://192.169.1.1", "http://100.128.0.1",
                      "http://10.0.0.1.example.com", "http://localhost.example.com", "http://fd00.example.com"])
    func refusesPlainHTTP(input: String) {
        #expect(throws: ServerAddress.Problem.unencrypted) { try ServerAddress(input) }
    }

    @Test(arguments: ["ftp://example.com", "https://", "javascript://x", "https://user:pass@example.com", "http://a b"])
    func refusesNonsense(input: String) {
        #expect(throws: ServerAddress.Problem.invalid) { try ServerAddress(input) }
    }

    @Test func buildsApiAddresses() throws {
        let address = try ServerAddress("https://example.com/lukas")
        #expect(address.api("/lukas/approvals", query: ["conversation": "7"]).absoluteString == "https://example.com/lukas/api/lukas/approvals?conversation=7")
    }

    @Test func readsTheCodeOfTheDashboard() throws {
        let pairing = try #require(Pairing("lukas://connect?server=https%3A%2F%2Flukas.example.com&code=a%2Bb%26c"))
        #expect(pairing.address.host == "lukas.example.com")
        #expect(pairing.code == "a+b&c")
        #expect(Pairing("lukas://connect?server=http%3A%2F%2Fexample.com&code=x") == nil)
        #expect(Pairing("https://connect?server=https%3A%2F%2Fexample.com&code=x") == nil)
        #expect(Pairing("lukas://connect?server=https%3A%2F%2Fexample.com") == nil)
    }
}

@Suite struct Stream {
    @Test func waitsForTheRestOfALine() {
        var lines = LineSplitter()
        let all = Data("data: {\"content\":\"Größe 👋\"}\r\n\n: ping\n\ndata: {\"done\":true}\n".utf8)
        // Cut at every single place, also in the middle of a character.
        for cut in 0...all.count {
            var splitter = LineSplitter()
            let found = splitter.add(all.prefix(cut)) + splitter.add(all.dropFirst(cut))
            #expect(found == ["data: {\"content\":\"Größe 👋\"}", ": ping", "data: {\"done\":true}"], "cut at \(cut)")
        }
        #expect(lines.add(Data("data: ".utf8)) == [])
    }

    @Test func understandsEveryEvent() {
        #expect(ChatEvent.parse(line: ": ping") == [])
        #expect(ChatEvent.parse(line: "data: nonsense") == [])
        #expect(ChatEvent.parse(line: #"data: {"savedMessageId":7}"#) == [.saved(messageId: 7)])
        #expect(ChatEvent.parse(line: #"data: {"runde":1}"#) == [.round])
        #expect(ChatEvent.parse(line: #"data: {"hinzugefuegt":{"key":"a-1","messageId":9}}"#) == [.joined(key: "a-1", messageId: 9)])
        #expect(ChatEvent.parse(line: #"data: {"neustart":true,"phase":"pruefen"}"#) == [.restart(checking: true)])
        #expect(ChatEvent.parse(line: #"data: {"modell":"openai:x","denktiefe":null,"eigenerServer":true}"#) == [.model(name: "openai:x", depth: nil, ownServer: true)])
        #expect(ChatEvent.parse(line: #"data: {"modell":"openai:x","denktiefe":"xhigh"}"#) == [.model(name: "openai:x", depth: .xhigh, ownServer: false)])
        #expect(ChatEvent.parse(line: #"data: {"step":{"tool":"web_search","input":"a","result":"b","ok":true,"ms":12}}"#)
            == [.step(WorkStep(tool: "web_search", input: "a", result: "b", ok: true, ms: 12))])
        #expect(ChatEvent.parse(line: #"data: {"tool":"web_search","input":"a"}"#) == [.toolStarted(tool: "web_search", input: "a")])
        #expect(ChatEvent.parse(line: #"data: {"error":"no"}"#) == [.failure("no")])
        #expect(ChatEvent.parse(line: #"data: {"done":true}"#) == [.done])
        #expect(ChatEvent.parse(line: #"data: {"somethingNew":1}"#) == [])
        let card = ChatEvent.parse(line: #"data: {"frontier":{"id":"a","grund":"aufgabe","bisher":"x","modelle":[{"spec":"p:m","name":"M"}],"status":"offen","bis":"2026-12-29T10:00:00.000Z"}}"#)
        guard case .frontier(let question)? = card.first else { Issue.record("no card"); return }
        #expect(question.isOpen && question.modelle == [.init(spec: "p:m", name: "M")])
    }

    @Test func buildsTheTurn() {
        var turn = ChatTurn(question: "?")
        for event: ChatEvent in [.saved(messageId: 3), .round, .thought("a"), .thought("b"), .text("I will look."), .interim,
                                 .toolStarted(tool: "web_search", input: ""), .step(WorkStep(tool: "web_search")),
                                 .text("Wrong"), .restart(checking: true), .text("Right"), .answer("Right!"), .done] { turn.apply(event) }
        #expect(turn.isSaved && turn.isDone && turn.runningTool == nil)
        #expect(turn.reply == "Right!")
        #expect(turn.entries == [.thought("ab"), .remark("I will look."), .step(WorkStep(tool: "web_search"))])
    }
}

@Suite struct Data_ {
    @Test func readsDatesWithAndWithoutFraction() throws {
        for text in ["2026-12-29T10:00:00.000Z", "2026-12-29T10:00:00Z"] {
            let date = try LukasCoding.decoder.decode([Date].self, from: Foundation.Data("[\"\(text)\"]".utf8))[0]
            #expect(date.timeIntervalSince1970 == 1_798_538_400)
        }
    }

    @Test func offersNoTaskGrantForSensitiveTools() {
        func approval(_ tool: String, _ tier: String, _ conversation: Int?) -> Approval {
            Approval(id: 1, conversationId: conversation, tool: tool, riskTier: tier, argumentsPreview: "", reason: nil, status: "pending",
                     geltung: "einmal", verbleibend: 1, expired: false, createdAt: .now, decidedAt: nil, expiresAt: .now)
        }
        #expect(approval("generate_image", "R2", 4).offersTaskGrant)
        #expect(!approval("generate_image", "R3", 4).offersTaskGrant)
        #expect(!approval("generate_image", "R9", 4).offersTaskGrant)
        #expect(!approval("generate_image", "R2", nil).offersTaskGrant)
        #expect(!approval("email_send", "R2", 4).offersTaskGrant)
        #expect(!approval("x", "R0", 1).isSensitive && !approval("x", "R1", 1).isSensitive)
        // Face ID is for money, access data and deleting. Without a word from the server the strictest tier stays careful.
        #expect(!approval("x", "R2", 1).isSensitive && approval("x", "R3", 1).isSensitive && approval("x", "?", 1).isSensitive)
        #expect(!approval("browser_do", "R3", 1).isSensitive)
        var told = approval("browser_do", "R3", 1)
        #expect(!told.offersTaskGrant)
        (told.sitzung, told.heikel) = (true, true)
        #expect(told.offersTaskGrant && told.isSensitive)
        told.argumentsPreview = #"{"zahlung":{}}"#; told.heikel = nil
        #expect(told.isSensitive)
    }

    @Test func fileNamesCannotOpenAHeader() {
        let body = Multipart.body([FileToSend(name: "a\"\r\nX: 1.png", mimeType: "image/png\r\nX: 1", data: Foundation.Data([1, 2]))], boundary: "b")
        let text = String(decoding: body, as: UTF8.self)
        #expect(text.contains("filename=\"a__X: 1.png\"\r\nContent-Type: application/octet-stream\r\n\r\n"))
        #expect(!text.contains("\nX:"))
    }

    @Test func noticesThatOnlyWantToBeRead() {
        func notice(_ title: String, _ text: String, sms: Int? = nil) -> Notice {
            Notice(id: 1, betreff: title, text: text, dringend: false, status: "offen", antwort: nil, gelesen: nil, createdAt: .now, erledigtAt: nil, veraltet: nil, smsId: sms)
        }
        #expect(notice("Tagesbericht 29.12.2026", "Tagesbericht für 29.12.2026\nx\nErzeugt aus der Datenbank, ohne Modell. Details im Dashboard.").onlyRead)
        #expect(!notice("Tagesbericht 29.12.2026", "Was soll ich tun?").onlyRead)
        #expect(notice("x", "y", sms: 3).onlyRead)
    }
}

@Suite struct Previews {
    @Test func email() {
        let preview = ApprovalPreview(tool: "email_send", text: "An:      a@example.com\nBetreff: Hallo\n\nZeile 1\n\nZeile 2")
        #expect(preview.target == "a@example.com")
        #expect(preview.fields.map(\.value) == ["a@example.com", "Hallo", "Zeile 1\n\nZeile 2"])
    }

    @Test func paymentInTheBrowser() {
        let preview = ApprovalPreview(tool: "browser_do", text: #"{"sitzung":"s","zahlung":{"karte":1,"haendler":"shop","betrag":38.90,"waehrung":"EUR"},"schritte":[{"art":"oeffne","url":"https://example.com"},{"art":"tippe","text":"x","wahl":"Name"}]}"#)
        #expect(preview.target == "shop")
        #expect(preview.fields.first?.kind == .payment(card: "1", merchant: "shop", amount: "38.90", currency: "EUR"))
        let german = Locale(identifier: "de_DE"), english = Locale(identifier: "en_US")
        #expect(ApprovalPreview.price("38.9", "EUR", locale: german) == "38,90\u{a0}€")
        #expect(ApprovalPreview.price("1238.905", "EUR", locale: english) == "€1,238.905")
        #expect(ApprovalPreview.price("5", "coins", locale: english) == "5 coins")
        guard case .steps(let steps)? = preview.fields.dropFirst().first?.kind else { Issue.record("no steps"); return }
        #expect(steps == [.init(action: "Öffnet", object: "example.com"), .init(action: "Schreibt", object: "x", place: "Name")])
    }

    @Test func everydayWordsForAPage() {
        let preview = ApprovalPreview(tool: "browser_do", text: #"{"vorhaben":"Ich öffne den Warenkorb, um den Endpreis zu sehen.","sitzung":"lifeofvape","schritte":[{"art":"klicke","wahl":"text=Warenkorb"},{"art":"warte","ms":1000}]}"#)
        #expect(preview.intent == "Ich öffne den Warenkorb, um den Endpreis zu sehen." && preview.isBrowserPlan)
        #expect(preview.fields.map(\.kind) == [.steps([.init(action: "Klickt auf", object: "Warenkorb")])])
        let waits = ApprovalPreview(tool: "browser_do", text: #"{"sitzung":"a","schritte":[{"art":"warte","ms":1000}]}"#)
        #expect(waits.fields.map(\.kind) == [.steps([.init(action: "Wartet, bis die Seite fertig ist", object: "")])])
        for (found, words) in [("text='Jetzt kaufen'", "Jetzt kaufen"), (#"button:has-text("Ja, ich bin über 18")"#, "Ja, ich bin über 18"), (#"[aria-label="Menü öffnen"]"#, "Menü öffnen"),
                               ("#submit-order", "submit order"), ("input[name=email]", "email"), ("Weiter", "Weiter"), ("button", "button"), ("button.primary-buy", "primary buy"), ("//a[text()='Weiter']", "Weiter"), ("Nr. #5", "Nr. #5"), ("Preis: 5.90", "Preis: 5.90")] {
            #expect(ApprovalPreview.plainTarget(found) == words)
        }
        #expect(ApprovalPreview.plainAddress("https://www.shop.example/vape?x=1") == "shop.example/vape …" && ApprovalPreview.plainAddress("https://shop.example/") == "shop.example")
    }

    // What the app does not understand must stay visible, never vanish.
    @Test func unknownArgumentsStayVisible() {
        let unknownStep = ApprovalPreview(tool: "browser_do", text: #"{"sitzung":"s","schritte":[{"art":"klicke","wahl":"OK","geheim":"löscht alles"}]}"#)
        #expect(unknownStep.fields.contains { $0.value.contains("löscht alles") })
        let extra = ApprovalPreview(tool: "browser_do", text: #"{"sitzung":"s","schritte":[{"art":"klicke","wahl":"OK"}],"neu":{"a":1}}"#)
        #expect(extra.fields.contains { $0.name == "neu" && $0.value.contains("\"a\": 1") })
        let twice = ApprovalPreview(tool: "browser_do", text: #"{"sitzung":"s","sitzung":"t","schritte":[{"art":"klicke","wahl":"OK"}]}"#)
        #expect(twice.fields.filter { $0.name == "sitzung" }.map(\.value) == ["s", "t"])
        #expect(ApprovalPreview(tool: "x", text: "kein JSON").text == "kein JSON")
        #expect(ApprovalPreview(tool: "x", text: #"{"b":1,"a":[1,2],"c":null}"#).fields.map(\.name) == ["b", "a", "c"])
    }

    @Test func connectedService() {
        let preview = ApprovalPreview(tool: "mcp__notion__create", text: #"{"connector":{"slug":"notion","destination":"mcp.notion.com"},"arguments":{"title":"Plan","files":[{"path":"a.txt","content":"x\ny"}]}}"#)
        #expect(preview.service == "notion · mcp.notion.com")
        #expect(preview.fields == [.init(name: "title", value: "Plan", kind: .line), .init(name: "a.txt", value: "x\ny", kind: .file)])
    }

    @Test func labels() {
        #expect(ToolLabels.label("email_send", .request, language: "de") == "E-Mail senden")
        #expect(ToolLabels.label("email_send", .request, language: "en") == "Send email")
        #expect(ToolLabels.label("mcp__google_drive__find_file", .done, language: "en") == "Google drive · find file")
        #expect(ToolLabels.label("brand_new", .done, language: "de") == "brand new")
        #expect(ToolLabels.field("betreff", language: "en") == "Subject" && ToolLabels.field("xyz", language: "de") == "xyz")
        #expect(ToolLabels.step("Öffnet", language: "en") == "Opens")
        #expect(ToolLabels.readable("browser_do ist fehlgeschlagen, my_own_word nicht", language: "de") == "„Im Browser arbeiten“ ist fehlgeschlagen, my_own_word nicht")
        #expect(ToolLabels.readable("email_send failed", language: "en") == "“Send email” failed")
    }
}

@Suite struct Json {
    @Test(arguments: ["{\"a\":1,}", "[1 2]", "{a:1}", "01", "1.", "\"a", "tru", "{} x", "", "[\"\\x\"]"])
    func refuses(text: String) { #expect(JSONValue(parsing: text) == nil) }

    @Test func keepsOrderAndText() {
        let value = JSONValue(parsing: #" {"z":[1,2.50,-3e2],"a":{"t":"x\"\n\u00e4😀","n":null,"b":[true,false,{}]}} "#)
        #expect(value?["a"]?["t"]?.string == "x\"\nä😀")
        #expect(value?.pretty().hasPrefix("{\n  \"z\": [\n    1,\n    2.50,\n    -3e2\n  ],\n  \"a\": {") == true)
        #expect(JSONValue(parsing: value!.pretty()) == value)
        #expect(JSONValue(parsing: String(repeating: "[", count: 100_000)) == nil)
    }
}

@Suite struct Markdown {
    @Test func blocks() {
        let text = """
        # Titel

        Erste Zeile
        zweite **fett**
        - a
          - b
        - [x] c

        1. eins
        2) zwei
        > Zitat
        > weiter

        | A | B |
        |---|:-:|
        | 1 | a \\| b |
        | 2 |
        ---
        ```swift
        let a = 1

        # kein Titel
        ```
        Ende
        """
        #expect(MarkdownBlock.parse(text) == [
            .heading(level: 1, "Titel"),
            .paragraph("Erste Zeile\nzweite **fett**"),
            .list(items: [
                .init(level: 0, number: nil, checked: nil, text: "a"), .init(level: 1, number: nil, checked: nil, text: "b"),
                .init(level: 0, number: nil, checked: true, text: "c"),
                .init(level: 0, number: "1.", checked: nil, text: "eins"), .init(level: 0, number: "2.", checked: nil, text: "zwei"),
            ]),
            .quote("Zitat\nweiter"),
            .table(header: ["A", "B"], rows: [["1", "a | b"], ["2", ""]]),
            .rule,
            .code(language: "swift", "let a = 1\n\n# kein Titel"),
            .paragraph("Ende"),
        ])
    }

    // While Lukas is writing, every prefix has to work.
    @Test func everyPrefixIsHarmless() {
        let text = "# T\n\n- a\n  b\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```x\ny\n```\n> q\n1. z\n***\n"
        for end in 0...text.count { _ = MarkdownBlock.parse(String(text.prefix(end))) }
        #expect(MarkdownBlock.parse("```\noffen") == [.code(language: "", "offen")])
        #expect(MarkdownBlock.parse("") == [])
    }
}

@Suite struct Face {
    // The files inside are not compressed, so the names can be read directly.
    @Test func everyExpressionIsInTheModel() throws {
        let folder = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../Lukas/Model")
        let model = try Data(contentsOf: folder.appending(path: "Lukas.usdz"))
        for part in ["Head", "Shell", "Visor", "Bulb", "Face", "EyeLeft", "EyeRight", "JoyLeft", "JoyRight", "LidLeft", "LidRight"] + FaceExpression.allCases.map({ "Mouth_" + $0.rawValue }) {
            #expect(model.range(of: Data("def Xform \"\(part)\"".utf8)) != nil, "\(part)")
        }
        for expression in FaceExpression.allCases {
            #expect(FileManager.default.fileExists(atPath: folder.appending(path: "Head-\(expression.rawValue).png").path))
        }
    }

    @Test func eyesAreTheSameAsInTheDashboard() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../../artifacts/lukas-ui/src/components/lukas-avatar.tsx")
        let source = try String(contentsOf: file, encoding: .utf8)
        for expression in FaceExpression.allCases {
            let found = try #require(source.firstMatch(of: try Regex("\(expression.rawValue):\\s+\\{ eyes: \\[([\\d.]+), ([\\d.]+)\\]", as: (Substring, Substring, Substring).self)))
            #expect(Double(found.1.hasPrefix(".") ? "0" + found.1 : found.1) == expression.eyes.left)
            #expect(Double(found.2.hasPrefix(".") ? "0" + found.2 : found.2) == expression.eyes.right)
        }
    }
}

@Suite struct UsageCard {
    private func card(_ json: String) throws -> UsageToday { try LukasCoding.decoder.decode(UsageToday.self, from: Data(json.utf8)) }
    private let now = #""now":"2026-12-29T10:00:00.000Z""#
    private let today = #""today":{"usd":1.24,"tokens":1600000,"cachedPercent":43,"calls":12,"unpriced":1,"since":"2026-12-28T23:00:00.000Z"}"#

    @Test func searchChargesAreOptional() throws {
        let older = try card(#"{\#(now),"plan":null,"credits":[],\#(today),"running":[]}"#)
        #expect(older.today.breakdown == nil)
        let split = try card(#"{\#(now),"plan":null,"credits":[],"today":{"usd":0.456,"tokens":123456,"cachedPercent":60,"unpriced":0,"breakdown":{"tokenUsd":0.426,"searchUsd":0.03,"searches":3,"otherUsd":0}},"running":[]}"#)
        let costs = try #require(split.today.breakdown)
        #expect(costs.searches == 3 && costs.searchUsd == 0.03)
        #expect(abs(costs.tokenUsd + costs.searchUsd + costs.otherUsd - split.today.usd) < 0.000001)
    }

    @Test func balanceAndRunningWork() throws {
        let card = try card(#"{\#(now),"plan":null,"credits":[{"id":"openai","name":"OpenAI","leftUsd":18.33,"leftPercent":91,"totalUsd":20,"spentUsd":1.67,"basis":"entered","asOf":"2026-12-29T09:00:00.000Z"},{"id":"anthropic","name":"Anthropic","leftUsd":null,"leftPercent":null,"totalUsd":null,"spentUsd":null,"basis":null,"asOf":null}],\#(today),"running":[{"id":"a","source":"chat","conversationId":7,"startedAt":"2026-12-29T09:59:06.000Z","model":null,"outputTokens":3000,"usd":0.16}]}"#)
        #expect(card.plan == nil && card.credits.map(\.leftPercent) == [91, nil] && card.credits.map(\.basis) == [.entered, nil])
        #expect(card.today.unpriced == 1 && UsageToday.clock(card.now.timeIntervalSince(card.running[0].startedAt)) == "0:54")
    }

    @Test func dayAndWeekWithoutASubscription() throws {
        let card = try card(#"{\#(now),"plan":{"name":"Free","session":{"leftPercent":72,"resetsAt":"2026-12-29T12:30:00.000Z","seconds":18000},"week":{"leftPercent":1,"resetsAt":"2026-12-28T10:00:00.000Z","seconds":604800}},"credits":[],\#(today),"running":[]}"#)
        let plan = try #require(card.plan)
        #expect(plan.session?.timeLeft(at: card.now) == 0.5 && plan.month == nil)
        #expect(plan.week?.timeLeft(at: card.now) == 0, "a window that is over has no time left")
    }

    @Test func monthOfASubscription() throws {
        let card = try card(#"{\#(now),"plan":{"name":"Pro","month":{"leftPercent":41.5,"resetsAt":"2027-01-08T10:00:00.000Z","seconds":1728000,"lastsUntil":"2027-01-03T10:00:00.000Z"},"searches":{"left":212,"total":300},"saving":false},"credits":[],\#(today),"running":[]}"#)
        let plan = try #require(card.plan), month = try #require(plan.month)
        #expect(plan.session == nil && plan.week == nil && plan.saving == false)
        #expect(month.window.timeLeft(at: card.now) == 0.5 && month.window.leftPercent == 41.5)
        #expect(plan.searches == .init(left: 212, total: 300) && month.lastsUntil.map { $0 < month.resetsAt } == true)
    }

    @Test(arguments: [("12,50", 12.5), ("25", 25), (" 7.5 ", 7.5), ("", nil), ("-1", nil), ("1.234,56", nil), ("viel", nil)] as [(String, Double?)])
    func amounts(text: String, usd: Double?) { #expect(UsageToday.amount(text) == usd) }

    @Test func durations() {
        #expect([54, 3725, -5].map(UsageToday.clock) == ["0:54", "1:02:05", "0:00"])
        #expect([59, 7020, 200_000].map(UsageToday.rest) == ["0min", "1h 57min", "2d 7h"])
    }
}

@Suite struct ApprovalNotificationTests {
    @Test func requiresCurrentOpenExactRequest() {
        let now = Date()
        var request = Approval(id: 19, conversationId: 1, tool: "skill_entwerfen", riskTier: "R2",
                               argumentsPreview: "", reason: nil, status: "pending", geltung: "einmal",
                               verbleibend: 1, expired: false, createdAt: now, decidedAt: nil,
                               expiresAt: now.addingTimeInterval(60))
        #expect(!request.matchesNotice("old", now: now))
        request.notificationRef = "skill.19.current"
        #expect(request.matchesNotice("skill.19.current", now: now))
        #expect(!request.matchesNotice("skill.19.old", now: now))
        #expect(!request.matchesNotice("skill.19.current", now: request.expiresAt))
        #expect(!request.needsNoticeReview)
        request.riskTier = "R3"
        #expect(request.needsNoticeReview)
        request.riskTier = "R2"
        request.heikel = true
        #expect(request.needsNoticeReview)
        request.heikel = false
        request.tool = "unknown"
        #expect(request.needsNoticeReview)
        request.status = "allowed"
        #expect(!request.matchesNotice("skill.19.current", now: now))
        request.status = "pending"
        request.expired = true
        #expect(!request.matchesNotice("skill.19.current", now: now))
    }
}
