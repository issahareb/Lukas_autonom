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
