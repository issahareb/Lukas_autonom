// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Test func learnedSkillWireFormatKeepsPrivateAndSharedStepsSeparate() throws {
    let source = Data(#"{"id":"a","title":"My method","scope":"private","steps":["first","again","again"],"trace":["× test","✓ test"],"keywords":["ceramics"],"note":"private","imported":false,"sharedTitle":"Method","sharedSteps":["generic"]}"#.utf8)
    let value = try JSONDecoder().decode(LukasCloud.Skill.self, from: source)
    #expect(value.steps.count == 3)
    #expect(value.sharedSteps == ["generic"])
    #expect(value.trace == ["× test", "✓ test"])
    #expect(value.token == nil)
    let card = Data(#"{"title":"Method","steps":["generic"],"token":"code"}"#.utf8)
    let shared = try JSONDecoder().decode(LukasCloud.SharedSkill.self, from: card)
    #expect(shared.id == "code")
    #expect(shared.steps == value.sharedSteps)
}

@Test func templateCodeStaysOnTheCurrentServer() throws {
    let code = UUID(), id = code.uuidString
    let base = try #require(URL(string: "https://demo.example.org"))
    #expect(WorkflowEntry.parse(id, server: base) == code)
    #expect(WorkflowEntry.parse("https://demo.example.org/skills/" + id, server: base) == code)
    for wrong in ["http://demo.example.org/skills/", "https://bad.example/skills/", "https://demo.example.org/other/", "https://user@demo.example.org/skills/"] {
        #expect(WorkflowEntry.parse(wrong + id, server: base) == nil)
    }
}

@Test func offerOnlyAddressesARealConstraint() {
    var plan = UsageToday.Plan(name: "Free", session: nil, week: nil, month: nil, searches: nil, saving: nil)
    #expect(WorkflowEntry.next(for: plan) == .pro)
    plan.name = "Pro"
    #expect(WorkflowEntry.next(for: plan) == nil)
    plan.saving = true
    #expect(WorkflowEntry.next(for: plan) == .max)
    plan.searches = .init(left: 0, total: 300)
    #expect(WorkflowEntry.next(for: plan) == .searches)
    plan.name = "Max"
    #expect(WorkflowEntry.next(for: plan) == nil)
    plan.name = "Personal"
    #expect(WorkflowEntry.next(for: plan) == nil)
}
