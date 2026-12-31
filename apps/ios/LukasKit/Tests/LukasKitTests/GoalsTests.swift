// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor @Suite struct Goals {
    @Test func whatWaitsForThePersonComesFirst() async {
        let model = GoalsModel(service: DemoLukas(language: "en", pace: 0))
        #expect(!model.isLoaded)
        await model.load()
        #expect(model.isLoaded && model.problem == nil && model.decisions == 2)
        #expect(model.open.map(\.id) == [41, 44, 42] && model.done.map(\.id) == [43])
        #expect(model.name(of: "konkurrenz") == "Market watcher" && model.name(of: nil) == "Lukas" && model.name(of: "gone") == "gone")
    }

    @Test func aGoalFromStartToEnd() async {
        let model = GoalsModel(service: DemoLukas(language: "en", pace: 0))
        await model.load()
        var draft = GoalDraft()
        #expect(!draft.isComplete)
        draft.title = "Read more"; draft.plan = .daily("21:00"); draft.agent = "texter"
        #expect(draft.isComplete)
        #expect(await model.save(draft, as: nil))
        guard let goal = model.goals.first(where: { $0.title == "Read more" }) else { Issue.record("not stored"); return }
        #expect(goal.nextRun != nil && goal.agent == "texter")

        #expect(model.refreshInterval == Duration.seconds(60))
        #expect(await model.run(goal.id))
        #expect(model.refreshInterval == Duration.seconds(4))
        #expect(model.isWorking && model.open.first { $0.isRunning }?.id == goal.id)
        for _ in 0..<400 { await model.load(); if !model.isWorking { break }; try? await Task.sleep(for: .milliseconds(5)) }
        await model.loadReports(of: goal.id)
        #expect(!model.isWorking && model.reports[goal.id]?.count == 1)
        #expect(model.refreshInterval == Duration.seconds(60))

        #expect(await model.step(.pause, goal.id))
        #expect(model.goals.first { $0.id == goal.id }?.nextRun == nil)
        #expect(await model.step(.resume, goal.id))
        #expect(model.goals.first { $0.id == goal.id }?.nextRun != nil)
        #expect(await model.step(.complete, goal.id))
        #expect(model.done.contains { $0.id == goal.id })
        #expect(await model.delete(goal.id))
        #expect(!model.goals.contains { $0.id == goal.id } && model.reports[goal.id] == nil)
        #expect(await model.run(goal.id) == false)
        #expect(model.problem != nil)
    }

    @Test func hisOwnIdeasStandApart() async throws {
        let model = GoalsModel(service: DemoLukas(language: "en", pace: 0))
        await model.load()
        #expect(model.hisIdeas.isEmpty && model.wished == model.open)
        let wire = #"{"id":7,"title":"Cheaper answers","description":"x","status":"active","progress":"","origin":"lukas"}"#
        let goal = try JSONDecoder().decode(Goal.self, from: Data(wire.utf8))
        #expect(goal.isHisIdea && !goal.needsDecision)
        #expect(await model.step(.setAside, 42))
        #expect(model.done.contains { $0.id == 42 })
    }

    @Test func aGoalIsDividedAndAsksBack() async throws {
        let model = GoalsModel(service: DemoLukas(language: "en", pace: 0))
        await model.load()
        let menu = try #require(model.goals.first { $0.id == 44 })
        #expect(menu.hasQuestion && menu.sections.count == 4 && menu.sectionsDone == 1 && menu.openQuestions.count == 1)
        #expect(await model.answer(["17 €"], to: 44))
        for _ in 0..<400 { await model.load(); if !model.isWorking { break }; try? await Task.sleep(for: .milliseconds(5)) }
        let after = try #require(model.goals.first { $0.id == 44 })
        #expect(!after.hasQuestion && after.sectionsDone == 4 && after.questions?.first?.answer == "17 €")
    }

    @Test func rhythmInWords() {
        let plans: [(GoalPlan, String, String)] = [
            (.daily("09:00"), "Täglich um 09:00", "Daily at 09:00"), (.workdays("08:30"), "Werktags um 08:30", "On weekdays at 08:30"),
            (.weekly(1, "09:00"), "Jeden Montag um 09:00", "Every Monday at 09:00"), (.weekly(7, "10:00"), "Jeden Sonntag um 10:00", "Every Sunday at 10:00"),
            (.every(minutes: 60), "Stündlich", "Hourly"), (.every(minutes: 90), "Alle 90 Minuten", "Every 90 minutes"),
            (.every(minutes: 360), "Alle 6 Stunden", "Every 6 hours"), (.every(minutes: 2880), "Alle 2 Tage", "Every 2 days"),
        ]
        for (plan, german, english) in plans { #expect(plan.words(language: "de") == german && plan.words(language: "en") == english) }
        // A day the server does not know is left out.
        #expect(GoalPlan(art: .weekly, zeit: nil, tage: [0, 3, 8]).words(language: "en") == "Every Wednesday")
    }

    @Test func whatTheServerSaysAndHears() throws {
        let json = Data(#"{"id":7,"title":"T","description":"D","priority":"medium","status":"paused","progress":"P","doneWhen":"","evidence":"proof","agent":null,"plan":{"art":"woechentlich","zeit":"09:00","tage":[1]},"planText":"Mo","nextRun":null,"lastRun":"2026-12-30T10:00:00.000Z","running":false,"createdAt":"2026-12-30T10:00:00.000Z","updatedAt":"2026-12-30T10:00:00.000Z"}"#.utf8)
        let goal = try LukasCoding.decoder.decode(Goal.self, from: json)
        #expect(goal.needsDecision && goal.plan == .weekly(1, "09:00") && goal.lastRun != nil && !goal.isRunning && !goal.isDone)
        let body = GoalDraft(goal).body(zone: TimeZone(identifier: "Europe/Berlin")!)
        #expect(body["timezone"] as? String == "Europe/Berlin" && body["agent"] is NSNull && (body["plan"] as? [String: Any])?["tage"] as? [Int] == [1])
        // The person can take the rhythm away again, and an empty description is the title.
        var changed = GoalDraft(goal); changed.plan = nil; changed.description = ""
        #expect(changed.body()["plan"] is NSNull && changed.body()["description"] as? String == "T")
    }
}

@Suite struct SlashCommands {
    @Test func offeredWhileTheFirstWordIsTyped() {
        let german = SlashCommand.all(language: "de", isHosted: false), english = SlashCommand.all(language: "en", isHosted: false)
        #expect(german.map(\.id) == english.map(\.id) && Set(german.map(\.id)).count == german.count)
        func names(_ draft: String) -> [String] { SlashCommand.matching(draft, in: german).map(\.name) }
        #expect(names("/").count == german.count)
        #expect(names("/zi") == ["ziel"] && names("/ZIEL") == ["ziel"] && names("/uber") == ["übersetzen"] && names("/goal") == ["ziel"])
        for none in ["", "ziel", "1/2", " /ziel", "/ziel ", "/ziel laufen", "/xyz"] { #expect(names(none).isEmpty, "\(none)") }
        #expect(german.first { $0.id == "goal" }?.text == "/ziel " && english.first { $0.id == "goal" }?.text == "/goal ")
        #expect(german.filter(\.sends).map(\.text) == ["/heute"])
    }
    @Test func theHostedLukasOnlyOffersWhatItCan() {
        #expect(!SlashCommand.all(language: "en", isHosted: true).contains { $0.text.hasPrefix("/") })
    }
}

@Suite struct Pages {
    @Test func whatAPageMayAsk() {
        #expect(PageWish(["type": "chat", "id": 12, "text": "Hi", "send": true] as [String: Any]).map { [$0.conversation == 12, $0.text == "Hi", $0.sends] } == [true, true, true])
        let bare = PageWish(["type": "chat", "id": -1] as [String: Any])
        #expect(bare?.conversation == nil && bare?.text == "" && bare?.sends == false)
        #expect(PageWish(["type": "chat", "text": String(repeating: "x", count: 30_000)])?.text.count == 20_000)
        #expect(PageWish(["type": "leave"]) == nil && PageWish("chat") == nil && PageWish([String: Any]()) == nil)
    }
    @Test func onlyTheOwnServerIsSignedIn() throws {
        let address = try #require(try ServerAddress("https://Lukas.example.com:443/base"))
        #expect(address.origin == "https://lukas.example.com")
        #expect(ServerAddress.origin(of: URL(string: "http://192.168.1.5:8080/x")!) == "http://192.168.1.5:8080")
        #expect(ServerAddress.origin(of: URL(string: "http://a.example:80")!) == "http://a.example")
        #expect(ServerAddress.origin(of: URL(string: "javascript:alert(1)")!) == nil && ServerAddress.origin(of: URL(string: "file:///etc")!) == nil)
        // A code with a quote or a closing tag stays a text.
        let script = try #require(address.signInScript(code: #"a"');alert(1)//</script>"#))
        #expect(script.contains(#""a\"');alert(1)"#) && script.contains("location.origin !== origin"))
        #expect(address.page("/studio").path().hasSuffix("/studio"))
    }
}
