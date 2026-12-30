// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
@testable import LukasKit
import Testing

struct BrainTests {
    @Test func readsTheDashboardsData() throws {
        let json = #"{"stand":"2026-12-30","zahlen":{},"knoten":[{"id":"lukas","art":"identitaet","titel":"Lukas","gewicht":1,"text":"","daten":{},"datei":"","ordner":""},{"id":"erinnerung/1","art":"erinnerung","titel":"Kaffee","gewicht":7,"text":"Mag Kaffee"},{"id":"erinnerung/1","art":"erinnerung","titel":"Doppelt"}],"kanten":[{"von":"erinnerung/1","nach":"lukas","art":"x","gewicht":0.4},{"von":"lukas","nach":"erinnerung/1","art":"y"},{"von":"lukas","nach":"fehlt"},{"von":"lukas","nach":"lukas"}]}"#
        let brain = try JSONDecoder().decode(Brain.self, from: Data(json.utf8))
        #expect(brain.nodes.map(\.title) == ["Lukas", "Kaffee"])
        #expect(brain.nodes[1].weight == 1)
        #expect(brain.links == [Link("erinnerung/1", "lukas", weight: 0.4)])
    }
    private typealias Link = Brain.Link

    @Test(arguments: [true, false]) func demoHangsTogether(german: Bool) {
        let brain = Brain.demo(german: german), linked = Set(brain.links.flatMap { [$0.from, $0.to] })
        #expect(brain.nodes.count > 80)
        #expect(brain.nodes.allSatisfy { linked.contains($0.id) && !$0.title.isEmpty })
        #expect(Set(brain.nodes.map(\.area)) == Set(Brain.Area.allCases))
        #expect(brain.nodes.count { $0.kind == "ziel" } == 3)
    }

    @Test func layoutIsStableAndStaysInside() {
        let brain = Brain.demo(german: true), space = BrainSpace(brain), again = BrainSpace(brain)
        #expect(space.places == again.places)
        #expect(space.places[0] == .zero)
        for place in space.places.dropFirst() {
            let far = (place * place).sum().squareRoot()
            #expect(far <= BrainSpace.surface(place / far) + 0.02)
        }
        // Nobody covers another one.
        for a in space.places.indices { for b in space.places.indices where b > a {
            let way = space.places[a] - space.places[b]
            #expect((way * way).sum() > 0.0004)
        } }
    }

    @Test func emptyAndHugeBrainsWork() {
        #expect(BrainSpace(Brain(nodes: [], links: [])).places.isEmpty)
        let nodes = (0..<1700).map { Brain.Node(id: "\($0)", kind: $0 % 17 == 0 ? "thema" : "erinnerung", title: "\($0)") }
        let space = BrainSpace(Brain(nodes: nodes, links: (0..<1700).map { .init("\($0)", "\($0 / 17 * 17)") }))
        #expect(space.places.count == 1700 && space.places.allSatisfy { $0.x.isFinite && $0.y.isFinite && $0.z.isFinite })
        #expect(space.neighbours(of: 0).count == 16)
    }

    @Test func aThoughtTravelsAndEnds() {
        let space = BrainSpace(Brain(nodes: ["a", "b", "c"].map { .init(id: $0, kind: $0 == "a" ? "thema" : "erinnerung", title: $0) }, links: [.init("b", "a"), .init("a", "c")]))
        var activity = BrainActivity(space)
        activity.fire(0, at: 1, in: space)
        #expect(activity.lit[0] == 1 && activity.lit[1] < 0)
        #expect(activity.forward == [false, true])
        activity.advance(to: 1.5, in: space)
        #expect(activity.lit[1] < 0)
        activity.advance(to: 1.8, in: space)
        #expect(activity.lit[1] == 1 + BrainActivity.travel && activity.lit[2] == activity.lit[1])
        // Nothing grows without end, also in a dense brain.
        let large = BrainSpace(.demo(german: true))
        var busy = BrainActivity(large)
        for step in 0..<6000 { busy.advance(to: Float(step) / 30, in: large) }
        #expect(busy.lit.count { $0 > 0 } > 40)
        #expect(large.arms().count > 400 && large.links.indices.allSatisfy { large.bend(of: $0).0.x.isFinite })
    }

    @Test func factsBecomeABrain() throws {
        let facts = [LukasCloud.Fact(id: 4, text: String(repeating: "lang ", count: 30), createdAt: .now)]
        let brain = Brain(facts: facts)
        #expect(brain.nodes.count == 2 && brain.links.count == 1)
        #expect(brain.nodes[1].title.count < 65 && brain.nodes[1].title.hasSuffix(" …"))
    }

    /// For the picture of the scene in a browser: LUKAS_BRAIN_FILE=… swift test --filter exportForPreview
    @Test(.enabled(if: ProcessInfo.processInfo.environment["LUKAS_BRAIN_FILE"] != nil)) func exportForPreview() throws {
        let space = BrainSpace(Brain.demo(german: true))
        let file: [String: Any] = [
            "places": space.places.map { [$0.x, $0.y, $0.z] }, "areas": space.nodes.map(\.area.rawValue), "titles": space.nodes.map(\.title),
            "hubs": space.nodes.map { $0.isSelf ? 2 : $0.isHub ? 1 : 0 }, "weights": space.nodes.map(\.weight), "links": space.links.map { [Float($0.from), Float($0.to), $0.weight] },
            "shell": BrainSpace.shell(36000).map { [$0.place.x, $0.place.y, $0.place.z, $0.light] },
        ]
        try JSONSerialization.data(withJSONObject: file).write(to: URL(fileURLWithPath: ProcessInfo.processInfo.environment["LUKAS_BRAIN_FILE"]!))
    }
}
